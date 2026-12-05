using LoroCs;
using Visionary.Server.Protocol;

namespace Visionary.Server.Collaboration;

/// <summary>
/// In-memory presence/cursor room backed by a Loro ephemeral store. Nothing is
/// persisted; the room is released when its last participant leaves.
/// </summary>
public sealed class EphemeralRoom : ICollaborationRoom, IAsyncDisposable
{
    private const long StoreTimeoutMilliseconds = 30_000;

    private readonly EphemeralStore _store = new(StoreTimeoutMilliseconds);
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Dictionary<Guid, RoomParticipant> _participants = [];
    private readonly ILogger<EphemeralRoom> _logger;
    private volatile bool _disposed;
    private bool _storeDisposed;

    public EphemeralRoom(string roomId, ILogger<EphemeralRoom> logger)
    {
        RoomId = roomId;
        _logger = logger;
    }

    public string RoomId { get; }

    public bool IsDisposed => _disposed;

    public async Task JoinAsync(
        RoomParticipant participant,
        byte[] version,
        CancellationToken cancellationToken
    )
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            ThrowIfUnavailable();
            RemoveParticipantsForConnection(participant.Connection.Id);

            await participant.SendAsync(
                new JoinResponseOkMessage(
                    CrdtProtocolType.EphemeralStore,
                    RoomId,
                    "write",
                    ReadOnlyMemory<byte>.Empty,
                    ReadOnlyMemory<byte>.Empty
                ),
                cancellationToken
            );

            _store.RemoveOutdated();
            var state = _store.EncodeAll();
            if (state is { Length: > 0 })
            {
                await participant.SendDocUpdateAsync(
                    state,
                    ProtocolBatchId.Random(),
                    cancellationToken
                );
            }

            _participants[participant.Id] = participant;
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task ApplyUpdateAsync(
        RoomParticipant sender,
        IReadOnlyList<byte[]> updates,
        ProtocolBatchId batchId,
        CancellationToken cancellationToken
    )
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            ThrowIfUnavailable();
            if (
                !_participants.TryGetValue(sender.Id, out var member)
                || !ReferenceEquals(member, sender)
            )
            {
                await TrySendAckAsync(
                    sender,
                    batchId,
                    UpdateStatusCode.PermissionDenied,
                    cancellationToken
                );
                return;
            }

            if (updates.Count == 0)
            {
                await TrySendAckAsync(sender, batchId, UpdateStatusCode.Ok, cancellationToken);
                return;
            }

            try
            {
                foreach (var update in updates)
                {
                    _store.Apply(update);
                }
            }
            catch (Exception exception)
            {
                _logger.LogWarning(
                    exception,
                    "Rejected invalid ephemeral update for room {RoomId}",
                    RoomId
                );
                await TrySendAckAsync(
                    sender,
                    batchId,
                    UpdateStatusCode.InvalidUpdate,
                    cancellationToken
                );
                return;
            }

            if (
                !await TrySendAckAsync(sender, batchId, UpdateStatusCode.Ok, CancellationToken.None)
            )
            {
                _participants.Remove(sender.Id);
            }

            await BroadcastAsync(sender, updates, CancellationToken.None);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task LeaveAsync(RoomParticipant participant, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            _participants.Remove(participant.Id);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<bool> TryRetireAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            if (_disposed || _participants.Count > 0)
            {
                return false;
            }

            _disposed = true;
            DisposeStore();
            return true;
        }
        finally
        {
            _gate.Release();
        }
    }

    public async ValueTask DisposeAsync()
    {
        await _gate.WaitAsync();
        try
        {
            if (!_disposed)
            {
                _disposed = true;
                DisposeStore();
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    private void DisposeStore()
    {
        if (_storeDisposed)
        {
            return;
        }

        _storeDisposed = true;
        _store.Dispose();
    }

    private async Task<bool> TrySendAckAsync(
        RoomParticipant participant,
        ProtocolBatchId batchId,
        UpdateStatusCode status,
        CancellationToken cancellationToken
    )
    {
        try
        {
            await participant.SendAckAsync(batchId, status, cancellationToken);
            return true;
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            _logger.LogDebug(
                exception,
                "Failed to send ephemeral Ack to connection {ConnectionId}",
                participant.Connection.Id
            );
            return false;
        }
    }

    private async Task BroadcastAsync(
        RoomParticipant sender,
        IReadOnlyList<byte[]> updates,
        CancellationToken cancellationToken
    )
    {
        var recipients = _participants
            .Values.Where(participant => participant.Id != sender.Id)
            .ToArray();

        foreach (var update in updates)
        {
            var broadcastBatchId = ProtocolBatchId.Random();
            // Ephemeral rooms carry presence frames; encode once per update and
            // share the bytes with every recipient, keyed by CRDT namespace.
            CrdtProtocolType? encodedCrdt = null;
            byte[][] payloads = [];
            foreach (var recipient in recipients)
            {
                if (!_participants.ContainsKey(recipient.Id))
                {
                    continue;
                }

                if (encodedCrdt != recipient.Crdt)
                {
                    payloads = DocUpdateFragmentation.EncodeFrames(
                        recipient.Crdt,
                        RoomId,
                        update,
                        broadcastBatchId
                    );
                    encodedCrdt = recipient.Crdt;
                }

                try
                {
                    foreach (var payload in payloads)
                    {
                        await recipient.SendEncodedAsync(payload, cancellationToken);
                    }
                }
                catch (Exception exception)
                {
                    _logger.LogDebug(
                        exception,
                        "Removing connection {ConnectionId} from ephemeral room {RoomId}",
                        recipient.Connection.Id,
                        RoomId
                    );
                    _participants.Remove(recipient.Id);
                }
            }
        }
    }

    private void RemoveParticipantsForConnection(Guid connectionId)
    {
        var stale = _participants
            .Values.Where(participant => participant.Connection.Id == connectionId)
            .Select(participant => participant.Id)
            .ToArray();
        foreach (var participantId in stale)
        {
            _participants.Remove(participantId);
        }
    }

    private void ThrowIfUnavailable()
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
    }
}
