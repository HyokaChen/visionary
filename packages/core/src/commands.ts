import {
  LoroDoc,
  LoroMap,
  LoroMovableList,
  LoroText,
  LoroTree,
} from "loro-crdt";
import type { LoroTreeNode } from "loro-crdt";
import type {
  CanvasBlock,
  CanvasStyle,
  ConditionalColorRule,
  DatabaseData,
  DeltaOp,
  DocumentKind,
  Field,
  FieldGroup,
  FilterGroup,
  FilterRule,
  FlowBlock,
  Page,
  Row,
  Selection,
  SlideTransition,
  SortSpec,
  TextFlowType,
  TextMarks,
  Transform,
  View,
} from "./schema.js";
import { TEXT_FLOW_TYPES } from "./schema.js";
import { BlockCommandError, invalidCommand, missingCommand } from "./errors.js";
import { checkView } from "./validate.js";
import { newBlockId } from "./ids.js";
import { paragraphBlock, cloneCanvasBlock, defaultCanvasGroupBlock } from "./defaults.js";
import {
  applyLoroTextDelta,
  findFlowNode,
  insertCanvasBlock,
  readCanvasMap,
  readDatabaseMap,
  readFieldMap,
  readSlideMap,
  readViewMap,
  writeCanvasBlockMap,
  writeFieldMap,
  writeFlowNode,
  writePageMap,
  writeRowMap,
  writeViewMap,
} from "./loro.js";

export type TextTarget =
  | { kind: "flow"; blockId: string }
  | { kind: "canvasText"; slideId: string; blockId: string }
  | { kind: "cell"; databaseId: string; rowId: string; fieldId: string };

export interface InsertFlowBlockCommand {
  kind: "insertFlowBlock";
  block: FlowBlock;
  parentId?: string | null;
  afterId?: string | null;
}

export interface UpdateFlowBlockCommand {
  kind: "updateFlowBlock";
  blockId: string;
  blockType?: TextFlowType | "todo";
  align?: "left" | "center" | "right";
  checked?: boolean;
}

export interface SplitFlowBlockCommand {
  kind: "splitFlowBlock";
  blockId: string;
  offset: number;
}

export interface MergeFlowBlockCommand {
  kind: "mergeFlowBlock";
  blockId: string;
}

export interface UnmarkTextCommand {
  kind: "unmarkText";
  target: Exclude<TextTarget, { kind: "cell" }>;
  start: number;
  end: number;
  marks: (keyof TextMarks)[];
}

export interface MoveFlowBlockCommand {
  kind: "moveFlowBlock";
  blockId: string;
  parentId?: string | null;
  afterId?: string | null;
}

export interface MoveFlowBlocksCommand {
  kind: "moveFlowBlocks";
  blockIds: string[];
  parentId?: string | null;
  afterId?: string | null;
}

export interface FlowRangeEdit {
  blockId: string;
  start: number;
  end: number;
  insert: string;
}

export interface ReplaceFlowRangeCommand {
  kind: "replaceFlowRange";
  edits: FlowRangeEdit[];
}

export interface DeleteFlowBlockCommand {
  kind: "deleteFlowBlock";
  blockId: string;
}

export interface DuplicateFlowBlockCommand {
  kind: "duplicateFlowBlock";
  blockId: string;
}

export interface ReplaceTextCommand {
  kind: "replaceText";
  target: TextTarget;
  start: number;
  end: number;
  insert: string;
}

export interface MarkTextCommand {
  kind: "markText";
  target: Exclude<TextTarget, { kind: "cell" }>;
  start: number;
  end: number;
  marks: TextMarks;
}

export interface ReplaceTitleCommand {
  kind: "replaceTitle";
  start: number;
  end: number;
  insert: string;
}

export interface InsertFieldCommand {
  kind: "insertField";
  databaseId: string;
  field: Field;
  /** Insert after this field id; `null` inserts at the start, omitted appends. */
  afterId?: string | null;
}

export interface UpdateFieldCommand {
  kind: "updateField";
  databaseId: string;
  field: Field;
}

export interface DeleteFieldCommand {
  kind: "deleteField";
  databaseId: string;
  fieldId: string;
}

export interface InsertRowCommand {
  kind: "insertRow";
  databaseId: string;
  row: Row;
  /** Insert immediately after this row; `null` inserts at the start. */
  afterId?: string | null;
}

export interface UpdateCellCommand {
  kind: "updateCell";
  databaseId: string;
  rowId: string;
  fieldId: string;
  value: unknown;
}

export interface UpdateCellsCommand {
  kind: "updateCells";
  databaseId: string;
  updates: { rowId: string; fieldId: string; value: unknown }[];
}

export interface DeleteRowCommand {
  kind: "deleteRow";
  databaseId: string;
  rowId: string;
}

export interface InsertViewCommand {
  kind: "insertView";
  databaseId: string;
  view: View;
}

export interface UpdateViewCommand {
  kind: "updateView";
  databaseId: string;
  view: View;
}

/**
 * Sparse view-config update. Only supplied keys are written, so collaborators
 * editing different keys merge instead of clobbering one another. `null`
 * removes optional display keys; required keys reject `null` at validation.
 */
export interface ViewConfigPatch {
  visibleFieldIds?: string[];
  filters?: FilterGroup;
  sorts?: SortSpec[];
  searchText?: string;
  /** Per-field merge; `null` removes that field's column width key. */
  fieldWidths?: Record<string, number | null>;
  rowHeight?: number | null;
  groupByFieldId?: string | null;
  groupByFieldIds?: string[] | null;
  collapsedGroupIds?: string[] | null;
  conditionalColors?: ConditionalColorRule[] | null;
  columnColors?: Record<string, string> | null;
  frozenFieldId?: string | null;
  fieldGroups?: FieldGroup[] | null;
  coverFieldId?: string | null;
  formFieldIds?: string[];
  requiredFieldIds?: string[];
  startFieldId?: string | null;
  endFieldId?: string | null;
  progressFieldId?: string | null;
  dateFieldId?: string | null;
}

export interface UpdateViewConfigCommand {
  kind: "updateViewConfig";
  databaseId: string;
  viewId: string;
  patch: ViewConfigPatch;
}

export interface RenameViewCommand {
  kind: "renameView";
  databaseId: string;
  viewId: string;
  name: string;
}

export interface DeleteViewCommand {
  kind: "deleteView";
  databaseId: string;
  viewId: string;
}

export interface DuplicateViewCommand {
  kind: "duplicateView";
  databaseId: string;
  viewId: string;
}

export interface InsertSlideCommand {
  kind: "insertSlide";
  page: Page;
  afterId?: string | null;
}

export interface UpdateSlideCommand {
  kind: "updateSlide";
  slideId: string;
  background?: string;
  notes?: string;
  transition?: SlideTransition | null;
}

export interface MoveSlideCommand {
  kind: "moveSlide";
  slideId: string;
  toIndex: number;
}

export interface DeleteSlideCommand {
  kind: "deleteSlide";
  slideId: string;
}

export interface DuplicateSlideCommand {
  kind: "duplicateSlide";
  slideId: string;
}

export interface InsertCanvasBlockCommand {
  kind: "insertCanvasBlock";
  slideId: string;
  parentId?: string | null;
  block: CanvasBlock;
  index?: number;
}

export interface CanvasBlockPatch {
  transform?: Transform;
  style?: CanvasStyle;
  text?: DeltaOp[];
  props?: Record<string, unknown>;
}

export interface UpdateCanvasBlockCommand {
  kind: "updateCanvasBlock";
  slideId: string;
  blockId: string;
  patch: CanvasBlockPatch;
}

export interface MoveCanvasBlockCommand {
  kind: "moveCanvasBlock";
  slideId: string;
  blockId: string;
  toIndex: number;
}

export interface DeleteCanvasBlockCommand {
  kind: "deleteCanvasBlock";
  slideId: string;
  blockId: string;
}

export interface DuplicateCanvasBlockCommand {
  kind: "duplicateCanvasBlock";
  slideId: string;
  blockId: string;
}

export interface GroupCanvasBlocksCommand {
  kind: "groupCanvasBlocks";
  slideId: string;
  parentId?: string | null;
  blockIds: string[];
}

export interface UngroupCanvasBlocksCommand {
  kind: "ungroupCanvasBlocks";
  slideId: string;
  blockId: string;
}

export interface BatchCommand {
  kind: "batch";
  commands: DocumentCommand[];
}

