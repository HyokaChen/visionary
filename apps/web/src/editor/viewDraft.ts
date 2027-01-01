import type {
  ConditionalColorRule,
  Field,
  FilterGroup,
  FilterRule,
  SortSpec,
  View,
  ViewConfigPatch,
} from "@visionary/core";

export type DraftConfig = Record<string, unknown>;

/**
 * In-memory, per-view configuration draft. Nothing here touches Loro; the
 * editor previews `draft` and applies only `diffViewDraft` output.
 */
export interface ViewConfigDraft {
  viewId: string;
  viewType: View["type"];
  /** Latest persisted config observed at the last reconcile. Diff baseline. */
  saved: DraftConfig;
  /** Preview config used by projection and menus. */
  draft: DraftConfig;
  /** Prior saved config, used to detect remote changes of dirty keys. */
  observed: DraftConfig;
  dirtyKeys: Set<string>;
  conflicts: Set<string>;
}

const BASE_KEYS = ["visibleFieldIds", "filters", "sorts", "searchText"] as const;
const GRID_KEYS = [
  "fieldWidths",
  "rowHeight",
  "groupByFieldId",
  "groupByFieldIds",
  "collapsedGroupIds",
  "conditionalColors",
  "columnColors",
  "frozenFieldId",
  "fieldGroups",
] as const;

export function viewDraftKeys(type: View["type"]): string[] {
  switch (type) {
    case "grid":
      return [...BASE_KEYS, ...GRID_KEYS];
    case "gallery":
      return [...BASE_KEYS, "coverFieldId"];
    case "form":
      return [...BASE_KEYS, "formFieldIds", "requiredFieldIds"];
    case "gantt":
      return [...BASE_KEYS, "startFieldId", "endFieldId", "progressFieldId"];
    case "kanban":
      return [...BASE_KEYS, "groupByFieldId"];
    case "calendar":
      return [...BASE_KEYS, "dateFieldId"];
    case "search":
      return [...BASE_KEYS];
  }
}

export function fieldWidthDraftKey(fieldId: string): string {
  return `fieldWidths.${fieldId}`;
}

export function isFieldWidthDraftKey(key: string): boolean {
  return key.startsWith("fieldWidths.");
}

function fieldWidths(config: DraftConfig): Record<string, number> {
  const value = config.fieldWidths;
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, number>)
    : {};
}

export function draftValue(config: DraftConfig, key: string): unknown {
  if (isFieldWidthDraftKey(key)) {
    return fieldWidths(config)[key.slice("fieldWidths.".length)];
  }
  return key in config ? config[key] : undefined;
}

function writeDraftValue(config: DraftConfig, key: string, value: unknown): void {
  if (isFieldWidthDraftKey(key)) {
    const id = key.slice("fieldWidths.".length);
    const widths = { ...fieldWidths(config) };
    if (value === undefined || value === null) delete widths[id];
    else widths[id] = Number(value);
    config.fieldWidths = widths;
    return;
  }
  if (value === undefined) delete config[key];
  else config[key] = value;
}

function canonical(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "number") return Number.isNaN(value) ? "NaN" : String(value);
  if (typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
}

export function draftValuesEqual(left: unknown, right: unknown): boolean {
  return canonical(left) === canonical(right);
}

export function createViewDraft(view: View): ViewConfigDraft {
  const config = structuredClone(view.config) as unknown as DraftConfig;
  return {
    viewId: view.id,
    viewType: view.type,
    saved: structuredClone(config),
    draft: structuredClone(config),
    observed: structuredClone(config),
    dirtyKeys: new Set(),
    conflicts: new Set(),
  };
}

function plainClone<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => plainClone(item)) as T;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, item]) => [
      key,
      plainClone(item),
    ]),
  ) as T;
}

export function setDraftValue(draft: ViewConfigDraft, key: string, value: unknown): void {
  if (key === "searchText") return;
  if (isFieldWidthDraftKey(key)) {
    if (draft.viewType !== "grid") return;
  } else if (!viewDraftKeys(draft.viewType).includes(key)) {
    return;
  }
  writeDraftValue(
    draft.draft,
    key,
    isFieldWidthDraftKey(key) ? value : plainClone(value),
  );
  if (draftValuesEqual(draftValue(draft.draft, key), draftValue(draft.saved, key))) {
    draft.dirtyKeys.delete(key);
    draft.conflicts.delete(key);
  } else {
    draft.dirtyKeys.add(key);
  }
}

