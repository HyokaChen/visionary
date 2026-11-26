import { describe, expect, it } from "vitest";
import { LoroDoc } from "loro-crdt";
import {
  CrdtType,
  MessageType,
  UpdateStatusCode,
  bytesToHex,
  decode,
  encode,
  type Ack,
  type DocUpdate,
  type DocUpdateFragment,
  type DocUpdateFragmentHeader,
  type JoinRequest,
  type JoinResponseOk,
} from "loro-protocol";

const roomId = "document-room";

describe("Loro sync protocol fixtures", () => {
  it("round-trips join and response messages", () => {
    const version = new Uint8Array([1, 2, 3, 4]);
    const join: JoinRequest = {
      type: MessageType.JoinRequest,
      crdt: CrdtType.Loro,
      roomId,
      auth: new TextEncoder().encode("write"),
      version,
    };
    expect(decode(encode(join))).toEqual(join);

    const response: JoinResponseOk = {
      type: MessageType.JoinResponseOk,
      crdt: CrdtType.Loro,
      roomId,
      permission: "write",
      version,
      extra: new Uint8Array(),
    };
    expect(decode(encode(response))).toEqual(response);
  });

  it("round-trips updates, fragments and acknowledgements", () => {
    const updates = [new Uint8Array([1, 2]), new Uint8Array([3])];
    const batchId = bytesToHex(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
    const update: DocUpdate = {
      type: MessageType.DocUpdate,
      crdt: CrdtType.Loro,
      roomId,
      updates,
      batchId,
    };
    expect(decode(encode(update))).toEqual(update);

    const header: DocUpdateFragmentHeader = {
      type: MessageType.DocUpdateFragmentHeader,
      crdt: CrdtType.Loro,
      roomId,
      batchId,
      fragmentCount: 3,
      totalSizeBytes: 10,
    };
    expect(decode(encode(header))).toEqual(header);

    const fragment: DocUpdateFragment = {
      type: MessageType.DocUpdateFragment,
      crdt: CrdtType.Loro,
      roomId,
      batchId,
      index: 2,
      fragment: new Uint8Array([9, 8]),
    };
    expect(decode(encode(fragment))).toEqual(fragment);

    const ack: Ack = {
      type: MessageType.Ack,
      crdt: CrdtType.Loro,
      roomId,
      refId: batchId,
      status: UpdateStatusCode.Ok,
    };
    expect(decode(encode(ack))).toEqual(ack);
  });

  it("rejects truncated packets and oversized messages", () => {
    const ack = encode({
      type: MessageType.Ack,
      crdt: CrdtType.Loro,
      roomId,
      refId: bytesToHex(new Uint8Array(8)),
      status: UpdateStatusCode.Ok,
    });
    expect(() => decode(ack.subarray(0, 6))).toThrow();
    expect(() =>
      encode({
        type: MessageType.DocUpdate,
        crdt: CrdtType.Loro,
        roomId,
        updates: [new Uint8Array(262_145)],
        batchId: bytesToHex(new Uint8Array(8)),
      }),
    ).toThrow(/maximum/);
  });

  it("keeps a Loro document with text, tree and movable list importable", () => {
    const source = new LoroDoc();
    source.setPeerId("901");
    source.configTextStyle({ bold: { expand: "after" } });
    const text = source.getText("text");
    text.insert(0, "Hello");
    text.mark({ start: 0, end: 5 }, "bold", true);
    const tree = source.getTree("tree");
    tree.enableFractionalIndex(0.001);
    const root = tree.createNode();
    root.data.set("name", "root");
    root.createNode();
    const list = source.getMovableList("list");
    list.insert(0, "a");
    list.insert(1, "b");
    list.move(0, 1);
    source.commit();
    const snapshot = source.export({ mode: "snapshot" });
    const target = LoroDoc.fromSnapshot(snapshot);
    expect(target.toJSON()).toEqual(source.toJSON());
  });
});
