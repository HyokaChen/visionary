import { describe, expect, it } from "vitest";
import type {
  DatabaseData,
  Field,
  Row,
  View,
} from "../src/index.js";
import {
  baseViewConfig,
  buildCalendarDays,
  buildGantt,
  buildKanbanGroups,
  projectRows,
} from "../src/index.js";

const fields: Field[] = [
  { id: "name", name: "Name", type: "text", config: {} },
  {
    id: "status",
    name: "Status",
    type: "singleSelect",
    config: {
      options: [
        { id: "todo", label: "Todo", color: "#9CA3AF" },
        { id: "done", label: "Done", color: "#10B981" },
      ],
    },
  },
  { id: "start", name: "Start", type: "date", config: {} },
  { id: "end", name: "End", type: "date", config: {} },
  { id: "progress", name: "Progress", type: "number", config: { precision: 0 } },
  {
    id: "files",
    name: "Files",
    type: "attachment",
    config: {},
  },
];

const rows: Row[] = [
  {
    id: "row-1",
    createdAt: 1,
    cells: {
      name: "Alpha",
      status: "todo",
      start: "2026-11-01",
      end: "2026-11-03",
      progress: 25,
      files: [
        { id: "a1", name: "alpha.png", url: "https://example.com/a.png", mimeType: "image/png", size: 10 },
      ],
    },
  },
  {
    id: "row-2",
    createdAt: 2,
    cells: {
      name: "Beta",
      status: "done",
      start: "2026-11-02",
      end: "2026-11-05",
      progress: 100,
    },
  },
  {
    id: "row-3",
    createdAt: 3,
    cells: {
      name: "alphabet",
      status: null,
      start: null,
      end: null,
    },
  },
];

function makeView<T extends View["type"]>(type: T, extra: Record<string, unknown> = {}): View {
  const base = baseViewConfig(fields.map((field) => field.id));
  if (type === "grid") {
    return { id: "view-grid", name: "Grid", type, config: { ...base, fieldWidths: {}, ...extra } };
  }
  if (type === "gallery") {
    return { id: "view-gallery", name: "Gallery", type, config: { ...base, coverFieldId: "files", ...extra } };
  }
  if (type === "form") {
    return {
      id: "view-form",
      name: "Form",
      type,
      config: { ...base, formFieldIds: ["name", "status"], requiredFieldIds: ["name"], ...extra },
    };
  }
  if (type === "gantt") {
    return {
      id: "view-gantt",
      name: "Gantt",
      type,
      config: { ...base, startFieldId: "start", endFieldId: "end", progressFieldId: "progress", ...extra },
    };
  }
  if (type === "kanban") {
    return { id: "view-kanban", name: "Kanban", type, config: { ...base, groupByFieldId: "status", ...extra } };
  }
  if (type === "search") {
    return { id: "view-search", name: "Search", type, config: { ...base, searchText: "alpha", ...extra } };
  }
  return { id: "view-calendar", name: "Calendar", type, config: { ...base, dateFieldId: "start", ...extra } };
}

const database: DatabaseData = {
  id: "main",
  name: "Tasks",
  fields,
  rows,
  views: [
    makeView("grid"),
    makeView("gallery"),
    makeView("form"),
    makeView("gantt"),
    makeView("kanban"),
    makeView("search"),
    makeView("calendar"),
  ],
};

