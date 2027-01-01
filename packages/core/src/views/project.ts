import type {
  Attachment,
  CalendarView,
  CellValue,
  ConditionalColorRule,
  DatabaseData,
  DateField,
  Field,
  FilterGroup,
  FilterRule,
  GanttView,
  GridView,
  KanbanView,
  Row,
  SelectOption,
  PersonValue,
  LinkValue,
  SortSpec,
  View,
} from "../schema.js";
import { formulaValueOf, type FormulaValue } from "../formula.js";

export interface RowMatch {
  fieldId: string;
  fieldName: string;
  snippet: string;
  score: number;
}

export interface ProjectedRow {
  row: Row;
  score: number;
  matches: RowMatch[];
}

export interface RowProjection {
  databaseId: string;
  viewId: string;
  viewType: View["type"];
  rows: ProjectedRow[];
}

export interface KanbanGroup {
  key: string;
  label: string;
  color: string | null;
  rows: ProjectedRow[];
}

export interface GridGroup {
  key: string;
  fieldId: string;
  label: string;
  color: string | null;
  rows: ProjectedRow[];
  children: GridGroup[];
}

export interface CalendarDay {
  date: string;
  rows: ProjectedRow[];
}

export interface GanttBar {
  row: Row;
  start: string;
  end: string;
  progress: number;
  spanDays: number;
}

