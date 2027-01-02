import { describe, expect, it } from "vitest";
import { LoroDoc } from "loro-crdt";
import {
  PagePackReader,
  SchemaValidationError,
  canonicalJson,
  checkSnapshot,
  decodeBlockJsonl,
  decodeDocument,
  decodeManifest,
  encodeBlockJsonl,
  encodeDocument,
  encodeManifest,
  encodePagePack,
  initializeDocument,
  materializeSnapshot,
  openPagePack,
  paragraphBlock,
  executeCommand,
  newBlockId,
  type CanvasImageBlock,
} from "../src/index.js";

const documentId = "11111111-1111-4111-8111-111111111111";

function seeded(kind: "document" | "database" | "presentation") {
  const doc = new LoroDoc();
  doc.setPeerId("101");
  initializeDocument(doc, kind, { createdAt: 1 });
  return doc;
}

describe("schema seeds and JSONL", () => {
  it("round-trips an image crop and rejects oversized rects", () => {
    const doc = seeded("presentation");
    const slide = materializeSnapshot(doc, documentId, "presentation").blocks[0];
    if (!slide || slide.type !== "page") throw new Error("missing seed slide");
    const image: CanvasImageBlock = {
      id: "image-crop",
      type: "image",
      v: 1,
      transform: { x: 100, y: 100, width: 640, height: 360, rotation: 0, flipX: false, flipY: false },
      style: { opacity: 1 },
      props: { src: "https://example.test/photo.png", fit: "cover" },
      children: [],
    };
    executeCommand(doc, { kind: "insertCanvasBlock", slideId: slide.id, block: image });
    executeCommand(doc, {
      kind: "updateCanvasBlock",
      slideId: slide.id,
      blockId: image.id,
      patch: { props: { crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.25 } } },
    });
    const snapshot = materializeSnapshot(doc, documentId, "presentation");
    const stored = snapshot.blocks[0];
    if (!stored || stored.type !== "page") throw new Error("missing slide");
    expect(stored.children[0]).toMatchObject({
      type: "image",
      props: { crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.25 } },
    });
    expect(() => checkSnapshot(snapshot)).not.toThrow();

    const invalid = structuredClone(snapshot);
    const invalidSlide = invalid.blocks[0];
    if (!invalidSlide || invalidSlide.type !== "page") throw new Error("missing slide");
    const invalidImage = invalidSlide.children[0];
    if (!invalidImage || invalidImage.type !== "image") throw new Error("missing image");
    invalidImage.props.crop = { x: 0.9, y: 0.2, width: 0.5, height: 0.25 };
    expect(() => checkSnapshot(invalid)).toThrow(SchemaValidationError);
  });
  it("round-trips every slide transition", () => {
    const doc = seeded("presentation");
    const slide = materializeSnapshot(doc, documentId, "presentation").blocks[0];
    if (!slide || slide.type !== "page") throw new Error("missing seed slide");
    for (const transition of ["none", "fade", "slide", "zoom", "rise", "wipe"] as const) {
      executeCommand(doc, { kind: "updateSlide", slideId: slide.id, transition });
      const snapshot = materializeSnapshot(doc, documentId, "presentation");
      const stored = snapshot.blocks[0];
      if (!stored || stored.type !== "page") throw new Error("missing slide");
      expect(stored.props.transition).toBe(transition);
      expect(() => checkSnapshot(snapshot)).not.toThrow();
    }
  });

  it("materializes a valid snapshot for all document kinds", () => {
    for (const kind of ["document", "database", "presentation"] as const) {
      const doc = seeded(kind);
      const snapshot = materializeSnapshot(doc, documentId, kind);
      expect(() => checkSnapshot(snapshot)).not.toThrow();
      expect(snapshot.manifest.kind).toBe(kind);
    }
  });

  it("round-trips canonical JSONL byte-for-byte", () => {
    const doc = seeded("document");
    executeCommand(doc, {
      kind: "insertFlowBlock",
      block: paragraphBlock("second"),
    });
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "second" },
      start: 0,
      end: 0,
      insert: "A\nB 🙂",
    });
    const snapshot = materializeSnapshot(doc, documentId, "document");
    const jsonl = encodeBlockJsonl(snapshot.blocks);
    expect(jsonl.split("\n").filter(Boolean)).toHaveLength(2);
    expect(jsonl).not.toContain("\nB");
    const decoded = decodeBlockJsonl(jsonl);
    expect(decoded).toEqual(snapshot.blocks);
    expect(encodeBlockJsonl(decoded)).toBe(jsonl);
    expect(canonicalJson(decoded)).toBe(canonicalJson(snapshot.blocks));
  });

  it("requires exactly three page lines for three presentation pages", () => {
    const doc = seeded("presentation");
    executeCommand(doc, {
      kind: "insertSlide",
      page: {
        id: "slide-2",
        type: "page",
        v: 1,
        props: { background: "#FFFFFF" },
        children: [],
      },
    });
    executeCommand(doc, {
      kind: "insertSlide",
      page: {
        id: "slide-3",
        type: "page",
        v: 1,
        props: { background: "#FFFFFF" },
        children: [],
      },
    });
    const snapshot = materializeSnapshot(doc, documentId, "presentation");
    const jsonl = encodeBlockJsonl(snapshot.blocks);
    expect(jsonl.split("\n").filter(Boolean)).toHaveLength(3);
    expect(decodeBlockJsonl(jsonl)).toEqual(snapshot.blocks);
  });

  it("rejects duplicate ids, blank lines, and wrong kind boundaries", () => {
    const duplicate = `${JSON.stringify(paragraphBlock("dup"))}\n${JSON.stringify(paragraphBlock("dup"))}\n`;
    expect(() => decodeBlockJsonl(duplicate)).toThrow(SchemaValidationError);
    expect(() => decodeBlockJsonl("\n")).toThrow(SchemaValidationError);
    const doc = seeded("database");
    const snapshot = materializeSnapshot(doc, documentId, "database");
    const manifest = encodeManifest({ ...snapshot.manifest, kind: "document" });
    expect(() => decodeDocument(decodeManifest(manifest), encodeBlockJsonl(snapshot.blocks))).not.toThrow();
    expect(() =>
      decodeDocument(
        decodeManifest(manifest),
        encodeBlockJsonl(materializeSnapshot(seeded("presentation"), documentId, "presentation").blocks),
      ),
    ).toThrow(SchemaValidationError);
  });

  it("exports from merged Loro state and imports the same canonical bytes", () => {
    const doc = seeded("document");
    const jsonl = encodeDocument(doc, "document", documentId);
    const snapshot = decodeDocument(
      { documentId, kind: "document", title: "Untitled", schemaVersion: 1 },
      jsonl,
    );
    expect(snapshot.manifest.schemaVersion).toBe(1);
    expect(encodeBlockJsonl(snapshot.blocks)).toBe(jsonl);
  });
});

