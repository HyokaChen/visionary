import type {
  CanvasBlock,
  CanvasCrop,
  CanvasGroupBlock,
  CanvasImageBlock,
  CanvasMediaBlock,
  CanvasShapeBlock,
  CanvasTextBlock,
  CellValue,
  ConditionalColorRule,
  DatabaseBlock,
  DatabaseData,
  DeltaOp,
  DocumentKind,
  DocumentSnapshot,
  Field,
  FieldGroup,
  FilterGroup,
  FlowBlock,
  Manifest,
  Page,
  RootBlock,
  Row,
  SelectOption,
  SortSpec,
  TextFlowType,
  TextMarks,
  View,
  ViewBaseConfig,
} from "./schema.js";
import { TEXT_FLOW_TYPES } from "./schema.js";
import {
  LoroDoc,
  LoroMap,
  LoroMovableList,
  LoroText,
  LoroTree,
  LoroTreeNode,
  isContainer,
} from "loro-crdt";
import type { TreeID } from "loro-crdt";
import {
  PRESENTATION_HEIGHT,
  PRESENTATION_WIDTH,
  SCHEMA_VERSION,
  createSeedDocument,
  createSeedPresentation,
  defaultDatabaseData,
  defaultDatabaseBlock,
  defaultPresentationPage,
} from "./defaults.js";

export interface LoroSnapshotOptions {
  peerId?: number | bigint | `${number}`;
  createdAt?: number;
}

const ROOT_META = "meta";
const ROOT_TITLE = "title";

const TEXT_STYLE_CONFIG: Record<string, { expand: "before" | "after" | "none" | "both" }> = {
  bold: { expand: "after" },
  italic: { expand: "after" },
  underline: { expand: "after" },
  strike: { expand: "after" },
  code: { expand: "after" },
  link: { expand: "before" },
  color: { expand: "after" },
  fontSize: { expand: "after" },
};

export function configureDocument(doc: LoroDoc): void {
  doc.configTextStyle(TEXT_STYLE_CONFIG);
}

export function normalizeDeltaForText(delta: { insert: string; attributes?: unknown }[]): {
  insert: string;
  attributes?: Record<string, unknown>;
}[] {
  const result: { insert: string; attributes?: Record<string, unknown> }[] = [];
  for (const op of delta) {
    const attributes = op.attributes;
    const cleaned: Record<string, unknown> = {};
    if (attributes && typeof attributes === "object") {
      for (const [key, value] of Object.entries(attributes)) {
        if (value !== false && value !== null && value !== undefined) {
          cleaned[key] = value;
        }
      }
    }
    const merged = result[result.length - 1];
    const attributeKeys = Object.keys(cleaned);
    if (
      merged &&
      !(attributeKeys.length === 0 && (!merged.attributes || Object.keys(merged.attributes).length === 0)) &&
      attributeKeys.length === Object.keys(merged.attributes ?? {}).length &&
      attributeKeys.every((key) => cleaned[key] === merged.attributes?.[key])
    ) {
      merged.insert += op.insert;
      continue;
    }
    result.push({
      insert: op.insert,
      ...(attributeKeys.length > 0 ? { attributes: cleaned } : {}),
    });
  }
  return result;
}

export function deltaFromLoroText(text: LoroText) {
  return normalizeDeltaForText(
    text.toDelta() as { insert: string; attributes?: unknown }[],
  );
}

interface TextSegment {
  text: string;
  attributes?: TextMarks;
}

function splitTextSegment(segments: TextSegment[], position: number): number {
  for (const [index, segment] of segments.entries()) {
    if (position < segment.text.length) {
      const right = { ...segment, text: segment.text.slice(position) };
      segments[index] = { ...segment, text: segment.text.slice(0, position) };
      segments.splice(index + 1, 0, right);
      return index + 1;
    }
    position -= segment.text.length;
  }
  return segments.length;
}

function insertTextSegment(segments: TextSegment[], position: number, text: string): void {
  const index = splitTextSegment(segments, position);
  segments.splice(index, 0, { text });
}

function deleteTextSegments(segments: TextSegment[], position: number, length: number): void {
  const start = splitTextSegment(segments, position);
  const end = splitTextSegment(segments, position + length);
  if (end > start) segments.splice(start, end - start);
}

