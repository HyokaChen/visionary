import { describe, expect, it } from "vitest";
import { LoroDoc, UndoManager } from "loro-crdt";
import {
  BlockCommandError,
  defaultCanvasShapeBlock,
  defaultCanvasTextBlock,
  executeCommand,
  initializeDocument,
  materializeSnapshot,
  newBlockId,
  paragraphBlock,
  type FlowBlock,
} from "../src/index.js";

const documentId = "22222222-2222-4222-8222-222222222222";

function documentSeed() {
  const doc = new LoroDoc();
  doc.setPeerId("201");
  initializeDocument(doc, "document", { createdAt: 1 });
  return doc;
}

describe("flow commands", () => {
  it("inserts, marks, moves and deletes flow blocks with one commit per command", () => {
    const doc = documentSeed();
    const block = paragraphBlock("p2");
    executeCommand(doc, { kind: "insertFlowBlock", block });
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "p2" },
      start: 0,
      end: 0,
      insert: "Hello world",
    });
    executeCommand(doc, {
      kind: "markText",
      target: { kind: "flow", blockId: "p2" },
      start: 0,
      end: 5,
      marks: { bold: true, link: "https://example.com" },
    });
    executeCommand(doc, {
      kind: "insertFlowBlock",
      block: paragraphBlock("child"),
      parentId: "p2",
    });
    executeCommand(doc, {
      kind: "updateFlowBlock",
      blockId: "child",
      blockType: "todo",
      checked: true,
    });
    let snapshot = materializeSnapshot(doc, documentId, "document");
    const p2 = snapshot.blocks.find((item) => item.id === "p2");
    expect(p2).toMatchObject({ type: "paragraph", text: [{ insert: "Hello", attributes: { bold: true, link: "https://example.com" } }, { insert: " world" }] });
    expect(p2 && "children" in p2 ? p2.children[0] : undefined).toMatchObject({
      id: "child",
      type: "todo",
      props: { align: "left", checked: true },
    });

    executeCommand(doc, { kind: "moveFlowBlock", blockId: "child", parentId: null });
    executeCommand(doc, { kind: "deleteFlowBlock", blockId: "p2" });
    snapshot = materializeSnapshot(doc, documentId, "document");
    expect(snapshot.blocks.map((item) => item.id)).toEqual(["block-default", "child"]);
    executeCommand(doc, { kind: "deleteFlowBlock", blockId: "child" });
    executeCommand(doc, { kind: "deleteFlowBlock", blockId: "block-default" });
    snapshot = materializeSnapshot(doc, documentId, "document");
    expect(snapshot.blocks).toHaveLength(1);
    expect(snapshot.blocks[0].type).toBe("paragraph");
  });

  it("reuses unchanged blocks when materializing a dirty subtree", () => {
    const doc = documentSeed();
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("alpha") });
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("beta") });
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "alpha" },
      start: 0,
      end: 0,
      insert: "old",
    });
    const first = materializeSnapshot(doc, documentId, "document");
    const previous = new Map<string, FlowBlock>(
      first.blocks.map((block) => [block.id, block as FlowBlock]),
    );
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "alpha" },
      start: 0,
      end: 3,
      insert: "new",
    });
    const cached = materializeSnapshot(doc, documentId, "document", {
      previous,
      dirty: new Set(["alpha"]),
    });
    const alpha = cached.blocks.find((block) => block.id === "alpha");
    expect(alpha && "text" in alpha ? alpha.text : []).toEqual([{ insert: "new" }]);
    expect(cached.blocks.find((block) => block.id === "beta")).toBe(
      previous.get("beta"),
    );
  });

  it("moves a block after a later sibling without an out-of-range index", () => {
    const doc = documentSeed();
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("alpha") });
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("beta") });
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("gamma") });
    executeCommand(doc, { kind: "moveFlowBlock", blockId: "alpha", parentId: null, afterId: "gamma" });
    const snapshot = materializeSnapshot(doc, documentId, "document");
    expect(snapshot.blocks.map((block) => block.id)).toEqual([
      "block-default",
      "beta",
      "gamma",
      "alpha",
    ]);
  });

  it("moves multiple blocks in one ordered transaction and one undo step", () => {
    const doc = documentSeed();
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("alpha") });
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("beta") });
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("gamma") });
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("delta") });
    const undo = new UndoManager(doc, {});
    executeCommand(doc, {
      kind: "moveFlowBlocks",
      blockIds: ["alpha", "gamma"],
      parentId: null,
      afterId: "delta",
    });
    let snapshot = materializeSnapshot(doc, documentId, "document");
    expect(snapshot.blocks.map((block) => block.id)).toEqual([
      "block-default",
      "beta",
      "delta",
      "alpha",
      "gamma",
    ]);
    undo.undo();
    snapshot = materializeSnapshot(doc, documentId, "document");
    expect(snapshot.blocks.map((block) => block.id)).toEqual([
      "block-default",
      "alpha",
      "beta",
      "gamma",
      "delta",
    ]);
  });

  it("replaces a cross-block text range in one command and one undo step", () => {
    const doc = documentSeed();
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("second") });
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "block-default" },
      start: 0,
      end: 0,
      insert: "Hello world",
    });
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "second" },
      start: 0,
      end: 0,
      insert: "Brave new world",
    });
    const undo = new UndoManager(doc, {});
    executeCommand(doc, {
      kind: "replaceFlowRange",
      edits: [
        { blockId: "block-default", start: 5, end: 11, insert: "" },
        { blockId: "second", start: 0, end: 5, insert: "" },
        { blockId: "block-default", start: 5, end: 5, insert: " there" },
      ],
    });
    let snapshot = materializeSnapshot(doc, documentId, "document");
    let first = snapshot.blocks.find((block) => block.id === "block-default");
    let second = snapshot.blocks.find((block) => block.id === "second");
    if (!first || !("text" in first) || !second || !("text" in second)) {
      throw new Error("expected text blocks");
    }
    expect(first.text.map((op) => op.insert).join("")).toBe("Hello there");
    expect(second.text.map((op) => op.insert).join("")).toBe(" new world");

    undo.undo();
    snapshot = materializeSnapshot(doc, documentId, "document");
    first = snapshot.blocks.find((block) => block.id === "block-default");
    second = snapshot.blocks.find((block) => block.id === "second");
    if (!first || !("text" in first) || !second || !("text" in second)) {
      throw new Error("expected text blocks");
    }
    expect(first.text.map((op) => op.insert).join("")).toBe("Hello world");
    expect(second.text.map((op) => op.insert).join("")).toBe("Brave new world");
  });

  it("rejects an invalid cross-block range before applying any edit", () => {
    const doc = documentSeed();
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("second") });
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "block-default" },
      start: 0,
      end: 0,
      insert: "Hello",
    });
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "second" },
      start: 0,
      end: 0,
      insert: "World",
    });
    expect(() =>
      executeCommand(doc, {
        kind: "replaceFlowRange",
        edits: [
          { blockId: "block-default", start: 0, end: 2, insert: "" },
          { blockId: "second", start: 0, end: 99, insert: "" },
        ],
      }),
    ).toThrow(BlockCommandError);
    const snapshot = materializeSnapshot(doc, documentId, "document");
    const first = snapshot.blocks.find((block) => block.id === "block-default");
    const second = snapshot.blocks.find((block) => block.id === "second");
    if (!first || !("text" in first) || !second || !("text" in second)) {
      throw new Error("expected text blocks");
    }
    expect(first.text.map((op) => op.insert).join("")).toBe("Hello");
    expect(second.text.map((op) => op.insert).join("")).toBe("World");
  });

  it("applies cross-block formatting as one transaction and one undo step", () => {
    const doc = documentSeed();
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("second") });
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "block-default" },
      start: 0,
      end: 0,
      insert: "Hello",
    });
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "second" },
      start: 0,
      end: 0,
      insert: "World",
    });
    const undo = new UndoManager(doc, {});
    executeCommand(doc, {
      kind: "batch",
      commands: [
        {
          kind: "markText",
          target: { kind: "flow", blockId: "block-default" },
          start: 0,
          end: 5,
          marks: { bold: true },
        },
        {
          kind: "markText",
          target: { kind: "flow", blockId: "second" },
          start: 0,
          end: 5,
          marks: { italic: true },
        },
        {
          kind: "updateFlowBlock",
          blockId: "second",
          align: "center",
        },
      ],
    });
    let snapshot = materializeSnapshot(doc, documentId, "document");
    let first = snapshot.blocks.find((block) => block.id === "block-default");
    let second = snapshot.blocks.find((block) => block.id === "second");
    if (!first || !("text" in first) || !second || !("text" in second)) {
      throw new Error("expected text blocks");
    }
    expect(first.text[0].attributes?.bold).toBe(true);
    expect(second.text[0].attributes?.italic).toBe(true);
    expect(second.props.align).toBe("center");

    undo.undo();
    snapshot = materializeSnapshot(doc, documentId, "document");
    first = snapshot.blocks.find((block) => block.id === "block-default");
    second = snapshot.blocks.find((block) => block.id === "second");
    if (!first || !("text" in first) || !second || !("text" in second)) {
      throw new Error("expected text blocks");
    }
    expect(first.text[0].attributes?.bold).toBeUndefined();
    expect(second.text[0].attributes?.italic).toBeUndefined();
    expect(second.props.align).toBe("left");
  });

  it("batches duplicate and delete block structure with one undo step each", () => {
    const doc = documentSeed();
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("second") });
    const duplicateUndo = new UndoManager(doc, {});
    const duplicated = executeCommand(doc, {
      kind: "batch",
      commands: [
        { kind: "duplicateFlowBlock", blockId: "block-default" },
        { kind: "duplicateFlowBlock", blockId: "second" },
      ],
    });
    expect(duplicated.newBlockIds).toHaveLength(2);
    expect(materializeSnapshot(doc, documentId, "document").blocks).toHaveLength(4);
    duplicateUndo.undo();
    expect(materializeSnapshot(doc, documentId, "document").blocks).toHaveLength(2);

    const deleteUndo = new UndoManager(doc, {});
    executeCommand(doc, {
      kind: "batch",
      commands: [
        { kind: "deleteFlowBlock", blockId: "block-default" },
        { kind: "deleteFlowBlock", blockId: "second" },
      ],
    });
    expect(materializeSnapshot(doc, documentId, "document").blocks).toHaveLength(1);
    deleteUndo.undo();
    expect(materializeSnapshot(doc, documentId, "document").blocks).toHaveLength(2);
  });

  it("splits a text block and merges it back without losing marks", () => {
    const doc = documentSeed();
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "block-default" },
      start: 0,
      end: 0,
      insert: "Hello brave world",
    });
    executeCommand(doc, {
      kind: "markText",
      target: { kind: "flow", blockId: "block-default" },
      start: 6,
      end: 11,
      marks: { italic: true },
    });
    const split = executeCommand(doc, {
      kind: "splitFlowBlock",
      blockId: "block-default",
      offset: 6,
    });
    const nextId = split.newBlockIds?.[0];
    expect(nextId).toBeDefined();
    let snapshot = materializeSnapshot(doc, documentId, "document");
    expect(snapshot.blocks).toHaveLength(2);
    const first = snapshot.blocks[0];
    const second = snapshot.blocks[1];
    if (!("text" in first) || !("text" in second)) throw new Error("expected text blocks");
    expect(first.text.map((op) => op.insert).join("")).toBe("Hello ");
    expect(second.text.map((op) => op.insert).join("")).toBe("brave world");
    expect(second.text[0].attributes?.italic).toBe(true);

    const merged = executeCommand(doc, {
      kind: "mergeFlowBlock",
      blockId: nextId!,
    });
    expect(merged.selection?.kind).toBe("flow");
    snapshot = materializeSnapshot(doc, documentId, "document");
    expect(snapshot.blocks).toHaveLength(1);
    const joined = snapshot.blocks[0];
    if (!("text" in joined)) throw new Error("expected flow");
    expect(joined.text.map((op) => op.insert).join("")).toBe("Hello brave world");
    expect(joined.text.some((op) => op.attributes?.italic)).toBe(true);
  });

  it("rejects non-uniform or flipped group transforms", () => {
    const doc = new LoroDoc();
    initializeDocument(doc, "presentation", { peerId: "206", createdAt: 1 });
    const first = defaultCanvasShapeBlock();
    const second = defaultCanvasShapeBlock();
    executeCommand(doc, { kind: "insertCanvasBlock", slideId: "slide-1", block: first });
    executeCommand(doc, { kind: "insertCanvasBlock", slideId: "slide-1", block: second });
    const grouped = executeCommand(doc, {
      kind: "groupCanvasBlocks",
      slideId: "slide-1",
      blockIds: [first.id, second.id],
    });
    const groupId = grouped.newBlockIds![0];
    const group = materializeSnapshot(doc, documentId, "presentation").blocks[0];
    if (group.type !== "page") throw new Error("expected page");
    const groupBlock = group.children.find((child) => child.id === groupId);
    if (!groupBlock || groupBlock.type !== "group") throw new Error("expected group");
    expect(() =>
      executeCommand(doc, {
        kind: "updateCanvasBlock",
        slideId: "slide-1",
        blockId: groupId,
        patch: {
          transform: { ...groupBlock.transform, width: groupBlock.transform.width * 1.2 },
        },
      }),
    ).toThrow(BlockCommandError);
    expect(() =>
      executeCommand(doc, {
        kind: "updateCanvasBlock",
        slideId: "slide-1",
        blockId: groupId,
        patch: { transform: { ...groupBlock.transform, flipX: true } },
      }),
    ).toThrow(BlockCommandError);
  });

  it("rejects cycles and out-of-range text ranges", () => {
    const doc = documentSeed();
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("parent") });
    executeCommand(doc, { kind: "insertFlowBlock", block: paragraphBlock("child"), parentId: "parent" });
    expect(() =>
      executeCommand(doc, { kind: "moveFlowBlock", blockId: "parent", parentId: "child" }),
    ).toThrow(BlockCommandError);
    expect(() =>
      executeCommand(doc, {
        kind: "replaceText",
        target: { kind: "flow", blockId: "parent" },
        start: 0,
        end: 5,
        insert: "x",
      }),
    ).toThrow(BlockCommandError);
  });
});

