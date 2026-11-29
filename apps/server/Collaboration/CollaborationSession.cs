using System.Net.WebSockets;
using System.Runtime.InteropServices;
using Visionary.Server.Protocol;

namespace Visionary.Server.Collaboration;

/// <summary>
/// One connection's protocol state machine: join/leave, update handling, and
/// fragment reassembly. Reads are sequential per socket; room operations are
/// serialized by each room's gate.
/// </summary>
public sealed class CollaborationSession
{
    private const int MaxReassembledUpdateBytes = 64 * 1024 * 1024;
    private const int MaxFragmentCount = 65_536;
    private const int MaxConcurrentFragmentBatches = 64;
    private static readonly TimeSpan FragmentTimeout = TimeSpan.FromSeconds(10);

    private readonly ClientConnection _connection;
    private readonly DocumentRoomRegistry _documentRooms;
    private readonly EphemeralRoomRegistry _ephemeralRooms;
    private readonly ILogger<CollaborationSession> _logger;
    private readonly Dictionary<RoomKey, JoinedRoom> _joined = [];
    private readonly object _fragmentLock = new();
    private readonly Dictionary<FragmentKey, FragmentAssembly> _fragments = [];

    public CollaborationSession(
        ClientConnection connection,
        DocumentRoomRegistry documentRooms,
        EphemeralRoomRegistry ephemeralRooms,
        ILogger<CollaborationSession> logger
    )
    {
        _connection = connection;
        _documentRooms = documentRooms;
        _ephemeralRooms = ephemeralRooms;
        _logger = logger;
    }