function sameTextMarks(left: TextMarks | undefined, right: TextMarks | undefined): boolean {
  if (!left || !right) return false;
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) return false;
  return leftKeys.every((key) => left[key as keyof TextMarks] === right[key as keyof TextMarks]);
}

/**
 * Applies a Loro text-diff to an existing Delta in memory without reading the
 * whole text container. Text-only diffs preserve the marks around the edit;
 * diffs that carry attributes are rejected so callers can use the exact full
 * snapshot instead of reconstructing partial marks.
 */
export function applyTextDeltaDiff(
  delta: DeltaOp[],
  diff: { retain?: number; insert?: string; delete?: number; attributes?: unknown }[],
): DeltaOp[] | null {
  if (diff.some((op) => op.attributes !== undefined)) return null;
  const segments: TextSegment[] = delta
    .filter((op) => op.insert.length > 0)
    .map((op) => ({ text: op.insert, attributes: op.attributes as TextMarks | undefined }));
  let position = 0;
  for (const op of diff) {
    if (op.retain !== undefined) {
      position += op.retain;
    } else if (op.insert !== undefined) {
      insertTextSegment(segments, position, op.insert);
      position += op.insert.length;
    } else if (op.delete !== undefined) {
      deleteTextSegments(segments, position, op.delete);
      position += op.delete;
    }
  }
  const merged: DeltaOp[] = [];
  for (const segment of segments.filter((segment) => segment.text.length > 0)) {
    const last = merged[merged.length - 1];
    if (last && sameTextMarks(last.attributes, segment.attributes)) {
      last.insert += segment.text;
    } else {
      merged.push(
        segment.attributes
          ? { insert: segment.text, attributes: segment.attributes }
          : { insert: segment.text },
      );
    }
  }
  return merged;
}

export function applyLoroTextDelta(text: LoroText, delta: { insert: string; attributes?: unknown }[]) {
  const length = text.length;
  if (length > 0) text.delete(0, length);
  if (delta.length > 0) text.applyDelta(delta as never);
}

export function initializeDocument(doc: LoroDoc, kind: DocumentKind, options: LoroSnapshotOptions = {}): void {
  if (options.peerId !== undefined) doc.setPeerId(options.peerId);
  configureDocument(doc);

  const meta = doc.getMap(ROOT_META);
  meta.set("schemaVersion", SCHEMA_VERSION);
  meta.set("kind", kind);
  meta.set("createdAt", options.createdAt ?? Date.now());

  const title = doc.getText(ROOT_TITLE);
  if (kind === "database") title.push("Untitled database");
  else if (kind === "presentation") title.push("Untitled presentation");
  else title.push("Untitled");

  if (kind === "document") {
    const tree = doc.getTree("blocks");
    tree.enableFractionalIndex(0.001);
    for (const block of createSeedDocument()) {
      writeFlowNode(tree, block, undefined, 0);
    }
  } else if (kind === "database") {
    const databases = doc.getMap("databases");
    const main = databases.ensureMergeableMap("main");
    writeDatabaseMap(main, defaultDatabaseData("main"));
  } else {
    const presentation = doc.getMap("presentation");
    presentation.set("width", PRESENTATION_WIDTH);
    presentation.set("height", PRESENTATION_HEIGHT);
    const slides = presentation.ensureMergeableMovableList("slides");
    writeSlideMap(slides, defaultPresentationPage("slide-1"));
  }
}

export function rootMeta(doc: LoroDoc) {
  const meta = doc.getMap(ROOT_META);
  return {
    schemaVersion: meta.get("schemaVersion"),
    kind: meta.get("kind"),
    createdAt: meta.get("createdAt"),
  };
}

export function rootTitle(doc: LoroDoc): string {
  return doc.getText(ROOT_TITLE).toString();
}

export function setRootTitle(doc: LoroDoc, title: string): void {
  doc.getText(ROOT_TITLE).update(title);
}

function flowNodeId(node: LoroTreeNode): string | undefined {
  const id = node.data.get("id");
  return typeof id === "string" ? id : undefined;
}

function flowNodeType(node: LoroTreeNode): string | undefined {
  const type = node.data.get("type");
  return typeof type === "string" ? type : undefined;
}

