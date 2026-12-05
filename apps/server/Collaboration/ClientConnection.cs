using System.Buffers;
using System.Net.WebSockets;
using System.Text;
using System.Threading.Channels;
using Visionary.Server.Protocol;

namespace Visionary.Server.Collaboration;

/// <summary>
/// Owns one accepted WebSocket: a single serialized writer, a bounded outbound
/// queue for backpressure, and frame reassembly for inbound messages. Every
/// send goes through the channel so concurrent producers never call SendAsync
/// in parallel.
/// </summary>
public sealed class ClientConnection : IAsyncDisposable
{
    private const int OutboundQueueCapacity = 256;
    private const int ReceiveBufferSize = 16 * 1024;

    private readonly WebSocket _socket;
    private readonly ILogger _logger;
    private readonly Channel<OutboundFrame> _outbound;
    private readonly CancellationTokenSource _lifetime = new();
    private readonly CancellationTokenSource _readCancellation = new();
    private readonly Task _writerTask;
    private readonly byte[] _receiveBuffer = new byte[ReceiveBufferSize];
    private readonly ArrayBufferWriter<byte> _messageBuffer = new(4096);
    private int _closeRequested;
    private int _disposed;

    public ClientConnection(WebSocket socket, ILogger logger)
    {
        _socket = socket;
        _logger = logger;
        _outbound = Channel.CreateBounded<OutboundFrame>(
            new BoundedChannelOptions(OutboundQueueCapacity)
            {
                SingleReader = true,
                SingleWriter = false,
                FullMode = BoundedChannelFullMode.Wait,
                AllowSynchronousContinuations = false,
            }
        );
        _writerTask = WriteLoopAsync();
    }

    public Guid Id { get; } = Guid.NewGuid();

    public CancellationToken ReadCancellationToken => _readCancellation.Token;

    public async ValueTask SendAsync(ProtocolMessage message, CancellationToken cancellationToken)
    {
        var payload = LoroProtocolCodec.Encode(message);
        await _outbound.Writer.WriteAsync(OutboundFrame.FromBinary(payload), cancellationToken);
    }

    public async ValueTask SendDocUpdateAsync(
        CrdtProtocolType crdt,
        string roomId,
        byte[] update,
        ProtocolBatchId batchId,
        CancellationToken cancellationToken
    )
    {
        foreach (var message in DocUpdateFragmentation.Split(crdt, roomId, update, batchId))
        {
            await SendAsync(message, cancellationToken);
        }
    }

    /// <summary>
    /// Enqueues an already-encoded protocol frame. Used for fan-out, where one
    /// encoding is shared by every recipient instead of being repeated per
    /// connection. The payload must be treated as immutable once passed here.
    /// </summary>
    public ValueTask SendEncodedAsync(byte[] payload, CancellationToken cancellationToken) =>
        _outbound.Writer.WriteAsync(OutboundFrame.FromBinary(payload), cancellationToken);

    public ValueTask SendTextAsync(string text, CancellationToken cancellationToken) =>
        _outbound.Writer.WriteAsync(OutboundFrame.FromText(text), cancellationToken);

    public ValueTask SendAckAsync(
        CrdtProtocolType crdt,
        string roomId,
        ProtocolBatchId refId,
        UpdateStatusCode status,
        CancellationToken cancellationToken
    ) => SendAsync(new AckMessage(crdt, roomId, refId, status), cancellationToken);

    public ValueTask SendJoinErrorAsync(
        CrdtProtocolType crdt,
        string roomId,
        JoinErrorCode code,
        string message,
        ReadOnlyMemory<byte>? receiverVersion,
        CancellationToken cancellationToken
    ) =>
        SendAsync(
            new JoinErrorMessage(crdt, roomId, code, message, receiverVersion),
            cancellationToken
        );

    /// <summary>
    /// Requests a close frame without blocking. Interrupts the receive loop so
    /// the session can unwind and dispose the connection.
    /// </summary>
    public void RequestClose(int closeCode, string reason)
    {
        if (Interlocked.Exchange(ref _closeRequested, 1) != 0)
        {
            return;
        }

        CancelRead();
        if (!_outbound.Writer.TryWrite(OutboundFrame.Close(closeCode, reason)))
        {
            _lifetime.Cancel();
            AbortSocket();
        }
    }

    /// <summary>
    /// Receives one complete WebSocket message, reassembling continuation
    /// frames. Returns null when the peer closes or the connection is canceled.
    /// The returned payload is only valid until the next receive call.
    /// </summary>
    public async ValueTask<IncomingWebSocketMessage?> ReceiveMessageAsync(
        CancellationToken cancellationToken
    )
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(
            cancellationToken,
            _readCancellation.Token
        );