export type DocumentCommand =
  | BatchCommand
  | InsertFlowBlockCommand
  | UpdateFlowBlockCommand
  | MoveFlowBlockCommand
  | MoveFlowBlocksCommand
  | ReplaceFlowRangeCommand
  | DeleteFlowBlockCommand
  | DuplicateFlowBlockCommand
  | SplitFlowBlockCommand
  | MergeFlowBlockCommand
  | ReplaceTextCommand
  | MarkTextCommand
  | UnmarkTextCommand
  | ReplaceTitleCommand
  | InsertFieldCommand
  | UpdateFieldCommand
  | DeleteFieldCommand
  | InsertRowCommand
  | UpdateCellCommand
  | UpdateCellsCommand
  | DeleteRowCommand
  | InsertViewCommand
  | UpdateViewCommand
  | UpdateViewConfigCommand
  | RenameViewCommand
  | DeleteViewCommand
  | DuplicateViewCommand
  | InsertSlideCommand
  | UpdateSlideCommand
  | MoveSlideCommand
  | DeleteSlideCommand
  | DuplicateSlideCommand
  | InsertCanvasBlockCommand
  | UpdateCanvasBlockCommand
  | MoveCanvasBlockCommand
  | DeleteCanvasBlockCommand
  | DuplicateCanvasBlockCommand
  | GroupCanvasBlocksCommand
  | UngroupCanvasBlocksCommand;

export interface CommandResult {
  newBlockIds?: string[];
  selection?: Selection;
  activeViewId?: string;
  activeSlideId?: string;
}

export function documentKind(doc: LoroDoc): DocumentKind {
  const kind = doc.getMap("meta").get("kind");
  if (kind === "database" || kind === "presentation") return kind;
  return "document";
}

export function executeCommand(
  doc: LoroDoc,
  command: DocumentCommand,
  origin = "command",
): CommandResult {
  const result = applyCommand(doc, command);
  doc.commit({ origin });
  return result;
}

function applyCommand(doc: LoroDoc, command: DocumentCommand): CommandResult {
  const kind = documentKind(doc);
  switch (command.kind) {
    case "batch":
      return applyBatch(doc, command);
    case "replaceTitle":
      replaceTitle(doc, command);
      return {};
    case "insertFlowBlock":
      return insertFlowBlock(doc, kind, command);
    case "updateFlowBlock":
      return updateFlowBlock(doc, kind, command);
    case "moveFlowBlock":
      return moveFlowBlock(doc, kind, command);
    case "moveFlowBlocks":
      return moveFlowBlocks(doc, kind, command);
    case "replaceFlowRange":
      return replaceFlowRange(doc, kind, command);
    case "deleteFlowBlock":
      return deleteFlowBlock(doc, kind, command);
    case "duplicateFlowBlock":
      return duplicateFlowBlock(doc, kind, command);
    case "splitFlowBlock":
      return splitFlowBlock(doc, kind, command);
    case "mergeFlowBlock":
      return mergeFlowBlock(doc, kind, command);
    case "replaceText":
      replaceText(doc, kind, command);
      return {};
    case "markText":
      markText(doc, kind, command);
      return {};
    case "unmarkText": {
      const text = resolveText(doc, kind, command.target);
      checkRange(text.length, command.start, command.end);
      for (const mark of command.marks) {
        text.unmark({ start: command.start, end: command.end }, mark);
      }
      return {};
    }
    case "insertField":
      return insertField(doc, kind, command);
    case "updateField":
      updateField(doc, kind, command);
      return {};
    case "deleteField":
      deleteField(doc, kind, command);
      return {};
    case "insertRow":
      return insertRow(doc, kind, command);
    case "updateCell":
      updateCell(doc, kind, command);
      return {};
    case "updateCells":
      for (const update of command.updates) {
        updateCell(doc, kind, {
          kind: "updateCell",
          databaseId: command.databaseId,
          rowId: update.rowId,
          fieldId: update.fieldId,
          value: update.value,
        });
      }
      return {};
    case "deleteRow":
      deleteRow(doc, kind, command);
      return {};
    case "insertView":
      insertView(doc, kind, command);
      return {};
    case "updateView":
      updateView(doc, kind, command);
      return {};
    case "updateViewConfig":
      updateViewConfig(doc, kind, command);
      return {};
    case "renameView":
      renameView(doc, kind, command);
      return {};
    case "deleteView":
      deleteView(doc, kind, command);
      return {};
    case "duplicateView":
      return duplicateView(doc, kind, command);
    case "insertSlide":
      return insertSlide(doc, command);
    case "updateSlide":
      updateSlide(doc, command);
      return {};
    case "moveSlide":
      moveSlide(doc, command);
      return {};
    case "deleteSlide":
      return deleteSlide(doc, command);
    case "duplicateSlide":
      return duplicateSlide(doc, command);
    case "insertCanvasBlock":
      return insertCanvasBlockCommand(doc, command);
    case "updateCanvasBlock":
      updateCanvasBlockCommand(doc, command);
      return {};
    case "moveCanvasBlock":
      moveCanvasBlockCommand(doc, command);
      return {};
    case "deleteCanvasBlock":
      return deleteCanvasBlockCommand(doc, command);
    case "duplicateCanvasBlock":
      return duplicateCanvasBlockCommand(doc, command);
    case "groupCanvasBlocks":
      return groupCanvasBlocksCommand(doc, command);
    case "ungroupCanvasBlocks":
      return ungroupCanvasBlocksCommand(doc, command);
  }
}

function applyBatch(doc: LoroDoc, command: BatchCommand): CommandResult {
  const result: CommandResult = {};
  for (const child of command.commands) {
    const next = applyCommand(doc, child);
    if (next.newBlockIds?.length) {
      result.newBlockIds = [...(result.newBlockIds ?? []), ...next.newBlockIds];
    }
    if (next.selection) result.selection = next.selection;
    if (next.activeViewId) result.activeViewId = next.activeViewId;
    if (next.activeSlideId) result.activeSlideId = next.activeSlideId;
  }
  return result;
}

function replaceTitle(doc: LoroDoc, command: ReplaceTitleCommand): void {
  const text = doc.getText("title");
  checkRange(text.length, command.start, command.end);
  text.splice(command.start, command.end - command.start, command.insert);
}

function flowTree(doc: LoroDoc): LoroTree {
  return doc.getTree("blocks");
}

function requireFlowNode(tree: LoroTree, blockId: string) {
  const node = findFlowNode(tree, blockId);
  if (!node) missingCommand(`Flow block ${blockId} was not found`);
  return node;
}

function flowParentNode(tree: LoroTree, parentId: string | null | undefined) {
  if (!parentId) return undefined;
  return requireFlowNode(tree, parentId);
}

function insertionIndex(
  tree: LoroTree,
  parentId: string | null | undefined,
  afterId: string | null | undefined,
): number {
  const parent = flowParentNode(tree, parentId);
  if (afterId === undefined) return parent ? (parent.children()?.length ?? 0) : tree.roots().length;
  if (afterId === null) return 0;
  const after = requireFlowNode(tree, afterId);
  const afterParent = after.parent();
  if ((afterParent?.id ?? undefined) !== (parent?.id ?? undefined)) {
    invalidCommand("afterId must be a sibling under the requested parent");
  }
  return (after.index() ?? 0) + 1;
}

function insertFlowBlock(
  doc: LoroDoc,
  kind: DocumentKind,
  command: InsertFlowBlockCommand,
): CommandResult {
  if (kind !== "document") invalidCommand("Flow blocks are only valid in documents");
  const tree = flowTree(doc);
  if (findFlowNode(tree, command.block.id)) invalidCommand(`Block id ${command.block.id} already exists`);
  const parent = flowParentNode(tree, command.parentId);
  const index = insertionIndex(tree, command.parentId, command.afterId);
  writeFlowNode(tree, command.block, parent?.id, index);
  return { newBlockIds: [command.block.id] };
}

