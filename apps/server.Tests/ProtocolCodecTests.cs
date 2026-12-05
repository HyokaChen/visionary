using Visionary.Server.Protocol;

namespace Visionary.Server.Tests;

public sealed class ProtocolCodecTests
{
    public static TheoryData<string, string> OfficialFixtures =>
        new()
        {
            { "join-request", "254c4f5204646f63310000020102" },
            { "join-response-ok", "254c4f5204646f6331010577726974650303040500" },
            { "join-error-version", "254c4f5204646f6331020107756e6b6e6f776e0109" },
            { "join-error-app", "254550480172027f04626f6f6d024531" },
            { "doc-update", "254c4f5204646f6331030202010201030102030405060708" },
            { "fragment-header", "254c4f5204646f633104010203040506070802e0a712" },
            { "fragment", "254c4f5204646f63310501020304050607080102aabb" },
            { "ack", "254c4f5204646f633108010203040506070800" },
            { "ack-timeout", "2545504804646f633108ffffffffffffffff07" },
            { "leave", "254c4f5204646f633107" },
            { "room-error", "254c4f5204646f633106020765766963746564" },
        };

    public static TheoryData<string, ProtocolMessageType> FixtureTypes =>
        new()
        {
            { "254c4f5204646f63310000020102", ProtocolMessageType.JoinRequest },
            { "254c4f5204646f6331010577726974650303040500", ProtocolMessageType.JoinResponseOk },
            { "254c4f5204646f6331020107756e6b6e6f776e0109", ProtocolMessageType.JoinError },
            { "254550480172027f04626f6f6d024531", ProtocolMessageType.JoinError },
            { "254c4f5204646f6331030202010201030102030405060708", ProtocolMessageType.DocUpdate },
            {
                "254c4f5204646f633104010203040506070802e0a712",
                ProtocolMessageType.DocUpdateFragmentHeader
            },
            {
                "254c4f5204646f63310501020304050607080102aabb",
                ProtocolMessageType.DocUpdateFragment
            },
            { "254c4f5204646f633108010203040506070800", ProtocolMessageType.Ack },
            { "2545504804646f633108ffffffffffffffff07", ProtocolMessageType.Ack },
            { "254c4f5204646f633107", ProtocolMessageType.Leave },
            { "254c4f5204646f633106020765766963746564", ProtocolMessageType.RoomError },
        };

    [Fact]
    public void DecodesJoinRequestFields()
    {
        var message = Assert.IsType<JoinRequestMessage>(Decode("254c4f5204646f63310000020102"));

        Assert.Equal(CrdtProtocolType.Loro, message.Crdt);
        Assert.Equal("doc1", message.RoomId);
        Assert.Empty(message.Auth.ToArray());
        Assert.Equal(new byte[] { 1, 2 }, message.Version.ToArray());
    }

    [Fact]
    public void DecodesJoinErrorVersionAndReceiverVersion()
    {
        var message = Assert.IsType<JoinErrorMessage>(
            Decode("254c4f5204646f6331020107756e6b6e6f776e0109")
        );

        Assert.Equal(JoinErrorCode.VersionUnknown, message.Code);
        Assert.Equal("unknown", message.Message);
        Assert.Equal(new byte[] { 9 }, message.ReceiverVersion!.Value.ToArray());
    }

    [Fact]
    public void DecodesDocUpdateFields()
    {
        var message = Assert.IsType<DocUpdateMessage>(
            Decode("254c4f5204646f6331030202010201030102030405060708")
        );

        Assert.Equal(2, message.Updates.Count);
        Assert.Equal(new byte[] { 1, 2 }, message.Updates[0]);
        Assert.Equal(new byte[] { 3 }, message.Updates[1]);
        Assert.Equal(0x0102030405060708UL, message.BatchId.Value);
    }

    [Theory]
    [MemberData(nameof(OfficialFixtures))]
    public void EncodesOfficialFixturesByteForByte(string name, string hex)
    {
        var message = Decode(hex);
        var encoded = LoroProtocolCodec.Encode(message);
        Assert.True(
            Convert.ToHexString(encoded).Equals(hex, StringComparison.OrdinalIgnoreCase),
            $"{name}: expected {hex}, got {Convert.ToHexString(encoded)}"
        );
    }

