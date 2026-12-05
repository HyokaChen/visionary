using LoroCs;
using LoroCs.Extensions;
using Visionary.Server.Persistence;
using Visionary.Server.Protocol;

namespace Visionary.Server.Collaboration;

/// <summary>
/// The single in-process authority for one Loro document. All native document
/// access, SQLite persistence, and broadcast enqueueing for the room is
/// serialized by <see cref="_gate"/>.
/// </summary>
public sealed class DocumentRoom : ICollaborationRoom, IAsyncDisposable
{
    public const int CheckpointBatchThreshold = 100;

    private readonly LoroDoc _doc = new();
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Dictionary<Guid, RoomParticipant> _participants = [];
    private readonly DocumentStore _store;
    private readonly TimeProvider _timeProvider;
    private readonly ILogger<DocumentRoom> _logger;
    private string _title;
    private bool _dirty;
    private int _acceptedSinceCheckpoint;
    private volatile bool _faulted;
    private bool _disposed;

    private DocumentRoom(
        string documentId,
        string title,
        DocumentStore store,
        TimeProvider timeProvider,
        ILogger<DocumentRoom> logger
    )
    {
        DocumentId = documentId;
        _title = title;
        _store = store;
        _timeProvider = timeProvider;
        _logger = logger;
    }

    public string DocumentId { get; }

    public string RoomId => DocumentId;

    public event Action<DocumentRoom>? Faulted;

    public static async Task<DocumentRoom> LoadAsync(
        string documentId,
        DocumentStore store,
        TimeProvider timeProvider,
        ILogger<DocumentRoom> logger,
        CancellationToken cancellationToken
    )
    {
        var state = await store.LoadRoomStateAsync(documentId, cancellationToken);
        if (state is null)
        {
            throw new DocumentNotFoundException(documentId);
        }

        var room = new DocumentRoom(documentId, state.Title, store, timeProvider, logger);
        try
        {
            room.ImportState(state);
            return room;
        }
        catch
        {
            room._doc.Dispose();
            room._gate.Dispose();
            throw;
        }
    }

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

            byte[] serverVersion;
            using (var stateVersion = _doc.StateVv())
            {
                serverVersion = stateVersion.Encode();
            }

            byte[]? payload;
            if (version.Length == 0)
            {
                payload = _doc.ExportSnapshot();
            }
            else
            {
                try
                {
                    using var clientVersion = VersionVector.Decode(version);
                    payload = _doc.ExportUpdates(clientVersion);
                }
                catch (Exception exception)
                {
                    throw new VersionUnknownException(serverVersion, exception);
                }
            }

            await participant.SendAsync(
                new JoinResponseOkMessage(
                    CrdtProtocolType.Loro,
                    DocumentId,
                    "write",
                    serverVersion,
                    ReadOnlyMemory<byte>.Empty
                ),
                cancellationToken
            );