function updateFlowBlock(
  doc: LoroDoc,
  kind: DocumentKind,
  command: UpdateFlowBlockCommand,
): CommandResult {
  if (kind !== "document") invalidCommand("Flow blocks are only valid in documents");
  const node = requireFlowNode(flowTree(doc), command.blockId);
  const type = String(node.data.get("type"));
  const props = node.data.ensureMergeableMap("props");
  if (command.blockType !== undefined) {
    if (command.blockType === "todo") {
      node.data.set("type", "todo");
      props.set("checked", command.checked ?? false);
    } else if ((TEXT_FLOW_TYPES as readonly string[]).includes(command.blockType)) {
      node.data.set("type", command.blockType);
      if (type === "todo") props.delete("checked");
    } else {
      invalidCommand("updateFlowBlock cannot convert to this block type");
    }
  }
  if (command.align !== undefined) props.set("align", command.align);
  if (command.checked !== undefined) {
    const nextType = String(node.data.get("type"));
    if (nextType !== "todo") invalidCommand("checked is only valid for todo blocks");
    props.set("checked", command.checked);
  }
  return {};
}

function moveFlowBlock(
  doc: LoroDoc,
  kind: DocumentKind,
  command: MoveFlowBlockCommand,
): CommandResult {
  if (kind !== "document") invalidCommand("Flow blocks are only valid in documents");
  const tree = flowTree(doc);
  const node = requireFlowNode(tree, command.blockId);
  const parent = flowParentNode(tree, command.parentId);
  if (parent && isAncestor(node, parent)) invalidCommand("A block cannot move into its own descendant");
  const oldParentId = node.parent()?.id;
  const oldIndex = node.index() ?? 0;
  let index = insertionIndex(tree, command.parentId, command.afterId);
  if ((oldParentId ?? undefined) === (parent?.id ?? undefined) && oldIndex < index) index -= 1;
  tree.move(node.id, parent?.id, index);
  return {};
}

function moveFlowBlocks(
  doc: LoroDoc,
  kind: DocumentKind,
  command: MoveFlowBlocksCommand,
): CommandResult {
  if (kind !== "document") invalidCommand("Flow blocks are only valid in documents");
  if (command.blockIds.length === 0) return {};
  if (new Set(command.blockIds).size !== command.blockIds.length) {
    invalidCommand("moveFlowBlocks received duplicate block ids");
  }
  const tree = flowTree(doc);
  const nodes = command.blockIds.map((id) => requireFlowNode(tree, id));
  const parent = flowParentNode(tree, command.parentId);
  for (const node of nodes) {
    if (parent && isAncestor(node, parent)) invalidCommand("A block cannot move into its own descendant");
    for (const other of nodes) {
      if (node !== other && isAncestor(node, other)) {
        invalidCommand("A multi-block move cannot include nested blocks");
      }
    }
  }
  if (command.afterId) {
    requireFlowNode(tree, command.afterId);
    if (command.blockIds.includes(command.afterId)) {
      invalidCommand("A multi-block move cannot use a selected block as its anchor");
    }
  }
  // Simulate the destination sibling list so each move uses the index after
  // the moving node has been removed. Moving in source order keeps the
  // selected blocks in their original order and one command owns the undo step.
  const parentNode = flowParentNode(tree, command.parentId);
  const destination = (parentNode ? (parentNode.children() ?? []) : tree.roots()).map((node) =>
    String(node.data.get("id")),
  );
  if (command.afterId && !destination.includes(command.afterId)) {
    invalidCommand("afterId must be a sibling under the requested parent");
  }
  for (let i = 0; i < command.blockIds.length; i += 1) {
    const blockId = command.blockIds[i];
    const existing = destination.indexOf(blockId);
    if (existing >= 0) destination.splice(existing, 1);
    const anchor = command.afterId ? destination.indexOf(command.afterId) : -1;
    const placed = command.blockIds
      .slice(0, i)
      .filter((previous) => destination.includes(previous)).length;
    const index = command.afterId ? anchor + 1 + placed : placed;
    tree.move(nodes[i].id, parentNode?.id, index);
    destination.splice(index, 0, blockId);
  }
  return {};
}

function isAncestor(ancestor: LoroTreeNode, node: LoroTreeNode) {
  let current: LoroTreeNode | undefined = node;
  while (current) {
    if (current.id === ancestor.id) return true;
    current = current.parent() ?? undefined;
  }
  return false;
}

function deleteFlowBlock(
  doc: LoroDoc,
  kind: DocumentKind,
  command: DeleteFlowBlockCommand,
): CommandResult {
  if (kind !== "document") invalidCommand("Flow blocks are only valid in documents");
  const tree = flowTree(doc);
  const node = requireFlowNode(tree, command.blockId);
  tree.delete(node.id);
  if (tree.roots().length === 0) {
    const replacement = paragraphBlock();
    writeFlowNode(tree, replacement, undefined, 0);
    return { newBlockIds: [replacement.id] };
  }
  return {};
}

function duplicateFlowBlock(
  doc: LoroDoc,
  kind: DocumentKind,
  command: DuplicateFlowBlockCommand,
): CommandResult {
  if (kind !== "document") invalidCommand("Flow blocks are only valid in documents");
  const tree = flowTree(doc);
  const node = requireFlowNode(tree, command.blockId);
  const block = readFlowBlockFromNode(node);
  const clone = cloneFlowBlock(block);
  const parent = node.parent() ?? undefined;
  const index = (node.index() ?? 0) + 1;
  writeFlowNode(tree, clone, parent?.id, index);
  return { newBlockIds: [clone.id] };
}

function splitFlowBlock(
  doc: LoroDoc,
  kind: DocumentKind,
  command: SplitFlowBlockCommand,
): CommandResult {
  if (kind !== "document") invalidCommand("Flow blocks are only valid in documents");
  const tree = flowTree(doc);
  const node = requireFlowNode(tree, command.blockId);
  const block = readFlowBlockFromNode(node);
  if (block.type === "database" || block.type === "divider" || block.type === "container") {
    invalidCommand("This block cannot be split");
  }
  const text = node.data.ensureMergeableText("text");
  checkRange(text.length, command.offset, command.offset);
  const right = text.sliceDelta(command.offset, text.length) as DeltaOp[];
  text.delete(command.offset, text.length - command.offset);
  const next: FlowBlock = {
    ...block,
    id: newBlockId(),
    text: right,
    children: [],
  };
  const parent = node.parent() ?? undefined;
  writeFlowNode(tree, next, parent?.id, (node.index() ?? 0) + 1);
  return {
    newBlockIds: [next.id],
    selection: {
      kind: "flow",
      anchor: { blockId: next.id, offset: 0 },
      focus: { blockId: next.id, offset: 0 },
    },
  };
}

function mergeFlowBlock(
  doc: LoroDoc,
  kind: DocumentKind,
  command: MergeFlowBlockCommand,
): CommandResult {
  if (kind !== "document") invalidCommand("Flow blocks are only valid in documents");
  const tree = flowTree(doc);
  const node = requireFlowNode(tree, command.blockId);
  const block = readFlowBlockFromNode(node);
  if (block.type === "database" || block.type === "divider" || block.type === "container") {
    return {};
  }
  const parent = node.parent();
  const siblings = parent ? (parent.children() ?? []) : tree.roots();
  const index = siblings.findIndex((sibling) => sibling.id === node.id);
  if (index <= 0) return {};
  const previous = siblings[index - 1];
  const previousType = String(previous.data.get("type"));
  if (
    previousType === "database" ||
    previousType === "divider" ||
    previousType === "container" ||
    !(TEXT_FLOW_TYPES as readonly string[]).includes(previousType) &&
      previousType !== "todo"
  ) {
    return {};
  }
  const previousText = previous.data.ensureMergeableText("text");
  const currentText = node.data.ensureMergeableText("text");
  const previousLength = previousText.length;
  const combined = [...previousText.toDelta(), ...currentText.toDelta()] as never;
  previousText.delete(0, previousLength);
  previousText.applyDelta(combined);
  const previousId = String(previous.data.get("id"));
  let childIndex = previous.children()?.length ?? 0;
  for (const child of node.children() ?? []) {
    tree.move(child.id, previous.id, childIndex++);
  }
  tree.delete(node.id);
  return {
    selection: {
      kind: "flow",
      anchor: { blockId: previousId, offset: previousLength },
      focus: { blockId: previousId, offset: previousLength },
    },
  };
}