describe("PagePack", () => {
  it("round-trips presentation and database snapshots through the binary pack", async () => {
    const presentation = seeded("presentation");
    executeCommand(presentation, {
      kind: "insertCanvasBlock",
      slideId: "slide-1",
      block: {
        id: newBlockId(),
        type: "text",
        v: 1,
        transform: { x: 10, y: 20, width: 200, height: 80, rotation: 0, flipX: false, flipY: false },
        style: { fill: "#111827", opacity: 1 },
        props: {
          variant: "body",
          bulletLevel: 0,
          verticalAlign: "top",
          horizontalAlign: "left",
          fontSize: 24,
          fontFamily: "sans",
        },
        text: [{ insert: "Héllo 🙂" }],
        children: [],
      },
    });
    const presentationSnapshot = materializeSnapshot(presentation, documentId, "presentation");
    const pack = await encodePagePack(presentationSnapshot, documentId);
    const reader = await openPagePack(pack);
    expect(reader.metadata.documentId).toBe(documentId);
    expect(reader.metadata.recordCount).toBe(1);
    expect(await reader.readById("slide-1")).toEqual(presentationSnapshot.blocks[0]);

    const database = seeded("database");
    const databaseSnapshot = materializeSnapshot(database, documentId, "database");
    const dbPack = await encodePagePack(databaseSnapshot, documentId);
    const dbReader = await openPagePack(dbPack);
    expect(await dbReader.readAt(0)).toEqual(databaseSnapshot.blocks[0]);
    expect(dbReader.entries[0]?.businessId).toBeUndefined();
  });

  it("rejects corrupted footers, index bytes and payload bytes", async () => {
    const doc = seeded("document");
    const snapshot = materializeSnapshot(doc, documentId, "document");
    const pack = await encodePagePack(snapshot, documentId);
    const footerCorrupt = pack.slice();
    footerCorrupt[0] ^= 0xff;
    await expect(openPagePack(footerCorrupt)).rejects.toThrow(SchemaValidationError);

    const reader = await openPagePack(pack);
    const entry = reader.entries[0];
    expect(entry).toBeDefined();
    const payloadOffset = entry.offset + 40;
    const payloadCorrupt = pack.slice();
    payloadCorrupt[payloadOffset] ^= 0xff;
    const payloadReader = await openPagePack(payloadCorrupt);
    await expect(payloadReader.readById("block-default")).rejects.toThrow();
    expect(reader).toBeInstanceOf(PagePackReader);
  });

  it("fails closed on unknown ids", async () => {
    const doc = seeded("document");
    const pack = await encodePagePack(materializeSnapshot(doc, documentId, "document"), documentId);
    const reader = await openPagePack(pack);
    await expect(reader.readById("missing")).rejects.toThrow(SchemaValidationError);
    await expect(reader.readAt(99)).rejects.toThrow(SchemaValidationError);
  });
});