    [Theory]
    [MemberData(nameof(FixtureTypes))]
    public void DecodesFixtureMessageTypes(string hex, ProtocolMessageType expected)
    {
        var message = Decode(hex);
        Assert.Equal(expected, message.Type);
    }

    [Fact]
    public void RejectsInvalidMagic()
    {
        var bytes = Convert.FromHexString("2558585204646f633107");
        Assert.Throws<ProtocolException>(() => LoroProtocolCodec.Decode(bytes));
    }

    [Fact]
    public void RejectsTruncatedUleb128()
    {
        var bytes = Convert.FromHexString("254c4f5204646f63310380");
        Assert.Throws<ProtocolException>(() => LoroProtocolCodec.Decode(bytes));
    }

    [Fact]
    public void RejectsTrailingBytesOnDocUpdate()
    {
        var bytes = Convert.FromHexString("254c4f5204646f633103020201020103010203040506070800");
        Assert.Throws<ProtocolException>(() => LoroProtocolCodec.Decode(bytes));
    }

    [Fact]
    public void RejectsRoomIdsLongerThan128Bytes()
    {
        var roomId = new byte[129];
        Array.Fill(roomId, (byte)'a');

        var message = new List<byte>("%LOR"u8.ToArray());
        message.Add(0x81);
        message.Add(0x01);
        message.AddRange(roomId);
        message.Add((byte)ProtocolMessageType.Leave);

        Assert.Throws<ProtocolException>(() => LoroProtocolCodec.Decode(message.ToArray()));
        Assert.Throws<ProtocolException>(() =>
            LoroProtocolCodec.Encode(new LeaveMessage(CrdtProtocolType.Loro, new string('a', 129)))
        );
    }

    [Fact]
    public void RoundTripsNonAsciiRoomIdAndMessage()
    {
        // Guards the direct-to-buffer UTF-8 writer: a mismatch between
        // GetByteCount and GetBytes only shows up on multi-byte text.
        var roomId = "文档-协作-房间-αβγ";
        var message = new RoomErrorMessage(
            CrdtProtocolType.EphemeralStore,
            roomId,
            RoomErrorCode.Evicted,
            "房间错误：无法加入"
        );

        var decoded = Assert.IsType<RoomErrorMessage>(
            LoroProtocolCodec.Decode(LoroProtocolCodec.Encode(message))
        );

        Assert.Equal(roomId, decoded.RoomId);
        Assert.Equal(RoomErrorCode.Evicted, decoded.Code);
        Assert.Equal("房间错误：无法加入", decoded.Message);
    }

    [Fact]
    public void RoundTripsMaxUleb128()
    {
        var message = new DocUpdateFragmentHeaderMessage(
            CrdtProtocolType.Loro,
            "doc1",
            ProtocolBatchId.FromBytes([1, 2, 3, 4, 5, 6, 7, 8]),
            uint.MaxValue,
            uint.MaxValue
        );

        var decoded = Assert.IsType<DocUpdateFragmentHeaderMessage>(
            LoroProtocolCodec.Decode(LoroProtocolCodec.Encode(message))
        );

        Assert.Equal(uint.MaxValue, decoded.FragmentCount);
        Assert.Equal(uint.MaxValue, decoded.TotalSizeBytes);
    }

    [Fact]
    public void AcceptsEncodedMessageAtExactMaximumSize()
    {
        const int updateLength = LoroProtocolCodec.MaxMessageSize - 22;
        var update = new byte[updateLength];
        var batchId = ProtocolBatchId.FromBytes([1, 2, 3, 4, 5, 6, 7, 8]);
        var message = new DocUpdateMessage(CrdtProtocolType.Loro, "doc1", [update], batchId);

        Assert.Equal(
            LoroProtocolCodec.MaxMessageSize,
            LoroProtocolCodec.GetEncodedDocUpdateSize("doc1", update)
        );
        var encoded = LoroProtocolCodec.Encode(message);
        Assert.Equal(LoroProtocolCodec.MaxMessageSize, encoded.Length);

        var decoded = Assert.IsType<DocUpdateMessage>(LoroProtocolCodec.Decode(encoded));
        Assert.Equal(updateLength, decoded.Updates[0].Length);
    }