function readFlowBlockFromNode(node: LoroTreeNode): FlowBlock {
  const type = String(node.data.get("type"));
  if (type === "database") {
    const database = node.data.get("database") as LoroMap;
    return {
      id: String(node.data.get("id")),
      type: "database",
      v: 1,
      props: readDatabaseMap(database, String(node.data.get("databaseId") ?? "main")),
      children: [],
    };
  }
  if (type === "divider") {
    return { id: String(node.data.get("id")), type: "divider", v: 1, props: {}, children: [] };
  }
  const props = node.data.get("props") as LoroMap;
  const children = (node.children() ?? []).map(readFlowBlockFromNode);
  if (type === "container") {
    return {
      id: String(node.data.get("id")),
      type: "container",
      v: 1,
      props: { role: props?.get("role") === "footer" ? "footer" : "section" },
      children,
    };
  }
  const text = node.data.get("text") as LoroText;
  const align = props?.get("align");
  if (type === "todo") {
    return {
      id: String(node.data.get("id")),
      type: "todo",
      v: 1,
      props: {
        align: align === "center" || align === "right" ? align : "left",
        checked: props?.get("checked") === true,
      },
      text: text?.toDelta() as DeltaOp[],
      children,
    };
  }
  if (!(TEXT_FLOW_TYPES as readonly string[]).includes(type)) {
    throw new BlockCommandError("invalid_structure", `Unsupported flow type ${type}`);
  }
  return {
    id: String(node.data.get("id")),
    type: type as TextFlowType,
    v: 1,
    props: { align: align === "center" || align === "right" ? align : "left" },
    text: text?.toDelta() as DeltaOp[],
    children,
  };
}

function cloneFlowBlock(block: FlowBlock): FlowBlock {
  if (block.type === "database") {
    return {
      ...block,
      id: newBlockId(),
      props: cloneDatabaseData(block.props),
      children: block.children.map(cloneFlowBlock),
    };
  }
  if (block.type === "divider") {
    return { ...block, id: newBlockId(), props: {}, children: [] };
  }
  if (block.type === "container") {
    return {
      ...block,
      id: newBlockId(),
      props: { ...block.props },
      children: block.children.map(cloneFlowBlock),
    };
  }
  if (block.type === "todo") {
    return {
      ...block,
      id: newBlockId(),
      props: { ...block.props },
      text: cloneDelta(block.text),
      children: block.children.map(cloneFlowBlock),
    };
  }
  return {
    ...block,
    id: newBlockId(),
    props: { ...block.props },
    text: cloneDelta(block.text),
    children: block.children.map(cloneFlowBlock),
  };
}

function cloneDelta(delta: DeltaOp[]): DeltaOp[] {
  return delta.map((op) => ({
    insert: op.insert,
    ...(op.attributes ? { attributes: { ...op.attributes } } : {}),
  }));
}

function cloneDatabaseData(data: DatabaseData): DatabaseData {
  const fieldIdMap = new Map<string, string>();
  const optionIdMaps = new Map<string, Map<string, string>>();
  const fields = data.fields.map((field) => {
    const id = newBlockId();
    fieldIdMap.set(field.id, id);
    if (field.type === "singleSelect" || field.type === "multiSelect") {
      const optionMap = new Map<string, string>();
      for (const option of field.config.options) optionMap.set(option.id, newBlockId());
      optionIdMaps.set(field.id, optionMap);
      return {
        ...field,
        id,
        config: {
          options: field.config.options.map((option) => ({
            ...option,
            id: optionMap.get(option.id) ?? newBlockId(),
          })),
        },
      };
    }
    return { ...field, id, config: { ...field.config } } as Field;
  });

  const rows = data.rows.map((row) => ({
    id: newBlockId(),
    createdAt: row.createdAt,
    cells: Object.fromEntries(
      Object.entries(row.cells).flatMap(([fieldId, value]) => {
        const nextFieldId = fieldIdMap.get(fieldId);
        if (!nextFieldId) return [];
        const field = data.fields.find((item) => item.id === fieldId);
        if (!field) return [];
        if (field.type === "singleSelect" && typeof value === "string") {
          const next = optionIdMaps.get(fieldId)?.get(value);
          return next ? [[nextFieldId, next]] : [[nextFieldId, null]];
        }
        if (field.type === "multiSelect" && Array.isArray(value)) {
          const next = (value as string[]).map((id) => optionIdMaps.get(fieldId)?.get(id) ?? id);
          return [[nextFieldId, next]];
        }
        return [[nextFieldId, value]];
      }),
    ),
  }));

  const views = data.views.map((view) => {
    const config = structuredClone(view.config);
    config.visibleFieldIds = config.visibleFieldIds
      .map((id) => fieldIdMap.get(id))
      .filter((id): id is string => Boolean(id));
    config.sorts = config.sorts
      .map((sort) => ({ ...sort, fieldId: fieldIdMap.get(sort.fieldId) ?? "" }))
      .filter((sort) => sort.fieldId.length > 0);
    config.filters = remapFilterGroup(config.filters, fieldIdMap, optionIdMaps);
    if (view.type === "form") {
      const form = config as typeof view.config;
      form.formFieldIds = form.formFieldIds
        .map((id) => fieldIdMap.get(id))
        .filter((id): id is string => Boolean(id));
      form.requiredFieldIds = form.requiredFieldIds
        .map((id) => fieldIdMap.get(id))
        .filter((id): id is string => Boolean(id));
    }
    if (view.type === "gallery") {
      const gallery = config as typeof view.config;
      gallery.coverFieldId = gallery.coverFieldId ? (fieldIdMap.get(gallery.coverFieldId) ?? null) : null;
    }
    if (view.type === "gantt") {
      const gantt = config as typeof view.config;
      gantt.startFieldId = gantt.startFieldId ? (fieldIdMap.get(gantt.startFieldId) ?? null) : null;
      gantt.endFieldId = gantt.endFieldId ? (fieldIdMap.get(gantt.endFieldId) ?? null) : null;
      gantt.progressFieldId = gantt.progressFieldId
        ? (fieldIdMap.get(gantt.progressFieldId) ?? null)
        : null;
    }
    if (view.type === "kanban") {
      const kanban = config as typeof view.config;
      kanban.groupByFieldId = kanban.groupByFieldId
        ? (fieldIdMap.get(kanban.groupByFieldId) ?? null)
        : null;
    }
    if (view.type === "grid") {
      const grid = config as typeof view.config;
      const groupSource = grid.groupByFieldId;
      grid.groupByFieldId = groupSource ? (fieldIdMap.get(groupSource) ?? null) : null;
      if (Array.isArray(grid.groupByFieldIds)) {
        grid.groupByFieldIds = grid.groupByFieldIds
          .map((id) => fieldIdMap.get(id))
          .filter((id): id is string => Boolean(id));
      }
      if (grid.columnColors) {
        grid.columnColors = Object.fromEntries(
          Object.entries(grid.columnColors).flatMap(([fieldId, color]) => {
            const next = fieldIdMap.get(fieldId);
            return next ? [[next, color]] : [];
          }),
        );
      }
      if (grid.fieldGroups) {
        grid.fieldGroups = grid.fieldGroups
          .map((group) => ({
            ...group,
            fieldIds: group.fieldIds
              .map((fieldId) => fieldIdMap.get(fieldId))
              .filter((fieldId): fieldId is string => Boolean(fieldId)),
          }))
          .filter((group) => group.fieldIds.length > 0);
      }
      grid.collapsedGroupIds = [];
      grid.conditionalColors = (grid.conditionalColors ?? []).flatMap((rule) => {
        const fieldId = fieldIdMap.get(rule.fieldId);
        if (!fieldId) return [];
        const optionMap = optionIdMaps.get(rule.fieldId);
        let value = rule.value;
        if (optionMap && typeof value === "string") value = optionMap.get(value) ?? value;
        if (optionMap && Array.isArray(value)) {
          value = value.map((item) => optionMap.get(String(item)) ?? item);
        }
        return [{ ...rule, id: newBlockId(), fieldId, ...(value === undefined ? {} : { value }) }];
      });
    }
    if (view.type === "calendar") {
      const calendar = config as typeof view.config;
      calendar.dateFieldId = calendar.dateFieldId
        ? (fieldIdMap.get(calendar.dateFieldId) ?? null)
        : null;
    }
    return {
      ...view,
      id: newBlockId(),
      name: `${view.name} copy`,
      config,
    } as View;
  });

  return {
    id: newBlockId(),
    name: `${data.name} copy`,
    fields,
    rows,
    views,
  };
}