export function findFlowNode(tree: LoroTree, id: string): LoroTreeNode | undefined {
  const visited = new Set<string>();
  const stack = [...tree.roots()];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || visited.has(flowNodeId(node) ?? node.id)) continue;
    visited.add(flowNodeId(node) ?? node.id);
    if (flowNodeId(node) === id) return node;
    stack.push(...(node.children() ?? []));
  }
  return undefined;
}

export function writeFlowNode(
  tree: LoroTree,
  block: FlowBlock,
  parentTreeId: TreeID | undefined,
  index: number,
): LoroTreeNode {
  const node = tree.createNode(parentTreeId, index);
  node.data.set("id", block.id);
  node.data.set("type", block.type);
  node.data.set("v", block.v);

  const props = node.data.ensureMergeableMap("props");
  if (block.type === "database") {
    node.data.set("databaseId", block.props.id);
    writeDatabaseMap(node.data.ensureMergeableMap("database"), block.props);
  } else if (block.type === "container") {
    props.set("role", block.props.role);
  } else if (block.type === "todo") {
    props.set("align", block.props.align);
    props.set("checked", block.props.checked);
  } else if (block.type !== "divider") {
    props.set("align", block.props.align);
  }

  if (block.type !== "divider" && block.type !== "container" && block.type !== "database") {
    const text = node.data.ensureMergeableText("text");
    applyLoroTextDelta(text, block.text as never);
  }

  let childIndex = 0;
  for (const child of block.children) {
    writeFlowNode(tree, child, node.id, childIndex++);
  }
  return node;
}

export interface FlowReadCache {
  previous: ReadonlyMap<string, FlowBlock>;
  dirty: ReadonlySet<string>;
}

export function readFlowBlock(
  node: LoroTreeNode,
  depth = 0,
  cache?: FlowReadCache,
): FlowBlock {
  const id = flowNodeId(node);
  const type = flowNodeType(node);
  if (!id || !type) throw new Error("Flow node is missing id or type");
  const cached = cache?.previous.get(id);
  if (cached && !cache?.dirty.has(id)) return cached;
  const mapProps = node.data.get("props") as LoroMap | undefined;

  if (type === "database") {
    const databaseId = node.data.get("databaseId");
    const databaseMap = node.data.get("database") as LoroMap | undefined;
    return {
      id,
      type: "database",
      v: 1,
      props: readDatabaseMap(databaseMap, String(databaseId ?? "main")),
      children: [],
    };
  }

  if (type === "divider") {
    return {
      id,
      type: "divider",
      v: 1,
      props: {},
      children: [],
    };
  }

  if (type === "container") {
    return {
      id,
      type: "container",
      v: 1,
      props: { role: mapProps?.get("role") === "footer" ? "footer" : "section" },
      children: (node.children() ?? []).map((child) => readFlowBlock(child, depth + 1, cache)),
    };
  }

  const align = mapProps?.get("align");
  const checked = mapProps?.get("checked");
  const text = node.data.get("text") as LoroText | undefined;
  const children = (node.children() ?? []).map((child) => readFlowBlock(child, depth + 1, cache));
  if (type === "todo") {
    return {
      id,
      type: "todo",
      v: 1,
      props: {
        align: align === "center" || align === "right" ? align : "left",
        checked: checked === true,
      },
      text: text ? deltaFromLoroText(text) : [],
      children,
    };
  }
  if (!(TEXT_FLOW_TYPES as readonly string[]).includes(type)) {
    throw new Error(`Unknown flow block type ${type}`);
  }
  return {
    id,
    type: type as TextFlowType,
    v: 1,
    props: { align: align === "center" || align === "right" ? align : "left" },
    text: text ? deltaFromLoroText(text) : [],
    children,
  };
}

export function readFlowBlocks(tree: LoroTree, cache?: FlowReadCache): FlowBlock[] {
  return tree.roots().map((node) => readFlowBlock(node, 0, cache));
}

