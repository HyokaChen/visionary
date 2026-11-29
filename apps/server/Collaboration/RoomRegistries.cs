using System.Collections.Concurrent;
using Visionary.Server.Persistence;

namespace Visionary.Server.Collaboration;

/// <summary>
/// Exactly one <see cref="DocumentRoom"/> per document id. Lazy initialization
/// is single-flight; failed loads are evicted so the next join can retry.
/// </summary>
public sealed class DocumentRoomRegistry(
    DocumentStore store,
    TimeProvider timeProvider,
    ILoggerFactory loggerFactory
) : IAsyncDisposable
{
    private readonly ConcurrentDictionary<string, Lazy<Task<DocumentRoom>>> _rooms = new(
        StringComparer.Ordinal
    );
    private readonly ILogger<DocumentRoomRegistry> _logger =
        loggerFactory.CreateLogger<DocumentRoomRegistry>();
    private int _disposed;

    public async Task<DocumentRoom> GetAsync(string documentId, CancellationToken cancellationToken)
    {
        ObjectDisposedException.ThrowIf(Volatile.Read(ref _disposed) != 0, this);

        var lazy = _rooms.GetOrAdd(documentId, id => new Lazy<Task<DocumentRoom>>(
            () => LoadAsync(id),
            LazyThreadSafetyMode.ExecutionAndPublication
        ));

        try
        {
            return await lazy.Value.WaitAsync(cancellationToken);
        }
        catch (OperationCanceledException)
        {
            RemoveIfFaulted(documentId, lazy);
            throw;
        }
        catch
        {
            RemoveIfFaulted(documentId, lazy);
            throw;
        }
    }

    public async Task CheckpointAllAsync(CancellationToken cancellationToken)
    {
        foreach (var entry in _rooms.ToArray())
        {
            if (!entry.Value.IsValueCreated)
            {
                continue;
            }

            DocumentRoom room;
            try
            {
                room = await entry.Value.Value.WaitAsync(cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception exception)
            {
                _logger.LogWarning(
                    exception,
                    "Failed to load room {DocumentId} during checkpoint sweep",
                    entry.Key
                );
                _rooms.TryRemove(
                    new KeyValuePair<string, Lazy<Task<DocumentRoom>>>(entry.Key, entry.Value)
                );
                continue;
            }

            try
            {
                await room.CheckpointAsync(cancellationToken);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception exception)
            {
                _logger.LogWarning(
                    exception,
                    "Checkpoint failed for document {DocumentId}",
                    entry.Key
                );
            }
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
        {
            return;
        }

        foreach (var entry in _rooms.ToArray())
        {
            _rooms.TryRemove(
                new KeyValuePair<string, Lazy<Task<DocumentRoom>>>(entry.Key, entry.Value)
            );
            if (!entry.Value.IsValueCreated)
            {
                continue;
            }

            try
            {
                var room = await entry.Value.Value;
                await room.DisposeAsync();
            }
            catch (Exception exception)
            {
                _logger.LogWarning(exception, "Failed to dispose room {DocumentId}", entry.Key);
            }
        }
    }

    private async Task<DocumentRoom> LoadAsync(string documentId)
    {
        var room = await DocumentRoom.LoadAsync(
            documentId,
            store,
            timeProvider,
            loggerFactory.CreateLogger<DocumentRoom>(),
            CancellationToken.None
        );
        room.Faulted += OnRoomFaulted;
        return room;
    }

    private void OnRoomFaulted(DocumentRoom room)
    {
        _rooms.TryRemove(room.DocumentId, out _);
        _ = DisposeFaultedRoomAsync(room);
    }

    private void RemoveIfFaulted(string documentId, Lazy<Task<DocumentRoom>> lazy)
    {
        if (lazy.IsValueCreated && lazy.Value.IsFaulted)
        {
            _rooms.TryRemove(new KeyValuePair<string, Lazy<Task<DocumentRoom>>>(documentId, lazy));
        }
    }

    private async Task DisposeFaultedRoomAsync(DocumentRoom room)
    {
        try
        {
            await room.DisposeAsync();
        }
        catch (Exception exception)
        {
            _logger.LogWarning(
                exception,
                "Failed to dispose faulted room {DocumentId}",
                room.DocumentId
            );
        }
    }
}

/// <summary>One ephemeral presence room per room id, created on demand.</summary>
public sealed class EphemeralRoomRegistry(ILoggerFactory loggerFactory) : IAsyncDisposable
{
    private readonly ConcurrentDictionary<string, EphemeralRoom> _rooms = new(
        StringComparer.Ordinal
    );

    public EphemeralRoom Get(string roomId)
    {
        while (true)
        {
            var room = _rooms.GetOrAdd(roomId, id => new EphemeralRoom(
                id,
                loggerFactory.CreateLogger<EphemeralRoom>()
            ));
            if (!room.IsDisposed)
            {
                return room;
            }

            _rooms.TryRemove(new KeyValuePair<string, EphemeralRoom>(roomId, room));
        }
    }

    public async Task RetireIfEmptyAsync(EphemeralRoom room, CancellationToken cancellationToken)
    {
        if (!await room.TryRetireAsync(cancellationToken))
        {
            return;
        }

        _rooms.TryRemove(new KeyValuePair<string, EphemeralRoom>(room.RoomId, room));
        await room.DisposeAsync();
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var entry in _rooms.ToArray())
        {
            _rooms.TryRemove(new KeyValuePair<string, EphemeralRoom>(entry.Key, entry.Value));
            await entry.Value.DisposeAsync();
        }
    }
}