            if (payload is { Length: > 0 })
            {
                await participant.SendDocUpdateAsync(
                    payload,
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
                _doc.ImportBatch(updates.ToArray());
            }
            catch (Exception exception)
            {
                _logger.LogWarning(
                    exception,
                    "Rejected invalid Loro update for document {DocumentId}",
                    DocumentId
                );
                if (updates.Count > 1)
                {
                    // A failed multi-update import may have applied an earlier
                    // update already; discard the room rather than persist a
                    // partially applied in-memory state.
                    Fault(exception);
                    throw new DocumentRoomFaultedException(
                        $"Failed to import a multi-update batch for document '{DocumentId}'.",
                        exception
                    );
                }

                await TrySendAckAsync(
                    sender,
                    batchId,
                    UpdateStatusCode.InvalidUpdate,
                    cancellationToken
                );
                return;
            }

            try
            {
                var now = ServerClock.FormatUtc(_timeProvider.GetUtcNow());
                var title = ReadTitle();
                await _store.AppendUpdatesAsync(
                    DocumentId,
                    updates,
                    title,
                    now,
                    now,
                    CancellationToken.None
                );
                _title = title;
                _dirty = true;
                _acceptedSinceCheckpoint++;
            }
            catch (Exception exception)
            {
                Fault(exception);
                throw new DocumentRoomFaultedException(
                    $"Failed to persist an update for document '{DocumentId}'.",
                    exception
                );
            }

            if (
                !await TrySendAckAsync(sender, batchId, UpdateStatusCode.Ok, CancellationToken.None)
            )
            {
                _participants.Remove(sender.Id);
            }

            await BroadcastAsync(sender, updates, CancellationToken.None);

            if (_acceptedSinceCheckpoint >= CheckpointBatchThreshold)
            {
                try
                {
                    await CheckpointLockedAsync();
                }
                catch (Exception exception)
                {
                    Fault(exception);
                    throw new DocumentRoomFaultedException(
                        $"Failed to checkpoint document '{DocumentId}'.",
                        exception
                    );
                }
            }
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

    /// <summary>
    /// Checkpoints when the room has uncheckpointed updates. Called by the
    /// periodic background service and on shutdown.
    /// </summary>
    public async Task CheckpointAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            ThrowIfUnavailable();
            if (!_dirty)
            {
                return;
            }

            try
            {
                await CheckpointLockedAsync();
            }
            catch (Exception exception)
            {
                Fault(exception);
                throw new DocumentRoomFaultedException(
                    $"Failed to checkpoint document '{DocumentId}'.",
                    exception
                );
            }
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
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            _participants.Clear();
            _doc.Dispose();
        }
        finally
        {
            _gate.Release();
        }
    }

    private void ImportState(DocumentRoomState state)
    {
        if (state.Snapshot is null || state.Snapshot.Length == 0)
        {
            throw new InvalidOperationException($"Document '{DocumentId}' has no snapshot.");
        }

        _doc.Import(state.Snapshot);
        if (state.Pending is { Length: > 0 })
        {
            _doc.Import(state.Pending);
        }

        foreach (var update in state.Updates)
        {
            _doc.Import(update);
        }
    }

    private string ReadTitle()
    {
        using var titleText = _doc.TryGetText("title".ToLoroContainerIdLike());
        return titleText?.ToString() ?? _title;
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
                "Failed to send Ack to connection {ConnectionId} in document {DocumentId}",
                participant.Connection.Id,
                DocumentId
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
        if (recipients.Length == 0)
        {
            return;
        }

        foreach (var update in updates)
        {
            var broadcastBatchId = ProtocolBatchId.Random();
            // Every recipient in a room receives byte-identical frames, so
            // encode once per update instead of re-encoding inside each
            // connection's send (that repeated the whole payload copy N times).
            // The cache is kept per CRDT namespace because the magic prefix
            // differs; a room normally holds a single namespace.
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
                        DocumentId,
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
                        "Removing connection {ConnectionId} from document {DocumentId} after send failure",
                        recipient.Connection.Id,
                        DocumentId
                    );
                    _participants.Remove(recipient.Id);
                }
            }
        }
    }

    private async Task CheckpointLockedAsync()
    {
        var snapshot = _doc.ExportSnapshot();
        if (snapshot is null || snapshot.Length == 0)
        {
            throw new InvalidOperationException(
                $"ExportSnapshot returned no data for document '{DocumentId}'."
            );
        }

        var pending = _doc.ExportPendingUpdates();
        await _store.CheckpointAsync(DocumentId, snapshot, pending, CancellationToken.None);
        _dirty = false;
        _acceptedSinceCheckpoint = 0;
    }

    private void Fault(Exception exception)
    {
        if (_faulted)
        {
            return;
        }

        _faulted = true;
        var participants = _participants.Values.ToArray();
        _participants.Clear();
        foreach (var participant in participants)
        {
            try
            {
                participant.Connection.RequestClose(
                    (int)System.Net.WebSockets.WebSocketCloseStatus.InternalServerError,
                    "Persistence failure"
                );
            }
            catch (ObjectDisposedException) { }
        }

        _logger.LogError(exception, "Document room {DocumentId} was faulted", DocumentId);
        Faulted?.Invoke(this);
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
        if (_faulted)
        {
            throw new DocumentRoomFaultedException($"Document room '{DocumentId}' is faulted.");
        }
    }
}