describe("database commands", () => {
  it("adds fields, rows and views, deletes field references atomically", () => {
    const doc = new LoroDoc();
    doc.setPeerId("202");
    initializeDocument(doc, "database", { createdAt: 1 });
    const fieldId = newBlockId();
    executeCommand(doc, {
      kind: "insertField",
      databaseId: "main",
      field: { id: fieldId, name: "Score", type: "number", config: { precision: 2 } },
    });
    const rowId = newBlockId();
    executeCommand(doc, {
      kind: "insertRow",
      databaseId: "main",
      row: { id: rowId, createdAt: 2, cells: { name: "Alpha", status: "todo", [fieldId]: 42 } },
    });
    executeCommand(doc, {
      kind: "updateCell",
      databaseId: "main",
      rowId,
      fieldId: "name",
      value: "Alpha updated",
    });
    let snapshot = materializeSnapshot(doc, documentId, "database");
    const database = snapshot.blocks[0];
    expect(database.type).toBe("database");
    if (database.type !== "database") return;
    expect(database.props.rows[0].cells[fieldId]).toBe(42);
    expect(database.props.rows[0].cells.name).toBe("Alpha updated");
    expect(database.props.views[0].config.visibleFieldIds).toContain(fieldId);

    executeCommand(doc, { kind: "deleteField", databaseId: "main", fieldId });
    snapshot = materializeSnapshot(doc, documentId, "database");
    const after = snapshot.blocks[0];
    if (after.type !== "database") return;
    expect(after.props.views[0].config.visibleFieldIds).not.toContain(fieldId);
    expect(after.props.rows[0].cells[fieldId]).toBe(42);

    expect(() =>
      executeCommand(doc, { kind: "deleteView", databaseId: "main", viewId: "grid" }),
    ).toThrow(BlockCommandError);
  });

  it("inserts fields at the requested position", () => {
    const doc = new LoroDoc();
    doc.setPeerId("203");
    initializeDocument(doc, "database", { createdAt: 1 });
    const middleId = newBlockId();
    executeCommand(doc, {
      kind: "insertField",
      databaseId: "main",
      field: { id: middleId, name: "Middle", type: "text", config: {} },
      afterId: "name",
    });
    const firstId = newBlockId();
    executeCommand(doc, {
      kind: "insertField",
      databaseId: "main",
      field: { id: firstId, name: "First", type: "text", config: {} },
      afterId: null,
    });
    const snapshot = materializeSnapshot(doc, documentId, "database");
    const database = snapshot.blocks[0];
    if (database.type !== "database") return;
    expect(database.props.fields.map((field) => field.id)).toEqual([
      firstId,
      "name",
      middleId,
      "status",
    ]);
    expect(database.props.views[0].config.visibleFieldIds.slice(0, 3)).toEqual([
      firstId,
      "name",
      middleId,
    ]);
  });

  it("splices a text cell range without rewriting the whole cell", () => {
    const doc = new LoroDoc();
    doc.setPeerId("208");
    initializeDocument(doc, "database", { createdAt: 1 });
    executeCommand(doc, {
      kind: "insertRow",
      databaseId: "main",
      row: { id: "r1", createdAt: 2, cells: { name: "Alpha" } },
    });
    const undo = new UndoManager(doc, {});
    executeCommand(doc, {
      kind: "replaceText",
      target: { kind: "cell", databaseId: "main", rowId: "r1", fieldId: "name" },
      start: 1,
      end: 4,
      insert: "l",
    });
    let database = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (database.type !== "database") throw new Error("expected database");
    expect(database.props.rows[0].cells.name).toBe("Ala");
    undo.undo();
    database = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (database.type !== "database") throw new Error("expected database");
    expect(database.props.rows[0].cells.name).toBe("Alpha");
  });

  it("updates a rectangle of cells in one undoable commit", () => {
    const doc = new LoroDoc();
    doc.setPeerId("207");
    initializeDocument(doc, "database", { createdAt: 1 });
    executeCommand(doc, {
      kind: "insertRow",
      databaseId: "main",
      row: { id: "r1", createdAt: 2, cells: { name: "One", status: "todo" } },
    });
    executeCommand(doc, {
      kind: "insertRow",
      databaseId: "main",
      row: { id: "r2", createdAt: 3, cells: { name: "Two", status: "todo" } },
    });
    const undo = new UndoManager(doc, {});
    executeCommand(doc, {
      kind: "updateCells",
      databaseId: "main",
      updates: [
        { rowId: "r1", fieldId: "name", value: "Pasted one" },
        { rowId: "r1", fieldId: "status", value: "done" },
        { rowId: "r2", fieldId: "name", value: "Pasted two" },
      ],
    });
    let snapshot = materializeSnapshot(doc, documentId, "database");
    let database = snapshot.blocks[0];
    if (database.type !== "database") throw new Error("expected database");
    expect(database.props.rows.map((row) => [row.cells.name, row.cells.status])).toEqual([
      ["Pasted one", "done"],
      ["Pasted two", "todo"],
    ]);
    undo.undo();
    snapshot = materializeSnapshot(doc, documentId, "database");
    database = snapshot.blocks[0];
    if (database.type !== "database") throw new Error("expected database");
    expect(database.props.rows.map((row) => [row.cells.name, row.cells.status])).toEqual([
      ["One", "todo"],
      ["Two", "todo"],
    ]);
  });

  it("clears grid field widths removed by updateView", () => {
    const doc = new LoroDoc();
    initializeDocument(doc, "database", { peerId: "208", createdAt: 1 });
    const initial = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (initial.type !== "database") throw new Error("expected database");
    const grid = initial.props.views.find((view) => view.type === "grid");
    if (!grid || grid.type !== "grid") throw new Error("expected grid view");
    executeCommand(doc, {
      kind: "updateView",
      databaseId: "main",
      view: { ...grid, config: { ...grid.config, fieldWidths: { name: 240 } } },
    });
    executeCommand(doc, {
      kind: "updateView",
      databaseId: "main",
      view: { ...grid, config: { ...grid.config, fieldWidths: {} } },
    });
    const snapshot = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (snapshot.type !== "database") throw new Error("expected database");
    const updated = snapshot.props.views.find((view) => view.type === "grid");
    expect(updated?.type === "grid" ? updated.config.fieldWidths : null).toEqual({});
  });

  it("persists grid row height through updateView", () => {
    const doc = new LoroDoc();
    initializeDocument(doc, "database", { peerId: "209", createdAt: 1 });
    const initial = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (initial.type !== "database") throw new Error("expected database");
    const grid = initial.props.views.find((view) => view.type === "grid");
    if (!grid || grid.type !== "grid") throw new Error("expected grid view");
    executeCommand(doc, {
      kind: "updateView",
      databaseId: "main",
      view: { ...grid, config: { ...grid.config, rowHeight: 48 } },
    });
    const snapshot = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (snapshot.type !== "database") throw new Error("expected database");
    const updated = snapshot.props.views.find((view) => view.type === "grid");
    expect(updated?.type === "grid" ? updated.config.rowHeight : null).toBe(48);
  });

  it("patches only supplied view keys and keeps one undo unit", () => {
    const doc = new LoroDoc();
    initializeDocument(doc, "database", { peerId: "210", createdAt: 1 });
    const undo = new UndoManager(doc, { mergeInterval: 0 });
    executeCommand(doc, {
      kind: "updateViewConfig",
      databaseId: "main",
      viewId: "grid",
      patch: {
        fieldWidths: { name: 240, status: 220 },
        filters: { op: "and", rules: [{ fieldId: "name", operator: "contains", value: "a" }] },
      },
    });
    executeCommand(doc, {
      kind: "updateViewConfig",
      databaseId: "main",
      viewId: "grid",
      patch: { fieldWidths: { name: 200 }, rowHeight: 48, sorts: [] },
    });
    let snapshot = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (snapshot.type !== "database") throw new Error("expected database");
    let grid = snapshot.props.views.find((view) => view.type === "grid");
    if (!grid || grid.type !== "grid") throw new Error("expected grid view");
    expect(grid.config.fieldWidths).toEqual({ name: 200, status: 220 });
    expect(grid.config.rowHeight).toBe(48);
    expect(grid.config.filters.rules).toHaveLength(1);

    executeCommand(doc, {
      kind: "updateViewConfig",
      databaseId: "main",
      viewId: "grid",
      patch: {
        rowHeight: 36,
        fieldWidths: { name: 260 },
      },
    });
    undo.undo();
    snapshot = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (snapshot.type !== "database") throw new Error("expected database");
    grid = snapshot.props.views.find((view) => view.type === "grid");
    if (!grid || grid.type !== "grid") throw new Error("expected grid view");
    expect(grid.config.rowHeight).toBe(48);
    expect(grid.config.fieldWidths.name).toBe(200);
    expect(grid.config.fieldWidths.status).toBe(220);
  });

  it("rejects invalid or wrong-type config patches without touching the view", () => {
    const doc = new LoroDoc();
    initializeDocument(doc, "database", { peerId: "211", createdAt: 1 });
    const before = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (before.type !== "database") throw new Error("expected database");
    expect(() =>
      executeCommand(doc, {
        kind: "updateViewConfig",
        databaseId: "main",
        viewId: "grid",
        patch: { rowHeight: 999 },
      }),
    ).toThrow(BlockCommandError);
    expect(() =>
      executeCommand(doc, {
        kind: "updateViewConfig",
        databaseId: "main",
        viewId: "grid",
        patch: { coverFieldId: null },
      }),
    ).toThrow(BlockCommandError);
    const after = materializeSnapshot(doc, documentId, "database").blocks[0];
    expect(after).toEqual(before);
  });

  it("renames a view without rewriting its config", () => {
    const doc = new LoroDoc();
    initializeDocument(doc, "database", { peerId: "212", createdAt: 1 });
    executeCommand(doc, {
      kind: "updateViewConfig",
      databaseId: "main",
      viewId: "grid",
      patch: { fieldWidths: { name: 180 }, rowHeight: 48 },
    });
    executeCommand(doc, {
      kind: "renameView",
      databaseId: "main",
      viewId: "grid",
      name: "  Tasks  ",
    });
    const snapshot = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (snapshot.type !== "database") throw new Error("expected database");
    const grid = snapshot.props.views.find((view) => view.type === "grid");
    if (!grid || grid.type !== "grid") throw new Error("expected grid view");
    expect(grid.name).toBe("Tasks");
    expect(grid.config.fieldWidths.name).toBe(180);
    expect(grid.config.rowHeight).toBe(48);
  });

  it("inserts rows at the start or after a given row", () => {
    const doc = new LoroDoc();
    initializeDocument(doc, "database", { peerId: "213", createdAt: 1 });
    executeCommand(doc, {
      kind: "insertRow",
      databaseId: "main",
      row: { id: "r1", createdAt: 2, cells: {} },
    });
    executeCommand(doc, {
      kind: "insertRow",
      databaseId: "main",
      row: { id: "r2", createdAt: 3, cells: {} },
      afterId: null,
    });
    executeCommand(doc, {
      kind: "insertRow",
      databaseId: "main",
      row: { id: "r3", createdAt: 4, cells: {} },
      afterId: "r1",
    });
    const snapshot = materializeSnapshot(doc, documentId, "database").blocks[0];
    if (snapshot.type !== "database") throw new Error("expected database");
    expect(snapshot.props.rows.map((row) => row.id)).toEqual(["r2", "r1", "r3"]);
  });

  it("clones a database view with fresh ids", () => {
    const doc = new LoroDoc();
    initializeDocument(doc, "database", { peerId: "203", createdAt: 1 });
    const result = executeCommand(doc, {
      kind: "duplicateView",
      databaseId: "main",
      viewId: "grid",
    });
    const snapshot = materializeSnapshot(doc, documentId, "database");
    const database = snapshot.blocks[0];
    if (database.type !== "database") throw new Error("expected database");
    expect(database.props.views).toHaveLength(2);
    expect(database.props.views[1].id).not.toBe("grid");
    expect(result.activeViewId).toBe(database.props.views[1].id);
  });
});

