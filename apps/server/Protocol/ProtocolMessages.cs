using System.Buffers.Binary;
using System.Globalization;
using System.Security.Cryptography;

namespace Visionary.Server.Protocol;

/// <summary>CRDT namespaces defined by the Loro sync protocol v1.</summary>
public enum CrdtProtocolType
{
    Loro,
    EphemeralStore,
    EphemeralStorePersisted,
    Yjs,
    YjsAwareness,
    Elo,
    Flock,
}

public enum ProtocolMessageType : byte
{
    JoinRequest = 0,
    JoinResponseOk = 1,
    JoinError = 2,
    DocUpdate = 3,
    DocUpdateFragmentHeader = 4,
    DocUpdateFragment = 5,
    RoomError = 6,
    Leave = 7,
    Ack = 8,
}

public enum JoinErrorCode : byte
{
    Unknown = 0,
    VersionUnknown = 1,
    AuthFailed = 2,
    AppError = 127,
}

public enum RoomErrorCode : byte
{
    RejoinSuggested = 1,
    Evicted = 2,
    Unknown = 127,
}

public enum UpdateStatusCode : byte
{
    Ok = 0,
    Unknown = 1,
    PermissionDenied = 3,
    InvalidUpdate = 4,
    PayloadTooLarge = 5,
    RateLimited = 6,
    FragmentTimeout = 7,
    AppError = 127,
}

/// <summary>
/// Opaque eight-byte batch identifier. The protocol treats it as raw bytes; this
/// value preserves the exact byte sequence while giving it value semantics.
/// </summary>
public readonly record struct ProtocolBatchId(ulong Value)
{
    public static ProtocolBatchId FromBytes(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length != 8)
        {
            throw new ProtocolException("Batch id must be exactly 8 bytes.");
        }

        return new(BinaryPrimitives.ReadUInt64BigEndian(bytes));
    }

    public static ProtocolBatchId Random()
    {
        Span<byte> bytes = stackalloc byte[8];
        RandomNumberGenerator.Fill(bytes);
        return FromBytes(bytes);
    }

    public void WriteBytes(Span<byte> destination)
    {
        if (destination.Length < 8)
        {
            throw new ArgumentException(
                "Destination must have at least 8 bytes.",
                nameof(destination)
            );
        }

        BinaryPrimitives.WriteUInt64BigEndian(destination, Value);
    }

    public override string ToString() => Value.ToString("x16", CultureInfo.InvariantCulture);
}

public abstract record ProtocolMessage(CrdtProtocolType Crdt, string RoomId)
{
    public abstract ProtocolMessageType Type { get; }
}

public sealed record JoinRequestMessage(
    CrdtProtocolType Crdt,
    string RoomId,
    ReadOnlyMemory<byte> Auth,
    ReadOnlyMemory<byte> Version
) : ProtocolMessage(Crdt, RoomId)
{
    public override ProtocolMessageType Type => ProtocolMessageType.JoinRequest;
}

public sealed record JoinResponseOkMessage(
    CrdtProtocolType Crdt,
    string RoomId,
    string Permission,
    ReadOnlyMemory<byte> Version,
    ReadOnlyMemory<byte> Extra
) : ProtocolMessage(Crdt, RoomId)
{
    public override ProtocolMessageType Type => ProtocolMessageType.JoinResponseOk;
}

public sealed record JoinErrorMessage(
    CrdtProtocolType Crdt,
    string RoomId,
    JoinErrorCode Code,
    string Message,
    ReadOnlyMemory<byte>? ReceiverVersion = null,
    string? AppCode = null
) : ProtocolMessage(Crdt, RoomId)
{
    public override ProtocolMessageType Type => ProtocolMessageType.JoinError;
}

public sealed record DocUpdateMessage(
    CrdtProtocolType Crdt,
    string RoomId,
    IReadOnlyList<byte[]> Updates,
    ProtocolBatchId BatchId
) : ProtocolMessage(Crdt, RoomId)
{
    public override ProtocolMessageType Type => ProtocolMessageType.DocUpdate;
}

public sealed record DocUpdateFragmentHeaderMessage(
    CrdtProtocolType Crdt,
    string RoomId,
    ProtocolBatchId BatchId,
    uint FragmentCount,
    uint TotalSizeBytes
) : ProtocolMessage(Crdt, RoomId)
{
    public override ProtocolMessageType Type => ProtocolMessageType.DocUpdateFragmentHeader;
}

public sealed record DocUpdateFragmentMessage(
    CrdtProtocolType Crdt,
    string RoomId,
    ProtocolBatchId BatchId,
    uint Index,
    ReadOnlyMemory<byte> Fragment
) : ProtocolMessage(Crdt, RoomId)
{
    public override ProtocolMessageType Type => ProtocolMessageType.DocUpdateFragment;
}

public sealed record RoomErrorMessage(
    CrdtProtocolType Crdt,
    string RoomId,
    RoomErrorCode Code,
    string Message
) : ProtocolMessage(Crdt, RoomId)
{
    public override ProtocolMessageType Type => ProtocolMessageType.RoomError;
}

public sealed record LeaveMessage(CrdtProtocolType Crdt, string RoomId)
    : ProtocolMessage(Crdt, RoomId)
{
    public override ProtocolMessageType Type => ProtocolMessageType.Leave;
}

public sealed record AckMessage(
    CrdtProtocolType Crdt,
    string RoomId,
    ProtocolBatchId RefId,
    UpdateStatusCode Status
) : ProtocolMessage(Crdt, RoomId)
{
    public override ProtocolMessageType Type => ProtocolMessageType.Ack;
}

public class ProtocolException : Exception
{
    public ProtocolException(string message)
        : base(message) { }

    public ProtocolException(string message, Exception innerException)
        : base(message, innerException) { }
}

public sealed class ProtocolMessageTooLargeException : ProtocolException
{
    public ProtocolMessageTooLargeException(string message)
        : base(message) { }
}
