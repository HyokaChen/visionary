import { describe, expect, it, vi } from "vitest";
import type { DatabaseData, Field, Row } from "../src/index.js";
import {
  formulaValueOf,
  projectRows,
  formulaReferences,
  validateFormula,
  cellText,
  effectiveCellValue,
  defaultGridView,
  createFormulaTables,
} from "../src/index.js";

const fields: Field[] = [
  { id: "name", name: "Name", type: "text", config: {} },
  { id: "amount", name: "Amount", type: "number", config: { precision: 0 } },
  { id: "qty", name: "Qty", type: "number", config: { precision: 0 } },
  { id: "owner", name: "Owner", type: "person", config: { multiple: false } },
  { id: "site", name: "Site", type: "link", config: {} },
  { id: "total", name: "Total", type: "formula", config: { expression: "SUM({Amount}, {Qty} * 10)" } },
  { id: "label", name: "Label", type: "formula", config: { expression: 'CONCATENATE({Owner}, " / ", {Site})' } },
  { id: "flag", name: "Flag", type: "formula", config: { expression: "IF({Amount} >= 100, TRUE, FALSE)" } },
  { id: "zero", name: "Zero", type: "formula", config: { expression: "{Amount} - {Amount}" } },
  { id: "broken", name: "Broken", type: "formula", config: { expression: "1 / 0" } },
  { id: "guarded", name: "Guarded", type: "formula", config: { expression: "IF({Amount} > 0, 1 / 0, 0)" } },
  { id: "recovered", name: "Recovered", type: "formula", config: { expression: 'IFERROR(1 / 0, "n/a")' } },
  { id: "due", name: "Due", type: "date", config: {} },
  { id: "day", name: "Day", type: "formula", config: { expression: "DAY({Due})" } },
  { id: "weekday", name: "Weekday", type: "formula", config: { expression: "WEEKDAY({Due})" } },
  { id: "months", name: "Months", type: "formula", config: { expression: 'DATEDIF({Due}, "2024-04-01", "m")' } },
  { id: "today", name: "Today", type: "formula", config: { expression: "TODAY()" } },
  { id: "short-and", name: "Short And", type: "formula", config: { expression: "FALSE && (1 / 0)" } },
  { id: "short-or", name: "Short Or", type: "formula", config: { expression: "TRUE || (1 / 0)" } },
  { id: "number-error", name: "Number Error", type: "formula", config: { expression: "POWER(-1, 0.5)" } },
  { id: "find-start", name: "Find Start", type: "formula", config: { expression: 'FIND("a", "banana", 3)' } },
  { id: "substitute", name: "Substitute", type: "formula", config: { expression: 'SUBSTITUTE("aa", "a", "b", 2)' } },
  { id: "formatted", name: "Formatted", type: "formula", config: { expression: 'TEXT(1234.5, "0.00")' } },
  { id: "cycleA", name: "Cycle A", type: "formula", config: { expression: "{Cycle B}" } },
  { id: "cycleB", name: "Cycle B", type: "formula", config: { expression: "{Cycle A}" } },
  {
    id: "bracket-range",
    name: "Bracket range",
    type: "formula",
    config: { expression: "SUM([Amount]:[Qty])" },
  },
  {
    id: "column-total",
    name: "Column total",
    type: "formula",
    config: { expression: "SUM([Formula database].[Amount])" },
  },
  {
    id: "column-range",
    name: "Column range",
    type: "formula",
    config: { expression: "SUM([Formula database].[Amount]:[Qty])" },
  },
  {
    id: "sumif",
    name: "Sum if",
    type: "formula",
    config: { expression: "SUMIF([Amount], CurrentValue > 50)" },
  },
  {
    id: "sumif-three",
    name: "Sum if three",
    type: "formula",
    config: { expression: "SUMIF([Amount], CurrentValue >= 40, [Qty])" },
  },
  {
    id: "countif",
    name: "Count if",
    type: "formula",
    config: { expression: "COUNTIF([Amount], CurrentValue >= 40)" },
  },
  {
    id: "countif-table",
    name: "Count if table",
    type: "formula",
    config: {
      expression: "[Formula database].COUNTIF(CurrentValue.[Amount] >= 40)",
    },
  },
  {
    id: "sumif-outer",
    name: "Sum if outer",
    type: "formula",
    config: { expression: "SUMIF([Amount], CurrentValue >= [Amount])" },
  },
  {
    id: "countif-method",
    name: "Count if method",
    type: "formula",
    config: { expression: "[Amount].COUNTIF(CurrentValue >= 40)" },
  },
  {
    id: "column-sum-method",
    name: "Column sum method",
    type: "formula",
    config: { expression: "[Formula database].[Amount].SUM()" },
  },
  {
    id: "missing-table",
    name: "Missing table",
    type: "formula",
    config: { expression: "SUM([Missing].[Amount])" },
  },
  {
    id: "countif-len",
    name: "Count if length",
    type: "formula",
    config: { expression: "COUNTIF([Name], LEN(CurrentValue) = 4)" },
  },
  {
    id: "countif-upper",
    name: "Count if upper",
    type: "formula",
    config: { expression: 'COUNTIF([Name], UPPER(CurrentValue) = "BETA")' },
  },
  {
    id: "sumif-range",
    name: "Sum if range",
    type: "formula",
    config: { expression: "SUMIF([Amount]:[Qty], CurrentValue > 0)" },
  },
];