export function setDraftFieldWidth(
  draft: ViewConfigDraft,
  fieldId: string,
  width: number | null,
): void {
  setDraftValue(draft, fieldWidthDraftKey(fieldId), width);
}

function removesOnNull(type: View["type"], key: string): boolean {
  if (key === "groupByFieldId") return type === "grid";
  return (
    key === "rowHeight" ||
    key === "groupByFieldIds" ||
    key === "collapsedGroupIds" ||
    key === "conditionalColors" ||
    key === "columnColors" ||
    key === "frozenFieldId" ||
    key === "fieldGroups"
  );
}

export function applyPatchToDraft(draft: ViewConfigDraft, patch: ViewConfigPatch): void {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === "fieldWidths") {
      if (draft.viewType !== "grid") continue;
      for (const [fieldId, width] of Object.entries(
        value as Record<string, number | null>,
      )) {
        setDraftFieldWidth(draft, fieldId, width);
      }
      continue;
    }
    if (key === "searchText") continue;
    if (!viewDraftKeys(draft.viewType).includes(key)) continue;
    setDraftValue(
      draft,
      key,
      value === null && removesOnNull(draft.viewType, key) ? undefined : value,
    );
  }
}

export function diffViewDraft(draft: ViewConfigDraft): ViewConfigPatch {
  const patch: Record<string, unknown> = {};
  for (const key of viewDraftKeys(draft.viewType)) {
    if (key === "fieldWidths" || key === "searchText") continue;
    const before = draftValue(draft.saved, key);
    const after = draftValue(draft.draft, key);
    if (draftValuesEqual(before, after)) continue;
    patch[key] = after === undefined ? null : after;
  }
  const widths: Record<string, number | null> = {};
  const savedWidths = fieldWidths(draft.saved);
  const draftWidths = fieldWidths(draft.draft);
  const ids = new Set([...Object.keys(savedWidths), ...Object.keys(draftWidths)]);
  for (const id of ids) {
    const before = savedWidths[id];
    const after = draftWidths[id];
    if (draftValuesEqual(before, after)) continue;
    widths[id] = after === undefined ? null : after;
  }
  if (Object.keys(widths).length > 0) patch.fieldWidths = widths;
  return patch as ViewConfigPatch;
}

function fieldIdsOf(fields: Field[]): Set<string> {
  return new Set(fields.map((field) => field.id));
}

function pruneFilters(group: FilterGroup, known: Set<string>): FilterGroup {
  const rules: (FilterGroup | FilterRule)[] = [];
  for (const rule of group.rules) {
    if ("fieldId" in rule) {
      if (known.has(rule.fieldId)) rules.push(rule);
    } else {
      rules.push(pruneFilters(rule, known));
    }
  }
  return { op: group.op, rules };
}

function pruneConfig(config: DraftConfig, known: Set<string>): void {
  const keep = (value: unknown): string[] =>
    Array.isArray(value)
      ? [...new Set(value.filter((id): id is string => typeof id === "string" && known.has(id)))]
      : [];

  if (Array.isArray(config.visibleFieldIds)) {
    config.visibleFieldIds = keep(config.visibleFieldIds);
  }
  if (Array.isArray(config.formFieldIds)) {
    config.formFieldIds = keep(config.formFieldIds);
  }
  if (Array.isArray(config.requiredFieldIds)) {
    const formIds = new Set(
      Array.isArray(config.formFieldIds) ? (config.formFieldIds as string[]) : [],
    );
    config.requiredFieldIds = keep(config.requiredFieldIds).filter((id) => formIds.has(id));
  }
  if (Array.isArray(config.sorts)) {
    config.sorts = (config.sorts as SortSpec[]).filter((sort) => known.has(sort.fieldId));
  }
  const filters = config.filters;
  if (filters && typeof filters === "object" && !Array.isArray(filters)) {
    config.filters = pruneFilters(filters as FilterGroup, known);
  }
  if (Array.isArray(config.conditionalColors)) {
    config.conditionalColors = (config.conditionalColors as ConditionalColorRule[]).filter(
      (rule) => known.has(rule.fieldId),
    );
  }
  const colors = config.columnColors;
  if (colors && typeof colors === "object" && !Array.isArray(colors)) {
    config.columnColors = Object.fromEntries(
      Object.entries(colors as Record<string, string>).filter(([id]) => known.has(id)),
    );
  }
  if (Array.isArray(config.groupByFieldIds)) {
    config.groupByFieldIds = keep(config.groupByFieldIds);
  }
  if (Array.isArray(config.fieldGroups)) {
    config.fieldGroups = (config.fieldGroups as { fieldIds: string[] }[])
      .map((group) => ({ ...group, fieldIds: keep(group.fieldIds) }))
      .filter((group) => group.fieldIds.length > 0);
  }
  for (const key of [
    "groupByFieldId",
    "coverFieldId",
    "startFieldId",
    "endFieldId",
    "progressFieldId",
    "dateFieldId",
    "frozenFieldId",
  ]) {
    const value = config[key];
    if (typeof value === "string" && !known.has(value)) config[key] = null;
  }
  if ("fieldWidths" in config) {
    const widths = { ...fieldWidths(config) };
    for (const id of Object.keys(widths)) {
      if (!known.has(id)) delete widths[id];
    }
    config.fieldWidths = widths;
  }
}

