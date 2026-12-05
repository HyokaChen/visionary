using System.Buffers;
using System.Text;

namespace Visionary.Server.Protocol;

/// <summary>
/// Encoder/decoder for Loro sync protocol v1
/// (https://github.com/loro-dev/protocol/blob/main/protocol.md).
/// </summary>
public static class LoroProtocolCodec
{
    public const int MaxMessageSize = 256 * 1024;
    public const int MaxRoomIdLength = 128;

    private static ReadOnlySpan<byte> Magic(CrdtProtocolType type) =>
        type switch
        {
            CrdtProtocolType.Loro => "%LOR"u8,
            CrdtProtocolType.EphemeralStore => "%EPH"u8,
            CrdtProtocolType.EphemeralStorePersisted => "%EPS"u8,
            CrdtProtocolType.Yjs => "%YJS"u8,
            CrdtProtocolType.YjsAwareness => "%YAW"u8,
            CrdtProtocolType.Elo => "%ELO"u8,
            CrdtProtocolType.Flock => "%FLO"u8,
            _ => throw new ProtocolException($"Unknown CRDT type: {type}."),
        };

    public static byte[] Encode(ProtocolMessage message)
    {
        // Validate the room id without materializing its UTF-8 bytes; the
        // writer encodes straight into its buffer below.
        if (Encoding.UTF8.GetByteCount(message.RoomId) > MaxRoomIdLength)
        {
            throw new ProtocolException($"Room id exceeds {MaxRoomIdLength} bytes.");
        }

        var writer = new Writer();
        writer.WriteBytes(Magic(message.Crdt));
        writer.WriteVarString(message.RoomId);
        writer.WriteByte((byte)message.Type);

        switch (message)
        {
            case JoinRequestMessage joinRequest:
                writer.WriteVarBytes(joinRequest.Auth.Span);
                writer.WriteVarBytes(joinRequest.Version.Span);
                break;

            case JoinResponseOkMessage joinResponse:
                writer.WriteVarString(joinResponse.Permission);
                writer.WriteVarBytes(joinResponse.Version.Span);
                writer.WriteVarBytes(joinResponse.Extra.Span);
                break;

            case JoinErrorMessage joinError:
                writer.WriteByte((byte)joinError.Code);
                writer.WriteVarString(joinError.Message);
                if (
                    joinError.Code == JoinErrorCode.VersionUnknown
                    && joinError.ReceiverVersion is { } receiverVersion
                )
                {
                    writer.WriteVarBytes(receiverVersion.Span);
                }

                if (joinError.Code == JoinErrorCode.AppError && joinError.AppCode is { } appCode)
                {
                    writer.WriteVarString(appCode);
                }

                break;

            case DocUpdateMessage docUpdate:
                writer.WriteUleb128((uint)docUpdate.Updates.Count);
                foreach (var update in docUpdate.Updates)
                {
                    writer.WriteVarBytes(update);
                }

                WriteBatchId(writer, docUpdate.BatchId);
                break;

            case DocUpdateFragmentHeaderMessage fragmentHeader:
                WriteBatchId(writer, fragmentHeader.BatchId);
                writer.WriteUleb128(fragmentHeader.FragmentCount);
                writer.WriteUleb128(fragmentHeader.TotalSizeBytes);
                break;

            case DocUpdateFragmentMessage fragment:
                WriteBatchId(writer, fragment.BatchId);
                writer.WriteUleb128(fragment.Index);
                writer.WriteVarBytes(fragment.Fragment.Span);
                break;

            case RoomErrorMessage roomError:
                writer.WriteByte((byte)roomError.Code);
                writer.WriteVarString(roomError.Message);
                break;

            case LeaveMessage:
                break;

            case AckMessage ack:
                WriteBatchId(writer, ack.RefId);
                writer.WriteByte((byte)ack.Status);
                break;

            default:
                throw new ProtocolException($"Unsupported message type: {message.GetType().Name}.");
        }

        return writer.ToArray();
    }