        _messageBuffer.Clear();
        WebSocketMessageType? messageType = null;
        try
        {
            while (true)
            {
                ValueWebSocketReceiveResult result;
                try
                {
                    result = await _socket
                        .ReceiveAsync(_receiveBuffer.AsMemory(), linked.Token)
                        .ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return null;
                }
                catch (WebSocketException)
                {
                    return null;
                }
                catch (ObjectDisposedException)
                {
                    return null;
                }

                if (result.MessageType == WebSocketMessageType.Close)
                {
                    RequestClose((int)WebSocketCloseStatus.NormalClosure, "Closing");
                    return null;
                }

                messageType ??= result.MessageType;
                if (_messageBuffer.WrittenCount + result.Count > LoroProtocolCodec.MaxMessageSize)
                {
                    throw new ProtocolMessageTooLargeException(
                        $"WebSocket message exceeds {LoroProtocolCodec.MaxMessageSize} bytes."
                    );
                }

                if (result.Count > 0)
                {
                    var destination = _messageBuffer.GetSpan(result.Count);
                    _receiveBuffer.AsSpan(0, result.Count).CopyTo(destination);
                    _messageBuffer.Advance(result.Count);
                }

                if (result.EndOfMessage)
                {
                    return new IncomingWebSocketMessage(
                        messageType.Value,
                        _messageBuffer.WrittenMemory
                    );
                }
            }
        }
        catch (ProtocolMessageTooLargeException)
        {
            throw;
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
        {
            return;
        }

        CancelRead();
        if (Volatile.Read(ref _closeRequested) == 0)
        {
            _outbound.Writer.TryComplete();
        }

        try
        {
            await _writerTask.WaitAsync(TimeSpan.FromSeconds(2)).ConfigureAwait(false);
        }
        catch (TimeoutException) { }
        catch (OperationCanceledException) { }

        _lifetime.Cancel();
        _outbound.Writer.TryComplete();
        AbortSocket();
        _socket.Dispose();
        _readCancellation.Dispose();
        _lifetime.Dispose();
    }

    private async Task WriteLoopAsync()
    {
        try
        {
            await foreach (
                var frame in _outbound.Reader.ReadAllAsync(_lifetime.Token).ConfigureAwait(false)
            )
            {
                if (frame.IsClose)
                {
                    await SendCloseAsync(frame.CloseCode, frame.CloseReason ?? string.Empty)
                        .ConfigureAwait(false);
                    return;
                }

                if (frame.Text is { } text)
                {
                    await _socket
                        .SendAsync(
                            Encoding.UTF8.GetBytes(text),
                            WebSocketMessageType.Text,
                            true,
                            _lifetime.Token
                        )
                        .ConfigureAwait(false);
                }
                else if (frame.Binary is { } binary)
                {
                    await _socket
                        .SendAsync(binary, WebSocketMessageType.Binary, true, _lifetime.Token)
                        .ConfigureAwait(false);
                }
            }
        }
        catch (OperationCanceledException) { }
        catch (WebSocketException exception)
        {
            _logger.LogDebug(
                exception,
                "WebSocket writer stopped for connection {ConnectionId}",
                Id
            );
        }
        catch (ObjectDisposedException) { }
        finally
        {
            _outbound.Writer.TryComplete();
            CancelRead();
            try
            {
                _lifetime.Cancel();
            }
            catch (ObjectDisposedException) { }
        }
    }

    private async Task SendCloseAsync(int closeCode, string reason)
    {
        if (_socket.State is not (WebSocketState.Open or WebSocketState.CloseReceived))
        {
            return;
        }

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        try
        {
            await _socket
                .CloseOutputAsync((WebSocketCloseStatus)closeCode, reason, timeout.Token)
                .ConfigureAwait(false);
        }
        catch (OperationCanceledException) { }
        catch (WebSocketException) { }
    }

    private void CancelRead()
    {
        try
        {
            _readCancellation.Cancel();
        }
        catch (ObjectDisposedException) { }
    }

    private void AbortSocket()
    {
        try
        {
            if (_socket.State is not (WebSocketState.Closed or WebSocketState.Aborted))
            {
                _socket.Abort();
            }
        }
        catch (ObjectDisposedException) { }
    }

    private readonly record struct OutboundFrame(
        byte[]? Binary,
        string? Text,
        int CloseCode,
        string? CloseReason
    )
    {
        public bool IsClose => CloseCode != 0;

        public static OutboundFrame FromBinary(byte[] payload) => new(payload, null, 0, null);

        public static OutboundFrame FromText(string text) => new(null, text, 0, null);

        public static OutboundFrame Close(int code, string reason) => new(null, null, code, reason);
    }
}

public readonly record struct IncomingWebSocketMessage(
    WebSocketMessageType MessageType,
    ReadOnlyMemory<byte> Payload
);