export function writeDatabaseMap(map: LoroMap, data: DatabaseData): void {
  map.set("id", data.id);
  map.set("name", data.name);

  const fields = map.ensureMergeableMovableList("fields");
  clearMovableList(fields);
  for (const field of data.fields) {
    fields.insertContainer(fields.length, new LoroMap());
    writeFieldMap((fields.get(fields.length - 1) as LoroMap), field);
  }

  const rows = map.ensureMergeableMovableList("rows");
  clearMovableList(rows);
  for (const row of data.rows) {
    rows.insertContainer(rows.length, new LoroMap());
    writeRowMap((rows.get(rows.length - 1) as LoroMap), row, data.fields);
  }

  const views = map.ensureMergeableMovableList("views");
  clearMovableList(views);
  for (const view of data.views) {
    views.insertContainer(views.length, new LoroMap());
    writeViewMap((views.get(views.length - 1) as LoroMap), view);
  }
}

export function clearMovableList(list: LoroMovableList): void {
  while (list.length > 0) list.delete(0, 1);
}

export function writeFieldMap(map: LoroMap, field: Field): void {
  map.set("id", field.id);
  map.set("name", field.name);
  map.set("type", field.type);
  if (field.type === "number") {
    map.set("precision", field.config.precision);
  } else if (field.type === "singleSelect" || field.type === "multiSelect") {
    map.set("options", field.config.options);
  } else if (field.type === "person") {
    map.set("multiple", field.config.multiple);
  } else if (field.type === "formula") {
    map.set("expression", field.config.expression);
  }
}

export function writeRowMap(map: LoroMap, row: Row, fields: Field[]): void {
  map.set("id", row.id);
  map.set("createdAt", row.createdAt);
  const cells = map.ensureMergeableMap("cells");
  for (const field of fields) {
    const value = row.cells[field.id];
    if (value === null || value === undefined) continue;
    if (field.type === "formula") continue;
    if (field.type === "text" || field.type === "url") {
      const text = cells.ensureMergeableText(field.id);
      if (text.length > 0) text.delete(0, text.length);
      if (typeof value === "string" && value.length > 0) text.insert(0, value);
    } else {
      cells.set(field.id, value);
    }
  }
}

export function writeViewMap(map: LoroMap, view: View): void {
  map.set("id", view.id);
  map.set("name", view.name);
  map.set("type", view.type);
  map.set("visibleFieldIds", view.config.visibleFieldIds);
  map.set("filters", view.config.filters);
  map.set("sorts", view.config.sorts);
  map.set("searchText", view.config.searchText);

  if (view.type === "grid") {
    for (const key of map.keys()) {
      if (key.startsWith("width.")) map.delete(key);
    }
    for (const [fieldId, width] of Object.entries(view.config.fieldWidths)) {
      map.set(`width.${fieldId}`, width);
    }
    if (view.config.rowHeight !== undefined) map.set("rowHeight", view.config.rowHeight);
    else map.delete("rowHeight");
    if (view.config.groupByFieldId !== undefined) map.set("groupByFieldId", view.config.groupByFieldId);
    else map.delete("groupByFieldId");
    if (view.config.groupByFieldIds !== undefined) {
      map.set("groupByFieldIds", view.config.groupByFieldIds);
    } else {
      map.delete("groupByFieldIds");
    }
    if (view.config.columnColors !== undefined) {
      map.set("columnColors", view.config.columnColors);
    } else {
      map.delete("columnColors");
    }
    if (view.config.fieldGroups !== undefined) {
      map.set("fieldGroups", view.config.fieldGroups);
    } else {
      map.delete("fieldGroups");
    }
    if (view.config.frozenFieldId !== undefined) {
      map.set("frozenFieldId", view.config.frozenFieldId);
    } else {
      map.delete("frozenFieldId");
    }
    if (view.config.collapsedGroupIds !== undefined) {
      map.set("collapsedGroupIds", view.config.collapsedGroupIds);
    } else {
      map.delete("collapsedGroupIds");
    }
    if (view.config.conditionalColors !== undefined) {
      map.set("conditionalColors", view.config.conditionalColors);
    } else {
      map.delete("conditionalColors");
    }
  } else if (view.type === "gallery") {
    map.set("coverFieldId", view.config.coverFieldId);
  } else if (view.type === "form") {
    map.set("formFieldIds", view.config.formFieldIds);
    map.set("requiredFieldIds", view.config.requiredFieldIds);
  } else if (view.type === "gantt") {
    map.set("startFieldId", view.config.startFieldId);
    map.set("endFieldId", view.config.endFieldId);
    map.set("progressFieldId", view.config.progressFieldId);
  } else if (view.type === "kanban") {
    map.set("groupByFieldId", view.config.groupByFieldId);
  } else if (view.type === "calendar") {
    map.set("dateFieldId", view.config.dateFieldId);
  }
}

