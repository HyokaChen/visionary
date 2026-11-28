import { describe, expect, it } from "vitest";
import type { DocumentSnapshot, Page } from "../src/index.js";
import { defaultDatabaseBlock } from "../src/index.js";
import {
  SchemaValidationError,
  encodePagePack,
  openPagePack,
} from "../src/index.js";

const documentId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function page(id: string, text: string): Page {
  return {
    id,
    type: "page",
    v: 1,
    props: { background: "#fdfefb" },
    children: [
      {
        id: `${id}-text`,
        type: "text",
        v: 1,
        transform: { x: 120, y: 120, width: 480, height: 160, rotation: 0, flipX: false, flipY: false },
        style: { fill: "#0a1d08", opacity: 1 },
        props: {
          variant: "body",
          bulletLevel: 0,
          verticalAlign: "top",
          horizontalAlign: "left",
          fontSize: 24,
          fontFamily: "sans",
        },
        text: [{ insert: text }],
        children: [],
      },
    ],
  };
}

const snapshot: DocumentSnapshot = {
  manifest: { documentId, kind: "presentation", title: "Pack test", schemaVersion: 1 },
  blocks: [page("slide-1", "First page"), page("slide-2", "Second page"), page("slide-3", "Third page")],
};

describe("PagePack", () => {
  it("round-trips pages and reads by stable business id and ordinal", async () => {
    const pack = await encodePagePack(snapshot, documentId);
    const reader = await openPagePack(pack);
    expect(reader.metadata).toMatchObject({ documentId, recordCount: 3 });
    expect(await reader.readById("slide-2")).toEqual(snapshot.blocks[1]);
    expect(await reader.readAt(0)).toEqual(snapshot.blocks[0]);
    expect(reader.entries.map((entry) => entry.ordinal)).toEqual([0, 1, 2]);
  });

  it("uses FlowBlock records for embedded databases in a document", async () => {
    const embedded: DocumentSnapshot = {
      manifest: { documentId, kind: "document", title: "Embedded", schemaVersion: 1 },
      blocks: [defaultDatabaseBlock("embedded-db")],
    };
    const reader = await openPagePack(await encodePagePack(embedded, documentId));
    expect(reader.entries[0].recordType).toBe(1);
    expect((await reader.readAt(0)).type).toBe("database");
  });

  it("uses gzip for large payloads and preserves the decoded value", async () => {
    const largeText = "x".repeat(2_000);
    const large: DocumentSnapshot = {
      ...snapshot,
      blocks: [page("slide-large", largeText)],
    };
    const pack = await encodePagePack(large, documentId);
    const reader = await openPagePack(pack);
    expect(reader.entries[0].codec).toBe(1);
    expect(await reader.readAt(0)).toEqual(large.blocks[0]);
  });

  it("rejects a corrupted footer, index, or record", async () => {
    const pack = await encodePagePack(snapshot, documentId);
    const reader = await openPagePack(pack);
    const first = reader.entries[0];

    const footerCorrupt = pack.slice();
    footerCorrupt[footerCorrupt.length - 56] ^= 0xff;
    await expect(openPagePack(footerCorrupt)).rejects.toThrow(SchemaValidationError);

    const indexCorrupt = pack.slice();
    indexCorrupt[indexCorrupt.length - 65] ^= 0xff;
    await expect(openPagePack(indexCorrupt)).rejects.toThrow(SchemaValidationError);

    const recordCorrupt = pack.slice();
    recordCorrupt[first.offset + 40] ^= 0xff;
    const recordReader = await openPagePack(recordCorrupt);
    await expect(recordReader.readAt(0)).rejects.toThrow(SchemaValidationError);
  });

  it("rejects an unknown page id and out-of-range ordinal", async () => {
    const reader = await openPagePack(await encodePagePack(snapshot, documentId));
    await expect(reader.readById("missing-page")).rejects.toThrow(SchemaValidationError);
    await expect(reader.readAt(3)).rejects.toThrow(SchemaValidationError);
  });

  it("does not mutate the source bytes while reading", async () => {
    const pack = await encodePagePack(snapshot, documentId);
    const before = pack.slice();
    const reader = await openPagePack(pack);
    await reader.readById("slide-1");
    expect(pack).toEqual(before);
  });
});