    public async Task RunAsync(CancellationToken applicationStopping)
    {
        using var lifetime = CancellationTokenSource.CreateLinkedTokenSource(
            applicationStopping,
            _connection.ReadCancellationToken
        );

        try
        {
            while (true)
            {
                IncomingWebSocketMessage? incoming;
                try
                {
                    incoming = await _connection.ReceiveMessageAsync(lifetime.Token);
                }
                catch (ProtocolMessageTooLargeException)
                {
                    _connection.RequestClose(
                        (int)WebSocketCloseStatus.MessageTooBig,
                        "Message too big"
                    );
                    break;
                }

                if (incoming is null)
                {
                    break;
                }

                if (incoming.Value.MessageType == WebSocketMessageType.Text)
                {
                    if (!await HandleTextAsync(incoming.Value, lifetime.Token))
                    {
                        break;
                    }

                    continue;
                }

                ProtocolMessage message;
                try
                {
                    message = LoroProtocolCodec.Decode(incoming.Value.Payload.Span);
                }
                catch (ProtocolException exception)
                {
                    _logger.LogWarning(
                        exception,
                        "Protocol error on connection {ConnectionId}",
                        _connection.Id
                    );
                    _connection.RequestClose(
                        (int)WebSocketCloseStatus.ProtocolError,
                        "Protocol error"
                    );
                    break;
                }

                try
                {
                    await DispatchAsync(message, lifetime.Token);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch (DocumentRoomFaultedException exception)
                {
                    _logger.LogWarning(
                        exception,
                        "Closing connection {ConnectionId} after room failure",
                        _connection.Id
                    );
                    _connection.RequestClose(
                        (int)WebSocketCloseStatus.InternalServerError,
                        "Persistence failure"
                    );
                    break;
                }
                catch (Exception exception)
                {
                    _logger.LogError(
                        exception,
                        "Unhandled error on connection {ConnectionId}",
                        _connection.Id
                    );
                    _connection.RequestClose(
                        (int)WebSocketCloseStatus.InternalServerError,
                        "Internal error"
                    );
                    break;
                }
            }
        }
        finally
        {
            CancelAllFragments();
            await LeaveAllAsync();
        }
    }

    private async Task<bool> HandleTextAsync(
        IncomingWebSocketMessage incoming,
        CancellationToken cancellationToken
    )
    {
        if (incoming.Payload.Span.SequenceEqual("ping"u8))
        {
            try
            {
                await _connection.SendTextAsync("pong", cancellationToken);
                return true;
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                return false;
            }
        }

        if (incoming.Payload.Span.SequenceEqual("pong"u8))
        {
            return true;
        }

        _connection.RequestClose(
            (int)WebSocketCloseStatus.InvalidMessageType,
            "Text frames must be exactly ping or pong"
        );
        return false;
    }

    private Task DispatchAsync(ProtocolMessage message, CancellationToken cancellationToken) =>
        message switch
        {
            JoinRequestMessage joinRequest => HandleJoinAsync(joinRequest, cancellationToken),
            DocUpdateMessage docUpdate => HandleDocUpdateAsync(docUpdate, cancellationToken),
            DocUpdateFragmentHeaderMessage fragmentHeader => HandleFragmentHeaderAsync(
                fragmentHeader,
                cancellationToken
            ),
            DocUpdateFragmentMessage fragment => HandleFragmentAsync(fragment, cancellationToken),
            LeaveMessage leave => HandleLeaveAsync(leave, cancellationToken),
            AckMessage => Task.CompletedTask,
            RoomErrorMessage => Task.CompletedTask,
            JoinResponseOkMessage or JoinErrorMessage => throw new ProtocolException(
                "Received a server-to-client message from a client."
            ),
            _ => throw new ProtocolException($"Unsupported message type: {message.Type}."),
        };

    private async Task HandleJoinAsync(
        JoinRequestMessage message,
        CancellationToken cancellationToken
    )
    {
        if (message.Crdt is not (CrdtProtocolType.Loro or CrdtProtocolType.EphemeralStore))
        {
            await _connection.SendJoinErrorAsync(
                message.Crdt,
                message.RoomId,
                JoinErrorCode.Unknown,
                "Unsupported CRDT type",
                receiverVersion: null,
                cancellationToken
            );
            return;
        }

        var key = new RoomKey(message.Crdt, message.RoomId);
        if (_joined.TryGetValue(key, out var previous))
        {
            CancelFragmentsForRoom(key);
            await LeaveRoomAsync(previous, cancellationToken);
            _joined.Remove(key);
        }

        var participant = new RoomParticipant(_connection, message.Crdt, message.RoomId);
        ICollaborationRoom room;
        if (message.Crdt == CrdtProtocolType.Loro)
        {
            try
            {
                room = await _documentRooms.GetAsync(message.RoomId, cancellationToken);
            }
            catch (DocumentNotFoundException)
            {
                await _connection.SendJoinErrorAsync(
                    message.Crdt,
                    message.RoomId,
                    JoinErrorCode.Unknown,
                    "Document not found",
                    receiverVersion: null,
                    cancellationToken
                );
                return;
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception exception)
            {
                _logger.LogWarning(
                    exception,
                    "Failed to load document room {DocumentId}",
                    message.RoomId
                );
                await _connection.SendJoinErrorAsync(
                    message.Crdt,
                    message.RoomId,
                    JoinErrorCode.Unknown,
                    "Failed to load document",
                    receiverVersion: null,
                    cancellationToken
                );
                return;
            }
        }
        else
        {
            room = _ephemeralRooms.Get(message.RoomId);
        }

        try
        {
            await room.JoinAsync(participant, message.Version.ToArray(), cancellationToken);
        }
        catch (VersionUnknownException exception)
        {
            await _connection.SendJoinErrorAsync(
                message.Crdt,
                message.RoomId,
                JoinErrorCode.VersionUnknown,
                "Unknown version; retry with an empty version",
                exception.ServerVersion,
                cancellationToken
            );
            return;
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (DocumentRoomFaultedException)
        {
            throw;
        }
        catch (Exception exception)
        {
            _logger.LogWarning(
                exception,
                "Failed to join room {RoomId} ({Crdt})",
                message.RoomId,
                message.Crdt
            );
            await _connection.SendJoinErrorAsync(
                message.Crdt,
                message.RoomId,
                JoinErrorCode.Unknown,
                "Failed to join room",
                receiverVersion: null,
                cancellationToken
            );
            return;
        }

        _joined[key] = new JoinedRoom(room, participant);
    }

    private async Task HandleDocUpdateAsync(
        DocUpdateMessage message,
        CancellationToken cancellationToken
    )
    {
        var key = new RoomKey(message.Crdt, message.RoomId);
        if (!_joined.TryGetValue(key, out var joined))
        {
            await _connection.SendAckAsync(
                message.Crdt,
                message.RoomId,
                message.BatchId,
                UpdateStatusCode.PermissionDenied,
                cancellationToken
            );
            return;
        }

        await joined.Room.ApplyUpdateAsync(
            joined.Participant,
            message.Updates,
            message.BatchId,
            cancellationToken
        );
    }

    private async Task HandleFragmentHeaderAsync(
        DocUpdateFragmentHeaderMessage message,
        CancellationToken cancellationToken
    )
    {
        var roomKey = new RoomKey(message.Crdt, message.RoomId);
        if (!_joined.ContainsKey(roomKey))
        {
            await _connection.SendAckAsync(
                message.Crdt,
                message.RoomId,
                message.BatchId,
                UpdateStatusCode.PermissionDenied,
                cancellationToken
            );
            return;
        }

        if (
            message.TotalSizeBytes > MaxReassembledUpdateBytes
            || message.FragmentCount > MaxFragmentCount
        )
        {
            await _connection.SendAckAsync(
                message.Crdt,
                message.RoomId,
                message.BatchId,
                UpdateStatusCode.PayloadTooLarge,
                cancellationToken
            );
            return;
        }

        if (
            message.FragmentCount == 0
            || message.TotalSizeBytes == 0
            || message.FragmentCount > message.TotalSizeBytes
        )
        {
            await _connection.SendAckAsync(
                message.Crdt,
                message.RoomId,
                message.BatchId,
                UpdateStatusCode.InvalidUpdate,
                cancellationToken
            );
            return;
        }

        var fragmentKey = new FragmentKey(message.Crdt, message.RoomId, message.BatchId);
        FragmentAssembly? assembly = null;
        FragmentAssembly? replaced = null;
        var tooManyBatches = false;
        lock (_fragmentLock)
        {
            if (
                !_fragments.ContainsKey(fragmentKey)
                && _fragments.Count >= MaxConcurrentFragmentBatches
            )
            {
                tooManyBatches = true;
            }
            else
            {
                assembly = new FragmentAssembly(message);
                _fragments.Remove(fragmentKey, out replaced);
                _fragments[fragmentKey] = assembly;
            }
        }

        if (tooManyBatches)
        {
            await _connection.SendAckAsync(
                message.Crdt,
                message.RoomId,
                message.BatchId,
                UpdateStatusCode.RateLimited,
                cancellationToken
            );
            return;
        }

        replaced?.Dispose();
        _ = SendFragmentTimeoutAsync(fragmentKey, assembly!);
    }

    private async Task HandleFragmentAsync(
        DocUpdateFragmentMessage message,
        CancellationToken cancellationToken
    )
    {
        var roomKey = new RoomKey(message.Crdt, message.RoomId);
        if (!_joined.ContainsKey(roomKey))
        {
            await _connection.SendAckAsync(
                message.Crdt,
                message.RoomId,
                message.BatchId,
                UpdateStatusCode.PermissionDenied,
                cancellationToken
            );
            return;
        }

        var fragmentKey = new FragmentKey(message.Crdt, message.RoomId, message.BatchId);
        FragmentAssembly? completed = null;
        DocUpdateFragmentHeaderMessage? header = null;
        byte[]?[]? parts = null;
        var unknownBatch = false;
        var protocolError = false;

        lock (_fragmentLock)
        {
            if (!_fragments.TryGetValue(fragmentKey, out var assembly))
            {
                unknownBatch = true;
            }
            else if (
                message.Index >= assembly.Header.FragmentCount
                || assembly.Parts[message.Index] is not null
            )
            {
                _fragments.Remove(fragmentKey);
                completed = assembly;
                protocolError = true;
            }
            else
            {
                var owned = OwnedBytes(message.Fragment);
                assembly.Parts[message.Index] = owned;
                assembly.ReceivedCount++;
                assembly.ReceivedBytes += owned.Length;
                if (assembly.ReceivedBytes > assembly.Header.TotalSizeBytes)
                {
                    _fragments.Remove(fragmentKey);
                    completed = assembly;
                    protocolError = true;
                }
                else if (assembly.ReceivedCount == assembly.Header.FragmentCount)
                {
                    _fragments.Remove(fragmentKey);
                    completed = assembly;
                    header = assembly.Header;
                    parts = assembly.Parts;
                }
            }
        }

        if (unknownBatch)
        {
            await _connection.SendAckAsync(
                message.Crdt,
                message.RoomId,
                message.BatchId,
                UpdateStatusCode.FragmentTimeout,
                cancellationToken
            );
            return;
        }

        if (protocolError)
        {
            completed?.Dispose();
            throw new ProtocolException("Invalid fragment batch.");
        }

        if (header is null || parts is null)
        {
            return;
        }

        var receivedBytes = completed?.ReceivedBytes ?? -1;
        completed?.Dispose();

        if (parts.Any(part => part is null) || receivedBytes != (int)header.TotalSizeBytes)
        {
            await _connection.SendAckAsync(
                message.Crdt,
                message.RoomId,
                message.BatchId,
                UpdateStatusCode.InvalidUpdate,
                cancellationToken
            );
            return;
        }

        var totalSize = (int)header.TotalSizeBytes;
        byte[] update;
        if (parts.Length == 1)
        {
            update = parts[0]!;
        }
        else
        {
            update = new byte[totalSize];
            var offset = 0;
            foreach (var part in parts)
            {
                part!.CopyTo(update, offset);
                offset += part.Length;
            }
        }

        if (!_joined.TryGetValue(roomKey, out var joined))
        {
            await _connection.SendAckAsync(
                message.Crdt,
                message.RoomId,
                message.BatchId,
                UpdateStatusCode.PermissionDenied,
                cancellationToken
            );
            return;
        }

        await joined.Room.ApplyUpdateAsync(
            joined.Participant,
            [update],
            header.BatchId,
            cancellationToken
        );
    }

    private async Task HandleLeaveAsync(LeaveMessage message, CancellationToken cancellationToken)
    {
        var key = new RoomKey(message.Crdt, message.RoomId);
        if (!_joined.TryGetValue(key, out var joined))
        {
            return;
        }

        CancelFragmentsForRoom(key);
        await LeaveRoomAsync(joined, cancellationToken);
        _joined.Remove(key);
    }

    private async Task LeaveRoomAsync(JoinedRoom joined, CancellationToken cancellationToken)
    {
        try
        {
            await joined.Room.LeaveAsync(joined.Participant, cancellationToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            _logger.LogDebug(exception, "Failed to leave room {RoomId}", joined.Participant.RoomId);
        }

        if (joined.Room is EphemeralRoom ephemeral)
        {
            await _ephemeralRooms.RetireIfEmptyAsync(ephemeral, cancellationToken);
        }
    }

    private async Task LeaveAllAsync()
    {
        var memberships = _joined.Values.ToArray();
        _joined.Clear();
        foreach (var joined in memberships)
        {
            try
            {
                await joined.Room.LeaveAsync(joined.Participant, CancellationToken.None);
            }
            catch (Exception exception)
            {
                _logger.LogDebug(
                    exception,
                    "Failed to leave room {RoomId} during connection cleanup",
                    joined.Participant.RoomId
                );
            }

            if (joined.Room is EphemeralRoom ephemeral)
            {
                try
                {
                    await _ephemeralRooms.RetireIfEmptyAsync(ephemeral, CancellationToken.None);
                }
                catch (Exception exception)
                {
                    _logger.LogDebug(
                        exception,
                        "Failed to retire ephemeral room {RoomId}",
                        ephemeral.RoomId
                    );
                }
            }
        }
    }

    private async Task SendFragmentTimeoutAsync(FragmentKey key, FragmentAssembly assembly)
    {
        try
        {
            await Task.Delay(FragmentTimeout, assembly.Timeout.Token);
        }
        catch (OperationCanceledException)
        {
            return;
        }

        lock (_fragmentLock)
        {
            if (
                !_fragments.TryGetValue(key, out var current) || !ReferenceEquals(current, assembly)
            )
            {
                return;
            }

            _fragments.Remove(key);
        }

        assembly.Dispose();
        try
        {
            await _connection.SendAckAsync(
                assembly.Header.Crdt,
                assembly.Header.RoomId,
                assembly.Header.BatchId,
                UpdateStatusCode.FragmentTimeout,
                _connection.ReadCancellationToken
            );
        }
        catch (Exception exception)
        {
            _logger.LogDebug(exception, "Failed to send fragment timeout Ack");
        }
    }

    private void CancelFragmentsForRoom(RoomKey roomKey)
    {
        List<FragmentAssembly> toDispose = [];
        lock (_fragmentLock)
        {
            foreach (var entry in _fragments.ToArray())
            {
                if (
                    entry.Key.Crdt == roomKey.Crdt
                    && string.Equals(entry.Key.RoomId, roomKey.RoomId, StringComparison.Ordinal)
                )
                {
                    _fragments.Remove(entry.Key);
                    toDispose.Add(entry.Value);
                }
            }
        }

        foreach (var assembly in toDispose)
        {
            assembly.Dispose();
        }
    }

    private void CancelAllFragments()
    {
        FragmentAssembly[] assemblies;
        lock (_fragmentLock)
        {
            assemblies = _fragments.Values.ToArray();
            _fragments.Clear();
        }

        foreach (var assembly in assemblies)
        {
            assembly.Dispose();
        }
    }

    private static byte[] OwnedBytes(ReadOnlyMemory<byte> memory)
    {
        if (
            MemoryMarshal.TryGetArray(memory, out var segment)
            && segment.Array is { } array
            && segment.Offset == 0
            && segment.Count == array.Length
        )
        {
            return array;
        }

        return memory.ToArray();
    }

    private readonly record struct RoomKey(CrdtProtocolType Crdt, string RoomId);

    private readonly record struct FragmentKey(
        CrdtProtocolType Crdt,
        string RoomId,
        ProtocolBatchId BatchId
    );

    private sealed record JoinedRoom(ICollaborationRoom Room, RoomParticipant Participant);

    private sealed class FragmentAssembly(DocUpdateFragmentHeaderMessage header) : IDisposable
    {
        private int _disposed;

        public DocUpdateFragmentHeaderMessage Header { get; } = header;

        public byte[]?[] Parts { get; } = new byte[]?[(int)header.FragmentCount];

        public int ReceivedCount { get; set; }

        public int ReceivedBytes { get; set; }

        public CancellationTokenSource Timeout { get; } = new();

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _disposed, 1) != 0)
            {
                return;
            }

            try
            {
                Timeout.Cancel();
            }
            catch (ObjectDisposedException) { }

            Timeout.Dispose();
        }
    }
}
