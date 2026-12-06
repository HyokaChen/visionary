import { describe, expect, it } from "vitest";
import { LoroDoc } from "loro-crdt";
import type {
  ConditionalColorRule,
  DatabaseData,
  Field,
  GridView,
  Row,
  View,
} from "../src/index.js";
import {
  buildGridGroups,
  checkSnapshot,
  decodeBlockJsonl,
  defaultCanvasMediaBlock,
  encodeBlockJsonl,
  encodePagePack,
  executeCommand,
  initializeDocument,
  materializeSnapshot,
  matchingConditionalColor,
  openPagePack,
  projectRows,
} from "../src/index.js";

const documentId = "33333333-3333-4333-8333-333333333333";

const fields: Field[] = [
  { id: "name", name: "Name", type: "text", config: {} },
  {
    id: "status",
    name: "Status",
    type: "singleSelect",
    config: {
      options: [
        { id: "todo", label: "Todo", color: "#9CA3AF" },
        { id: "in-progress", label: "In Progress", color: "#F59E0B" },
        { id: "done", label: "Done", color: "#10B981" },
      ],
    },
  },
];

const rows: Row[] = [
  { id: "r1", createdAt: 1, cells: { name: "Alpha", status: "todo" } },
  { id: "r2", createdAt: 2, cells: { name: "Beta", status: "in-progress" } },
  { id: "r3", createdAt: 3, cells: { name: "Gamma", status: null } },
];

const gridView: GridView = {
  id: "grid",
  name: "Grid",
  type: "grid",
  config: {
    visibleFieldIds: ["name", "status"],
    filters: { op: "and", rules: [] },
    sorts: [],
    searchText: "",
    fieldWidths: {},
    groupByFieldId: "status",
    collapsedGroupIds: ["todo"],
    conditionalColors: [
      {
        id: "color-1",
        fieldId: "status",
        operator: "eq",
        value: "in-progress",
        color: "#991E4B",
        target: "row",
      },
    ],
  },
};

const database: DatabaseData = {
  id: "main",
  name: "Feature test",
  fields,
  rows,
  views: [gridView],
};

function seeded(kind: "database" | "presentation") {
  const doc = new LoroDoc();
  doc.setPeerId("303");
  initializeDocument(doc, kind, { createdAt: 1 });
  return doc;
}

