/**
 * Canonical document snapshot types.
 *
 * These types contain only durable user intent. They deliberately exclude
 * Pixi runtime objects, measured rectangles, array indexes, parent IDs,
 * selection/hover/editing state, and cache revisions.
 */

export type BlockId = string;
export type DocumentKind = "document" | "database" | "presentation";

export interface TextMarks {
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  code?: true;
  link?: string;
  color?: string;
  /** Inline font size in px; overrides the block-level size for this run. */
  fontSize?: number;
}

export interface DeltaOp {
  insert: string;
  attributes?: TextMarks;
}

export interface BlockBase<K extends string, P> {
  id: BlockId;
  type: K;
  v: 1;
  props: P;
}

export type TextFlowType =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulleted"
  | "numbered"
  | "quote"
  | "code";

export interface TextProps {
  align: "left" | "center" | "right";
}

export interface TextFlowBlock extends BlockBase<TextFlowType, TextProps> {
  text: DeltaOp[];
  children: FlowBlock[];
}

export interface TodoBlock extends BlockBase<"todo", TextProps & { checked: boolean }> {
  text: DeltaOp[];
  children: FlowBlock[];
}

export interface DividerBlock extends BlockBase<"divider", Record<string, never>> {
  children: [];
}

export interface ContainerBlock
  extends BlockBase<"container", { role: "section" | "footer" }> {
  children: FlowBlock[];
}

export interface Attachment {
  id: string;
  name: string;
  url: string;
  mimeType: string;
  size: number;
}

export interface PersonValue {
  id: string;
  name: string;
}

export interface LinkValue {
  text: string;
  url: string;
}

export interface SelectOption {
  id: string;
  label: string;
  color: string;
}

export interface FieldBase<T extends string, C> {
  id: string;
  name: string;
  type: T;
  config: C;
}

export type TextField = FieldBase<"text", Record<string, never>>;
export type NumberField = FieldBase<"number", { precision: 0 | 1 | 2 | 3 | 4 | 5 | 6 }>;
export type CheckboxField = FieldBase<"checkbox", Record<string, never>>;
export type SingleField = FieldBase<"singleSelect", { options: SelectOption[] }>;
export type MultiField = FieldBase<"multiSelect", { options: SelectOption[] }>;
export type DateField = FieldBase<"date", Record<string, never>>;
export type UrlField = FieldBase<"url", Record<string, never>>;
export type AttachmentField = FieldBase<"attachment", Record<string, never>>;
export type PersonField = FieldBase<"person", { multiple: boolean }>;
export type LinkField = FieldBase<"link", Record<string, never>>;
export type FormulaField = FieldBase<"formula", { expression: string }>;

export type Field =
  | TextField
  | NumberField
  | CheckboxField
  | SingleField
  | MultiField
  | DateField
  | UrlField
  | AttachmentField
  | PersonField
  | LinkField
  | FormulaField;

export type FieldType = Field["type"];

export type CellValue =
  | string
  | number
  | boolean
  | string[]
  | Attachment[]
  | PersonValue
  | PersonValue[]
  | LinkValue
  | null;

export interface Row {
  id: string;
  createdAt: number;
  cells: Record<string, CellValue>;
}

export type FilterOperator =
  | "isEmpty"
  | "isNotEmpty"
  | "eq"
  | "neq"
  | "contains"
  | "notContains"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "before"
  | "after";

export interface FilterRule {
  fieldId: string;
  operator: FilterOperator;
  value?: unknown;
}

export interface FilterGroup {
  op: "and" | "or";
  rules: (FilterGroup | FilterRule)[];
}

export interface SortSpec {
  fieldId: string;
  direction: "asc" | "desc";
}

export type ConditionalColorTarget = "row" | "cell";

export interface ConditionalColorRule extends FilterRule {
  id: string;
  color: string;
  target: ConditionalColorTarget;
}

export interface FieldGroup {
  id: string;
  name: string;
  fieldIds: string[];
  collapsed?: boolean;
}

export interface ViewBaseConfig {
  visibleFieldIds: string[];
  filters: FilterGroup;
  sorts: SortSpec[];
  searchText: string;
}

export interface ViewBase<T extends string, C> {
  id: string;
  name: string;
  type: T;
  config: C;
}

export type GridView = ViewBase<
  "grid",
  ViewBaseConfig & {
    fieldWidths: Record<string, number>;
    rowHeight?: number;
    groupByFieldIds?: string[];
    /** Legacy single-field grouping retained for reading older snapshots. */
    groupByFieldId?: string | null;
    collapsedGroupIds?: string[];
    conditionalColors?: ConditionalColorRule[];
    columnColors?: Record<string, string>;
    frozenFieldId?: string | null;
    fieldGroups?: FieldGroup[];
  }
>;
export type GalleryView = ViewBase<"gallery", ViewBaseConfig & { coverFieldId: string | null }>;
export type FormView = ViewBase<
  "form",
  ViewBaseConfig & { formFieldIds: string[]; requiredFieldIds: string[] }
>;
export type GanttView = ViewBase<
  "gantt",
  ViewBaseConfig & {
    startFieldId: string | null;
    endFieldId: string | null;
    progressFieldId: string | null;
  }
>;
export type KanbanView = ViewBase<"kanban", ViewBaseConfig & { groupByFieldId: string | null }>;
export type SearchView = ViewBase<"search", ViewBaseConfig>;
export type CalendarView = ViewBase<
  "calendar",
  ViewBaseConfig & { dateFieldId: string | null }
>;

export type View =
  | GridView
  | GalleryView
  | FormView
  | GanttView
  | KanbanView
  | SearchView
  | CalendarView;

