import { describe, expect, it } from "vitest";
import { LoroDoc } from "loro-crdt";
import type { DatabaseBlock, Field, View } from "../src/index.js";
import {
  checkSnapshot,
  defaultDatabaseData,
  encodeDocument,
  executeCommand,
  initializeDocument,
  materializeSnapshot,
  writeDatabaseMap,
} from "../src/index.js";

const documentId = "22222222-2222-4222-8222-222222222222";

function databaseDoc(): LoroDoc {
  const doc = new LoroDoc();
  doc.setPeerId("202");
  initializeDocument(doc, "database", { createdAt: 1 });
  return doc;
}

function snapshot(doc: LoroDoc): DatabaseBlock {
  const block = materializeSnapshot(doc, documentId, "database").blocks[0];
  if (block.type !== "database") throw new Error("expected database");
  return block;
}

const personField: Field = {
  id: "owner",
  name: "Owner",
  type: "person",
  config: { multiple: false },
};
const linkField: Field = {
  id: "reference",
  name: "Reference",
  type: "link",
  config: {},
};
const formulaField: Field = {
  id: "formula-total",
  name: "Total",
  type: "formula",
  config: { expression: "{Qty} * 10" },
};

describe("person, link and formula fields", () => {
  it("exports every data table in a database document", () => {
    const doc = databaseDoc();
    const target = doc.getMap("databases").ensureMergeableMap("targets");
    writeDatabaseMap(target, { ...defaultDatabaseData("targets"), name: "Targets" });
    const snapshot = materializeSnapshot(doc, documentId, "database");
    expect(snapshot.blocks.map((block) => block.id)).toEqual(["block-default", "targets"]);
    expect(() => checkSnapshot(snapshot)).not.toThrow();
    expect(encodeDocument(doc, "database", documentId)).toContain("Targets");
  });

  it("round-trips values through Loro and validates snapshots", () => {
    const doc = databaseDoc();
    for (const field of [personField, linkField, formulaField]) {
      executeCommand(doc, { kind: "insertField", databaseId: "main", field });
    }
    executeCommand(doc, {
      kind: "insertRow",
      databaseId: "main",
      row: { id: "row-1", createdAt: 1, cells: { name: "Alpha", qty: 3 } },
    });
    executeCommand(doc, {
      kind: "updateCell",
      databaseId: "main",
      rowId: "row-1",
      fieldId: "owner",
      value: { id: "person-1", name: "Ada" },
    });
    executeCommand(doc, {
      kind: "updateCell",
      databaseId: "main",
      rowId: "row-1",
      fieldId: "reference",
      value: { text: "Spec", url: "https://example.com/spec" },
    });

    const block = snapshot(doc);
    expect(() => checkSnapshot(materializeSnapshot(doc, documentId, "database"))).not.toThrow();
    expect(block.props.rows[0].cells.owner).toEqual({ id: "person-1", name: "Ada" });
    expect(block.props.rows[0].cells.reference).toEqual({
      text: "Spec",
      url: "https://example.com/spec",
    });
    expect(block.props.fields.find((field) => field.id === "formula-total")).toEqual(formulaField);

    executeCommand(doc, {
      kind: "updateField",
      databaseId: "main",
      field: { ...personField, config: { multiple: true } },
    });
    expect(snapshot(doc).props.rows[0].cells.owner).toEqual([{ id: "person-1", name: "Ada" }]);
    executeCommand(doc, {
      kind: "updateField",
      databaseId: "main",
      field: { ...personField, config: { multiple: false } },
    });
    expect(snapshot(doc).props.rows[0].cells.owner).toEqual({ id: "person-1", name: "Ada" });
    expect(() => checkSnapshot(materializeSnapshot(doc, documentId, "database"))).not.toThrow();
  });

  it("rejects direct formula cell writes", () => {
    const doc = databaseDoc();
    executeCommand(doc, { kind: "insertField", databaseId: "main", field: formulaField });
    executeCommand(doc, {
      kind: "insertRow",
      databaseId: "main",
      row: { id: "row-1", createdAt: 1, cells: {} },
    });
    expect(() =>
      executeCommand(doc, {
        kind: "updateCell",
        databaseId: "main",
        rowId: "row-1",
        fieldId: formulaField.id,
        value: 42,
      }),
    ).toThrow(/calculated/);
  });

  it("persists the frozen column boundary and clears it on field deletion", () => {
    const doc = databaseDoc();
    const view = snapshot(doc).props.views[0] as View;
    executeCommand(doc, {
      kind: "updateViewConfig",
      databaseId: "main",
      viewId: view.id,
      patch: { frozenFieldId: "status" },
    });
    let grid = snapshot(doc).props.views[0];
    expect(grid.type).toBe("grid");
    if (grid.type === "grid") expect(grid.config.frozenFieldId).toBe("status");

    executeCommand(doc, { kind: "deleteField", databaseId: "main", fieldId: "status" });
    grid = snapshot(doc).props.views[0];
    if (grid.type === "grid") expect(grid.config.frozenFieldId ?? null).toBeNull();
    expect(() => checkSnapshot(materializeSnapshot(doc, documentId, "database"))).not.toThrow();
  });

  it("persists field groups and prunes deleted fields", () => {
    const doc = databaseDoc();
    const view = snapshot(doc).props.views[0];
    executeCommand(doc, {
      kind: "updateViewConfig",
      databaseId: "main",
      viewId: view.id,
      patch: {
        fieldGroups: [
          {
            id: "grp-1",
            name: "Status and name",
            fieldIds: ["status", "name"],
            collapsed: true,
          },
        ],
      },
    });
    let grid = snapshot(doc).props.views[0];
    if (grid.type === "grid") {
      expect(grid.config.fieldGroups?.[0].fieldIds).toEqual(["status", "name"]);
      expect(grid.config.fieldGroups?.[0].collapsed).toBe(true);
    }
    executeCommand(doc, { kind: "deleteField", databaseId: "main", fieldId: "status" });
    grid = snapshot(doc).props.views[0];
    if (grid.type === "grid") {
      expect(grid.config.fieldGroups?.[0].fieldIds).toEqual(["name"]);
    }
    executeCommand(doc, {
      kind: "updateViewConfig",
      databaseId: "main",
      viewId: view.id,
      patch: { fieldGroups: null },
    });
    grid = snapshot(doc).props.views[0];
    if (grid.type === "grid") expect(grid.config.fieldGroups ?? null).toBeNull();
    expect(() => checkSnapshot(materializeSnapshot(doc, documentId, "database"))).not.toThrow();
  });

  it("persists filters over person and formula fields", () => {
    const doc = databaseDoc();
    for (const field of [personField, formulaField]) {
      executeCommand(doc, { kind: "insertField", databaseId: "main", field });
    }
    const view = snapshot(doc).props.views[0];
    executeCommand(doc, {
      kind: "updateViewConfig",
      databaseId: "main",
      viewId: view.id,
      patch: {
        filters: {
          op: "and",
          rules: [
            { fieldId: "owner", operator: "contains", value: "Ada" },
            { fieldId: formulaField.id, operator: "gt", value: "2" },
          ],
        },
      },
    });
    const next = snapshot(doc).props.views[0];
    expect(next.config.filters.rules).toHaveLength(2);
    expect(() => checkSnapshot(materializeSnapshot(doc, documentId, "database"))).not.toThrow();
  });

  it("validates multiple people and malformed links", () => {
    const doc = databaseDoc();
    const multi: Field = {
      id: "team",
      name: "Team",
      type: "person",
      config: { multiple: true },
    };
    executeCommand(doc, { kind: "insertField", databaseId: "main", field: multi });
    executeCommand(doc, {
      kind: "insertRow",
      databaseId: "main",
      row: { id: "row-1", createdAt: 1, cells: {} },
    });
    executeCommand(doc, {
      kind: "updateCell",
      databaseId: "main",
      rowId: "row-1",
      fieldId: "team",
      value: [
        { id: "person-1", name: "Ada" },
        { id: "person-2", name: "Grace" },
      ],
    });
    const block = snapshot(doc);
    expect(block.props.rows[0].cells.team).toHaveLength(2);

    expect(() =>
      checkSnapshot({
        ...materializeSnapshot(doc, documentId, "database"),
        blocks: [
          {
            ...block,
            props: {
              ...block.props,
              rows: [
                {
                  ...block.props.rows[0],
                  cells: { ...block.props.rows[0].cells, team: { id: "person-1", name: "Ada" } },
                },
              ],
            },
          },
        ],
      }),
    ).toThrow(/must be an array/);
  });
});