    [Fact]
    public void RejectsEncodedMessageOneByteOverMaximumSize()
    {
        const int updateLength = LoroProtocolCodec.MaxMessageSize - 21;
        var update = new byte[updateLength];
        var message = new DocUpdateMessage(
            CrdtProtocolType.Loro,
            "doc1",
            [update],
            ProtocolBatchId.FromBytes([1, 2, 3, 4, 5, 6, 7, 8])
        );

        Assert.Throws<ProtocolMessageTooLargeException>(() => LoroProtocolCodec.Encode(message));
        Assert.Throws<ProtocolMessageTooLargeException>(() =>
            LoroProtocolCodec.Decode(new byte[LoroProtocolCodec.MaxMessageSize + 1])
        );
    }

    [Fact]
    public void SplitsLargeUpdatesIntoProtocolFragments()
    {
        var update = new byte[300_000];
        for (var index = 0; index < update.Length; index++)
        {
            update[index] = (byte)(index % 251);
        }

        var batchId = ProtocolBatchId.FromBytes([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03, 0x04]);
        var messages = DocUpdateFragmentation.Split(CrdtProtocolType.Loro, "doc1", update, batchId);

        var header = Assert.IsType<DocUpdateFragmentHeaderMessage>(messages[0]);
        Assert.Equal(batchId, header.BatchId);
        Assert.Equal(3u, header.FragmentCount);
        Assert.Equal((uint)update.Length, header.TotalSizeBytes);

        var fragments = messages.Skip(1).Cast<DocUpdateFragmentMessage>().ToArray();
        Assert.Equal(3, fragments.Length);
        Assert.Equal(131_072, fragments[0].Fragment.Length);
        Assert.Equal(131_072, fragments[1].Fragment.Length);
        Assert.Equal(37_856, fragments[2].Fragment.Length);

        var reassembled = new byte[update.Length];
        var offset = 0;
        foreach (var fragment in fragments)
        {
            Assert.True(
                LoroProtocolCodec.Encode(fragment).Length <= LoroProtocolCodec.MaxMessageSize
            );
            fragment.Fragment.Span.CopyTo(reassembled.AsSpan(offset));
            offset += fragment.Fragment.Length;
        }

        Assert.Equal(update, reassembled);
    }

    [Fact]
    public void SmallUpdatesUseOneDocUpdateMessage()
    {
        var update = new byte[1024];
        var messages = DocUpdateFragmentation.Split(
            CrdtProtocolType.Loro,
            "doc1",
            update,
            ProtocolBatchId.Random()
        );

        var docUpdate = Assert.IsType<DocUpdateMessage>(Assert.Single(messages));
        Assert.Single(docUpdate.Updates);
    }

    [Fact]
    public void EncodesFanOutFramesOnceAndReusesThemByteForByte()
    {
        // BroadcastAsync encodes one frame set per update and hands the same
        // bytes to every recipient. That is only correct if encoding the same
        // message twice is byte-identical, and if the frames still decode to
        // the original update.
        var update = new byte[300_000];
        for (var index = 0; index < update.Length; index++)
        {
            update[index] = (byte)(index % 251);
        }

        var batchId = ProtocolBatchId.FromBytes([1, 2, 3, 4, 5, 6, 7, 8]);
        var first = DocUpdateFragmentation.EncodeFrames(
            CrdtProtocolType.Loro,
            "doc1",
            update,
            batchId
        );
        var second = DocUpdateFragmentation.EncodeFrames(
            CrdtProtocolType.Loro,
            "doc1",
            update,
            batchId
        );

        Assert.Equal(4, first.Length);
        for (var index = 0; index < first.Length; index += 1)
        {
            Assert.Equal(first[index], second[index]);
        }

        var header = Assert.IsType<DocUpdateFragmentHeaderMessage>(
            LoroProtocolCodec.Decode(first[0])
        );
        Assert.Equal(batchId, header.BatchId);
        Assert.Equal(3u, header.FragmentCount);

        var reassembled = new byte[update.Length];
        var offset = 0;
        for (var index = 1; index < first.Length; index += 1)
        {
            var fragment = Assert.IsType<DocUpdateFragmentMessage>(
                LoroProtocolCodec.Decode(first[index])
            );
            Assert.Equal(batchId, fragment.BatchId);
            fragment.Fragment.Span.CopyTo(reassembled.AsSpan(offset));
            offset += fragment.Fragment.Length;
        }

        Assert.Equal(update, reassembled);
    }

    private static ProtocolMessage Decode(string hex) =>
        LoroProtocolCodec.Decode(Convert.FromHexString(hex));
}