export type ViewType = View["type"];

export interface DatabaseData {
  id: string;
  name: string;
  fields: Field[];
  rows: Row[];
  views: View[];
}

export interface DatabaseBlock extends BlockBase<"database", DatabaseData> {
  children: FlowBlock[];
}

export type FlowBlock =
  | TextFlowBlock
  | TodoBlock
  | DividerBlock
  | ContainerBlock
  | DatabaseBlock;

export interface Transform {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  flipX: boolean;
  flipY: boolean;
}

export interface CanvasStyle {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity: number;
}

export type PageTextVariant = "title" | "subtitle" | "body" | "bullet" | "quote" | "code";

export interface CanvasBase<K extends string, P> extends BlockBase<K, P> {
  transform: Transform;
  style: CanvasStyle;
}

export interface CanvasTextBlock
  extends CanvasBase<
    "text",
    {
      variant: PageTextVariant;
      bulletLevel: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
      verticalAlign: "top" | "middle" | "bottom";
      horizontalAlign: "left" | "center" | "right";
      fontSize: number;
      fontFamily: "sans" | "serif" | "mono";
    }
  > {
  text: DeltaOp[];
  children: [];
}

export interface CanvasShapeBlock
  extends CanvasBase<"shape", { shapeKind: "rect" | "ellipse" | "triangle" | "line" | "arrow" }> {
  children: [];
}

export interface CanvasCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasImageBlock
  extends CanvasBase<"image", { src: string; fit: "contain" | "cover"; crop?: CanvasCrop }> {
  children: [];
}

export interface CanvasMediaBlock
  extends CanvasBase<
    "media",
    {
      src: string;
      mediaKind: "video" | "audio";
      fit: "contain" | "cover";
      loop: boolean;
      autoplay: boolean;
      muted: boolean;
      controls: boolean;
      poster?: string;
    }
  > {
  children: [];
}

export interface CanvasGroupBlock
  extends CanvasBase<"group", { naturalWidth: number; naturalHeight: number }> {
  children: CanvasBlock[];
}

export type CanvasBlock =
  | CanvasTextBlock
  | CanvasShapeBlock
  | CanvasImageBlock
  | CanvasMediaBlock
  | CanvasGroupBlock;

export type SlideTransition = "none" | "fade" | "slide" | "zoom" | "rise" | "wipe";

export interface SlideBlock
  extends BlockBase<"page", { background: string; notes?: string; transition?: SlideTransition }> {
  children: CanvasBlock[];
}

export type Page = SlideBlock;
export type RootBlock = FlowBlock | Page;

export interface Manifest {
  documentId: string;
  kind: DocumentKind;
  title: string;
  schemaVersion: 1;
}

export interface DocumentSnapshot {
  manifest: Manifest;
  blocks: RootBlock[];
}

export interface FlowPoint {
  blockId: string;
  offset: number;
}

export interface GridPoint {
  rowId: string;
  fieldId: string;
}

export type Selection =
  | { kind: "title"; anchor: number; focus: number }
  | { kind: "flow"; anchor: FlowPoint; focus: FlowPoint }
  | {
      kind: "grid";
      databaseId: string;
      viewId: string;
      anchor: GridPoint;
      focus: GridPoint;
    }
  | {
      kind: "canvas";
      slideId: string;
      ids: string[];
      groupPath: string[];
      text?: { blockId: string; anchor: number; focus: number };
    };

export type EditorMode =
  | "idle"
  | "title-text"
  | "flow-select"
  | "flow-text"
  | "grid"
  | "canvas-select"
  | "canvas-text"
  | "slideshow";

export const TEXT_FLOW_TYPES: readonly TextFlowType[] = [
  "paragraph",
  "heading1",
  "heading2",
  "heading3",
  "bulleted",
  "numbered",
  "quote",
  "code",
];

export const CANVAS_TEXT_VARIANTS: readonly PageTextVariant[] = [
  "title",
  "subtitle",
  "body",
  "bullet",
  "quote",
  "code",
];

export const VIEW_TYPES: readonly ViewType[] = [
  "grid",
  "gallery",
  "form",
  "gantt",
  "kanban",
  "search",
  "calendar",
];

export const FIELD_TYPES: readonly Field["type"][] = [
  "text",
  "number",
  "checkbox",
  "singleSelect",
  "multiSelect",
  "date",
  "url",
  "attachment",
  "person",
  "link",
  "formula",
];

export function isTextFlowBlock(block: FlowBlock): block is TextFlowBlock {
  return (TEXT_FLOW_TYPES as readonly string[]).includes(block.type);
}

export function isTodoBlock(block: FlowBlock): block is TodoBlock {
  return block.type === "todo";
}

export function isTextualBlock(block: FlowBlock): block is TextFlowBlock | TodoBlock {
  return isTextFlowBlock(block) || isTodoBlock(block);
}

export function isDatabaseBlock(block: FlowBlock): block is DatabaseBlock {
  return block.type === "database";
}

export function isPage(block: RootBlock): block is Page {
  return block.type === "page";
}

export function isCanvasGroup(block: CanvasBlock): block is CanvasGroupBlock {
  return block.type === "group";
}

export function isCanvasText(block: CanvasBlock): block is CanvasTextBlock {
  return block.type === "text";
}

export function emptyFilterGroup(): FilterGroup {
  return { op: "and", rules: [] };
}

export function baseViewConfig(fieldIds: string[]): ViewBaseConfig {
  return {
    visibleFieldIds: [...fieldIds],
    filters: emptyFilterGroup(),
    sorts: [],
    searchText: "",
  };
}
