import { describe, expect, it } from "vitest";
import type { DatabaseData, Field } from "@visionary/core";
import {
  decodeDatabaseColumns,
  encodeDatabaseColumns,
} from "../src/editor/databaseColumns.js";

const fields: Field[] = [
  { id: "name", name: "Name", type: "text", config: {} },
  { id: "score", name: "Score", type: "number", config: { precision: 0 } },
  { id: "done", name: "Done", type: "checkbox", config: {} },
  {
    id: "status",
    name: "Status",
    type: "singleSelect",
    config: { options: [{ id: "todo", label: "Todo", color: "#9CA3AF" }] },
  },
  {
    id: "tags",
    name: "Tags",
    type: "multiSelect",
    config: { options: [{ id: "a", label: "A", color: "#10B981" }] },
  },
  { id: "file", name: "File", type: "attachment", config: {} },
];

function database(count: number): DatabaseData {
  return {
    id: "main",
    name: "Columns",
    fields,
    views: [],
    rows: Array.from({ length: count }, (_, index) => ({
      id: `r${index}`,
      createdAt: index,
      cells: {
        name: `Row ${index}`,
        score: index % 7,
        done: index % 2 === 0,
        status: index % 2 === 0 ? "todo" : null,
        tags: index % 3 === 0 ? ["a"] : null,
        file:
          index === 0
            ? [{ id: "f", name: "a.txt", url: "/a.txt", mimeType: "text/plain", size: 1 }]
            : null,
      },
    })),
  };
}

function normalized(rows: DatabaseData["rows"]) {
  return rows.map((row) => ({
    ...row,
    cells: Object.fromEntries(fields.map((field) => [field.id, row.cells[field.id] ?? null])),
  }));
}

describe("database columnar codec", () => {
  it("round-trips every field kind", () => {
    const source = database(3);
    const { payload, transfer } = encodeDatabaseColumns(source, false);
    expect(transfer.length).toBeGreaterThan(0);
    const decoded = decodeDatabaseColumns(payload);
    expect(normalized(decoded.rows)).toEqual(normalized(source.rows));
  });

  it("keeps 10k rows compact and readable", () => {
    const source = database(10_000);
    const { payload } = encodeDatabaseColumns(source, false);
    expect(payload.rowIds).toHaveLength(10_000);
    expect(payload.columns.find((column) => column.fieldId === "score")).toMatchObject({
      kind: "number",
    });
    const decoded = decodeDatabaseColumns(payload);
    expect(decoded.rows[9_999]?.cells.score).toBe(9_999 % 7);
    expect(decoded.rows[9_999]?.createdAt).toBe(9_999);
  });

  it("preserves person and link objects through the worker payload", () => {
    const source: DatabaseData = {
      id: "main",
      name: "Objects",
      fields: [
        { id: "owner", name: "Owner", type: "person", config: { multiple: true } },
        { id: "site", name: "Site", type: "link", config: {} },
        { id: "total", name: "Total", type: "formula", config: { expression: "1" } },
      ],
      rows: [
        {
          id: "row-1",
          createdAt: 1,
          cells: {
            owner: [
              { id: "person-1", name: "Ada" },
              { id: "person-2", name: "Grace" },
            ],
            site: { text: "Spec", url: "https://example.com/spec" },
          },
        },
      ],
      views: [
        {
          id: "grid",
          name: "Grid",
          type: "grid",
          config: {
            visibleFieldIds: ["owner", "site", "total"],
            filters: { op: "and", rules: [] },
            sorts: [],
            searchText: "",
            fieldWidths: {},
          },
        },
      ],
    };
    const { payload } = encodeDatabaseColumns(source, false);
    const decoded = decodeDatabaseColumns(payload);
    expect(decoded.rows[0].cells.owner).toEqual([
      { id: "person-1", name: "Ada" },
      { id: "person-2", name: "Grace" },
    ]);
    expect(decoded.rows[0].cells.site).toEqual({
      text: "Spec",
      url: "https://example.com/spec",
    });
    expect(decoded.rows[0].cells.total).toBeUndefined();
  });

  it("uses SharedArrayBuffer when requested", () => {
    if (typeof SharedArrayBuffer === "undefined") return;
    const { payload, transfer } = encodeDatabaseColumns(database(2), true);
    expect(transfer.length).toBeGreaterThan(0);
    const score = payload.columns.find((column) => column.fieldId === "score");
    if (score?.kind !== "number") throw new Error("score column is missing");
    expect(score.values.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(normalized(decodeDatabaseColumns(payload).rows)).toEqual(
      normalized(database(2).rows),
    );
  });
});
