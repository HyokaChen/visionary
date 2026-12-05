using Visionary.Server.Protocol;

namespace Visionary.Server.Collaboration;

/// <summary>A connection's membership in one collaboration room.</summary>
public sealed class RoomParticipant
{
    public RoomParticipant(ClientConnection connection, CrdtProtocolType crdt, string roomId)
    {
        Connection = connection;
        Crdt = crdt;
        RoomId = roomId;
    }

    public Guid Id { get; } = Guid.NewGuid();

    public ClientConnection Connection { get; }

    public CrdtProtocolType Crdt { get; }

    public string RoomId { get; }

    public ValueTask SendAsync(ProtocolMessage message, CancellationToken cancellationToken) =>
        Connection.SendAsync(message, cancellationToken);

    public ValueTask SendDocUpdateAsync(
        byte[] update,
        ProtocolBatchId batchId,
        CancellationToken cancellationToken
    ) => Connection.SendDocUpdateAsync(Crdt, RoomId, update, batchId, cancellationToken);

    public ValueTask SendEncodedAsync(byte[] payload, CancellationToken cancellationToken) =>
        Connection.SendEncodedAsync(payload, cancellationToken);

    public ValueTask SendAckAsync(
        ProtocolBatchId refId,
        UpdateStatusCode status,
        CancellationToken cancellationToken
    ) => Connection.SendAckAsync(Crdt, RoomId, refId, status, cancellationToken);
}

public interface ICollaborationRoom
{
    string RoomId { get; }

    Task JoinAsync(
        RoomParticipant participant,
        byte[] version,
        CancellationToken cancellationToken
    );

    Task ApplyUpdateAsync(
        RoomParticipant sender,
        IReadOnlyList<byte[]> updates,
        ProtocolBatchId batchId,
        CancellationToken cancellationToken
    );

    Task LeaveAsync(RoomParticipant participant, CancellationToken cancellationToken);
}

public sealed class VersionUnknownException(byte[] serverVersion, Exception? innerException = null)
    : Exception("The client version vector is not known to the server.", innerException)
{
    public byte[] ServerVersion { get; } = serverVersion;
}

public sealed class DocumentRoomFaultedException(string message, Exception? innerException = null)
    : Exception(message, innerException) { }

public sealed class DocumentNotFoundException(string documentId)
    : Exception($"Document '{documentId}' was not found.")
{
    public string DocumentId { get; } = documentId;
}