function remapFilterGroup(
  group: FilterGroup,
  fieldIdMap: Map<string, string>,
  optionIdMaps: Map<string, Map<string, string>>,
): FilterGroup {
  const rules: (FilterRule | FilterGroup)[] = [];
  for (const rule of group.rules) {
    if ("fieldId" in rule) {
      const fieldId = fieldIdMap.get(rule.fieldId);
      if (!fieldId) continue;
      const optionMap = optionIdMaps.get(rule.fieldId);
      let value = rule.value;
      if (optionMap && typeof value === "string") value = optionMap.get(value) ?? value;
      if (optionMap && Array.isArray(value)) {
        value = value.map((item) => optionMap.get(String(item)) ?? item);
      }
      rules.push({ ...rule, fieldId, value });
    } else {
      rules.push(remapFilterGroup(rule, fieldIdMap, optionIdMaps));
    }
  }
  return { op: group.op, rules };
}

function replaceFlowRange(
  doc: LoroDoc,
  kind: DocumentKind,
  command: ReplaceFlowRangeCommand,
): CommandResult {
  if (kind !== "document") invalidCommand("Flow text is only valid in documents");
  if (command.edits.length === 0) return {};
  const tree = flowTree(doc);
  const lengths = new Map<string, number>();
  for (const edit of command.edits) {
    const node = requireFlowNode(tree, edit.blockId);
    const text = node.data.ensureMergeableText("text");
    const length = lengths.get(edit.blockId) ?? text.length;
    checkRange(length, edit.start, edit.end);
    lengths.set(edit.blockId, length - (edit.end - edit.start) + edit.insert.length);
  }
  for (const edit of command.edits) {
    replaceText(doc, kind, {
      kind: "replaceText",
      target: { kind: "flow", blockId: edit.blockId },
      start: edit.start,
      end: edit.end,
      insert: edit.insert,
    });
  }
  return {};
}

function replaceText(doc: LoroDoc, kind: DocumentKind, command: ReplaceTextCommand): void {
  const text = resolveText(doc, kind, command.target);
  checkRange(text.length, command.start, command.end);
  text.splice(command.start, command.end - command.start, command.insert);
}

function markText(doc: LoroDoc, kind: DocumentKind, command: MarkTextCommand): void {
  const text = resolveText(doc, kind, command.target);
  checkRange(text.length, command.start, command.end);
  for (const [key, value] of Object.entries(command.marks)) {
    if (value === undefined) continue;
    text.mark({ start: command.start, end: command.end }, key, value);
  }
}

function checkRange(length: number, start: number, end: number): void {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    end > length
  ) {
    invalidCommand(`Text range ${start}..${end} is outside 0..${length}`);
  }
}

function resolveText(doc: LoroDoc, kind: DocumentKind, target: TextTarget): LoroText {
  if (target.kind === "flow") {
    if (kind !== "document") invalidCommand("Flow text is only valid in documents");
    const node = requireFlowNode(flowTree(doc), target.blockId);
    return node.data.ensureMergeableText("text");
  }
  if (target.kind === "canvasText") {
    if (kind !== "presentation") invalidCommand("Canvas text is only valid in presentations");
    const map = requireCanvasEntry(doc, target.slideId, target.blockId).map;
    return map.ensureMergeableText("text");
  }
  const database = requireDatabaseMap(doc, kind, target.databaseId);
  const fieldType = readFieldType(database, target.fieldId);
  if (fieldType !== "text" && fieldType !== "url") {
    invalidCommand("Only text and URL cells have text containers");
  }
  const row = requireRow(database, target.rowId);
  const cells = row.ensureMergeableMap("cells");
  return cells.ensureMergeableText(target.fieldId);
}

function requireDatabaseMap(doc: LoroDoc, kind: DocumentKind, databaseId: string): LoroMap {
  if (kind === "database") {
    const databases = doc.getMap("databases");
    for (const key of databases.keys()) {
      const map = databases.get(key) as LoroMap | undefined;
      if (map && String(map.get("id")) === databaseId) return map;
    }
    const main = databases.get("main") as LoroMap | undefined;
    if (!main) missingCommand("Database root is missing");
    return main;
  }
  if (kind === "document") {
    for (const node of allTreeNodes(flowTree(doc))) {
      if (String(node.data.get("type")) !== "database") continue;
      const map = node.data.get("database") as LoroMap | undefined;
      if (map && String(map.get("id")) === databaseId) return map;
    }
  }
  missingCommand(`Database ${databaseId} was not found`);
}

function allTreeNodes(tree: LoroTree): LoroTreeNode[] {
  const result: LoroTreeNode[] = [];
  const visit = (nodes: LoroTreeNode[]) => {
    for (const node of nodes) {
      result.push(node);
      visit(node.children() ?? []);
    }
  };
  visit(tree.roots());
  return result;
}

function databaseList(database: LoroMap, key: "fields" | "rows" | "views"): LoroMovableList {
  const list = database.get(key) as LoroMovableList | undefined;
  if (!list) missingCommand(`Database ${key} list is missing`);
  return list;
}

function findEntryIndex(list: LoroMovableList, id: string): number {
  for (let index = 0; index < list.length; index += 1) {
    const map = list.get(index) as LoroMap | undefined;
    if (map && String(map.get("id")) === id) return index;
  }
  return -1;
}

function requireField(database: LoroMap, fieldId: string): LoroMap {
  const list = databaseList(database, "fields");
  const index = findEntryIndex(list, fieldId);
  if (index < 0) missingCommand(`Field ${fieldId} was not found`);
  return list.get(index) as LoroMap;
}

function requireRow(database: LoroMap, rowId: string): LoroMap {
  const list = databaseList(database, "rows");
  const index = findEntryIndex(list, rowId);
  if (index < 0) missingCommand(`Row ${rowId} was not found`);
  return list.get(index) as LoroMap;
}

function requireView(database: LoroMap, viewId: string): { map: LoroMap; index: number } {
  const list = databaseList(database, "views");
  const index = findEntryIndex(list, viewId);
  if (index < 0) missingCommand(`View ${viewId} was not found`);
  return { map: list.get(index) as LoroMap, index };
}

function readFieldType(database: LoroMap, fieldId: string): Field["type"] {
  return String(requireField(database, fieldId).get("type")) as Field["type"];
}

function insertField(
  doc: LoroDoc,
  kind: DocumentKind,
  command: InsertFieldCommand,
): CommandResult {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const fields = databaseList(database, "fields");
  if (findEntryIndex(fields, command.field.id) >= 0) invalidCommand("Field id already exists");
  const afterIndex =
    command.afterId === undefined
      ? fields.length - 1
      : command.afterId === null
        ? -1
        : findEntryIndex(fields, command.afterId);
  if (command.afterId && afterIndex < 0) missingCommand(`Field ${command.afterId} was not found`);
  const insertIndex = afterIndex + 1;
  fields.insertContainer(insertIndex, new LoroMap());
  writeFieldMap(fields.get(insertIndex) as LoroMap, command.field);

  const views = databaseList(database, "views");
  for (let index = 0; index < views.length; index += 1) {
    const view = views.get(index) as LoroMap;
    const visible = (view.get("visibleFieldIds") as string[] | undefined) ?? [];
    if (!visible.includes(command.field.id)) {
      const visibleIndex =
        command.afterId === undefined
          ? visible.length
          : command.afterId === null
            ? 0
            : visible.indexOf(command.afterId) + 1 || visible.length;
      view.set("visibleFieldIds", [
        ...visible.slice(0, visibleIndex),
        command.field.id,
        ...visible.slice(visibleIndex),
      ]);
    }
    if (String(view.get("type")) === "form") {
      const form = (view.get("formFieldIds") as string[] | undefined) ?? [];
      if (command.field.type !== "formula" && !form.includes(command.field.id)) {
        const formIndex =
          command.afterId === undefined || command.afterId === null
            ? form.length
            : form.indexOf(command.afterId) + 1 || form.length;
        view.set("formFieldIds", [
          ...form.slice(0, formIndex),
          command.field.id,
          ...form.slice(formIndex),
        ]);
      }
    }
  }
  return {};
}

function updateField(doc: LoroDoc, kind: DocumentKind, command: UpdateFieldCommand): void {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const map = requireField(database, command.field.id);
  const previous = readFieldMap(map);
  if (String(map.get("type")) !== command.field.type) {
    invalidCommand("Field type cannot change; create a new field instead");
  }
  map.set("name", command.field.name);
  writeFieldMap(map, command.field);
  if (
    previous.type === "person" &&
    command.field.type === "person" &&
    previous.config.multiple !== command.field.config.multiple
  ) {
    migratePersonField(database, command.field);
  }
}