    public static ProtocolMessage Decode(ReadOnlySpan<byte> data)
    {
        if (data.Length > MaxMessageSize)
        {
            throw new ProtocolMessageTooLargeException(
                $"Message size {data.Length} exceeds maximum {MaxMessageSize}."
            );
        }

        var reader = new Reader(data);
        var crdt = ReadCrdtType(ref reader);
        var roomIdBytes = reader.ReadVarBytesSpan();
        if (roomIdBytes.Length > MaxRoomIdLength)
        {
            throw new ProtocolException($"Room id exceeds {MaxRoomIdLength} bytes.");
        }

        // Decode straight from the slice: going through byte[] first would
        // allocate a throwaway array on every inbound message.
        var roomId = Encoding.UTF8.GetString(roomIdBytes);
        var type = (ProtocolMessageType)reader.ReadByte();
        if (!Enum.IsDefined(type))
        {
            throw new ProtocolException($"Invalid message type: {(byte)type}.");
        }
        switch (type)
        {
            case ProtocolMessageType.JoinRequest:
                return new JoinRequestMessage(
                    crdt,
                    roomId,
                    reader.ReadVarBytes(),
                    reader.ReadVarBytes()
                );

            case ProtocolMessageType.JoinResponseOk:
            {
                var permission = reader.ReadVarString();
                if (permission is not ("read" or "write"))
                {
                    throw new ProtocolException($"Invalid permission: {permission}.");
                }

                return new JoinResponseOkMessage(
                    crdt,
                    roomId,
                    permission,
                    reader.ReadVarBytes(),
                    reader.ReadVarBytes()
                );
            }

            case ProtocolMessageType.JoinError:
            {
                var code = (JoinErrorCode)reader.ReadByte();
                if (!Enum.IsDefined(code))
                {
                    code = JoinErrorCode.Unknown;
                }
                var errorMessage = reader.ReadVarString();
                ReadOnlyMemory<byte>? receiverVersion = null;
                string? appCode = null;
                if (code == JoinErrorCode.VersionUnknown && reader.Remaining > 0)
                {
                    receiverVersion = reader.ReadVarBytes();
                }

                if (code == JoinErrorCode.AppError && reader.Remaining > 0)
                {
                    appCode = reader.ReadVarString();
                }

                return new JoinErrorMessage(
                    crdt,
                    roomId,
                    code,
                    errorMessage,
                    receiverVersion,
                    appCode
                );
            }

            case ProtocolMessageType.DocUpdate:
            {
                var count = reader.ReadUleb128();
                if (count > (uint)reader.Remaining)
                {
                    throw new ProtocolException(
                        "Invalid DocUpdate: update count exceeds remaining bytes."
                    );
                }

                var updates = new byte[(int)count][];
                for (var index = 0; index < updates.Length; index++)
                {
                    updates[index] = reader.ReadVarBytes();
                }

                var batchId = ReadBatchId(ref reader);
                EnsureFullyConsumed(ref reader, "DocUpdate");
                return new DocUpdateMessage(crdt, roomId, updates, batchId);
            }

            case ProtocolMessageType.DocUpdateFragmentHeader:
            {
                var batchId = ReadBatchId(ref reader);
                var fragmentCount = reader.ReadUleb128();
                var totalSizeBytes = reader.ReadUleb128();
                EnsureFullyConsumed(ref reader, "DocUpdateFragmentHeader");
                return new DocUpdateFragmentHeaderMessage(
                    crdt,
                    roomId,
                    batchId,
                    fragmentCount,
                    totalSizeBytes
                );
            }

            case ProtocolMessageType.DocUpdateFragment:
            {
                var batchId = ReadBatchId(ref reader);
                var index = reader.ReadUleb128();
                var fragment = reader.ReadVarBytes();
                EnsureFullyConsumed(ref reader, "DocUpdateFragment");
                return new DocUpdateFragmentMessage(crdt, roomId, batchId, index, fragment);
            }

            case ProtocolMessageType.RoomError:
            {
                var code = (RoomErrorCode)reader.ReadByte();
                if (!Enum.IsDefined(code))
                {
                    code = RoomErrorCode.Unknown;
                }
                return new RoomErrorMessage(crdt, roomId, code, reader.ReadVarString());
            }

            case ProtocolMessageType.Leave:
                return new LeaveMessage(crdt, roomId);

            case ProtocolMessageType.Ack:
            {
                var refId = ReadBatchId(ref reader);
                var status = (UpdateStatusCode)reader.ReadByte();
                if (!Enum.IsDefined(status))
                {
                    status = UpdateStatusCode.Unknown;
                }
                EnsureFullyConsumed(ref reader, "Ack");
                return new AckMessage(crdt, roomId, refId, status);
            }

            default:
                throw new ProtocolException($"Unsupported message type: {type}.");
        }
    }

