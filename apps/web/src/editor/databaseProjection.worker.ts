import {
  projectRows,
  type DatabaseData,
  type Field,
  type ProjectedRow,
  type Row,
  type RowMatch,
  type View,
} from "@visionary/core";
import { decodeDatabaseColumns, type ColumnarDatabase } from "./databaseColumns";
import { loadRowSortWasm, sortNumericIndices } from "./rowSortWasm";

interface ProjectionRequest {
  key: string;
  columns?: ColumnarDatabase;
  rows?: Row[];
  view: View;
  query?: string;
}

let cachedDatabase: DatabaseData | null = null;
let rowIndexById = new Map<string, number>();
const wasmReady = loadRowSortWasm();

function adoptDatabase(columns: ColumnarDatabase | undefined, rows: Row[] | undefined): DatabaseData {
  if (columns) {
    cachedDatabase = decodeDatabaseColumns(columns);
    rowIndexById = new Map(cachedDatabase.rows.map((row, index) => [row.id, index]));
  }
  if (rows && rows.length > 0) {
    if (!cachedDatabase) throw new Error("projection worker has no database");
    for (const row of rows) {
      const index = rowIndexById.get(row.id);
      if (index === undefined) throw new Error(`projection worker has no row ${row.id}`);
      cachedDatabase.rows[index] = row;
    }
  }
  if (!cachedDatabase) throw new Error("projection worker has no database");
  return cachedDatabase;
}

function numericPlan(
  database: DatabaseData,
  view: View,
  query: string | undefined,
): { fields: Field[]; directions: boolean[] } | null {
  if (view.type === "search" && (query ?? view.config.searchText).trim().length > 0) return null;
  const sorts = view.config.sorts;
  if (sorts.length === 0) return null;
  const fields: Field[] = [];
  const directions: boolean[] = [];
  for (const sort of sorts) {
    const field = database.fields.find((item) => item.id === sort.fieldId);
    if (field?.type !== "number") return null;
    fields.push(field);
    directions.push(sort.direction === "desc");
  }
  return { fields, directions };
}

function respond(key: string, projected: ProjectedRow[]): void {
  const indices = new Uint32Array(projected.length);
  const scores = new Float64Array(projected.length);
  const matches: RowMatch[][] = [];
  let hasMatches = false;
  for (let index = 0; index < projected.length; index += 1) {
    const entry = projected[index];
    const rowIndex = rowIndexById.get(entry.row.id);
    if (rowIndex === undefined) throw new Error("projected row is not in the cached database");
    indices[index] = rowIndex;
    scores[index] = entry.score;
    matches.push(entry.matches);
    if (entry.matches.length > 0) hasMatches = true;
  }
  self.postMessage({ key, indices, scores, ...(hasMatches ? { matches } : {}) });
}

self.onmessage = async (event: MessageEvent<ProjectionRequest>) => {
  const { key, columns, rows, view, query } = event.data;
  try {
    const current = adoptDatabase(columns, rows);
    const plan = numericPlan(current, view, query);
    let projected: ProjectedRow[];
    if (!plan) {
      projected = projectRows(current, view, { query }).rows;
    } else {
      const wasm = await wasmReady;
      if (!wasm) {
        projected = projectRows(current, view, { query }).rows;
      } else {
        const unsortedView = {
          ...view,
          config: { ...view.config, sorts: [] },
        } as View;
        projected = projectRows(current, unsortedView, { query }).rows;
        const keys = plan.fields.map(() => new Float64Array(projected.length));
        let numeric = true;
        for (let index = 0; index < projected.length && numeric; index += 1) {
          for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
            const value = projected[index].row.cells[plan.fields[keyIndex].id];
            if (typeof value !== "number" || !Number.isFinite(value)) {
              numeric = false;
              break;
            }
            keys[keyIndex][index] = value;
          }
        }
        const order = numeric
          ? sortNumericIndices(wasm, keys, plan.directions)
          : null;
        if (!order) {
          projected = projectRows(current, view, { query }).rows;
        } else {
          const sorted: ProjectedRow[] = new Array(projected.length);
          for (let index = 0; index < order.length; index += 1) {
            sorted[index] = projected[order[index]];
          }
          projected = sorted;
        }
      }
    }
    respond(key, projected);
  } catch (error) {
    self.postMessage({ key, error: error instanceof Error ? error.message : String(error) });
  }
};