function migratePersonField(database: LoroMap, field: Extract<Field, { type: "person" }>): void {
  const rows = databaseList(database, "rows");
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows.get(index) as LoroMap;
    const cells = row.get("cells") as LoroMap | undefined;
    if (!cells) continue;
    const value = cells.get(field.id);
    if (value === undefined || value === null) continue;
    const people = Array.isArray(value) ? value : [value];
    const next = field.config.multiple ? people : (people[0] ?? null);
    if (next === null) cells.delete(field.id);
    else cells.set(field.id, next);
  }
}

function deleteField(doc: LoroDoc, kind: DocumentKind, command: DeleteFieldCommand): void {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const fields = databaseList(database, "fields");
  const index = findEntryIndex(fields, command.fieldId);
  if (index < 0) missingCommand(`Field ${command.fieldId} was not found`);
  fields.delete(index, 1);

  const views = databaseList(database, "views");
  for (let viewIndex = 0; viewIndex < views.length; viewIndex += 1) {
    const view = views.get(viewIndex) as LoroMap;
    removeArrayValue(view, "visibleFieldIds", command.fieldId);
    removeArrayValue(view, "formFieldIds", command.fieldId);
    removeArrayValue(view, "requiredFieldIds", command.fieldId);
    const sorts = (view.get("sorts") as SortSpec[] | undefined) ?? [];
    view.set("sorts", sorts.filter((sort) => sort.fieldId !== command.fieldId));
    const filters = view.get("filters") as FilterGroup | undefined;
    if (filters) view.set("filters", removeFilterField(filters, command.fieldId));
    const colors = view.get("conditionalColors") as ConditionalColorRule[] | undefined;
    if (Array.isArray(colors)) {
      view.set(
        "conditionalColors",
        colors.filter((rule) => rule.fieldId !== command.fieldId),
      );
    }
    if (view.get("groupByFieldId") === command.fieldId) {
      view.set("groupByFieldId", null);
      if (String(view.get("type")) === "grid") view.set("collapsedGroupIds", []);
    }
    const groupFieldIds = view.get("groupByFieldIds") as string[] | undefined;
    if (Array.isArray(groupFieldIds) && groupFieldIds.includes(command.fieldId)) {
      const next = groupFieldIds.filter((id) => id !== command.fieldId);
      view.set("groupByFieldIds", next);
      if (String(view.get("type")) === "grid") view.set("collapsedGroupIds", []);
    }
    const columnColors = view.get("columnColors");
    if (columnColors && typeof columnColors === "object" && !Array.isArray(columnColors)) {
      const next = { ...(columnColors as Record<string, string>) };
      if (command.fieldId in next) {
        delete next[command.fieldId];
        view.set("columnColors", next);
      }
    }
    for (const key of [
      "coverFieldId",
      "startFieldId",
      "endFieldId",
      "progressFieldId",
      "groupByFieldId",
      "dateFieldId",
      "frozenFieldId",
    ]) {
      if (view.get(key) === command.fieldId) view.set(key, null);
    }
    const fieldGroups = view.get("fieldGroups");
    if (Array.isArray(fieldGroups)) {
      const next = (fieldGroups as FieldGroup[])
        .map((group) => ({
          ...group,
          fieldIds: group.fieldIds.filter((fieldId) => fieldId !== command.fieldId),
        }))
        .filter((group) => group.fieldIds.length > 0);
      if (next.length > 0) view.set("fieldGroups", next);
      else view.delete("fieldGroups");
    }
    if (view.get(`width.${command.fieldId}`) !== undefined) view.delete(`width.${command.fieldId}`);
  }
}

function removeArrayValue(map: LoroMap, key: string, value: string): void {
  const array = map.get(key) as string[] | undefined;
  if (!array || !array.includes(value)) return;
  map.set(key, array.filter((item) => item !== value));
}

function removeFilterField(group: FilterGroup, fieldId: string): FilterGroup {
  const rules: (FilterRule | FilterGroup)[] = [];
  for (const rule of group.rules) {
    if ("fieldId" in rule) {
      if (rule.fieldId !== fieldId) rules.push(rule);
    } else {
      rules.push(removeFilterField(rule, fieldId));
    }
  }
  return { op: group.op, rules };
}

function insertRow(doc: LoroDoc, kind: DocumentKind, command: InsertRowCommand): CommandResult {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const rows = databaseList(database, "rows");
  if (findEntryIndex(rows, command.row.id) >= 0) invalidCommand("Row id already exists");
  let index = rows.length;
  if (command.afterId === null) index = 0;
  else if (command.afterId !== undefined) {
    const after = findEntryIndex(rows, command.afterId);
    if (after < 0) missingCommand(`Row ${command.afterId} was not found`);
    index = after + 1;
  }
  const fields = (databaseList(database, "fields").toArray() as LoroMap[]).map((map) => ({
    id: String(map.get("id")),
    name: String(map.get("name")),
    type: String(map.get("type")) as Field["type"],
    config: {} as never,
  }));
  rows.insertContainer(index, new LoroMap());
  writeRowMap(rows.get(index) as LoroMap, command.row, fields);
  return { newBlockIds: [command.row.id] };
}

function updateCell(doc: LoroDoc, kind: DocumentKind, command: UpdateCellCommand): void {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const row = requireRow(database, command.rowId);
  const fieldType = readFieldType(database, command.fieldId);
  const cells = row.ensureMergeableMap("cells");
  if (fieldType === "formula") {
    invalidCommand("Formula fields are calculated and cannot be edited");
  }
  if (fieldType === "text" || fieldType === "url") {
    const text = cells.ensureMergeableText(command.fieldId);
    if (command.value === null || command.value === "") {
      if (text.length > 0) text.delete(0, text.length);
      return;
    }
    if (typeof command.value !== "string") invalidCommand("Text cell value must be a string");
    if (text.length > 0) text.delete(0, text.length);
    text.insert(0, command.value);
    return;
  }
  if (command.value === null || command.value === undefined) {
    cells.delete(command.fieldId);
  } else {
    cells.set(command.fieldId, command.value);
  }
}

function deleteRow(doc: LoroDoc, kind: DocumentKind, command: DeleteRowCommand): void {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const rows = databaseList(database, "rows");
  const index = findEntryIndex(rows, command.rowId);
  if (index < 0) missingCommand(`Row ${command.rowId} was not found`);
  rows.delete(index, 1);
}

function insertView(doc: LoroDoc, kind: DocumentKind, command: InsertViewCommand): void {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const views = databaseList(database, "views");
  if (findEntryIndex(views, command.view.id) >= 0) invalidCommand("View id already exists");
  views.insertContainer(views.length, new LoroMap());
  writeViewMap(views.get(views.length - 1) as LoroMap, command.view);
}

function updateView(doc: LoroDoc, kind: DocumentKind, command: UpdateViewCommand): void {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const view = requireView(database, command.view.id).map;
  if (String(view.get("type")) !== command.view.type) {
    invalidCommand("View type cannot change; create a new view instead");
  }
  writeViewMap(view, command.view);
}

const BASE_VIEW_CONFIG_KEYS = ["visibleFieldIds", "filters", "sorts", "searchText"] as const;

function viewConfigKeys(type: View["type"]): string[] {
  switch (type) {
    case "grid":
      return [
        ...BASE_VIEW_CONFIG_KEYS,
        "fieldWidths",
        "rowHeight",
        "groupByFieldId",
        "groupByFieldIds",
        "collapsedGroupIds",
        "conditionalColors",
        "columnColors",
        "frozenFieldId",
        "fieldGroups",
      ];
    case "gallery":
      return [...BASE_VIEW_CONFIG_KEYS, "coverFieldId"];
    case "form":
      return [...BASE_VIEW_CONFIG_KEYS, "formFieldIds", "requiredFieldIds"];
    case "gantt":
      return [...BASE_VIEW_CONFIG_KEYS, "startFieldId", "endFieldId", "progressFieldId"];
    case "kanban":
      return [...BASE_VIEW_CONFIG_KEYS, "groupByFieldId"];
    case "calendar":
      return [...BASE_VIEW_CONFIG_KEYS, "dateFieldId"];
    case "search":
      return [...BASE_VIEW_CONFIG_KEYS];
  }
}