export function readFieldMap(map: LoroMap): Field {
  const id = String(map.get("id"));
  const name = String(map.get("name"));
  const type = String(map.get("type"));
  if (type === "number") {
    return {
      id,
      name,
      type,
      config: { precision: Number(map.get("precision")) as 0 | 1 | 2 | 3 | 4 | 5 | 6 },
    };
  }
  if (type === "singleSelect" || type === "multiSelect") {
    return {
      id,
      name,
      type,
      config: { options: map.get("options") as SelectOption[] },
    };
  }
  if (type === "person") {
    return { id, name, type, config: { multiple: map.get("multiple") === true } };
  }
  if (type === "formula") {
    return { id, name, type, config: { expression: String(map.get("expression") ?? "") } };
  }
  if (
    type === "text" ||
    type === "checkbox" ||
    type === "date" ||
    type === "url" ||
    type === "attachment" ||
    type === "link"
  ) {
    return { id, name, type, config: {} };
  }
  return { id, name, type: "text", config: {} };
}

export function readRowMap(map: LoroMap, fieldById: Map<string, Field>): Row {
  const cells = map.get("cells") as LoroMap | undefined;
  const result: Record<string, CellValue> = {};
  if (cells) {
    for (const key of cells.keys()) {
      if (typeof key !== "string") continue;
      const value = cells.get(key);
      if (value === undefined || value === null) continue;
      const field = fieldById.get(key);
      if (!field || field.type === "text" || field.type === "url") {
        if (isContainer(value) && value.kind() === "Text") {
          const textValue = (value as LoroText).toString();
          if (textValue.length > 0) result[key] = textValue;
          continue;
        }
        if (typeof value === "string") {
          if (value.length > 0) result[key] = value;
          continue;
        }
        result[key] = value as CellValue;
        continue;
      }
      result[key] = value as CellValue;
    }
  }
  return {
    id: String(map.get("id")),
    createdAt: Number(map.get("createdAt")),
    cells: result,
  };
}

function readBaseViewConfig(map: LoroMap): ViewBaseConfig {
  const filters = map.get("filters") as FilterGroup | undefined;
  return {
    visibleFieldIds: (map.get("visibleFieldIds") as string[] | undefined) ?? [],
    filters: filters ?? { op: "and", rules: [] },
    sorts: (map.get("sorts") as SortSpec[] | undefined) ?? [],
    searchText: String(map.get("searchText") ?? ""),
  };
}