    /// <summary>
    /// Computes the encoded length of a DocUpdate without materializing it, so
    /// callers can decide between a normal message and fragments.
    /// </summary>
    public static long GetEncodedDocUpdateSize(string roomId, IReadOnlyList<byte[]> updates)
    {
        var roomIdLength = Encoding.UTF8.GetByteCount(roomId);
        if (roomIdLength > MaxRoomIdLength)
        {
            throw new ProtocolException($"Room id exceeds {MaxRoomIdLength} bytes.");
        }

        long size = 4 + Uleb128Size((uint)roomIdLength) + roomIdLength + 1;
        size += Uleb128Size((uint)updates.Count);
        foreach (var update in updates)
        {
            size += Uleb128Size((uint)update.Length) + update.Length;
        }

        return size + 8;
    }

    public static long GetEncodedDocUpdateSize(string roomId, ReadOnlySpan<byte> update)
    {
        var roomIdLength = Encoding.UTF8.GetByteCount(roomId);
        if (roomIdLength > MaxRoomIdLength)
        {
            throw new ProtocolException($"Room id exceeds {MaxRoomIdLength} bytes.");
        }

        return 4
            + Uleb128Size((uint)roomIdLength)
            + roomIdLength
            + 1
            + Uleb128Size(1)
            + Uleb128Size((uint)update.Length)
            + update.Length
            + 8;
    }

    public static int Uleb128Size(uint value)
    {
        var size = 1;
        while (value >= 0x80)
        {
            value >>= 7;
            size++;
        }

        return size;
    }

    private static void WriteBatchId(Writer writer, ProtocolBatchId batchId)
    {
        Span<byte> bytes = stackalloc byte[8];
        batchId.WriteBytes(bytes);
        writer.WriteBytes(bytes);
    }

    private static ProtocolBatchId ReadBatchId(ref Reader reader)
    {
        if (reader.Remaining < 8)
        {
            throw new ProtocolException("Invalid message: missing 8-byte batch id.");
        }

        Span<byte> bytes = stackalloc byte[8];
        reader.ReadBytes(8).CopyTo(bytes);
        return ProtocolBatchId.FromBytes(bytes);
    }

    private static CrdtProtocolType ReadCrdtType(ref Reader reader)
    {
        // Compare the wire magic directly: enumerating the enum per message
        // either allocates or depends on runtime caching we do not control.
        var magic = reader.ReadBytes(4);
        if (magic.SequenceEqual("%LOR"u8))
        {
            return CrdtProtocolType.Loro;
        }

        if (magic.SequenceEqual("%EPH"u8))
        {
            return CrdtProtocolType.EphemeralStore;
        }

        if (magic.SequenceEqual("%EPS"u8))
        {
            return CrdtProtocolType.EphemeralStorePersisted;
        }

        if (magic.SequenceEqual("%YJS"u8))
        {
            return CrdtProtocolType.Yjs;
        }

        if (magic.SequenceEqual("%YAW"u8))
        {
            return CrdtProtocolType.YjsAwareness;
        }

        if (magic.SequenceEqual("%ELO"u8))
        {
            return CrdtProtocolType.Elo;
        }

        if (magic.SequenceEqual("%FLO"u8))
        {
            return CrdtProtocolType.Flock;
        }

        throw new ProtocolException($"Invalid CRDT type: {Encoding.ASCII.GetString(magic)}.");
    }

    private static void EnsureFullyConsumed(ref Reader reader, string context)
    {
        if (reader.Remaining != 0)
        {
            throw new ProtocolException($"Invalid {context}: unexpected trailing bytes.");
        }
    }

    private sealed class Writer
    {
        private readonly ArrayBufferWriter<byte> _buffer = new(64);

        public void WriteByte(byte value)
        {
            EnsureCapacity(1);
            _buffer.GetSpan(1)[0] = value;
            _buffer.Advance(1);
        }

        public void WriteBytes(ReadOnlySpan<byte> bytes)
        {
            EnsureCapacity(bytes.Length);
            bytes.CopyTo(_buffer.GetSpan(bytes.Length));
            _buffer.Advance(bytes.Length);
        }

        public void WriteUleb128(uint value)
        {
            Span<byte> bytes = stackalloc byte[5];
            var index = 0;
            do
            {
                var current = (byte)(value & 0x7F);
                value >>= 7;
                if (value != 0)
                {
                    current |= 0x80;
                }

                bytes[index++] = current;
            } while (value != 0);

            WriteBytes(bytes[..index]);
        }

        public void WriteVarBytes(ReadOnlySpan<byte> bytes)
        {
            WriteUleb128((uint)bytes.Length);
            WriteBytes(bytes);
        }