const rows: Row[] = [
  {
    id: "r1",
    createdAt: 1,
    cells: {
      name: "Alpha",
      amount: 100,
      qty: 2,
      owner: { id: "person-1", name: "Ada" },
      site: { text: "Spec", url: "https://example.com/spec" },
      due: "2024-03-01",
    },
  },
  {
    id: "r2",
    createdAt: 2,
    cells: {
      name: "Beta",
      amount: 40,
      qty: 6,
      owner: { id: "person-2", name: "Grace" },
      site: { text: "Docs", url: "https://example.com/docs" },
    },
  },
  { id: "r3", createdAt: 3, cells: { name: "Gamma", amount: 0, qty: 0 } },
];

function database(view = defaultGridView("grid")): DatabaseData {
  return {
    id: "main",
    name: "Formula database",
    fields,
    rows,
    views: [view],
  };
}

const targetFields: Field[] = [
  { id: "target-name", name: "Name", type: "text", config: {} },
  { id: "target-score", name: "Score", type: "number", config: { precision: 0 } },
  {
    id: "target-status",
    name: "Status",
    type: "singleSelect",
    config: {
      options: [
        { id: "open", label: "Open", color: "#9CA3AF" },
        { id: "done", label: "Done", color: "#10B981" },
      ],
    },
  },
  {
    id: "target-bonus",
    name: "Bonus",
    type: "formula",
    config: { expression: "{Score} * 2" },
  },
];

const targetRows: Row[] = [
  { id: "t1", createdAt: 1, cells: { "target-name": "One", "target-score": 100, "target-status": "done" } },
  { id: "t2", createdAt: 2, cells: { "target-name": "Two", "target-score": 40, "target-status": "open" } },
  { id: "t3", createdAt: 3, cells: { "target-name": "Three", "target-score": 10, "target-status": "done" } },
];

function crossDatabase(): { source: DatabaseData; target: DatabaseData } {
  const sourceFields: Field[] = [
    { id: "source-name", name: "Name", type: "text", config: {} },
    {
      id: "cross-sum",
      name: "Cross sum",
      type: "formula",
      config: { expression: "SUM([Targets].[Score])" },
    },
    {
      id: "cross-method",
      name: "Cross method",
      type: "formula",
      config: { expression: "[Targets].[Score].SUM()" },
    },
    {
      id: "cross-count",
      name: "Cross count",
      type: "formula",
      config: { expression: "COUNTIF([Targets].[Status], CurrentValue.[Status] = \"Done\")" },
    },
    {
      id: "cross-sumif",
      name: "Cross sumif",
      type: "formula",
      config: { expression: 'SUMIF([Targets].[Status], "Done", [Targets].[Score])' },
    },
    {
      id: "cross-bonus",
      name: "Cross bonus",
      type: "formula",
      config: { expression: "SUM([Targets].[Bonus])" },
    },
    {
      id: "cross-missing",
      name: "Cross missing",
      type: "formula",
      config: { expression: "SUM([Missing].[Score])" },
    },
  ];
  return {
    source: {
      id: "source",
      name: "Source",
      fields: sourceFields,
      rows: [{ id: "s1", createdAt: 1, cells: { "source-name": "Source row" } }],
      views: [],
    },
    target: {
      id: "target",
      name: "Targets",
      fields: targetFields,
      rows: targetRows,
      views: [],
    },
  };
}