describe("presentation commands", () => {
  it("groups and ungroups while preserving world coordinates", () => {
    const doc = new LoroDoc();
    initializeDocument(doc, "presentation", { peerId: "204", createdAt: 1 });
    const first = defaultCanvasShapeBlock();
    first.transform = { ...first.transform, x: 100, y: 100, width: 100, height: 100 };
    const second = defaultCanvasTextBlock();
    second.transform = { ...second.transform, x: 300, y: 100, width: 100, height: 50 };
    executeCommand(doc, { kind: "insertCanvasBlock", slideId: "slide-1", block: first });
    executeCommand(doc, { kind: "insertCanvasBlock", slideId: "slide-1", block: second });
    const groupResult = executeCommand(doc, {
      kind: "groupCanvasBlocks",
      slideId: "slide-1",
      blockIds: [first.id, second.id],
    });
    expect(groupResult.newBlockIds).toHaveLength(1);
    const groupId = groupResult.newBlockIds![0];
    executeCommand(doc, {
      kind: "updateCanvasBlock",
      slideId: "slide-1",
      blockId: groupId,
      patch: {
        transform: {
          x: 50,
          y: 50,
          width: 600,
          height: 200,
          rotation: 0,
          flipX: false,
          flipY: false,
        },
      },
    });
    const ungrouped = executeCommand(doc, {
      kind: "ungroupCanvasBlocks",
      slideId: "slide-1",
      blockId: groupId,
    });
    expect(ungrouped.newBlockIds).toHaveLength(2);
    const snapshot = materializeSnapshot(doc, documentId, "presentation");
    const page = snapshot.blocks[0];
    if (page.type !== "page") throw new Error("expected page");
    expect(page.children).toHaveLength(2);
    expect(page.children[0].transform.width).toBeCloseTo(200);
    expect(page.children[0].transform.height).toBeCloseTo(200);
    expect(page.children[1].transform.width).toBeCloseTo(200);
    expect(page.children[1].transform.height).toBeCloseTo(100);
    expect(page.children[0].transform.x).toBeCloseTo(50);
    expect(page.children[1].transform.x).toBeCloseTo(450);
  });

  it("requires a minimum of one slide and one view", () => {
    const doc = new LoroDoc();
    initializeDocument(doc, "presentation", { peerId: "205", createdAt: 1 });
    expect(() =>
      executeCommand(doc, { kind: "deleteSlide", slideId: "slide-1" }),
    ).toThrow(BlockCommandError);
  });
});