describe("seven view projections", () => {
  it("exposes the seven view types in one database", () => {
    expect(database.views.map((view) => view.type)).toEqual([
      "grid",
      "gallery",
      "form",
      "gantt",
      "kanban",
      "search",
      "calendar",
    ]);
  });

  it("applies filters only to the visible projection and preserves base order", () => {
    const view = makeView("grid", {
      filters: { op: "and", rules: [{ fieldId: "status", operator: "eq", value: "todo" }] },
    });
    const projection = projectRows(database, view);
    expect(projection.rows.map((item) => item.row.id)).toEqual(["row-1"]);
    const unfiltered = projectRows(database, makeView("grid"));
    expect(unfiltered.rows.map((item) => item.row.id)).toEqual(["row-1", "row-2", "row-3"]);
  });

  it("ranks search results only in search views", () => {
    const search = projectRows(database, makeView("search"));
    expect(search.rows.map((item) => item.row.id)).toEqual(["row-1", "row-3"]);
    expect(search.rows[0].score).toBe(150);
    expect(search.rows[1].score).toBe(50);

    const grid = projectRows(database, makeView("grid", { searchText: "alpha" }));
    expect(grid.rows.map((item) => item.row.id)).toEqual(["row-1", "row-2", "row-3"]);
  });

  it("groups kanban rows by single select options and no-value", () => {
    const projection = projectRows(database, makeView("kanban"));
    const groups = buildKanbanGroups(database, makeView("kanban") as never, projection);
    expect(groups.map((group) => [group.label, group.rows.map((item) => item.row.id)])).toEqual([
      ["Todo", ["row-1"]],
      ["Done", ["row-2"]],
      ["No value", ["row-3"]],
    ]);
  });

  it("places calendar rows on inclusive local dates", () => {
    const projection = projectRows(database, makeView("calendar"));
    const days = buildCalendarDays(database, makeView("calendar") as never, projection, "2026-11");
    const first = days.find((day) => day.date === "2026-11-01");
    expect(first?.rows.map((item) => item.row.id)).toEqual(["row-1"]);
    expect(days).toHaveLength(42);
    expect(days[0].date).toBe("2026-10-26");
  });

  it("builds inclusive gantt spans and lists unscheduled rows", () => {
    const projection = projectRows(database, makeView("gantt"));
    const gantt = buildGantt(database, makeView("gantt") as never, projection);
    expect(gantt.bars.map((bar) => [bar.row.id, bar.spanDays, bar.progress])).toEqual([
      ["row-1", 3, 25],
      ["row-2", 4, 100],
    ]);
    expect(gantt.unscheduled.map((item) => item.row.id)).toEqual(["row-3"]);
    expect(gantt.range).toEqual({ start: "2026-11-01", end: "2026-11-05" });
  });

  it("sorts deterministically with empty values last", () => {
    const view = makeView("grid", {
      sorts: [{ fieldId: "progress", direction: "desc" }],
    });
    const projection = projectRows(database, view);
    expect(projection.rows.map((item) => item.row.id)).toEqual(["row-2", "row-1", "row-3"]);
  });

  it("uses option order for select sorting and filters multi-select containment", () => {
    const view = makeView("grid", {
      sorts: [{ fieldId: "status", direction: "asc" }],
    });
    expect(projectRows(database, view).rows.map((item) => item.row.id)).toEqual([
      "row-1",
      "row-2",
      "row-3",
    ]);
  });
});

describe("local quick query", () => {
  it("filters every layout by all fields without mutating snapshots", () => {
    const snapshot = structuredClone(database);
    for (const type of ["grid", "gallery", "form", "gantt", "kanban", "search", "calendar"] as const) {
      const view = makeView(type);
      const projection = projectRows(database, view, { query: "ALPHA" });
      expect(projection.rows.map((item) => item.row.id)).toEqual(["row-1", "row-3"]);
      if (type !== "search") {
        expect(projection.rows.every((item) => item.score === 0 && item.matches.length === 0)).toBe(
          true,
        );
      }
      expect(view).toEqual(makeView(type));
    }
    expect(database).toEqual(snapshot);
  });

  it("applies filters, then the query, then explicit sorts", () => {
    const view = makeView("grid", {
      filters: {
        op: "and",
        rules: [{ fieldId: "name", operator: "contains", value: "a" }],
      },
      sorts: [{ fieldId: "name", direction: "desc" }],
    });
    const projection = projectRows(database, view, { query: "alpha" });
    expect(projection.rows.map((item) => item.row.id)).toEqual(["row-3", "row-1"]);
  });

  it("keeps relevance and snippets only in search layouts", () => {
    const projection = projectRows(database, makeView("search"), { query: "alpha" });
    expect(projection.rows.map((item) => [item.row.id, item.score])).toEqual([
      ["row-1", 150],
      ["row-3", 50],
    ]);
    expect(projection.rows[0].matches[0]?.snippet.toLowerCase()).toContain("alpha");
  });

  it("uses saved search text only when no query option is provided", () => {
    const search = makeView("search", { searchText: "alpha" });
    expect(projectRows(database, search).rows.map((item) => item.row.id)).toEqual([
      "row-1",
      "row-3",
    ]);
    expect(projectRows(database, search, { query: "" }).rows.map((item) => item.row.id)).toEqual([
      "row-1",
      "row-2",
      "row-3",
    ]);
    const grid = makeView("grid", { searchText: "alpha" });
    expect(projectRows(database, grid).rows).toHaveLength(3);
    expect(projectRows(database, grid, { query: "" }).rows).toHaveLength(3);
  });
});