export function readViewMap(map: LoroMap): View {
  const type = String(map.get("type")) as View["type"];
  const base = readBaseViewConfig(map);
  const id = String(map.get("id"));
  const name = String(map.get("name"));

  if (type === "grid") {
    const fieldWidths: Record<string, number> = {};
    for (const key of map.keys()) {
      if (typeof key === "string" && key.startsWith("width.")) {
        fieldWidths[key.slice("width.".length)] = Number(map.get(key));
      }
    }
    const rowHeightValue = map.get("rowHeight");
    const groupByFieldId = map.get("groupByFieldId");
    const groupByFieldIds = map.get("groupByFieldIds");
    const columnColors = map.get("columnColors");
    const frozenFieldId = map.get("frozenFieldId");
    const fieldGroups = map.get("fieldGroups");
    const collapsedGroupIds = map.get("collapsedGroupIds");
    const conditionalColors = map.get("conditionalColors");
    return {
      id,
      name,
      type,
      config: {
        ...base,
        fieldWidths,
        ...(rowHeightValue === undefined || rowHeightValue === null
          ? {}
          : { rowHeight: Number(rowHeightValue) }),
        ...(groupByFieldId === undefined ? {} : { groupByFieldId: groupByFieldId as string | null }),
        ...(Array.isArray(groupByFieldIds)
          ? { groupByFieldIds: groupByFieldIds as string[] }
          : {}),
        ...(columnColors && typeof columnColors === "object" && !Array.isArray(columnColors)
          ? { columnColors: columnColors as Record<string, string> }
          : {}),
        ...(Array.isArray(fieldGroups) ? { fieldGroups: fieldGroups as FieldGroup[] } : {}),
        ...(frozenFieldId === undefined || frozenFieldId === null
          ? {}
          : { frozenFieldId: frozenFieldId as string }),
        ...(Array.isArray(collapsedGroupIds)
          ? { collapsedGroupIds: collapsedGroupIds as string[] }
          : {}),
        ...(Array.isArray(conditionalColors)
          ? { conditionalColors: conditionalColors as ConditionalColorRule[] }
          : {}),
      },
    };
  }
  if (type === "gallery") {
    return {
      id,
      name,
      type,
      config: { ...base, coverFieldId: (map.get("coverFieldId") as string | null) ?? null },
    };
  }
  if (type === "form") {
    return {
      id,
      name,
      type,
      config: {
        ...base,
        formFieldIds: (map.get("formFieldIds") as string[] | undefined) ?? [],
        requiredFieldIds: (map.get("requiredFieldIds") as string[] | undefined) ?? [],
      },
    };
  }
  if (type === "gantt") {
    return {
      id,
      name,
      type,
      config: {
        ...base,
        startFieldId: (map.get("startFieldId") as string | null) ?? null,
        endFieldId: (map.get("endFieldId") as string | null) ?? null,
        progressFieldId: (map.get("progressFieldId") as string | null) ?? null,
      },
    };
  }
  if (type === "kanban") {
    return {
      id,
      name,
      type,
      config: {
        ...base,
        groupByFieldId: (map.get("groupByFieldId") as string | null) ?? null,
      },
    };
  }
  if (type === "calendar") {
    return {
      id,
      name,
      type,
      config: { ...base, dateFieldId: (map.get("dateFieldId") as string | null) ?? null },
    };
  }
  return { id, name, type: "search", config: base };
}

export function readFields(map: LoroMap | undefined): Field[] {
  const list = map?.get("fields") as LoroMovableList | undefined;
  return list ? list.toArray().map((value) => readFieldMap(value as LoroMap)) : [];
}

export function readViews(map: LoroMap | undefined): View[] {
  const list = map?.get("views") as LoroMovableList | undefined;
  return list ? list.toArray().map((value) => readViewMap(value as LoroMap)) : [];
}

export function readDatabaseMap(map: LoroMap | undefined, fallbackId = "main"): DatabaseData {
  if (!map) {
    return defaultDatabaseData(fallbackId);
  }
  const fields = readFields(map);
  const fieldById = new Map(fields.map((field) => [field.id, field]));
  const rows = (map.get("rows") as LoroMovableList).toArray().map((value) =>
    readRowMap(value as LoroMap, fieldById),
  );
  const views = readViews(map);
  return {
    id: String(map.get("id") ?? fallbackId),
    name: String(map.get("name") ?? "Untitled database"),
    fields,
    rows,
    views,
  };
}

export function writePageMap(map: LoroMap, page: Page): void {
  map.set("id", page.id);
  map.set("type", "page");
  map.set("v", 1);
  map.set("background", page.props.background);
  if (page.props.notes !== undefined) map.set("notes", page.props.notes);
  else map.delete("notes");
  if (page.props.transition !== undefined) map.set("transition", page.props.transition);
  else map.delete("transition");
  const blocks = map.ensureMergeableMovableList("blocks");
  clearMovableList(blocks);
  for (const child of page.children) {
    insertCanvasBlock(blocks, child);
  }
}

export function writeSlideMap(slides: LoroMovableList, page: Page): void {
  slides.insertContainer(slides.length, new LoroMap());
  writePageMap(slides.get(slides.length - 1) as LoroMap, page);
}

export function insertCanvasBlock(list: LoroMovableList, block: CanvasBlock): void {
  list.insertContainer(list.length, new LoroMap());
  const map = list.get(list.length - 1) as LoroMap;
  writeCanvasBlockMap(map, block);
}