export interface GanttProjection {
  range: { start: string; end: string } | null;
  bars: GanttBar[];
  unscheduled: RowProjection["rows"];
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface ProjectRowsOptions {
  /**
   * Session-local quick query. When present it is the complete query for every
   * layout and overrides a saved search view query, including with `""`.
   */
  query?: string;
}

/**
 * Projects rows through `filters → query → sorts`.
 *
 * Without `options.query`, a saved `searchText` applies only to dedicated
 * search views, preserving the pre-quick-query contract for other layouts.
 */
export function projectRows(
  database: DatabaseData,
  view: View,
  options: ProjectRowsOptions = {},
): RowProjection {
  const fieldById = new Map(database.fields.map((field) => [field.id, field]));
  const formulaCache = new Map<string, FormulaValue>();
  const filtered = database.rows.filter((row) =>
    matchesFilterGroup(row, view.config.filters, fieldById, database, formulaCache),
  );
  const query =
    options.query !== undefined
      ? normalizeText(options.query.trim())
      : view.type === "search"
        ? normalizeText(view.config.searchText.trim())
        : "";

  let projected: ProjectedRow[];
  if (view.type === "search") {
    projected =
      query.length === 0
        ? filtered.map((row) => ({ row, score: 0, matches: [] }))
        : searchRows(filtered, database, query, formulaCache);
  } else if (query.length === 0) {
    projected = filtered.map((row) => ({ row, score: 0, matches: [] }));
  } else {
    projected = filtered
      .filter((row) => matchesQuickQuery(row, database.fields, query, database, formulaCache))
      .map((row) => ({ row, score: 0, matches: [] }));
  }

  const sorts = view.config.sorts;
  if (sorts.length > 0) {
    sortProjectedRows(projected, sorts, fieldById, database, formulaCache);
  } else if (view.type === "search" && query.length > 0) {
    projected.sort((left, right) => right.score - left.score);
  }

  return {
    databaseId: database.id,
    viewId: view.id,
    viewType: view.type,
    rows: projected,
  };
}

/** Matches a pre-normalized quick query against every field of a row. */
export function effectiveCellValue(
  database: DatabaseData,
  row: Row,
  field: Field,
  formulaCache?: Map<string, FormulaValue>,
): CellValue {
  if (field.type === "formula") {
    return formulaValueOf(database, row, field.id, formulaCache);
  }
  return row.cells[field.id] ?? null;
}

export function matchesQuickQuery(
  row: Row,
  fields: Field[],
  query: string,
  database?: DatabaseData,
  formulaCache?: Map<string, FormulaValue>,
): boolean {
  if (query.length === 0) return true;
  for (const field of fields) {
    const value =
      field.type === "formula" && database
        ? effectiveCellValue(database, row, field, formulaCache)
        : row.cells[field.id];
    if (value === null || value === undefined) continue;
    const text = cellText(field, value);
    if (text && normalizeText(text).includes(query)) return true;
  }
  return false;
}

export function matchesFilterGroup(
  row: Row,
  group: FilterGroup,
  fieldById: Map<string, Field>,
  database?: DatabaseData,
  formulaCache?: Map<string, FormulaValue>,
): boolean {
  if (group.rules.length === 0) return true;
  const values = group.rules.map((rule) => {
    if ("fieldId" in rule) return matchesFilterRule(row, rule, fieldById, database, formulaCache);
    return matchesFilterGroup(row, rule, fieldById, database, formulaCache);
  });
  return group.op === "and" ? values.every(Boolean) : values.some(Boolean);
}

export function matchesFilterRule(
  row: Row,
  rule: FilterRule,
  fieldById: Map<string, Field>,
  database?: DatabaseData,
  formulaCache?: Map<string, FormulaValue>,
): boolean {
  const field = fieldById.get(rule.fieldId);
  if (!field) return true;
  const value =
    field.type === "formula" && database
      ? effectiveCellValue(database, row, field, formulaCache)
      : (row.cells[field.id] ?? null);
  const operator = rule.operator;

  if (operator === "isEmpty") return isCellEmpty(value);
  if (operator === "isNotEmpty") return !isCellEmpty(value);

  if (field.type === "text" || field.type === "url") {
    const text = normalizeText(typeof value === "string" ? value : "");
    const expected = normalizeText(String(rule.value ?? ""));
    if (operator === "contains") return text.includes(expected);
    if (operator === "notContains") return !text.includes(expected);
    if (operator === "eq") return text === expected;
    if (operator === "neq") return text !== expected;
    return false;
  }

  if (field.type === "formula") {
    if (typeof value === "number") {
      const expected = typeof rule.value === "number" ? rule.value : Number(rule.value);
      if (!Number.isFinite(expected)) return false;
      if (operator === "eq") return value === expected;
      if (operator === "neq") return value !== expected;
      if (operator === "gt") return value > expected;
      if (operator === "gte") return value >= expected;
      if (operator === "lt") return value < expected;
      if (operator === "lte") return value <= expected;
      return false;
    }
    if (typeof value === "boolean") {
      const expected = rule.value === true || String(rule.value).toLowerCase() === "true";
      return operator === "eq" ? value === expected : operator === "neq" ? value !== expected : false;
    }
    const text = normalizeText(cellText(field, value));
    const expected = normalizeText(String(rule.value ?? ""));
    if (operator === "contains") return text.includes(expected);
    if (operator === "notContains") return !text.includes(expected);
    if (operator === "eq") return text === expected;
    if (operator === "neq") return text !== expected;
    return false;
  }

  if (field.type === "person" || field.type === "link") {
    const text = normalizeText(cellText(field, value));
    const expected = normalizeText(String(rule.value ?? ""));
    if (operator === "contains") return text.includes(expected);
    if (operator === "notContains") return !text.includes(expected);
    if (operator === "eq") return text === expected;
    if (operator === "neq") return text !== expected;
    return false;
  }

  if (field.type === "number") {
    const number = typeof value === "number" ? value : null;
    const expected = typeof rule.value === "number" ? rule.value : Number.NaN;
    if (number === null || Number.isNaN(expected)) return false;
    if (operator === "eq") return number === expected;
    if (operator === "neq") return number !== expected;
    if (operator === "gt") return number > expected;
    if (operator === "gte") return number >= expected;
    if (operator === "lt") return number < expected;
    if (operator === "lte") return number <= expected;
    return false;
  }

  if (field.type === "checkbox") {
    const checked = value === true;
    if (operator === "eq") return checked === (rule.value === true);
    return false;
  }

  if (field.type === "singleSelect") {
    if (operator === "eq") return value === rule.value;
    if (operator === "neq") return value !== rule.value;
    return false;
  }

  if (field.type === "multiSelect") {
    const selected = Array.isArray(value) ? value.map(String) : [];
    const expected = Array.isArray(rule.value) ? rule.value.map(String) : [];
    if (operator === "eq") return expected.every((id) => selected.includes(String(id)));
    if (operator === "neq") return !expected.every((id) => selected.includes(String(id)));
    return false;
  }

  if (field.type === "date") {
    const date = typeof value === "string" && DATE_PATTERN.test(value) ? value : "";
    const expected = typeof rule.value === "string" ? rule.value : "";
    if (operator === "eq") return date === expected;
    if (operator === "neq") return date !== expected;
    if (operator === "before") return date !== "" && date < expected;
    if (operator === "after") return date !== "" && date > expected;
    return false;
  }

  return false;
}

export function isCellEmpty(value: CellValue | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function normalizeText(value: string): string {
  return value.normalize("NFKC").toLowerCase();
}

function searchRows(
  rows: Row[],
  database: DatabaseData,
  query: string,
  formulaCache: Map<string, FormulaValue>,
): ProjectedRow[] {
  if (query.length === 0) {
    return rows.map((row) => ({ row, score: 0, matches: [] }));
  }
  const result: ProjectedRow[] = [];
  for (const row of rows) {
    const matches: RowMatch[] = [];
    let score = 0;
    for (const field of database.fields) {
      const value = effectiveCellValue(database, row, field, formulaCache);
      if (value === null || value === undefined) continue;
      const text = cellText(field, value);
      if (!text) continue;
      const normalized = normalizeText(text);
      const index = normalized.indexOf(query);
      if (index < 0) continue;
      const matchScore = normalized === query ? 100 : index === 0 ? 50 : 10;
      score += matchScore;
      const from = Math.max(0, index - 24);
      const to = Math.min(text.length, index + query.length + 40);
      matches.push({
        fieldId: field.id,
        fieldName: field.name,
        snippet: text.slice(from, to),
        score: matchScore,
      });
    }
    if (matches.length > 0) result.push({ row, score, matches });
  }
  return result;
}

export function cellText(field: Field, value: CellValue): string {
  if (value === null) return "";
  if (field.type === "text" || field.type === "url") return String(value);
  if (field.type === "number") return String(value);
  if (field.type === "checkbox") return value === true ? "true" : "false";
  if (field.type === "date") return String(value);
  if (field.type === "singleSelect") {
    return field.config.options.find((option) => option.id === value)?.label ?? "";
  }
  if (field.type === "multiSelect") {
    if (!Array.isArray(value)) return "";
    return (value as string[])
      .map((id) => field.config.options.find((option) => option.id === id)?.label ?? id)
      .join(", ");
  }
  if (field.type === "attachment") {
    if (!Array.isArray(value)) return "";
    return (value as Attachment[]).map((attachment) => attachment.name).join(", ");
  }
  if (field.type === "person") {
    if (Array.isArray(value)) return (value as PersonValue[]).map((person) => person.name).join(", ");
    if (value && typeof value === "object") return (value as PersonValue).name ?? "";
    return String(value);
  }
  if (field.type === "link") {
    if (value && typeof value === "object") {
      const link = value as LinkValue;
      return link.text || link.url;
    }
    return String(value);
  }
  if (field.type === "formula") return value === null ? "" : String(value);
  return "";
}

function sortProjectedRows(
  rows: ProjectedRow[],
  sorts: SortSpec[],
  fieldById: Map<string, Field>,
  database: DatabaseData,
  formulaCache: Map<string, FormulaValue>,
): void {
  rows.sort((left, right) => {
    for (const sort of sorts) {
      const field = fieldById.get(sort.fieldId);
      if (!field) continue;
      const leftValue = effectiveCellValue(database, left.row, field, formulaCache);
      const rightValue = effectiveCellValue(database, right.row, field, formulaCache);
      const leftEmpty = isCellEmpty(leftValue);
      const rightEmpty = isCellEmpty(rightValue);
      if (leftEmpty && rightEmpty) continue;
      if (leftEmpty) return 1;
      if (rightEmpty) return -1;
      const comparison = compareCells(field, leftValue, rightValue);
      if (comparison !== 0) return sort.direction === "asc" ? comparison : -comparison;
    }
    return 0;
  });
}

function compareCells(field: Field, left: CellValue | undefined, right: CellValue | undefined): number {
  const leftEmpty = isCellEmpty(left);
  const rightEmpty = isCellEmpty(right);
  if (leftEmpty && rightEmpty) return 0;
  if (leftEmpty) return 1;
  if (rightEmpty) return -1;

  if (field.type === "number") {
    return Number(left) - Number(right);
  }
  if (field.type === "checkbox") {
    return Number(left === true) - Number(right === true);
  }
  if (field.type === "date" || field.type === "text" || field.type === "url") {
    return compareCodeUnits(String(left), String(right));
  }
  if (field.type === "formula") {
    if (typeof left === "number" && typeof right === "number") return left - right;
    if (typeof left === "boolean" && typeof right === "boolean") {
      return Number(left) - Number(right);
    }
    return compareCodeUnits(cellText(field, left ?? null), cellText(field, right ?? null));
  }
  if (field.type === "person" || field.type === "link") {
    return compareCodeUnits(cellText(field, left ?? null), cellText(field, right ?? null));
  }
  if (field.type === "singleSelect") {
    return optionIndex(field, left) - optionIndex(field, right);
  }
  if (field.type === "multiSelect") {
    const leftValues = Array.isArray(left) ? (left as string[]) : [];
    const rightValues = Array.isArray(right) ? (right as string[]) : [];
    const first =
      optionIndex(field, leftValues[0] ?? null) - optionIndex(field, rightValues[0] ?? null);
    if (first !== 0) return first;
    return leftValues.length - rightValues.length;
  }
  if (field.type === "attachment") {
    const leftName = Array.isArray(left) ? (left as Attachment[])[0]?.name ?? "" : "";
    const rightName = Array.isArray(right) ? (right as Attachment[])[0]?.name ?? "" : "";
    return compareCodeUnits(leftName, rightName);
  }
  return 0;
}

function optionIndex(field: Field, value: CellValue | string | null | undefined): number {
  if (value === null || value === undefined) return Number.MAX_SAFE_INTEGER;
  const options = selectOptions(field);
  const index = options.findIndex((option) => option.id === value);
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

function selectOptions(field: Field): SelectOption[] {
  if (field.type === "singleSelect" || field.type === "multiSelect") return field.config.options;
  return [];
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function buildKanbanGroups(
  database: DatabaseData,
  view: KanbanView,
  projection: RowProjection,
): KanbanGroup[] {
  const field = database.fields.find((item) => item.id === view.config.groupByFieldId);
  if (!field || field.type !== "singleSelect") return [];
  const groups: KanbanGroup[] = field.config.options.map((option) => ({
    key: option.id,
    label: option.label,
    color: option.color,
    rows: [],
  }));
  const noValue: KanbanGroup = { key: "", label: "No value", color: null, rows: [] };
  for (const projected of projection.rows) {
    const value = projected.row.cells[field.id];
    const group = groups.find((item) => item.key === value);
    if (group) group.rows.push(projected);
    else noValue.rows.push(projected);
  }
  return [...groups, noValue];
}

export function resolveGroupFieldIds(view: {
  config: { groupByFieldIds?: string[]; groupByFieldId?: string | null };
}): string[] {
  if (Array.isArray(view.config.groupByFieldIds)) {
    return [...new Set(view.config.groupByFieldIds)];
  }
  if (view.config.groupByFieldId) return [view.config.groupByFieldId];
  return [];
}

export function buildGridGroups(
  database: DatabaseData,
  view: GridView,
  projection: RowProjection,
): GridGroup[] | null {
  const fieldIds = resolveGroupFieldIds(view);
  if (fieldIds.length === 0) return null;
  const groupFields = fieldIds
    .map((id) => database.fields.find((field) => field.id === id))
    .filter((field): field is Extract<Field, { type: "singleSelect" }> =>
      field?.type === "singleSelect",
    );
  if (groupFields.length === 0) return null;
  const build = (level: number, rows: ProjectedRow[]): GridGroup[] => {
    const field = groupFields[level];
    if (!field) return [];
    const groups: GridGroup[] = field.config.options.map((option) => ({
      key: option.id,
      fieldId: field.id,
      label: option.label,
      color: option.color,
      rows: [],
      children: [],
    }));
    const noValue: GridGroup = {
      key: "__none__",
      fieldId: field.id,
      label: "No value",
      color: null,
      rows: [],
      children: [],
    };
    for (const projected of rows) {
      const value = projected.row.cells[field.id];
      const group = groups.find((item) => item.key === value);
      if (group) group.rows.push(projected);
      else noValue.rows.push(projected);
    }
    if (noValue.rows.length > 0) groups.push(noValue);
    if (level < groupFields.length - 1) {
      for (const group of groups) {
        const children = build(level + 1, group.rows);
        group.children = children;
        group.rows = [];
      }
    }
    return groups;
  };
  return build(0, projection.rows);
}

export function gridGroupCount(group: GridGroup): number {
  if (group.children.length === 0) return group.rows.length;
  return group.children.reduce((sum, child) => sum + gridGroupCount(child), 0);
}

export function matchingConditionalColor(
  row: Row,
  rules: ConditionalColorRule[],
  fieldById: Map<string, Field>,
  database?: DatabaseData,
  formulaCache?: Map<string, FormulaValue>,
): ConditionalColorRule | null {
  for (const rule of rules) {
    if (matchesFilterRule(row, rule, fieldById, database, formulaCache)) return rule;
  }
  return null;
}

export function buildCalendarDays(
  database: DatabaseData,
  view: CalendarView,
  projection: RowProjection,
  month: string,
): CalendarDay[] {
  const field = database.fields.find((item) => item.id === view.config.dateFieldId);
  if (!field || field.type !== "date") return [];
  if (!/^\d{4}-\d{2}$/.test(month)) return [];
  const [yearText, monthText] = month.split("-");
  const year = Number(yearText);
  const monthIndex = Number(monthText) - 1;
  const first = new Date(year, monthIndex, 1);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  const leading = (first.getDay() + 6) % 7;
  const dayCount = Math.ceil((leading + daysInMonth) / 7) * 7;
  const result: CalendarDay[] = [];
  for (let index = 0; index < dayCount; index += 1) {
    const dayNumber = index - leading + 1;
    const date = new Date(year, monthIndex, dayNumber);
    const iso = formatDate(date);
    const rows = projection.rows.filter((projected) => projected.row.cells[field.id] === iso);
    result.push({ date: iso, rows });
  }
  return result;
}

export function buildGantt(
  database: DatabaseData,
  view: GanttView,
  projection: RowProjection,
): GanttProjection {
  const startField = database.fields.find((item) => item.id === view.config.startFieldId);
  const endField = database.fields.find((item) => item.id === view.config.endFieldId);
  const progressField = database.fields.find((item) => item.id === view.config.progressFieldId);
  if (!startField || startField.type !== "date" || !endField || endField.type !== "date") {
    return { range: null, bars: [], unscheduled: projection.rows };
  }
  const unscheduled: ProjectedRow[] = [];
  const bars: GanttBar[] = [];
  for (const projected of projection.rows) {
    const startValue = projected.row.cells[startField.id];
    const endValue = projected.row.cells[endField.id];
    if (typeof startValue !== "string" || typeof endValue !== "string") {
      unscheduled.push(projected);
      continue;
    }
    const start = startValue <= endValue ? startValue : endValue;
    const end = startValue <= endValue ? endValue : startValue;
    if (!DATE_PATTERN.test(start) || !DATE_PATTERN.test(end)) {
      unscheduled.push(projected);
      continue;
    }
    const progressValue = progressField ? projected.row.cells[progressField.id] : 0;
    const progress =
      typeof progressValue === "number" && Number.isFinite(progressValue)
        ? Math.min(100, Math.max(0, progressValue))
        : 0;
    bars.push({
      row: projected.row,
      start,
      end,
      progress,
      spanDays: daysBetween(start, end) + 1,
    });
  }
  if (bars.length === 0) {
    return { range: null, bars: [], unscheduled };
  }
  const rangeStart = bars.reduce((min, bar) => (bar.start < min ? bar.start : min), bars[0].start);
  const rangeEnd = bars.reduce((max, bar) => (bar.end > max ? bar.end : max), bars[0].end);
  return { range: { start: rangeStart, end: rangeEnd }, bars, unscheduled };
}

export function formatDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function daysBetween(start: string, end: string): number {
  const startDate = new Date(`${start}T00:00:00`);
  const endDate = new Date(`${end}T00:00:00`);
  return Math.round((endDate.getTime() - startDate.getTime()) / 86_400_000);
}

export function dateFieldOf(view: View, database: DatabaseData): DateField | undefined {
  if (view.type !== "calendar") return undefined;
  const field = database.fields.find((item) => item.id === view.config.dateFieldId);
  return field?.type === "date" ? field : undefined;
}