        public void WriteVarString(string value)
        {
            // Encode straight into the buffer: Encoding.UTF8.GetBytes(string)
            // would allocate a throwaway array for every message.
            var byteCount = Encoding.UTF8.GetByteCount(value);
            WriteUleb128((uint)byteCount);
            EnsureCapacity(byteCount);
            var written = Encoding.UTF8.GetBytes(value, _buffer.GetSpan(byteCount));
            _buffer.Advance(written);
        }

        public byte[] ToArray() => _buffer.WrittenSpan.ToArray();

        private void EnsureCapacity(int additionalBytes)
        {
            if (additionalBytes > MaxMessageSize - _buffer.WrittenCount)
            {
                throw new ProtocolMessageTooLargeException(
                    $"Message exceeds maximum size of {MaxMessageSize} bytes."
                );
            }

            _buffer.GetSpan(additionalBytes);
        }
    }

    private ref struct Reader(ReadOnlySpan<byte> data)
    {
        private readonly ReadOnlySpan<byte> _data = data;
        private int _offset;

        public readonly int Remaining => _data.Length - _offset;

        public byte ReadByte()
        {
            if (_offset >= _data.Length)
            {
                throw new ProtocolException("Unexpected end of message.");
            }

            return _data[_offset++];
        }

        public ReadOnlySpan<byte> ReadBytes(int length)
        {
            if (length < 0 || _offset + length > _data.Length)
            {
                throw new ProtocolException("Unexpected end of message.");
            }

            var result = _data.Slice(_offset, length);
            _offset += length;
            return result;
        }

        public ReadOnlySpan<byte> ReadVarBytesSpan()
        {
            var length = ReadUleb128();
            if (length > int.MaxValue || length > (uint)Remaining)
            {
                throw new ProtocolException("Invalid varbytes length.");
            }

            return ReadBytes((int)length);
        }

        public byte[] ReadVarBytes() => ReadVarBytesSpan().ToArray();

        public string ReadVarString() => Encoding.UTF8.GetString(ReadVarBytesSpan());

        public uint ReadUleb128()
        {
            uint result = 0;
            for (var index = 0; index < 5; index++)
            {
                var current = ReadByte();
                if (index == 4 && (current & 0xF0) != 0)
                {
                    throw new ProtocolException("ULEB128 value exceeds 32 bits.");
                }

                result |= (uint)(current & 0x7F) << (7 * index);
                if ((current & 0x80) == 0)
                {
                    return result;
                }
            }

            throw new ProtocolException("Truncated ULEB128 value.");
        }
    }
}

/// <summary>
/// Splits a single update into protocol fragments when its DocUpdate encoding
/// would exceed the protocol's maximum message size.
/// </summary>
public static class DocUpdateFragmentation
{
    public const int FragmentPayloadBytes = 128 * 1024;

    /// <summary>
    /// Splits an update into protocol frames and encodes each one. Used for
    /// fan-out, where the same encoded bytes go to every recipient.
    /// </summary>
    public static byte[][] EncodeFrames(
        CrdtProtocolType crdt,
        string roomId,
        byte[] update,
        ProtocolBatchId batchId
    )
    {
        var messages = Split(crdt, roomId, update, batchId);
        var payloads = new byte[messages.Count][];
        for (var index = 0; index < payloads.Length; index += 1)
        {
            payloads[index] = LoroProtocolCodec.Encode(messages[index]);
        }

        return payloads;
    }

    public static IReadOnlyList<ProtocolMessage> Split(
        CrdtProtocolType crdt,
        string roomId,
        byte[] update,
        ProtocolBatchId batchId
    )
    {
        if (
            LoroProtocolCodec.GetEncodedDocUpdateSize(roomId, update.AsSpan())
            <= LoroProtocolCodec.MaxMessageSize
        )
        {
            return [new DocUpdateMessage(crdt, roomId, [update], batchId)];
        }

        var fragmentCount = (update.Length + FragmentPayloadBytes - 1) / FragmentPayloadBytes;
        var messages = new List<ProtocolMessage>(fragmentCount + 1)
        {
            new DocUpdateFragmentHeaderMessage(
                crdt,
                roomId,
                batchId,
                (uint)fragmentCount,
                (uint)update.Length
            ),
        };

        for (var index = 0; index < fragmentCount; index++)
        {
            var start = index * FragmentPayloadBytes;
            var length = Math.Min(FragmentPayloadBytes, update.Length - start);
            messages.Add(
                new DocUpdateFragmentMessage(
                    crdt,
                    roomId,
                    batchId,
                    (uint)index,
                    update.AsMemory(start, length)
                )
            );
        }

        return messages;
    }
}