export function writeCanvasBlockMap(map: LoroMap, block: CanvasBlock): void {
  map.set("id", block.id);
  map.set("type", block.type);
  map.set("v", 1);
  map.set("transform", block.transform);
  map.set("style", block.style);

  const props = map.ensureMergeableMap("props");
  if (block.type === "text") {
    props.set("variant", block.props.variant);
    props.set("bulletLevel", block.props.bulletLevel);
    props.set("verticalAlign", block.props.verticalAlign);
    props.set("horizontalAlign", block.props.horizontalAlign);
    props.set("fontSize", block.props.fontSize);
    props.set("fontFamily", block.props.fontFamily);
    const text = map.ensureMergeableText("text");
    applyLoroTextDelta(text, block.text as never);
  } else if (block.type === "shape") {
    props.set("shapeKind", block.props.shapeKind);
  } else if (block.type === "image") {
    props.set("src", block.props.src);
    props.set("fit", block.props.fit);
    if (block.props.crop) props.set("crop", block.props.crop);
    else props.delete("crop");
  } else if (block.type === "media") {
    props.set("src", block.props.src);
    props.set("mediaKind", block.props.mediaKind);
    props.set("fit", block.props.fit);
    props.set("loop", block.props.loop);
    props.set("autoplay", block.props.autoplay);
    props.set("muted", block.props.muted);
    props.set("controls", block.props.controls);
    props.set("poster", block.props.poster ?? "");
  } else {
    props.set("naturalWidth", block.props.naturalWidth);
    props.set("naturalHeight", block.props.naturalHeight);
    const children = map.ensureMergeableMovableList("children");
    clearMovableList(children);
    for (const child of block.children) {
      insertCanvasBlock(children, child);
    }
  }
}

function readCrop(value: unknown): CanvasCrop | undefined {
  if (!value || typeof value !== "object") return undefined;
  const crop = value as Partial<Record<keyof CanvasCrop, unknown>>;
  const x = Number(crop.x);
  const y = Number(crop.y);
  const width = Number(crop.width);
  const height = Number(crop.height);
  if (![x, y, width, height].every(Number.isFinite)) return undefined;
  if (x < 0 || y < 0 || width <= 0 || height <= 0) return undefined;
  if (x + width > 1 + 1e-6 || y + height > 1 + 1e-6) return undefined;
  return { x, y, width, height };
}

export function readCanvasMap(map: LoroMap): CanvasBlock {
  const type = String(map.get("type"));
  const id = String(map.get("id"));
  const transform = map.get("transform") as CanvasBlock["transform"];
  const style = map.get("style") as CanvasBlock["style"];
  const props = map.get("props") as LoroMap | undefined;

  if (type === "text") {
    const text = map.get("text") as LoroText | undefined;
    const variant = String(props?.get("variant") ?? "body");
    const verticalAlign = String(props?.get("verticalAlign") ?? "top");
    const horizontalAlign = String(props?.get("horizontalAlign") ?? "left");
    const fontFamily = String(props?.get("fontFamily") ?? "sans");
    return {
      id,
      type: "text",
      v: 1,
      transform,
      style,
      props: {
        variant:
          variant === "title" ||
          variant === "subtitle" ||
          variant === "bullet" ||
          variant === "quote" ||
          variant === "code"
            ? variant
            : "body",
        bulletLevel: Number(props?.get("bulletLevel") ?? 0) as CanvasTextBlock["props"]["bulletLevel"],
        verticalAlign:
          verticalAlign === "middle" || verticalAlign === "bottom"
            ? verticalAlign
            : "top",
        horizontalAlign:
          horizontalAlign === "center" || horizontalAlign === "right"
            ? horizontalAlign
            : "left",
        fontSize: Number(props?.get("fontSize") ?? 24),
        fontFamily:
          fontFamily === "serif" || fontFamily === "mono" ? fontFamily : "sans",
      },
      text: text ? deltaFromLoroText(text) : [],
      children: [],
    } satisfies CanvasTextBlock;
  }

  if (type === "shape") {
    const shapeKind = String(props?.get("shapeKind") ?? "rect");
    return {
      id,
      type: "shape",
      v: 1,
      transform,
      style,
      props: {
        shapeKind:
          shapeKind === "ellipse" ||
          shapeKind === "triangle" ||
          shapeKind === "line" ||
          shapeKind === "arrow"
            ? shapeKind
            : "rect",
      },
      children: [],
    } satisfies CanvasShapeBlock;
  }

  if (type === "image") {
    const crop = readCrop(props?.get("crop"));
    return {
      id,
      type: "image",
      v: 1,
      transform,
      style,
      props: {
        src: String(props?.get("src") ?? ""),
        fit: props?.get("fit") === "cover" ? "cover" : "contain",
        ...(crop ? { crop } : {}),
      },
      children: [],
    } satisfies CanvasImageBlock;
  }

  if (type === "media") {
    return {
      id,
      type: "media",
      v: 1,
      transform,
      style,
      props: {
        src: String(props?.get("src") ?? ""),
        mediaKind: props?.get("mediaKind") === "audio" ? "audio" : "video",
        fit: props?.get("fit") === "cover" ? "cover" : "contain",
        loop: props?.get("loop") === true,
        autoplay: props?.get("autoplay") === true,
        muted: props?.get("muted") !== false,
        controls: props?.get("controls") !== false,
        poster: String(props?.get("poster") ?? ""),
      },
      children: [],
    } satisfies CanvasMediaBlock;
  }

  const children = map.get("children") as LoroMovableList | undefined;
  return {
    id,
    type: "group",
    v: 1,
    transform,
    style,
    props: {
      naturalWidth: Number(props?.get("naturalWidth") ?? transform.width),
      naturalHeight: Number(props?.get("naturalHeight") ?? transform.height),
    },
    children: children ? (children.toArray() as LoroMap[]).map(readCanvasMap) : [],
  } satisfies CanvasGroupBlock;
}