describe("formula engine", () => {
  it("evaluates arithmetic, functions, fields and zero", () => {
    const data = database();
    expect(formulaValueOf(data, rows[0], "total")).toBe(120);
    expect(formulaValueOf(data, rows[0], "flag")).toBe(true);
    expect(formulaValueOf(data, rows[1], "flag")).toBe(false);
    expect(formulaValueOf(data, rows[2], "zero")).toBe(0);
  });

  it("coerces person and link values to text", () => {
    expect(formulaValueOf(database(), rows[0], "label")).toBe("Ada / Spec");
  });

  it("re-evaluates volatile date formulas instead of caching them", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2024, 0, 1));
      const cache = new Map<string, string | number | boolean | null>();
      const data = database();
      expect(formulaValueOf(data, rows[0], "today", cache)).toBe("2024-01-01");
      vi.setSystemTime(new Date(2024, 0, 2));
      expect(formulaValueOf(data, rows[0], "today", cache)).toBe("2024-01-02");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reads date cells in local calendar time", () => {
    const data = database();
    expect(formulaValueOf(data, rows[0], "day")).toBe(1);
    expect(formulaValueOf(data, rows[0], "weekday")).toBe(5);
    expect(formulaValueOf(data, rows[0], "months")).toBe(1);
  });

  it("reports division errors and cycles instead of throwing", () => {
    const data = database();
    expect(formulaValueOf(data, rows[0], "broken")).toBe("#DIV/0!");
    expect(formulaValueOf(data, rows[1], "guarded")).toBe("#DIV/0!");
    expect(formulaValueOf(data, rows[2], "guarded")).toBe(0);
    expect(formulaValueOf(data, rows[0], "recovered")).toBe("n/a");
    expect(formulaValueOf(data, rows[0], "short-and")).toBe(false);
    expect(formulaValueOf(data, rows[0], "short-or")).toBe(true);
    expect(formulaValueOf(data, rows[0], "number-error")).toBe("#NUM!");
    expect(formulaValueOf(data, rows[0], "find-start")).toBe(4);
    expect(formulaValueOf(data, rows[0], "substitute")).toBe("ab");
    expect(formulaValueOf(data, rows[0], "formatted")).toBe("1234.50");
    expect(formulaValueOf(data, rows[0], "cycleA")).toBe("#CYCLE!");
    expect(formulaValueOf(data, rows[0], "cycleB")).toBe("#CYCLE!");
  });

  it("collects range dependencies for projection invalidation", () => {
    expect(formulaReferences("SUM([Amount]:[Qty])", fields)).toEqual(["amount", "qty"]);
  });

  it("resolves fields and formulas from another table", () => {
    const { source, target } = crossDatabase();
    const tables = createFormulaTables([source, target]);
    const row = source.rows[0];
    expect(formulaValueOf(source, row, "cross-sum", undefined, undefined, tables)).toBe(150);
    expect(formulaValueOf(source, row, "cross-method", undefined, undefined, tables)).toBe(150);
    expect(formulaValueOf(source, row, "cross-count", undefined, undefined, tables)).toBe(2);
    expect(formulaValueOf(source, row, "cross-sumif", undefined, undefined, tables)).toBe(110);
    expect(formulaValueOf(source, row, "cross-bonus", undefined, undefined, tables)).toBe(300);
    expect(formulaValueOf(source, row, "cross-missing", undefined, undefined, tables)).toBe("#REF!");
    expect(
      validateFormula(
        "SUM([Targets].[Score])",
        source.fields,
        "cross-sum",
        source.name,
        tables,
      ),
    ).toBeNull();
    expect(
      validateFormula(
        "SUM([Missing].[Score])",
        source.fields,
        "cross-sum",
        source.name,
        tables,
      ),
    ).toBe("Unknown table Missing");
  });

  it("detects cycles that cross table boundaries", () => {
    const source: DatabaseData = {
      id: "cycle-source",
      name: "Cycle source",
      fields: [
        {
          id: "source-cycle",
          name: "Cycle",
          type: "formula",
          config: { expression: "SUM([Cycle target].[Cycle])" },
        },
      ],
      rows: [{ id: "s1", createdAt: 1, cells: {} }],
      views: [],
    };
    const target: DatabaseData = {
      id: "cycle-target",
      name: "Cycle target",
      fields: [
        {
          id: "target-cycle",
          name: "Cycle",
          type: "formula",
          config: { expression: "SUM([Cycle source].[Cycle])" },
        },
      ],
      rows: [{ id: "t1", createdAt: 1, cells: {} }],
      views: [],
    };
    const tables = createFormulaTables([source, target]);
    expect(
      formulaValueOf(source, source.rows[0], "source-cycle", undefined, undefined, tables),
    ).toBe("#CYCLE!");
  });

  it("validates unknown fields and formula cycles", () => {
    expect(validateFormula("SUM({Missing})", fields)).toBe("Unknown field Missing");
    expect(validateFormula("{Cycle B}", fields, "cycleA")).toBe("Formula cycle detected");
    expect(validateFormula("NOPE(1)", fields)).toBe("Unknown function NOPE");
    expect(validateFormula("{Amount", fields)).toBe("Field reference is missing }");
  });

  it("drives filters, sorts and display text for formula columns", () => {
    const view = defaultGridView("grid");
    view.config.filters = {
      op: "and",
      rules: [{ fieldId: "total", operator: "gt", value: 50 }],
    };
    view.config.sorts = [{ fieldId: "total", direction: "desc" }];
    const projected = projectRows(database(view), view).rows;
    expect(projected.map((item) => item.row.id)).toEqual(["r1", "r2"]);
    expect(cellText(fields[5], effectiveCellValue(database(), rows[0], fields[5]))).toBe("120");
    expect(cellText(fields[7], effectiveCellValue(database(), rows[1], fields[7]))).toBe("false");
  });

  it("coerces filter text for numeric formula results", () => {
    const view = defaultGridView("grid");
    view.config.filters = {
      op: "and",
      rules: [{ fieldId: "total", operator: "gt", value: "50" }],
    };
    expect(projectRows(database(view), view).rows.map((item) => item.row.id)).toEqual([
      "r1",
      "r2",
    ]);
  });

  it("evaluates field ranges, table columns and conditional aggregates", () => {
    const data = database();
    expect(formulaValueOf(data, rows[0], "bracket-range")).toBe(102);
    expect(formulaValueOf(data, rows[0], "column-total")).toBe(140);
    expect(formulaValueOf(data, rows[0], "column-range")).toBe(148);
    expect(formulaValueOf(data, rows[0], "sumif")).toBe(100);
    expect(formulaValueOf(data, rows[0], "sumif-three")).toBe(8);
    expect(formulaValueOf(data, rows[0], "countif")).toBe(2);
    expect(formulaValueOf(data, rows[0], "countif-table")).toBe(2);
    expect(formulaValueOf(data, rows[0], "sumif-outer")).toBe(100);
    expect(formulaValueOf(data, rows[1], "sumif-outer")).toBe(140);
    expect(formulaValueOf(data, rows[0], "countif-method")).toBe(2);
    expect(formulaValueOf(data, rows[0], "column-sum-method")).toBe(140);
    expect(formulaValueOf(data, rows[0], "missing-table")).toBe("#REF!");
  });

  it("does not share cursor-dependent call results across range items", () => {
    const data = database();
    const cache = new Map<string, string | number | boolean | null>();
    expect(formulaValueOf(data, rows[0], "countif-len", cache)).toBe(1);
    expect(formulaValueOf(data, rows[0], "countif-upper", cache)).toBe(1);
  });

  it("keeps row-range SUMIF results distinct with a shared cache", () => {
    const data = database();
    const cache = new Map<string, string | number | boolean | null>();
    expect(formulaValueOf(data, rows[0], "sumif-range", cache)).toBe(102);
    expect(formulaValueOf(data, rows[1], "sumif-range", cache)).toBe(46);
    expect(formulaValueOf(data, rows[2], "sumif-range", cache)).toBe(0);
  });

  it("rejects references to a different table", () => {
    const data = database();
    expect(validateFormula("SUM([Missing].[Amount])", fields, undefined, data.name)).toBe(
      "Unknown table Missing",
    );
  });

  it("filters person and link cells by their display text", () => {
    const view = defaultGridView("grid");
    view.config.filters = {
      op: "and",
      rules: [{ fieldId: "owner", operator: "contains", value: "grace" }],
    };
    expect(projectRows(database(view), view).rows.map((item) => item.row.id)).toEqual(["r2"]);
  });
});