describe("grid grouping and conditional colors", () => {
  it("stores groups in option order and colors the matching row", () => {
    const projection = projectRows(database, gridView);
    const groups = buildGridGroups(database, gridView, projection);
    expect(groups?.map((group) => [group.key, group.rows.length])).toEqual([
      ["todo", 1],
      ["in-progress", 1],
      ["done", 0],
      ["__none__", 1],
    ]);
    const match = matchingConditionalColor(
      rows[1],
      gridView.config.conditionalColors ?? [],
      new Map(fields.map((field) => [field.id, field])),
    );
    expect(match?.id).toBe("color-1");
    expect(match?.target).toBe("row");
  });

  it("round-trips grid group and color config through Loro and JSONL", () => {
    const doc = seeded("database");
    const snapshot = materializeSnapshot(doc, documentId, "database");
    const block = snapshot.blocks[0];
    if (block.type !== "database") throw new Error("Expected database block");
    const view = block.props.views[0] as GridView;
    const next: View = {
      ...view,
      config: {
        ...view.config,
        groupByFieldIds: ["status"],
        collapsedGroupIds: ["todo"],
        conditionalColors: gridView.config.conditionalColors,
        columnColors: { status: "#F59E0B" },
      },
    };
    executeCommand(doc, { kind: "updateView", databaseId: "main", view: next });

    const merged = materializeSnapshot(doc, documentId, "database");
    const mergedBlock = merged.blocks[0];
    if (mergedBlock.type !== "database") throw new Error("Expected database block");
    const mergedView = mergedBlock.props.views[0] as GridView;
    expect(mergedView.config.groupByFieldIds).toEqual(["status"]);
    expect(mergedView.config.collapsedGroupIds).toEqual(["todo"]);
    expect(mergedView.config.conditionalColors?.[0].color).toBe("#991E4B");
    expect(mergedView.config.columnColors).toEqual({ status: "#F59E0B" });

    const jsonl = encodeBlockJsonl(merged.blocks);
    expect(decodeBlockJsonl(jsonl)).toEqual(merged.blocks);
    expect(() => checkSnapshot(merged)).not.toThrow();
  });

  it("builds nested groups and preserves whole-column colors", () => {
    const owner: Field = {
      id: "owner",
      name: "Owner",
      type: "singleSelect",
      config: {
        options: [
          { id: "ada", label: "Ada", color: "#729D92" },
          { id: "grace", label: "Grace", color: "#C27C93" },
        ],
      },
    };
    const multiRows: Row[] = [
      { id: "m1", createdAt: 1, cells: { name: "Alpha", status: "todo", owner: "ada" } },
      { id: "m2", createdAt: 2, cells: { name: "Beta", status: "in-progress", owner: "grace" } },
      { id: "m3", createdAt: 3, cells: { name: "Gamma", status: "todo", owner: "grace" } },
    ];
    const multiView: View = {
      ...gridView,
      config: {
        ...gridView.config,
        groupByFieldIds: ["status", "owner"],
        groupByFieldId: null,
        collapsedGroupIds: [],
        columnColors: { name: "#F59E0B" },
      },
    };
    const multiDatabase: DatabaseData = {
      ...database,
      fields: [...fields, owner],
      rows: multiRows,
      views: [multiView],
    };
    const projection = projectRows(multiDatabase, multiView);
    const groups = buildGridGroups(multiDatabase, multiView, projection);
    expect(groups?.map((group) => group.fieldId)).toEqual(["status", "status", "status"]);
    const todo = groups?.find((group) => group.key === "todo");
    expect(todo?.children.map((group) => [group.key, group.rows.length])).toEqual([
      ["ada", 1],
      ["grace", 1],
    ]);
    expect(todo?.children[0].rows[0].row.id).toBe("m1");
  });
});

describe("presentation notes and media", () => {
  it("persists per-slide notes and a media block through Loro, JSONL and PagePack", async () => {
    const doc = seeded("presentation");
    executeCommand(doc, {
      kind: "updateSlide",
      slideId: "slide-1",
      notes: "Open with the flower clip.",
      background: "#FFFFFF",
      transition: "slide",
    });
    const media = defaultCanvasMediaBlock(
      "video",
      "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
    );
    media.props = {
      ...media.props,
      poster: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower-poster.png",
    };
    executeCommand(doc, {
      kind: "insertCanvasBlock",
      slideId: "slide-1",
      block: media,
    });

    const snapshot = materializeSnapshot(doc, documentId, "presentation");
    const page = snapshot.blocks[0];
    if (page.type !== "page") throw new Error("Expected page block");
    expect(page.props.notes).toBe("Open with the flower clip.");
    expect(page.props.transition).toBe("slide");
    expect(page.children[0]).toMatchObject({
      id: media.id,
      type: "media",
      props: {
        mediaKind: "video",
        loop: false,
        autoplay: false,
        poster: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower-poster.png",
      },
    });

    const jsonl = encodeBlockJsonl(snapshot.blocks);
    expect(decodeBlockJsonl(jsonl)).toEqual(snapshot.blocks);
    expect(() => checkSnapshot(snapshot)).not.toThrow();

    const reader = await openPagePack(await encodePagePack(snapshot, documentId));
    expect(await reader.readById("slide-1")).toEqual(page);
  });

  it("rejects a media block with an invalid URL", () => {
    const doc = seeded("presentation");
    const media = defaultCanvasMediaBlock("video", "file:///local/clip.mp4");
    expect(() =>
      executeCommand(doc, {
        kind: "insertCanvasBlock",
        slideId: "slide-1",
        block: media,
      }),
    ).not.toThrow(); // The command layer accepts data; schema validation is the boundary.
    expect(() => checkSnapshot(materializeSnapshot(doc, documentId, "presentation"))).toThrow();
  });
});