export function readSlideMap(map: LoroMap): Page {
  const blocks = map.get("blocks") as LoroMovableList;
  const notes = map.get("notes");
  const transition = map.get("transition");
  return {
    id: String(map.get("id")),
    type: "page",
    v: 1,
    props: {
      background: String(map.get("background")),
      ...(typeof notes === "string" ? { notes } : {}),
      ...(transition === "none" ||
        transition === "fade" ||
        transition === "slide" ||
        transition === "zoom" ||
        transition === "rise" ||
        transition === "wipe"
        ? { transition }
        : {}),
    },
    children: (blocks?.toArray() as LoroMap[]).map(readCanvasMap),
  };
}

export function readPresentationSlides(map: LoroMap | undefined): Page[] {
  if (!map) return [];
  const slides = map.get("slides") as LoroMovableList;
  return (slides?.toArray() as LoroMap[]).map(readSlideMap);
}

export function materializeSnapshot(
  doc: LoroDoc,
  documentId: string,
  kind: DocumentKind,
  cache?: FlowReadCache,
): DocumentSnapshot {
  const title = rootTitle(doc);
  const manifest: Manifest = {
    documentId,
    kind,
    title,
    schemaVersion: SCHEMA_VERSION,
  };

  if (kind === "document") {
    return { manifest, blocks: readFlowBlocks(doc.getTree("blocks"), cache) };
  }
  if (kind === "database") {
    const databases = doc.getMap("databases");
    const blocks: DatabaseBlock[] = [];
    for (const key of databases.keys()) {
      const map = databases.get(key) as LoroMap | undefined;
      if (!map) continue;
      blocks.push({
        id: key === "main" ? "block-default" : key,
        type: "database",
        v: 1,
        props: readDatabaseMap(map, key),
        children: [],
      });
    }
    if (blocks.length === 0) {
      blocks.push({
        id: "block-default",
        type: "database",
        v: 1,
        props: readDatabaseMap(undefined, "main"),
        children: [],
      });
    }
    return { manifest, blocks };
  }
  const presentation = doc.getMap("presentation");
  const slides = readPresentationSlides(presentation);
  return { manifest, blocks: slides };
}

export function seedSnapshot(kind: DocumentKind): RootBlock[] {
  if (kind === "document") return createSeedDocument();
  if (kind === "database") return [defaultDatabaseBlock("block-default")];
  return createSeedPresentation();
}

export function createSeedLoroDoc(kind: DocumentKind): LoroDoc {
  const doc = new LoroDoc();
  initializeDocument(doc, kind);
  return doc;
}
