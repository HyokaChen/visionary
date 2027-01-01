import { performance } from "node:perf_hooks";
import {
  createFormulaTables,
  formulaValueOf,
  projectRows,
  type DatabaseData,
  type Field,
  type Row,
  type View,
} from "../packages/core/src/index.js";
import {
  FlowLayoutIndex,
  fixedMeasure,
  layoutRichText,
  canvasVariantStyle,
  type FlowLayoutEntry,
} from "../packages/pixi-editor/src/index.js";

const fields: Field[] = [
  { id: "name", name: "Name", type: "text", config: {} },
  { id: "score", name: "Score", type: "number", config: { precision: 0 } },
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
];

const view: View = {
  id: "grid",
  name: "Grid",
  type: "grid",
  config: {
    visibleFieldIds: ["name", "score", "status"],
    filters: {
      op: "and",
      rules: [{ fieldId: "score", operator: "gte", value: 50 }],
    },
    sorts: [{ fieldId: "score", direction: "desc" }],
    searchText: "",
    fieldWidths: {},
  },
};

function makeDatabase(count: number): DatabaseData {
  const rows: Row[] = Array.from({ length: count }, (_, index) => ({
    id: `r${index}`,
    createdAt: index,
    cells: {
      name: `Row ${index} with a representative label`,
      score: index % 100,
      status: index % 3 === 0 ? "done" : "todo",
    },
  }));
  return { id: "main", name: "Bench", fields, rows, views: [view] };
}

function median(value: number[]): number {
  const sorted = [...value].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
}

function measure(label: string, iterations: number, run: () => void): number {
  for (let index = 0; index < Math.max(5, Math.floor(iterations / 5)); index += 1) run();
  const samples: number[] = [];
  for (let index = 0; index < iterations; index += 1) {
    const start = performance.now();
    run();
    samples.push(performance.now() - start);
  }
  const time = median(samples);
  console.log(`${label.padEnd(38)} ${time.toFixed(2).padStart(8)} ms`);
  return time;
}

console.log("\nprojection: filter(score>=50) + sort(score desc) + quick query");
const database1k = makeDatabase(1_000);
const database10k = makeDatabase(10_000);
measure("1k rows", 60, () => projectRows(database1k, view, { query: "row 1" }));
measure("10k rows", 20, () => projectRows(database10k, view, { query: "row 1" }));

const formulaFields: Field[] = [
  ...fields,
  {
    id: "column-total",
    name: "Column total",
    type: "formula",
    config: { expression: "SUM([数据表].[Score])" },
  },
  {
    id: "big-total",
    name: "Big total",
    type: "formula",
    config: { expression: "SUMIF([Score], CurrentValue >= 50)" },
  },
];
function makeFormulaDatabase(count: number): DatabaseData {
  const base = makeDatabase(count);
  return { ...base, fields: formulaFields, views: [] };
}
function evaluateFormulaRows(database: DatabaseData): void {
  const cache = new Map<string, string | number | boolean | null>();
  for (const row of database.rows) {
    formulaValueOf(database, row, "column-total", cache);
    formulaValueOf(database, row, "big-total", cache);
  }
}
console.log("\nformula ranges: SUM(whole column) + SUMIF(CurrentValue)");
const formula1k = makeFormulaDatabase(1_000);
const formula10k = makeFormulaDatabase(10_000);
 measure("1k rows x 2 formulas", 60, () => evaluateFormulaRows(formula1k));
 measure("10k rows x 2 formulas", 20, () => evaluateFormulaRows(formula10k));

console.log("\ncross-table formula: SUM + COUNTIF over 10k target rows");
const crossTarget = { ...makeDatabase(10_000), id: "targets", name: "Targets" };
const crossFields: Field[] = [
  ...fields,
  {
    id: "cross-sum",
    name: "Cross sum",
    type: "formula",
    config: { expression: "SUM([Targets].[Score])" },
  },
  {
    id: "cross-count",
    name: "Cross count",
    type: "formula",
    config: { expression: 'COUNTIF([Targets].[Status], "done")' },
  },
];
const crossSource: DatabaseData = {
  id: "source",
  name: "Source",
  fields: crossFields,
  rows: [{ id: "s1", createdAt: 1, cells: { name: "Source row", score: 1, status: "todo" } }],
  views: [],
};
const crossTables = createFormulaTables([crossSource, crossTarget]);
measure("10k rows x 2 cross-table formulas", 20, () => {
  const cache = new Map<string, string | number | boolean | null>();
  formulaValueOf(crossSource, crossSource.rows[0], "cross-sum", cache, undefined, crossTables);
  formulaValueOf(crossSource, crossSource.rows[0], "cross-count", cache, undefined, crossTables);
});

 console.log("\nrich-text layout: 800px, body 16px, sans");
const style = canvasVariantStyle("body", 16, "sans", "left", 800);
const measureText = fixedMeasure();
const text1k = "The quick brown fox jumps over the lazy dog. ".repeat(24);
const text10k = "The quick brown fox jumps over the lazy dog. ".repeat(240);
measure("1k characters", 60, () => layoutRichText([{ insert: text1k }], style, 800, measureText));
measure("10k characters", 20, () => layoutRichText([{ insert: text10k }], style, 800, measureText));

console.log("\nflow index: visible range (800px window)");
function entries(count: number): FlowLayoutEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `b${index}`,
    index,
    kind: "paragraph",
    text: "row",
    height: 24,
    indent: 0,
  }));
}
const index1k = new FlowLayoutIndex(entries(1_000));
const index10k = new FlowLayoutIndex(entries(10_000));
measure("1k blocks", 2_000, () => index1k.visibleRange(12_000, 12_800));
measure("10k blocks", 2_000, () => index10k.visibleRange(120_000, 120_800));