describe("concurrency and undo", () => {
  it("merges concurrent text edits from two peers and keeps local undo local", () => {
    const seed = documentSeed();
    const snapshot = seed.export({ mode: "snapshot" });
    const left = LoroDoc.fromSnapshot(snapshot);
    const right = LoroDoc.fromSnapshot(snapshot);
    left.setPeerId("301");
    right.setPeerId("302");
    const undo = new UndoManager(left, { mergeInterval: 0 });

    executeCommand(left, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "block-default" },
      start: 0,
      end: 0,
      insert: "A中",
    });
    executeCommand(right, {
      kind: "replaceText",
      target: { kind: "flow", blockId: "block-default" },
      start: 0,
      end: 0,
      insert: "B🙂",
    });
    const leftUpdate = left.export({ mode: "update", from: seed.version() });
    const rightUpdate = right.export({ mode: "update", from: seed.version() });
    left.import(rightUpdate);
    right.import(leftUpdate);

    const leftText = materializeSnapshot(left, documentId, "document").blocks[0];
    const rightText = materializeSnapshot(right, documentId, "document").blocks[0];
    if (!("text" in leftText) || !("text" in rightText)) throw new Error("expected flow");
    expect(leftText.text).toEqual(rightText.text);
    const joined = leftText.text.map((op) => op.insert).join("");
    expect([...joined].sort()).toEqual([..."A中B🙂"].sort());

    expect(undo.canUndo()).toBe(true);
    undo.undo();
    const undone = materializeSnapshot(left, documentId, "document").blocks[0];
    if (!("text" in undone)) throw new Error("expected flow");
    expect(undone.text.map((op) => op.insert).join("")).not.toContain("A中");
    expect(undone.text.map((op) => op.insert).join("")).toContain("B");
  });

  it("keeps two peers converging after independent slide and cell edits", () => {
    const seed = new LoroDoc();
    initializeDocument(seed, "presentation", { peerId: "401", createdAt: 1 });
    const snapshot = seed.export({ mode: "snapshot" });
    const left = LoroDoc.fromSnapshot(snapshot);
    const right = LoroDoc.fromSnapshot(snapshot);
    left.setPeerId("402");
    right.setPeerId("403");
    const page = {
      id: newBlockId(),
      type: "page" as const,
      v: 1 as const,
      props: { background: "#FFFFFF" },
      children: [],
    };
    executeCommand(left, { kind: "insertSlide", page });
    executeCommand(right, { kind: "insertCanvasBlock", slideId: "slide-1", block: defaultCanvasShapeBlock() });
    left.import(right.export({ mode: "update", from: seed.version() }));
    right.import(left.export({ mode: "update", from: seed.version() }));
    const leftSnapshot = materializeSnapshot(left, documentId, "presentation");
    const rightSnapshot = materializeSnapshot(right, documentId, "presentation");
    expect(leftSnapshot.blocks.length).toBe(2);
    expect(rightSnapshot.blocks.length).toBe(2);
    expect((leftSnapshot.blocks[0] as { children: unknown[] }).children).toHaveLength(1);
    expect((rightSnapshot.blocks[0] as { children: unknown[] }).children).toHaveLength(1);
  });
});