function viewConfigKeyRemovesValue(type: View["type"], key: string): boolean {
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

function updateViewConfig(
  doc: LoroDoc,
  kind: DocumentKind,
  command: UpdateViewConfigCommand,
): void {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const { map } = requireView(database, command.viewId);
  const current = readViewMap(map);
  if (!command.patch || typeof command.patch !== "object") {
    invalidCommand("View config patch is required");
  }
  const patch = command.patch as Record<string, unknown>;
  const allowed = new Set(viewConfigKeys(current.type));

  for (const key of Object.keys(patch)) {
    if (patch[key] === undefined) continue;
    if (!allowed.has(key)) {
      invalidCommand(`View config key ${key} is not valid for ${current.type} views`);
    }
  }
  for (const key of BASE_VIEW_CONFIG_KEYS) {
    if (patch[key] === undefined) continue;
    if (patch[key] === null) invalidCommand(`View config key ${key} cannot be null`);
  }

  const config = structuredClone(current.config) as unknown as Record<string, unknown>;
  for (const key of BASE_VIEW_CONFIG_KEYS) {
    if (patch[key] !== undefined) config[key] = patch[key];
  }

  if (patch.fieldWidths !== undefined) {
    if (
      patch.fieldWidths === null ||
      typeof patch.fieldWidths !== "object" ||
      Array.isArray(patch.fieldWidths)
    ) {
      invalidCommand("View fieldWidths must be a field width object");
    }
    const widths = {
      ...((config.fieldWidths as Record<string, number> | undefined) ?? {}),
    };
    for (const [fieldId, width] of Object.entries(
      patch.fieldWidths as Record<string, unknown>,
    )) {
      if (width === null) delete widths[fieldId];
      else widths[fieldId] = width as number;
    }
    config.fieldWidths = widths;
  }

  for (const key of allowed) {
    if ((BASE_VIEW_CONFIG_KEYS as readonly string[]).includes(key) || key === "fieldWidths") {
      continue;
    }
    if (!(key in patch) || patch[key] === undefined) continue;
    const value = patch[key];
    if (value === null && viewConfigKeyRemovesValue(current.type, key)) {
      delete config[key];
    } else {
      config[key] = value;
    }
  }

  const fields = readDatabaseMap(database).fields;
  try {
    checkView({ ...current, config }, fields, "view");
  } catch (error) {
    invalidCommand(error instanceof Error ? error.message : String(error));
  }

  for (const key of BASE_VIEW_CONFIG_KEYS) {
    if (patch[key] !== undefined) map.set(key, patch[key]);
  }
  if (patch.fieldWidths !== undefined) {
    for (const [fieldId, width] of Object.entries(
      patch.fieldWidths as Record<string, unknown>,
    )) {
      if (width === null) map.delete(`width.${fieldId}`);
      else map.set(`width.${fieldId}`, width);
    }
  }
  for (const key of allowed) {
    if ((BASE_VIEW_CONFIG_KEYS as readonly string[]).includes(key) || key === "fieldWidths") {
      continue;
    }
    if (!(key in patch) || patch[key] === undefined) continue;
    const value = patch[key];
    if (value === null && viewConfigKeyRemovesValue(current.type, key)) {
      map.delete(key);
    } else {
      map.set(key, value);
    }
  }
}

function renameView(doc: LoroDoc, kind: DocumentKind, command: RenameViewCommand): void {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const name = command.name.trim();
  if (name.length === 0) invalidCommand("View name cannot be empty");
  requireView(database, command.viewId).map.set("name", name);
}

function deleteView(doc: LoroDoc, kind: DocumentKind, command: DeleteViewCommand): void {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const views = databaseList(database, "views");
  if (views.length <= 1) throw new BlockCommandError("last_view", "A database requires at least one view");
  const index = findEntryIndex(views, command.viewId);
  if (index < 0) missingCommand(`View ${command.viewId} was not found`);
  views.delete(index, 1);
}

function duplicateView(
  doc: LoroDoc,
  kind: DocumentKind,
  command: DuplicateViewCommand,
): CommandResult {
  const database = requireDatabaseMap(doc, kind, command.databaseId);
  const views = databaseList(database, "views");
  const source = requireView(database, command.viewId);
  const view = readViewMap(source.map);
  const clone = { ...structuredClone(view), id: newBlockId(), name: `${view.name} copy` } as View;
  views.insertContainer(source.index + 1, new LoroMap());
  writeViewMap(views.get(source.index + 1) as LoroMap, clone);
  return { activeViewId: clone.id };
}

function presentationSlides(doc: LoroDoc): LoroMovableList {
  const presentation = doc.getMap("presentation");
  const slides = presentation.get("slides") as LoroMovableList | undefined;
  if (!slides) missingCommand("Presentation slides are missing");
  return slides;
}

function slideIndex(slides: LoroMovableList, slideId: string): number {
  const index = findEntryIndex(slides, slideId);
  if (index < 0) missingCommand(`Slide ${slideId} was not found`);
  return index;
}

function requireSlide(doc: LoroDoc, slideId: string): { map: LoroMap; index: number } {
  const slides = presentationSlides(doc);
  const index = slideIndex(slides, slideId);
  return { map: slides.get(index) as LoroMap, index };
}

function insertSlide(doc: LoroDoc, command: InsertSlideCommand): CommandResult {
  if (documentKind(doc) !== "presentation") invalidCommand("Slides only exist in presentations");
  const slides = presentationSlides(doc);
  let index = slides.length;
  if (command.afterId === null) index = 0;
  else if (command.afterId !== undefined) index = slideIndex(slides, command.afterId) + 1;
  slides.insertContainer(index, new LoroMap());
  writePageMap(slides.get(index) as LoroMap, command.page);
  return { newBlockIds: [command.page.id], activeSlideId: command.page.id };
}

function updateSlide(doc: LoroDoc, command: UpdateSlideCommand): void {
  const slide = requireSlide(doc, command.slideId).map;
  if (command.background !== undefined) slide.set("background", command.background);
  if (command.notes !== undefined) slide.set("notes", command.notes);
  if (command.transition !== undefined) {
    if (command.transition === null) slide.delete("transition");
    else slide.set("transition", command.transition);
  }
}

function moveSlide(doc: LoroDoc, command: MoveSlideCommand): void {
  const slides = presentationSlides(doc);
  const from = slideIndex(slides, command.slideId);
  if (command.toIndex < 0 || command.toIndex >= slides.length) invalidCommand("Slide target index is out of range");
  slides.move(from, command.toIndex);
}

function deleteSlide(doc: LoroDoc, command: DeleteSlideCommand): CommandResult {
  const slides = presentationSlides(doc);
  if (slides.length <= 1) throw new BlockCommandError("last_slide", "A presentation requires at least one slide");
  const index = slideIndex(slides, command.slideId);
  slides.delete(index, 1);
  const next = slides.get(Math.min(index, slides.length - 1)) as LoroMap;
  return { activeSlideId: String(next.get("id")) };
}

function duplicateSlide(doc: LoroDoc, command: DuplicateSlideCommand): CommandResult {
  const slides = presentationSlides(doc);
  const source = requireSlide(doc, command.slideId);
  const page = readSlideMap(source.map);
  const clone: Page = {
    ...page,
    id: newBlockId(),
    children: page.children.map((block) => cloneCanvasBlock(block, { x: 0, y: 0 })),
  };
  slides.insertContainer(source.index + 1, new LoroMap());
  writePageMap(slides.get(source.index + 1) as LoroMap, clone);
  return { newBlockIds: [clone.id], activeSlideId: clone.id };
}

function canvasListForParent(
  doc: LoroDoc,
  slideId: string,
  parentId: string | null | undefined,
): { list: LoroMovableList; parent: LoroMap | null } {
  const slide = requireSlide(doc, slideId).map;
  if (!parentId) {
    return { list: slide.get("blocks") as LoroMovableList, parent: null };
  }
  const parent = requireCanvasEntry(doc, slideId, parentId).map;
  if (String(parent.get("type")) !== "group") invalidCommand("Canvas parent must be a group");
  return { list: parent.get("children") as LoroMovableList, parent };
}

function requireCanvasEntry(
  doc: LoroDoc,
  slideId: string,
  blockId: string,
): { map: LoroMap; list: LoroMovableList; index: number } {
  const slide = requireSlide(doc, slideId).map;
  const list = slide.get("blocks") as LoroMovableList;
  const found = findCanvasInList(list, blockId);
  if (!found) missingCommand(`Canvas block ${blockId} was not found`);
  return found;
}

function findCanvasInList(
  list: LoroMovableList,
  blockId: string,
): { map: LoroMap; list: LoroMovableList; index: number } | undefined {
  for (let index = 0; index < list.length; index += 1) {
    const map = list.get(index) as LoroMap;
    if (String(map.get("id")) === blockId) return { map, list, index };
    if (String(map.get("type")) === "group") {
      const children = map.get("children") as LoroMovableList | undefined;
      if (children) {
        const nested = findCanvasInList(children, blockId);
        if (nested) return nested;
      }
    }
  }
  return undefined;
}

function insertCanvasBlockCommand(
  doc: LoroDoc,
  command: InsertCanvasBlockCommand,
): CommandResult {
  const { list } = canvasListForParent(doc, command.slideId, command.parentId);
  const index = command.index ?? list.length;
  if (index < 0 || index > list.length) invalidCommand("Canvas insert index is out of range");
  list.insertContainer(index, new LoroMap());
  writeCanvasBlockMap(list.get(index) as LoroMap, command.block);
  return {
    newBlockIds: [command.block.id],
    selection: {
      kind: "canvas",
      slideId: command.slideId,
      ids: [command.block.id],
      groupPath: command.parentId ? [command.parentId] : [],
    },
  };
}

function updateCanvasBlockCommand(doc: LoroDoc, command: UpdateCanvasBlockCommand): void {
  const entry = requireCanvasEntry(doc, command.slideId, command.blockId);
  if (command.patch.transform) {
    const current = readCanvasMap(entry.map);
    if (current.type === "group") {
      const next = command.patch.transform;
      if (next.flipX || next.flipY) {
        throw new BlockCommandError("group_not_uniform", "Group flip is not supported");
      }
      const scaleX = next.width / current.props.naturalWidth;
      const scaleY = next.height / current.props.naturalHeight;
      if (Math.abs(scaleX - scaleY) > 1e-6) {
        throw new BlockCommandError("group_not_uniform", "Group resize must be uniform");
      }
      if (scaleX < 0.01 || scaleX > 100) {
        throw new BlockCommandError("group_not_uniform", "Group scale must be between 0.01 and 100");
      }
    }
    entry.map.set("transform", command.patch.transform);
  }
  if (command.patch.style) entry.map.set("style", command.patch.style);
  if (command.patch.text) {
    if (String(entry.map.get("type")) !== "text") invalidCommand("Only text blocks have text");
    const text = entry.map.ensureMergeableText("text");
    applyLoroTextDelta(text, command.patch.text as never);
  }
  if (command.patch.props) {
    const props = entry.map.ensureMergeableMap("props");
    for (const [key, value] of Object.entries(command.patch.props)) {
      if (value === undefined) props.delete(key);
      else props.set(key, value);
    }
  }
}

function moveCanvasBlockCommand(doc: LoroDoc, command: MoveCanvasBlockCommand): void {
  const entry = requireCanvasEntry(doc, command.slideId, command.blockId);
  if (command.toIndex < 0 || command.toIndex >= entry.list.length) {
    invalidCommand("Canvas move index is out of range");
  }
  entry.list.move(entry.index, command.toIndex);
}

function deleteCanvasBlockCommand(doc: LoroDoc, command: DeleteCanvasBlockCommand): CommandResult {
  const entry = requireCanvasEntry(doc, command.slideId, command.blockId);
  entry.list.delete(entry.index, 1);
  return {};
}

function duplicateCanvasBlockCommand(
  doc: LoroDoc,
  command: DuplicateCanvasBlockCommand,
): CommandResult {
  const entry = requireCanvasEntry(doc, command.slideId, command.blockId);
  const source = readCanvasMap(entry.map);
  const clone = cloneCanvasBlock(source, { x: 16, y: 16 });
  entry.list.insertContainer(entry.index + 1, new LoroMap());
  writeCanvasBlockMap(entry.list.get(entry.index + 1) as LoroMap, clone);
  return {
    newBlockIds: [clone.id],
    selection: {
      kind: "canvas",
      slideId: command.slideId,
      ids: [clone.id],
      groupPath: [],
    },
  };
}

function groupCanvasBlocksCommand(
  doc: LoroDoc,
  command: GroupCanvasBlocksCommand,
): CommandResult {
  if (command.blockIds.length < 2) invalidCommand("Grouping requires at least two blocks");
  const { list } = canvasListForParent(doc, command.slideId, command.parentId);
  const selected = command.blockIds.map((id) => {
    const index = findCanvasIndexById(list, id);
    if (index < 0) missingCommand(`Canvas block ${id} was not found in the requested parent`);
    return { id, index, block: readCanvasMap(list.get(index) as LoroMap) };
  });
  selected.sort((a, b) => a.index - b.index);
  const minX = Math.min(...selected.map((item) => item.block.transform.x));
  const minY = Math.min(...selected.map((item) => item.block.transform.y));
  const maxX = Math.max(...selected.map((item) => item.block.transform.x + item.block.transform.width));
  const maxY = Math.max(...selected.map((item) => item.block.transform.y + item.block.transform.height));
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const group = defaultCanvasGroupBlock(
    { x: minX, y: minY, width, height, rotation: 0, flipX: false, flipY: false },
    width,
    height,
  );
  const insertAt = selected[0].index;
  const children = selected.map((item) => ({
    ...item.block,
    transform: {
      ...item.block.transform,
      x: item.block.transform.x - minX,
      y: item.block.transform.y - minY,
    },
  }));

  for (const item of [...selected].sort((a, b) => b.index - a.index)) {
    list.delete(item.index, 1);
  }
  list.insertContainer(insertAt, new LoroMap());
  writeCanvasBlockMap(list.get(insertAt) as LoroMap, { ...group, children });
  return {
    newBlockIds: [group.id],
    selection: {
      kind: "canvas",
      slideId: command.slideId,
      ids: [group.id],
      groupPath: command.parentId ? [command.parentId] : [],
    },
  };
}

function ungroupCanvasBlocksCommand(
  doc: LoroDoc,
  command: UngroupCanvasBlocksCommand,
): CommandResult {
  const entry = requireCanvasEntry(doc, command.slideId, command.blockId);
  const group = readCanvasMap(entry.map);
  if (group.type !== "group") invalidCommand("Only groups can be ungrouped");
  const parentList = entry.list;
  const insertAt = entry.index;
  const scaleX = group.transform.width / group.props.naturalWidth;
  const scaleY = group.transform.height / group.props.naturalHeight;
  if (Math.abs(scaleX - scaleY) > 1e-6) {
    throw new BlockCommandError("group_not_uniform", "Group resize must be uniform");
  }
  const scale = scaleX;
  const radians = (group.transform.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const centerX = group.transform.width / 2;
  const centerY = group.transform.height / 2;
  const children = group.children.map((child) => {
    const localCenterX = child.transform.x + child.transform.width / 2 - group.props.naturalWidth / 2;
    const localCenterY = child.transform.y + child.transform.height / 2 - group.props.naturalHeight / 2;
    const scaledX = localCenterX * scale;
    const scaledY = localCenterY * scale;
    const worldCenterX = group.transform.x + centerX + scaledX * cos - scaledY * sin;
    const worldCenterY = group.transform.y + centerY + scaledX * sin + scaledY * cos;
    return {
      ...child,
      transform: {
        ...child.transform,
        x: worldCenterX - (child.transform.width * scale) / 2,
        y: worldCenterY - (child.transform.height * scale) / 2,
        width: child.transform.width * scale,
        height: child.transform.height * scale,
        rotation: (group.transform.rotation + child.transform.rotation) % 360,
        flipX: child.transform.flipX !== group.transform.flipX,
        flipY: child.transform.flipY !== group.transform.flipY,
      },
    } as CanvasBlock;
  });

  parentList.delete(insertAt, 1);
  for (let index = 0; index < children.length; index += 1) {
    parentList.insertContainer(insertAt + index, new LoroMap());
    writeCanvasBlockMap(parentList.get(insertAt + index) as LoroMap, children[index]);
  }
  return {
    newBlockIds: children.map((child) => child.id),
    selection: {
      kind: "canvas",
      slideId: command.slideId,
      ids: children.map((child) => child.id),
      groupPath: [],
    },
  };
}

function findCanvasIndexById(list: LoroMovableList, id: string): number {
  for (let index = 0; index < list.length; index += 1) {
    if (String((list.get(index) as LoroMap).get("id")) === id) return index;
  }
  return -1;
}

export function commandTextRangeError(start: number, end: number, length: number): void {
  checkRange(length, start, end);
}