function allDraftKeys(draft: ViewConfigDraft, latest: DraftConfig): string[] {
  const keys = viewDraftKeys(draft.viewType).filter((key) => key !== "fieldWidths");
  const ids = new Set([
    ...Object.keys(fieldWidths(draft.draft)),
    ...Object.keys(fieldWidths(draft.saved)),
    ...Object.keys(fieldWidths(draft.observed)),
    ...Object.keys(fieldWidths(latest)),
  ]);
  return [...keys, ...[...ids].map(fieldWidthDraftKey)];
}

/**
 * Rebases a draft onto the latest persisted config. Untouched keys follow the
 * remote value; dirty keys stay local unless the same key changed remotely and
 * still differs, which raises an explicit conflict.
 */
export function reconcileViewDraft(
  draft: ViewConfigDraft,
  latestSaved: View["config"],
  fields: Field[],
): void {
  const latest = structuredClone(latestSaved) as unknown as DraftConfig;
  const known = fieldIdsOf(fields);
  pruneConfig(draft.draft, known);
  pruneConfig(draft.observed, known);

  for (const key of ["visibleFieldIds", "formFieldIds"] as const) {
    if (!draft.dirtyKeys.has(key)) continue;
    const previous = draftValue(draft.observed, key);
    const next = draftValue(latest, key);
    const current = draftValue(draft.draft, key);
    if (!Array.isArray(previous) || !Array.isArray(next) || !Array.isArray(current)) continue;
    const knownIds = new Set(previous.filter((id): id is string => typeof id === "string"));
    for (const id of next) {
      if (typeof id === "string" && !knownIds.has(id) && !current.includes(id)) current.push(id);
    }
  }

  for (const key of allDraftKeys(draft, latest)) {
    const latestValue = draftValue(latest, key);
    const observedValue = draftValue(draft.observed, key);
    const localValue = draftValue(draft.draft, key);
    if (draft.dirtyKeys.has(key)) {
      if (
        !draftValuesEqual(latestValue, observedValue) &&
        !draftValuesEqual(localValue, latestValue)
      ) {
        draft.conflicts.add(key);
      } else if (draftValuesEqual(localValue, latestValue)) {
        draft.dirtyKeys.delete(key);
        draft.conflicts.delete(key);
      }
      continue;
    }
    draft.conflicts.delete(key);
    writeDraftValue(draft.draft, key, latestValue);
  }

  draft.saved = latest;
  draft.observed = structuredClone(latest);
}

export function resetViewDraft(draft: ViewConfigDraft, latestSaved: View["config"]): void {
  const config = structuredClone(latestSaved) as unknown as DraftConfig;
  draft.saved = structuredClone(config);
  draft.observed = structuredClone(config);
  draft.draft = structuredClone(config);
  draft.dirtyKeys.clear();
  draft.conflicts.clear();
}

export function draftKeyLabel(key: string, fields: Field[]): string {
  if (isFieldWidthDraftKey(key)) {
    const id = key.slice("fieldWidths.".length);
    const field = fields.find((item) => item.id === id);
    return `${field?.name ?? "Column"} width`;
  }
  const labels: Record<string, string> = {
    visibleFieldIds: "Visible fields",
    filters: "Filters",
    sorts: "Sorts",
    searchText: "Saved query",
    rowHeight: "Row height",
    groupByFieldId: "Group field",
    groupByFieldIds: "Grouping",
    collapsedGroupIds: "Collapsed groups",
    conditionalColors: "Conditional colors",
    columnColors: "Column fills",
    coverFieldId: "Cover field",
    formFieldIds: "Form fields",
    requiredFieldIds: "Required fields",
    startFieldId: "Start date",
    endFieldId: "End date",
    progressFieldId: "Progress field",
    dateFieldId: "Date field",
  };
  return labels[key] ?? key;
}
