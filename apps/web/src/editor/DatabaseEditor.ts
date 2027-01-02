import { Assets, Container, Graphics, Sprite, Text, Texture, type TextStyleFontWeight } from "pixi.js";
import { createText } from "./pixiText.js";
import { canShareDatabaseColumns, encodeDatabaseColumns } from "./databaseColumns.js";
import ProjectionWorker from "./databaseProjection.worker.ts?worker";
import { galleryWindow } from "./databaseGallery.js";
import {
  LoroDoc,
  UndoManager,
  isContainer,
  type LoroEventBatch,
  type LoroMap,
  type LoroMovableList,
  type LoroText,
} from "loro-crdt";
import type {
  Attachment,
  CellValue,
  ConditionalColorRule,
  DatabaseBlock,
  DatabaseData,
  Field,
  FieldGroup,
  FilterGroup,
  FormulaValue,
  GridGroup,
  GridView,
  LinkValue,
  PersonValue,
  ProjectedRow,
  Row,
  RowMatch,
  SortSpec,
  View,
  ViewConfigPatch,
  ViewType,
} from "@visionary/core";
import {
  buildCalendarDays,
  buildGantt,
  buildGridGroups,
  buildKanbanGroups,
  cellText as formatCellText,
  cellToTsv,
  createFormulaTables,
  dateFieldOf,
  decodeTsv,
  defaultDatabaseData,
  encodeTsv,
  formulaTableKey,
  gridGroupCount,
  matchingConditionalColor,
  parseTsvCell,
  executeCommand,
  formatDate,
  formulaValueOf,
  formulaReferences,
  newBlockId,
  readDatabaseMap,
  readFields,
  readRowMap,
  readViews,
  projectRows,
  resolveGroupFieldIds,
  writeDatabaseMap,
} from "@visionary/core";
import {
  TextInputController,
  createCanvasMeasure,
  type BlockTextStyle,
  type TextInputHost,
} from "@visionary/pixi-editor";
import type { PeerPresence } from "@/collab/session";
import type { PixiStage } from "./pixi.js";
import { screenToLocal } from "./pixi.js";
import {
  applyPatchToDraft,
  createViewDraft,
  diffViewDraft,
  draftKeyLabel,
  reconcileViewDraft,
  resetViewDraft,
  setDraftFieldWidth,
  type ViewConfigDraft,
} from "./viewDraft.js";

export type DatabaseUiState = {
  databaseName: string;
  tableName: string;
  tables: { key: string; id: string; name: string }[];
  activeDatabaseKey: string;
  views: { id: string; name: string; type: View["type"] }[];
  activeViewId: string;
  viewType: View["type"] | null;
  fields: Field[];
  rowCount: number;
  rowHeight: number;
  quickQuery: string;
  projectedRowCount: number;
  canSaveQuery: boolean;
  filters: FilterGroup;
  sorts: SortSpec[];
  groupByFieldIds: string[];
  conditionalColors: ConditionalColorRule[];
  columnColors: Record<string, string>;
  frozenFieldId: string | null;
  fieldGroups: FieldGroup[];
  visibleFieldIds: string[];
  formFieldIds: string[];
  requiredFieldIds: string[];
  coverFieldId: string | null;
  startFieldId: string | null;
  endFieldId: string | null;
  progressFieldId: string | null;
  kanbanGroupByFieldId: string | null;
  calendarDateFieldId: string | null;
  month: string;
  selectedRowId: string | null;
  selectedRowCells: Record<string, CellValue>;
  selectedFieldId: string | null;
  selectedCellCount: number;
  selectedRowCount: number;
  recordOpen: boolean;
  draftDirtyCount: number;
  draftConflictCount: number;
  draftConflictLabels: string[];
  draftViewIds: string[];
  canUndo: boolean;
  canRedo: boolean;
  canDeleteView: boolean;
  canDeleteField: boolean;
  notice: string | null;
};

export type CellMenuRequest =
  | {
      kind: "select";
      rowId: string;
      fieldId: string;
      multi: boolean;
      value: string | string[] | null;
      x: number;
      y: number;
    }
  | {
      kind: "date";
      rowId: string;
      fieldId: string;
      value: string | null;
      x: number;
      y: number;
    }
  | {
      kind: "form-select";
      fieldId: string;
      multi: boolean;
      value: string | string[] | null;
      x: number;
      y: number;
    }
  | {
      kind: "form-date";
      fieldId: string;
      value: string | null;
      x: number;
      y: number;
    }
  | {
      kind: "attachment";
      rowId: string;
      fieldId: string;
      value: Attachment[];
      x: number;
      y: number;
    }
  | {
      kind: "person";
      rowId: string;
      fieldId: string;
      value: PersonValue[];
      x: number;
      y: number;
    }
  | {
      kind: "link";
      rowId: string;
      fieldId: string;
      value: LinkValue | null;
      x: number;
      y: number;
    }
  | {
      kind: "form-person";
      fieldId: string;
      value: PersonValue[];
      x: number;
      y: number;
    }
  | {
      kind: "form-link";
      fieldId: string;
      value: LinkValue | null;
      x: number;
      y: number;
    }
  | {
      kind: "form-attachment";
      fieldId: string;
      value: Attachment[];
      x: number;
      y: number;
    };

export interface FieldMenuRequest {
  fieldId: string;
  x: number;
  y: number;
}

export interface RowMenuRequest {
  rowId: string;
  x: number;
  y: number;
}

interface RecordFocusSnapshot {
  selectedRowId: string | null;
  selectedCell: { rowId: string; fieldId: string } | null;
  selectionAnchor: { rowId: string; fieldId: string } | null;
}

interface FillDrag {
  rows: Row[];
  fields: Field[];
  sourceRowStart: number;
  sourceRowEnd: number;
  sourceFieldStart: number;
  sourceFieldEnd: number;
  targetRowStart: number;
  targetRowEnd: number;
  targetFieldStart: number;
  targetFieldEnd: number;
  axis: "vertical" | "horizontal";
}

interface ActiveCell {
  rowId: string;
  fieldId: string;
  anchor: number;
  focus: number;
  editing: boolean;
}

interface LayoutState {
  panelX: number;
  panelY: number;
  panelWidth: number;
  panelHeight: number;
  contentTop: number;
}

type GridDisplayItem =
  | {
      kind: "group";
      key: string;
      label: string;
      color: string | null;
      count: number;
      level: number;
      offset: number;
      height: number;
    }
  | {
      kind: "row";
      row: ProjectedRow;
      rowIndex: number;
      offset: number;
      height: number;
    };

interface GridDisplay {
  length: number;
  totalHeight: number;
  itemAt(index: number): GridDisplayItem | undefined;
  firstVisible(scrollY: number): number;
}

interface GanttRowView {
  root: Container;
  title: Text;
  meta: Text;
  bar: Graphics;
  progress: Graphics;
  key: string;
}

const IS_WEBKIT =
  typeof navigator !== "undefined" &&
  navigator.vendor === "Apple Computer, Inc." &&
  !("chrome" in window);
const CELL_FONT = '"Inter", "Noto Sans SC", "PingFang SC", system-ui, sans-serif';
const MONO_FONT = '"JetBrains Mono", "SFMono-Regular", monospace';
const DEFAULT_GRID_ROW = 36;
const GROUP_HEADER_HEIGHT = 36;
const HEADER_HEIGHT = 40;
const GROUP_BAND_HEIGHT = 22;
const ROW_NUMBER_WIDTH = 48;
const TABLE_TOP = 104;
const TRUNCATE_CACHE_LIMIT = 4_000;
const PROJECTION_WORKER_THRESHOLD = 2_000;
const graphemeSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

function buildView(type: ViewType, fields: Field[]): View {
  const ids = fields.map((field) => field.id);
  const base = {
    visibleFieldIds: [...ids],
    filters: { op: "and" as const, rules: [] },
    sorts: [] as SortSpec[],
    searchText: "",
  };
  const id = newBlockId();
  switch (type) {
    case "gallery":
      return {
        id,
        name: "Gallery",
        type,
        config: {
          ...base,
          coverFieldId: fields.find((field) => field.type === "attachment")?.id ?? null,
        },
      };
    case "form":
      return {
        id,
        name: "Form",
        type,
        config: {
          ...base,
          formFieldIds: ids,
          requiredFieldIds: [],
        },
      };
    case "gantt":
      return {
        id,
        name: "Gantt",
        type,
        config: {
          ...base,
          startFieldId: fields.find((field) => field.type === "date")?.id ?? null,
          endFieldId: fields.filter((field) => field.type === "date")[1]?.id ?? null,
          progressFieldId: fields.find((field) => field.type === "number")?.id ?? null,
        },
      };
    case "kanban":
      return {
        id,
        name: "Board",
        type,
        config: {
          ...base,
          groupByFieldId: fields.find((field) => field.type === "singleSelect")?.id ?? null,
        },
      };
    case "calendar":
      return {
        id,
        name: "Calendar",
        type,
        config: {
          ...base,
          dateFieldId: fields.find((field) => field.type === "date")?.id ?? null,
        },
      };
    case "search":
      return { id, name: "Search", type, config: base };
    case "grid":
    default:
      return { id, name: "Grid", type: "grid", config: { ...base, fieldWidths: {} } };
  }
}

export class DatabaseEditor implements TextInputHost {
  private readonly stage: PixiStage;
  private readonly doc: LoroDoc;
  private readonly onState: (state: DatabaseUiState) => void;
  private readonly onCellMenu: (request: CellMenuRequest) => void;
  private readonly onFieldMenu: (request: FieldMenuRequest) => void;
  private readonly onPresence: (state: { databaseId: string; viewId: string; rowId?: string; fieldId?: string }) => void;
  private readonly input = new TextInputController();
  private readonly undoManager: UndoManager;
  private readonly measure = createCanvasMeasure();
  private readonly truncateCache = new Map<string, string>();
  private readonly root = new Container();
  private readonly background = new Graphics();
  private readonly content = new Container();
  private readonly formLayer = new Container();
  private readonly formMask = new Graphics();
  private readonly boardCardLayer = new Container();
  private readonly boardMask = new Graphics();
  private readonly searchLayer = new Container();
  private readonly searchMask = new Graphics();
  private readonly galleryLayer = new Container();
  private readonly galleryMask = new Graphics();
  // Grid rule rectangles and cell labels live in dedicated layers so Pixi
  // batches all Graphics first, then all Text, instead of interleaving them
  // and breaking the sprite/graphic batch on every row.
  private readonly ruleLayer = new Container();
  private readonly textLayer = new Container();
  // The grid header is identical on every scroll frame; rebuild it only when
  // the column set, order or widths change.
  private gridHeader: Container | null = null;
  private gridHeaderScroll: Container | null = null;
  private gridHeaderKey = "";
  private readonly gridLines = new Graphics();
  // Title + counter line is unchanged on scroll frames.
  private panelTitle: Container | null = null;
  private panelTitleKey = "";
  private readonly overlay = new Graphics();
  private readonly peerLayer = new Container();
  private readonly peerLabels = new Map<string, Text>();
  private peers: PeerPresence[] = [];
  private presenceKey = "";
  private snapshot: DatabaseBlock | null = null;
  /** True when the editor snapshot matches the current Loro state. */
  private snapshotSynced = false;
  private databaseKey = "main";
  private formulaTableMap = new Map<string, DatabaseData>();
  private tableSummaries: { key: string; id: string; name: string }[] = [];
  private activeViewId: string | null = null;
  private selectedCell: { rowId: string; fieldId: string } | null = null;
  private selectionAnchor: { rowId: string; fieldId: string } | null = null;
  private activeCell: ActiveCell | null = null;
  private selectedRowId: string | null = null;
  private gridScrollY = 0;
  private gridMaxScroll = 0;
  private gridScrollX = 0;
  private gridMaxScrollX = 0;
  private gridScrollWidth = 0;
  private ganttScrollY = 0;
  private ganttMaxScroll = 0;
  private galleryScrollY = 0;
  private galleryMaxScroll = 0;
  private formMaxScroll = 0;
  private readonly boardScrollByGroup = new Map<string, number>();
  private searchScrollY = 0;
  private searchMaxScroll = 0;
  private boardColumnHitAreas: {
    key: string;
    x: number;
    y: number;
    width: number;
    height: number;
    maxScroll: number;
  }[] = [];
  private sidePanelWidth = 0;
  private month = formatDate(new Date()).slice(0, 7);
  private unsubscribe: (() => void) | null = null;
  private unsubscribeResize: (() => void) | null = null;
  private cleanups: (() => void)[] = [];
  private drafts = new Map<string, ViewConfigDraft>();
  // Caches the cloned effective view; invalidated whenever a draft is edited.
  private viewCache: {
    saved: View;
    draft: ViewConfigDraft;
    revision: number;
    view: View;
  } | null = null;
  private draftRevision = 0;
  private quickQueries = new Map<string, string>();
  private readonly projectionFields = new Set<string>();
  private readonly structureFields = new Set<string>();
  private projectionCache: ProjectedRow[] | null = null;
  private gridItemsRevision = 0;
  // Bumped on every snapshot change (not just view-affecting ones), because
  // the non-grid views paint every visible field's cell value.
  private dataRevision = 0;
  private viewSignature = "";
  // Ungrouped grids address rows directly; grouped grids keep a flattened
  // item list because group headers and child rows need a shared cursor.
  private gridItemsCache: {
    viewId: string;
    revision: number;
    rows: ProjectedRow[];
    rowHeight: number;
    display: GridDisplay;
  } | null = null;
  private readonly ganttStatic = new Container();
  private ganttStaticKey = "";
  private readonly ganttBody = new Container();
  private readonly ganttRows = new Map<string, GanttRowView>();
  private readonly ganttActiveIds = new Set<string>();
  private readonly ganttScrollbar = new Graphics();
  private readonly ganttMask = new Graphics();
  private projectionWorker: Worker | null = null;
  private projectionPendingKey = "";
  private projectionWorkerKey = "";
  private projectionWorkerRows: ProjectedRow[] | null = null;
  private projectionWorkerDataRevision = -1;
  private projectionWorkerNeedsFullSync = true;
  private readonly projectionWorkerDirtyRows = new Map<string, Row>();
  private projectionWorkerFailed = false;
  private queryTimer: number | null = null;
  private lastProjectionCount = 0;
  private collapsedGroupsByView = new Map<string, Set<string>>();
  private readonly collapsedFieldGroupAnchors = new Map<string, FieldGroup>();
  private recordOpen = false;
  private recordReturnFocus: RecordFocusSnapshot | null = null;
  private renderedRecordHandles: {
    rowId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }[] = [];
  private renderedRowHeaders: {
    rowId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }[] = [];
  private onRowMenu: ((request: RowMenuRequest) => void) | null = null;
  private onSearchFocus: (() => void) | null = null;
  private layout: LayoutState = {
    panelX: 24,
    panelY: TABLE_TOP,
    panelWidth: 800,
    panelHeight: 500,
    contentTop: TABLE_TOP + 60,
  };
  private fieldsById = new Map<string, Field>();
  private renderedRows: { row: Row; y: number; height: number }[] = [];
  private renderedGroups: { key: string; y: number; height: number }[] = [];
  private renderedFieldGroupBands: {
    groupId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }[] = [];
  // Grid cells are redrawn on every scroll/edit frame. Cell text is keyed by
  // row+field so scrolling rebinds only the row entering the viewport; rules
  // stay in a cursor pool because their geometry changes every frame anyway.
  private readonly cellTextByKey = new Map<string, Text>();
  private readonly cellTextActive = new Set<string>();
  private readonly cellTextFree: Text[] = [];
  private readonly cellTextStyles = new WeakMap<Text, string>();
  private readonly cellRulePool: Graphics[] = [];
  private cellRuleCursor = 0;
  private renderedCells: {
    rowId: string;
    fieldId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }[] = [];
  // Hit-test slots are rewritten in place and truncated after the frame, so a
  // redraw allocates no per-cell descriptor objects.
  private renderedCellsCount = 0;
  private formCells: Record<string, CellValue> = {};
  private activeFormField: string | null = null;
  private formAnchor = 0;
  private formFocus = 0;
  private formError: string | null = null;
  private formScroll = 0;
  private formSubmitRect: { x: number; y: number; width: number; height: number } | null = null;
  private dragging: {
    rowId: string;
    startX: number;
    startY: number;
    x: number;
    y: number;
    originalStatus: string | null;
  } | null = null;
  private textures = new Map<string, Texture>();
  private pendingCovers = new Set<string>();
  private lastStateKey = "";
  private notice: string | null = null;
  private hoveredCell: { rowId: string; fieldId: string } | null = null;
  private columnPreview = new Map<string, number>();
  private columnDrag: { fieldId: string; startX: number; startWidth: number; maxWidth: number } | null = null;
  private rowHeight = DEFAULT_GRID_ROW;
  private formulaCache = new Map<string, FormulaValue>();
  private fillDrag: FillDrag | null = null;
  private fillHandleRect: { x: number; y: number; width: number; height: number } | null = null;
  private lastCellTap: {
    rowId: string;
    fieldId: string;
    time: number;
    x: number;
    y: number;
  } | null = null;
  private renderFrame: number | null = null;
  private scrollEndTimer: number | null = null;
  private scrolling = false;
  private destroyed = false;

  constructor(
    stage: PixiStage,
    doc: LoroDoc,
    onState: (state: DatabaseUiState) => void,
    onCellMenu: (request: CellMenuRequest) => void,
    onFieldMenu: (request: FieldMenuRequest) => void,
    onPresence: (state: { databaseId: string; viewId: string; rowId?: string; fieldId?: string }) => void,
  ) {
    this.stage = stage;
    this.doc = doc;
    this.onState = onState;
    this.onCellMenu = onCellMenu;
    this.onFieldMenu = onFieldMenu;
    this.onPresence = onPresence;
    this.undoManager = new UndoManager(doc, {
      mergeInterval: 600,
      maxUndoSteps: 200,
    });
    stage.app.canvas.tabIndex = 0;
    stage.app.canvas.setAttribute("role", "application");
    stage.app.canvas.setAttribute("aria-label", "Database canvas");
    this.input.attach(this);
    stage.app.stage.addChild(this.root);
    this.root.addChild(
      this.background,
      this.content,
      this.boardCardLayer,
      this.boardMask,
      this.searchLayer,
      this.searchMask,
      this.galleryLayer,
      this.galleryMask,
      this.formLayer,
      this.formMask,
      this.ganttStatic,
      this.ganttBody,
      this.ganttMask,
      this.ganttScrollbar,
      this.ruleLayer,
      this.gridLines,
      this.textLayer,
      this.overlay,
      this.peerLayer,
    );
    this.ganttStatic.visible = false;
    this.ganttBody.visible = false;
    this.ganttBody.mask = this.ganttMask;
    this.ganttScrollbar.visible = false;
    this.formLayer.mask = this.formMask;
    this.formLayer.visible = false;
    this.boardCardLayer.mask = this.boardMask;
    this.boardCardLayer.visible = false;
    this.searchLayer.mask = this.searchMask;
    this.searchLayer.visible = false;
    this.galleryLayer.mask = this.galleryMask;
    this.galleryLayer.visible = false;
    this.bindPointer();
    this.unsubscribeResize = this.stage.onResize(() => {
      if (this.destroyed) return;
      this.computeLayout();
      this.render();
      this.emitState();
    });
    this.startProjectionWorker();
    this.unsubscribe = doc.subscribe((batch) => this.handleLoroBatch(batch));
    this.refresh();
  }

  setRowMenuHandler(handler: (request: RowMenuRequest) => void): void {
    this.onRowMenu = handler;
  }

  setSearchFocusHandler(handler: () => void): void {
    this.onSearchFocus = handler;
  }

  destroy(): void {
    this.destroyed = true;
    if (this.queryTimer !== null) window.clearTimeout(this.queryTimer);
    if (this.renderFrame !== null) cancelAnimationFrame(this.renderFrame);
    if (this.scrollEndTimer !== null) window.clearTimeout(this.scrollEndTimer);
    this.unsubscribe?.();
    this.unsubscribeResize?.();
    for (const cleanup of this.cleanups) cleanup();
    this.input.destroy();
    this.clearGanttRows();
    this.projectionWorker?.terminate();
    this.projectionWorker = null;
    this.cellTextByKey.clear();
    this.cellTextFree.length = 0;
    this.peerLabels.clear();
    this.gridHeader = null;
    this.gridHeaderScroll = null;
    this.stage.app.stage.removeChild(this.root);
    this.root.destroy({ children: true });
  }

  setSidePanelWidth(width: number): void {
    const next = Math.max(0, width);
    if (this.sidePanelWidth === next) return;
    this.sidePanelWidth = next;
    this.refresh();
  }

  formulaTables(): ReadonlyMap<string, DatabaseData> {
    return this.formulaTableMap;
  }

  setPeers(peers: PeerPresence[]): void {
    this.peers = peers;
    if (this.renderedCellsCount === 0) this.render();
    else {
      this.renderOverlay();
      this.stage.render();
    }
  }

  databaseTables(): { key: string; id: string; name: string }[] {
    return this.tableSummaries;
  }

  openDatabase(key: string): void {
    if (!key || key === this.databaseKey) return;
    if (!this.doc.getMap("databases").get(key)) return;
    this.databaseKey = key;
    this.presenceKey = "";
    this.snapshot = null;
    this.snapshotSynced = false;
    this.activeViewId = null;
    this.selectedCell = null;
    this.selectionAnchor = null;
    this.activeCell = null;
    this.selectedRowId = null;
    this.recordOpen = false;
    this.recordReturnFocus = null;
    this.lastCellTap = null;
    this.drafts.clear();
    this.quickQueries.clear();
    this.collapsedGroupsByView.clear();
    this.viewCache = null;
    this.draftRevision += 1;
    this.gridScrollY = 0;
    this.gridScrollX = 0;
    this.ganttScrollY = 0;
    this.galleryScrollY = 0;
    this.searchScrollY = 0;
    this.formScroll = 0;
    this.boardScrollByGroup.clear();
    this.formulaCache = new Map();
    this.projectionCache = null;
    this.gridItemsCache = null;
    this.lastStateKey = "";
    this.refresh();
  }

  createDatabaseTable(): string {
    const databases = this.doc.getMap("databases");
    const existing = new Set(
      this.tableSummaries.map((table) => table.name.trim().toLowerCase()),
    );
    let index = 2;
    while (existing.has(`table ${index}`)) index += 1;
    const id = newBlockId();
    const map = databases.ensureMergeableMap(id);
    writeDatabaseMap(map, { ...defaultDatabaseData(id), name: `Table ${index}` });
    this.doc.commit();
    this.refreshFormulaTables();
    this.openDatabase(id);
    return id;
  }

  scrollToTop(): void {
    this.gridScrollY = 0;
    this.gridScrollX = 0;
    this.ganttScrollY = 0;
    this.galleryScrollY = 0;
    this.searchScrollY = 0;
    this.formScroll = 0;
    this.boardScrollByGroup.clear();
    this.refresh();
  }

  setActiveView(viewId: string): void {
    if (!this.snapshot) return;
    const next = this.snapshot.props.views.find((view) => view.id === viewId);
    if (!next) return;
    this.presenceKey = "";
    this.activeViewId = viewId;
    if (next.type === "form") {
      this.recordOpen = false;
      this.recordReturnFocus = null;
    }
    this.activeCell = null;
    this.selectedCell = null;
    this.selectionAnchor = null;
    this.input.blur();
    this.gridScrollY = 0;
    this.gridScrollX = 0;
    this.ganttScrollY = 0;
    this.galleryScrollY = 0;
    this.searchScrollY = 0;
    this.formScroll = 0;
    this.boardScrollByGroup.clear();
    this.projectionCache = null;
    this.refresh();
  }

  addView(type: ViewType): void {
    if (!this.snapshot) return;
    const view = buildView(type, this.snapshot.props.fields);
    executeCommand(this.doc, {
      kind: "insertView",
      databaseId: this.snapshot.props.id,
      view,
    });
    this.activeViewId = view.id;
    this.refresh();
  }

  renameView(name: string): void {
    const view = this.savedView();
    if (!view || name.trim().length === 0 || !this.snapshot) return;
    executeCommand(this.doc, {
      kind: "renameView",
      databaseId: this.snapshot.props.id,
      viewId: view.id,
      name: name.trim(),
    });
    this.refresh();
  }

  duplicateActiveView(): void {
    const view = this.activeView();
    if (!view || !this.snapshot) return;
    const result = executeCommand(this.doc, {
      kind: "duplicateView",
      databaseId: this.snapshot.props.id,
      viewId: view.id,
    });
    if (result.activeViewId) this.activeViewId = result.activeViewId;
    this.refresh();
  }

  renameField(fieldId: string, name: string): void {
    const field = this.snapshot?.props.fields.find((item) => item.id === fieldId);
    if (!field || name.trim().length === 0 || !this.snapshot) return;
    executeCommand(this.doc, {
      kind: "updateField",
      databaseId: this.snapshot.props.id,
      field: { ...field, name: name.trim() },
    });
    this.refresh();
  }

  deleteActiveView(): void {
    const view = this.savedView();
    if (!view) return;
    this.drafts.delete(view.id);
    this.quickQueries.delete(view.id);
    this.collapsedGroupsByView.delete(view.id);
    executeCommand(this.doc, {
      kind: "deleteView",
      databaseId: this.snapshot?.props.id ?? "main",
      viewId: view.id,
    });
    this.activeViewId = null;
    this.refresh();
  }

  addField(field: Field, afterId?: string | null): void {
    if (!this.snapshot) return;
    executeCommand(this.doc, {
      kind: "insertField",
      databaseId: this.snapshot.props.id,
      field,
      ...(afterId === undefined ? {} : { afterId }),
    });
    this.refresh();
  }

  duplicateField(fieldId: string): void {
    const source = this.fieldsById.get(fieldId);
    if (!source || !this.snapshot) return;
    const copy = structuredClone(source);
    copy.id = newBlockId();
    copy.name = `${source.name} copy`;
    executeCommand(this.doc, {
      kind: "insertField",
      databaseId: this.snapshot.props.id,
      field: copy,
      afterId: fieldId,
    });
    this.refresh();
  }

  addFieldOfType(
    type: Field["type"],
    name: string,
    expression = "",
    afterId?: string | null,
  ): void {
    const field = createField(type, name || defaultFieldName(type));
    if (field.type === "formula") field.config.expression = expression.trim();
    this.addField(field, afterId);
  }

  setFormulaExpression(fieldId: string, expression: string): boolean {
    const field = this.fieldsById.get(fieldId);
    if (!field || field.type !== "formula") return false;
    this.saveField({ ...field, config: { expression: expression.trim() } });
    return true;
  }

  setFrozenField(fieldId: string | null): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    const next = fieldId !== null && view.config.frozenFieldId === fieldId ? null : fieldId;
    if (this.drafts.has(view.id)) {
      this.setDraft({ frozenFieldId: next });
    } else {
      this.patchViewConfig({ frozenFieldId: next });
    }
  }

  deleteField(fieldId: string): void {
    if (!this.snapshot) return;
    if (this.snapshot.props.fields.length <= 1) return;
    executeCommand(this.doc, {
      kind: "deleteField",
      databaseId: this.snapshot.props.id,
      fieldId,
    });
    this.refresh();
  }

  setRequiredField(fieldId: string, required: boolean): void {
    const view = this.activeView();
    if (!view || view.type !== "form") return;
    const ids = new Set(view.config.requiredFieldIds);
    if (required) ids.add(fieldId);
    else ids.delete(fieldId);
    this.setDraft({ requiredFieldIds: [...ids] });
  }

  toggleFieldVisibility(fieldId: string): void {
    const view = this.activeView();
    if (!view) return;
    const ids = view.config.visibleFieldIds.includes(fieldId)
      ? view.config.visibleFieldIds.filter((id) => id !== fieldId)
      : [...view.config.visibleFieldIds, fieldId];
    this.setDraft({ visibleFieldIds: ids });
  }

  toggleFormField(fieldId: string): void {
    const view = this.activeView();
    if (!view || view.type !== "form") return;
    const formFieldIds = view.config.formFieldIds.includes(fieldId)
      ? view.config.formFieldIds.filter((id) => id !== fieldId)
      : [...view.config.formFieldIds, fieldId];
    const requiredFieldIds = view.config.requiredFieldIds.filter((id) =>
      formFieldIds.includes(id),
    );
    this.setDraft({ formFieldIds, requiredFieldIds });
  }

  hideField(fieldId: string): void {
    const view = this.activeView();
    if (!view || !view.config.visibleFieldIds.includes(fieldId)) return;
    const visibleFieldIds = view.config.visibleFieldIds.filter((id) => id !== fieldId);
    const clearFrozen =
      view.type === "grid" && view.config.frozenFieldId === fieldId
        ? { frozenFieldId: null }
        : {};
    if (this.drafts.has(view.id)) {
      this.setDraft({ visibleFieldIds, ...clearFrozen });
      return;
    }
    this.patchViewConfig({ visibleFieldIds, ...clearFrozen });
  }

  saveSearchQuery(): boolean {
    const view = this.savedView();
    if (!view || view.type !== "search") return false;
    const query = this.quickQuery().trim();
    if (query === view.config.searchText) return false;
    return this.patchViewConfig({ searchText: query });
  }

  setRowHeight(value: number): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    const rowHeight = Math.max(28, Math.min(96, Math.round(value)));
    this.setDraft({ rowHeight });
  }

  setFilters(filters: FilterGroup): void {
    this.setDraft({ filters });
  }

  setSorts(sorts: SortSpec[]): void {
    this.setDraft({ sorts: sorts.slice(0, 3) });
  }

  sortField(fieldId: string, direction: "asc" | "desc"): void {
    const view = this.activeView();
    if (!view) return;
    const next = view.config.sorts.filter((sort) => sort.fieldId !== fieldId);
    if (next.length >= 3) next.shift();
    next.push({ fieldId, direction });
    if (this.drafts.has(view.id)) this.setDraft({ sorts: next });
    else this.patchViewConfig({ sorts: next });
  }

  setGridGroupBy(fieldId: string | null): void {
    this.setGridGroupByFields(fieldId ? [fieldId] : []);
  }

  setGridGroupByFields(fields: string[]): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    const next = [...new Set(fields)].slice(0, 3);
    for (const fieldId of next) {
      const field = this.fieldsById.get(fieldId);
      if (!field || field.type !== "singleSelect") return;
    }
    this.collapsedGroupsByView.set(view.id, new Set());
    this.setDraft({
      groupByFieldIds: next,
      groupByFieldId: null,
    });
  }

  toggleGridGroup(key: string): void {
    const view = this.activeView();
    if (!view || view.type !== "grid" || resolveGroupFieldIds(view).length === 0) return;
    const collapsed = this.collapsedGroups(view);
    if (collapsed.has(key)) collapsed.delete(key);
    else collapsed.add(key);
    this.collapsedGroupsByView.set(view.id, collapsed);
    this.gridItemsRevision += 1;
    this.gridItemsCache = null;
    this.computeLayout();
    this.render();
    this.emitState();
  }

  addConditionalColor(rule: ConditionalColorRule): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    this.setDraft({ conditionalColors: [...(view.config.conditionalColors ?? []), rule] });
  }

  removeConditionalColor(ruleId: string): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    this.setDraft({
      conditionalColors: (view.config.conditionalColors ?? []).filter((rule) => rule.id !== ruleId),
    });
  }

  clearConditionalColors(): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    this.setDraft({ conditionalColors: [] });
  }

  setColumnColor(fieldId: string, color: string): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    if (!this.fieldsById.has(fieldId) || !/^#[0-9a-f]{6}$/i.test(color)) return;
    this.setDraft({
      columnColors: { ...(view.config.columnColors ?? {}), [fieldId]: color },
    });
  }

  removeColumnColor(fieldId: string): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    const colors = { ...(view.config.columnColors ?? {}) };
    delete colors[fieldId];
    this.setDraft({ columnColors: colors });
  }

  clearColumnColors(): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    this.setDraft({ columnColors: {} });
  }

  setFieldGroups(groups: FieldGroup[]): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    this.setDraft({ fieldGroups: groups.length > 0 ? groups : null });
  }

  reorderFieldGroups(groups: FieldGroup[]): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    const visible = view.config.visibleFieldIds;
    const grouped = new Set(groups.flatMap((group) => group.fieldIds));
    const ungrouped = visible.filter((fieldId) => !grouped.has(fieldId));
    const indexOf = new Map(visible.map((fieldId, index) => [fieldId, index]));
    const blocks = groups.map((group) =>
      visible.filter((fieldId) => group.fieldIds.includes(fieldId)),
    );
    const buckets = new Map<number, number[]>();
    blocks.forEach((block, groupIndex) => {
      const anchor = block.length > 0 ? indexOf.get(block[0]) : undefined;
      if (anchor === undefined) return;
      const position = ungrouped.filter(
        (fieldId) => (indexOf.get(fieldId) ?? 0) < anchor,
      ).length;
      const list = buckets.get(position) ?? [];
      list.push(groupIndex);
      buckets.set(position, list);
    });
    const ordered: string[] = [];
    for (let position = 0; position <= ungrouped.length; position += 1) {
      for (const groupIndex of buckets.get(position) ?? []) ordered.push(...blocks[groupIndex]);
      if (position < ungrouped.length) ordered.push(ungrouped[position]);
    }
    this.setDraft({
      fieldGroups: groups.length > 0 ? groups : null,
      visibleFieldIds: ordered,
    });
  }

  toggleFieldGroupCollapse(groupId: string): void {
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    this.setFieldGroups(
      (view.config.fieldGroups ?? []).map((group) =>
        group.id === groupId ? { ...group, collapsed: !group.collapsed } : group,
      ),
    );
  }

  private savedView(): View | null {
    if (!this.snapshot) return null;
    return (
      this.snapshot.props.views.find((item) => item.id === this.activeViewId) ??
      this.snapshot.props.views[0] ??
      null
    );
  }

  /**
   * The active view with any local draft config applied. Callers get a cloned
   * config so they cannot mutate the shared draft, but the clone is cached per
   * draft revision: cloning on every call meant several deep clones per frame
   * (render, projection and quick-search all ask for the view). The returned
   * view must still be treated as read-only.
   */
  private activeView(): View | null {
    const saved = this.savedView();
    if (!saved) return null;
    const draft = this.drafts.get(saved.id);
    if (!draft) return saved;
    const cached = this.viewCache;
    if (
      cached &&
      cached.saved === saved &&
      cached.draft === draft &&
      cached.revision === this.draftRevision
    ) {
      return cached.view;
    }
    const view = {
      ...saved,
      config: structuredClone(draft.draft) as unknown as View["config"],
    } as View;
    this.viewCache = { saved, draft, revision: this.draftRevision, view };
    return view;
  }

  beginDraft(): ViewConfigDraft | null {
    const view = this.savedView();
    if (!view) return null;
    let draft = this.drafts.get(view.id);
    if (!draft) {
      draft = createViewDraft(view);
      this.drafts.set(view.id, draft);
    }
    return draft;
  }

  setDraft(patch: ViewConfigPatch): void {
    const draft = this.beginDraft();
    if (!draft) return;
    applyPatchToDraft(draft, patch);
    // The draft is edited in place, so the cached effective view (and any
    // signature derived from it) is stale from here on.
    this.draftRevision += 1;
    const keys = Object.keys(patch);
    const projectionChanged = keys.some(
      (key) => key === "filters" || key === "sorts" || key === "searchText",
    );
    const structureChanged = keys.some(
      (key) => key === "groupByFieldId" || key === "groupByFieldIds",
    );
    if (projectionChanged) this.projectionCache = null;
    if (projectionChanged || structureChanged) {
      this.gridItemsRevision += 1;
      this.gridItemsCache = null;
    }
    this.refresh();
  }

  private patchViewConfig(patch: ViewConfigPatch): boolean {
    const view = this.savedView();
    if (!view || !this.snapshot) return false;
    try {
      executeCommand(
        this.doc,
        {
          kind: "updateViewConfig",
          databaseId: this.snapshot.props.id,
          viewId: view.id,
          patch,
        },
        "view-config",
      );
      this.notice = null;
      this.refresh();
      return true;
    } catch (error) {
      this.notice = error instanceof Error ? error.message : String(error);
      this.emitState();
      return false;
    }
  }

  applyDraft(force = false): boolean {
    const view = this.savedView();
    const draft = view ? this.drafts.get(view.id) : null;
    if (!view || !draft || !this.snapshot) return false;
    if (draft.conflicts.size > 0 && !force) {
      this.notice = "Saved view changed; reload it or apply anyway";
      this.emitState();
      return false;
    }
    const patch = diffViewDraft(draft);
    if (Object.keys(patch).length === 0) {
      this.drafts.delete(view.id);
      this.refresh();
      return true;
    }
    this.drafts.delete(view.id);
    try {
      executeCommand(
        this.doc,
        {
          kind: "updateViewConfig",
          databaseId: this.snapshot.props.id,
          viewId: view.id,
          patch,
        },
        "view-config",
      );
      this.notice = null;
      this.refresh();
      return true;
    } catch (error) {
      this.drafts.set(view.id, draft);
      this.notice = error instanceof Error ? error.message : String(error);
      this.refresh();
      return false;
    }
  }

  resetDraftToSaved(): void {
    const view = this.savedView();
    if (!view) return;
    const draft = this.drafts.get(view.id);
    if (!draft) return;
    resetViewDraft(draft, view.config);
    this.projectionCache = null;
    this.refresh();
  }

  reloadSavedDraft(): void {
    this.resetDraftToSaved();
  }

  discardDraft(): void {
    const view = this.savedView();
    if (!view) return;
    this.drafts.delete(view.id);
    this.projectionCache = null;
    this.refresh();
  }

  private reconcileDrafts(views: View[], fields: Field[]): void {
    // reconcileViewDraft edits drafts in place, so anything derived from them
    // (the cloned effective view, view signatures) must be rebuilt.
    this.draftRevision += 1;
    for (const [viewId, draft] of this.drafts) {
      const latest = views.find((view) => view.id === viewId);
      if (!latest || latest.type !== draft.viewType) {
        this.drafts.delete(viewId);
        continue;
      }
      reconcileViewDraft(draft, latest.config, fields);
      if (draft.dirtyKeys.size === 0 && draft.conflicts.size === 0) {
        this.drafts.delete(viewId);
      }
    }
  }

  private quickQuery(): string {
    const view = this.activeView();
    if (!view) return "";
    const query = this.quickQueries.get(view.id);
    if (query !== undefined) return query;
    return view.type === "search" ? view.config.searchText : "";
  }

  setQuickQuery(value: string): void {
    const view = this.activeView();
    if (!view) return;
    this.quickQueries.set(view.id, value);
    if (view.type === "search") this.searchScrollY = 0;
    this.emitState();
    if (this.queryTimer !== null) window.clearTimeout(this.queryTimer);
    this.queryTimer = window.setTimeout(() => {
      this.queryTimer = null;
      this.projectionCache = null;
      this.rebuildViewDependencies();
      this.computeLayout();
      this.render();
      this.emitState();
    }, 175);
  }

  clearQuickQuery(): void {
    const view = this.activeView();
    if (!view) return;
    this.quickQueries.set(view.id, "");
    if (view.type === "search") this.searchScrollY = 0;
    if (this.queryTimer !== null) {
      window.clearTimeout(this.queryTimer);
      this.queryTimer = null;
    }
    this.projectionCache = null;
    this.rebuildViewDependencies();
    this.computeLayout();
    this.render();
    this.emitState();
  }

  undo(): void {
    try {
      this.undoManager.undo();
      this.projectionCache = null;
      this.refresh();
    } catch (error) {
      this.notice = error instanceof Error ? error.message : String(error);
      this.emitState();
    }
  }

  redo(): void {
    try {
      this.undoManager.redo();
      this.projectionCache = null;
      this.refresh();
    } catch (error) {
      this.notice = error instanceof Error ? error.message : String(error);
      this.emitState();
    }
  }

  canUndo(): boolean {
    return this.undoManager.canUndo();
  }

  canRedo(): boolean {
    return this.undoManager.canRedo();
  }

  private handleUndoShortcut(event: KeyboardEvent): boolean {
    const mod = event.metaKey || event.ctrlKey;
    if (!mod || event.isComposing) return false;
    const key = event.key.toLowerCase();
    const localFormDraft = this.activeFormField || (this.activeView()?.type === "form" && Object.keys(this.formCells).length > 0);
    if (localFormDraft && (key === "z" || key === "y")) return false;
    if (key === "z") {
      event.preventDefault();
      if (event.shiftKey) this.redo();
      else this.undo();
      return true;
    }
    if (key === "y") {
      event.preventDefault();
      this.redo();
      return true;
    }
    return false;
  }

  openRecordPeek(rowId: string | null = this.selectedRowId): void {
    if (!this.snapshot || !rowId) return;
    if (this.activeView()?.type === "form") return;
    if (!this.snapshot.props.rows.some((row) => row.id === rowId)) return;
    this.input.commitComposition();
    this.input.blur();
    this.recordReturnFocus = {
      selectedRowId: this.selectedRowId,
      selectedCell: this.selectedCell ? { ...this.selectedCell } : null,
      selectionAnchor: this.selectionAnchor ? { ...this.selectionAnchor } : null,
    };
    this.recordOpen = true;
    this.selectedRowId = rowId;
    const view = this.activeView();
    const fields = (view?.config.visibleFieldIds ?? [])
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    const first = fields[0] ?? this.snapshot.props.fields[0];
    if (!this.selectedCell || this.selectedCell.rowId !== rowId) {
      this.selectedCell = first ? { rowId, fieldId: first.id } : null;
      this.selectionAnchor = this.selectedCell ? { ...this.selectedCell } : null;
    }
    this.activeCell = null;
    if (view) {
      this.onPresence({ databaseId: this.snapshot.props.id, viewId: view.id, rowId });
    }
    this.render();
    this.emitState();
  }

  closeRecordPeek(): void {
    if (!this.recordOpen) return;
    this.recordOpen = false;
    const restore = this.recordReturnFocus;
    this.recordReturnFocus = null;
    if (restore && this.snapshot) {
      const rowExists = (id: string | null) =>
        Boolean(id && this.snapshot?.props.rows.some((row) => row.id === id));
      if (rowExists(restore.selectedRowId)) this.selectedRowId = restore.selectedRowId;
      if (
        restore.selectedCell &&
        rowExists(restore.selectedCell.rowId) &&
        this.fieldsById.has(restore.selectedCell.fieldId)
      ) {
        this.selectedCell = { ...restore.selectedCell };
        this.selectionAnchor = restore.selectionAnchor
          ? { ...restore.selectionAnchor }
          : { ...restore.selectedCell };
      }
    }
    if (!this.selectedCell) {
      const first = this.firstVisibleCell();
      if (first) {
        this.selectedCell = first;
        this.selectionAnchor = { ...first };
        this.selectedRowId = first.rowId;
      }
    }
    this.activeCell = null;
    this.refresh();
    this.refocus();
  }

  private firstVisibleCell(): { rowId: string; fieldId: string } | null {
    const view = this.activeView();
    const row = this.projectionRows()[0]?.row;
    const field = (view?.config.visibleFieldIds ?? [])
      .map((id) => this.fieldsById.get(id))
      .find((item): item is Field => Boolean(item));
    return row && field ? { rowId: row.id, fieldId: field.id } : null;
  }

  insertRowRelative(rowId: string, position: "above" | "below"): void {
    if (!this.snapshot) return;
    const rows = this.snapshot.props.rows;
    const index = rows.findIndex((row) => row.id === rowId);
    if (index < 0) return;
    const afterId = position === "below" ? rowId : index === 0 ? null : rows[index - 1].id;
    const row: Row = { id: newBlockId(), createdAt: Date.now(), cells: {} };
    executeCommand(this.doc, {
      kind: "insertRow",
      databaseId: this.snapshot.props.id,
      row,
      afterId,
    });
    this.selectedRowId = row.id;
    this.selectedCell = null;
    this.selectionAnchor = null;
    this.activeCell = null;
    this.refresh();
  }

  duplicateRow(rowId: string): void {
    if (!this.snapshot) return;
    const source = this.snapshot.props.rows.find((row) => row.id === rowId);
    if (!source) return;
    this.insertClonedRows([source]);
  }

  duplicateSelectedRows(): void {
    const rows = this.selectedRowsForActions();
    if (rows.length > 0) this.insertClonedRows(rows);
  }

  private insertClonedRows(rows: Row[]): void {
    if (!this.snapshot || rows.length === 0) return;
    const clones = rows.map((source) => ({
      id: newBlockId(),
      createdAt: Date.now(),
      cells: structuredClone(source.cells),
    }));
    executeCommand(this.doc, {
      kind: "batch",
      commands: clones.map((row, index) => ({
        kind: "insertRow" as const,
        databaseId: this.snapshot!.props.id,
        row,
        afterId: rows[index].id,
      })),
    });
    this.selectedRowId = clones[0].id;
    this.selectedCell = null;
    this.selectionAnchor = null;
    this.activeCell = null;
    this.refresh();
  }

  deleteRowById(rowId: string): void {
    if (!this.snapshot) return;
    const rows = this.snapshot.props.rows;
    const index = rows.findIndex((row) => row.id === rowId);
    const nextRow = index >= 0 ? rows[index + 1] ?? rows[index - 1] ?? null : null;
    executeCommand(this.doc, {
      kind: "deleteRow",
      databaseId: this.snapshot.props.id,
      rowId,
    });
    if (this.selectedRowId === rowId) {
      this.selectedRowId = nextRow?.id ?? null;
      this.selectedCell = null;
      this.selectionAnchor = null;
      this.activeCell = null;
    }
    this.refresh();
  }

  deleteSelectedRows(): void {
    const rows = this.selectedRowsForActions();
    if (!this.snapshot || rows.length === 0) return;
    executeCommand(this.doc, {
      kind: "batch",
      commands: rows.map((row) => ({
        kind: "deleteRow" as const,
        databaseId: this.snapshot!.props.id,
        rowId: row.id,
      })),
    });
    this.selectedRowId = null;
    this.selectedCell = null;
    this.selectionAnchor = null;
    this.activeCell = null;
    this.refresh();
  }

  private selectedRowsForActions(): Row[] {
    if (!this.snapshot) return [];
    const range = this.gridSelectionRange();
    if (range) return range.rows;
    const row = this.snapshot.props.rows.find((item) => item.id === this.selectedRowId);
    return row ? [row] : [];
  }

  clearSelectedCells(): void {
    this.clearGridSelection();
  }

  clearSelection(): void {
    this.activeCell = null;
    this.selectedCell = null;
    this.selectionAnchor = null;
    this.input.blur();
    this.render();
    this.emitState();
  }

  private attachmentFromUrl(url: string): Attachment | null {
    const trimmed = url.trim();
    if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
    return {
      id: newBlockId(),
      name: trimmed.split("/").pop() || "File",
      url: trimmed,
      mimeType: "application/octet-stream",
      size: 0,
    };
  }

  addAttachment(rowId: string, fieldId: string, url: string): boolean {
    const field = this.fieldsById.get(fieldId);
    if (!field || field.type !== "attachment" || !this.snapshot) return false;
    const attachment = this.attachmentFromUrl(url);
    if (!attachment) return false;
    const existing = this.snapshot.props.rows.find((row) => row.id === rowId)?.cells[fieldId];
    const next = Array.isArray(existing) ? [...(existing as Attachment[]), attachment] : [attachment];
    this.setCellValue(rowId, fieldId, next);
    return true;
  }

  removeAttachment(rowId: string, fieldId: string, attachmentId: string): void {
    if (!this.snapshot) return;
    const existing = this.snapshot.props.rows.find((row) => row.id === rowId)?.cells[fieldId];
    if (!Array.isArray(existing)) return;
    const next = (existing as Attachment[]).filter((item) => item.id !== attachmentId);
    this.setCellValue(rowId, fieldId, next.length > 0 ? next : []);
  }

  addFormAttachment(fieldId: string, url: string): Attachment | null {
    const field = this.fieldsById.get(fieldId);
    if (!field || field.type !== "attachment") return null;
    const attachment = this.attachmentFromUrl(url);
    if (!attachment) return null;
    const existing = this.formCells[fieldId];
    this.formCells[fieldId] = Array.isArray(existing)
      ? [...(existing as Attachment[]), attachment]
      : [attachment];
    this.refresh();
    return attachment;
  }

  removeFormAttachment(fieldId: string, attachmentId: string): void {
    const existing = this.formCells[fieldId];
    if (!Array.isArray(existing)) return;
    const next = (existing as Attachment[]).filter((item) => item.id !== attachmentId);
    this.formCells[fieldId] = next.length > 0 ? next : null;
    this.refresh();
  }

  saveField(field: Field): void {
    if (!this.snapshot) return;
    executeCommand(this.doc, {
      kind: "updateField",
      databaseId: this.snapshot.props.id,
      field,
    });
    this.refresh();
  }

  removeSelectOption(fieldId: string, optionId: string): void {
    const field = this.fieldsById.get(fieldId);
    if (!field || (field.type !== "singleSelect" && field.type !== "multiSelect") || !this.snapshot) return;
    const options = field.config.options.filter((option) => option.id !== optionId);
    const updates: { rowId: string; fieldId: string; value: unknown }[] = [];
    for (const row of this.snapshot.props.rows) {
      const value = row.cells[fieldId];
      if (field.type === "singleSelect" && value === optionId) {
        updates.push({ rowId: row.id, fieldId, value: null });
      } else if (field.type === "multiSelect" && Array.isArray(value)) {
        const selected = value as string[];
        if (!selected.includes(optionId)) continue;
        const next = selected.filter((id) => id !== optionId);
        updates.push({ rowId: row.id, fieldId, value: next.length > 0 ? next : null });
      }
    }
    executeCommand(this.doc, {
      kind: "batch",
      commands: [
        {
          kind: "updateField",
          databaseId: this.snapshot.props.id,
          field: { ...field, config: { options } } as Field,
        },
        ...(updates.length > 0
          ? [{ kind: "updateCells" as const, databaseId: this.snapshot.props.id, updates }]
          : []),
      ],
    });
    this.refresh();
  }

  addRow(cells: Record<string, CellValue> = {}): void {
    if (!this.snapshot) return;
    const row: Row = { id: newBlockId(), createdAt: Date.now(), cells };
    executeCommand(this.doc, {
      kind: "insertRow",
      databaseId: this.snapshot.props.id,
      row,
    });
    this.selectedRowId = row.id;
    const view = this.activeView();
    const firstFieldId = view?.config.visibleFieldIds[0];
    const firstField = firstFieldId ? this.snapshot.props.fields.find((field) => field.id === firstFieldId) : undefined;
    if (firstField && (firstField.type === "text" || firstField.type === "url" || firstField.type === "number")) {
      this.selectedCell = { rowId: row.id, fieldId: firstField.id };
      this.selectionAnchor = { rowId: row.id, fieldId: firstField.id };
      this.activeCell = { rowId: row.id, fieldId: firstField.id, anchor: 0, focus: 0, editing: true };
    }
    this.refresh();
  }

  duplicateSelectedRow(): void {
    if (this.selectedRowId) this.duplicateRow(this.selectedRowId);
  }

  deleteSelectedRow(): void {
    if (this.selectedRowId) this.deleteRowById(this.selectedRowId);
  }

  private rootTitle(): string {
    return this.doc.getText("title").toString() || this.snapshot?.props.name || "Untitled database";
  }

  approveFormSelect(fieldId: string, value: string | string[] | null): void {
    this.formCells[fieldId] = Array.isArray(value) ? value : value;
    this.formError = null;
    this.refresh();
  }

  approveFormDate(fieldId: string, value: string | null): void {
    this.formCells[fieldId] = value;
    this.formError = null;
    this.refresh();
  }

  addCalendarRow(date: string): void {
    const view = this.activeView();
    if (!view || view.type !== "calendar" || !this.snapshot) return;
    const dateField = dateFieldOf(view, this.snapshot.props);
    if (!dateField) return;
    this.addRow({ [dateField.id]: date });
    this.onPresence({
      databaseId: this.snapshot.props.id,
      viewId: view.id,
    });
  }

  submitForm(): void {
    if (!this.snapshot) return;
    const view = this.activeView();
    if (!view || view.type !== "form") return;
    const missing = view.config.requiredFieldIds.find((id) => {
      const value = this.formCells[id];
      return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
    });
    if (missing) {
      const field = this.snapshot.props.fields.find((item) => item.id === missing);
      this.formError = `${field?.name ?? "Field"} is required`;
      this.refresh();
      return;
    }
    this.addRow({ ...this.formCells });
    this.formCells = {};
    this.formError = null;
    this.activeFormField = null;
    this.formScroll = 0;
    this.refresh();
  }

  setFormValue(fieldId: string, value: CellValue): void {
    this.formCells[fieldId] = value;
    this.refresh();
  }

  peopleDirectory(): PersonValue[] {
    if (!this.snapshot) return [];
    const people = new Map<string, PersonValue>();
    for (const field of this.snapshot.props.fields) {
      if (field.type !== "person") continue;
      for (const row of this.snapshot.props.rows) {
        const value = row.cells[field.id];
        if (!value) continue;
        const values = Array.isArray(value) ? (value as PersonValue[]) : [value as PersonValue];
        for (const person of values) {
          if (typeof person?.id === "string" && person.name) {
            people.set(person.id, { id: person.id, name: person.name });
          }
        }
      }
    }
    return [...people.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  setCellValue(rowId: string, fieldId: string, value: CellValue): void {
    if (!this.snapshot) return;
    executeCommand(this.doc, {
      kind: "updateCell",
      databaseId: this.snapshot.props.id,
      rowId,
      fieldId,
      value,
    });
    this.refresh();
  }

  approveSelect(rowId: string, fieldId: string, value: string | string[] | null): void {
    const field = this.fieldsById.get(fieldId);
    if (!field || (field.type !== "singleSelect" && field.type !== "multiSelect")) return;
    if (field.type === "multiSelect") {
      this.setCellValue(rowId, fieldId, Array.isArray(value) ? value : []);
    } else {
      this.setCellValue(rowId, fieldId, typeof value === "string" ? value : null);
    }
  }

  approveDate(rowId: string, fieldId: string, value: string | null): void {
    this.setCellValue(rowId, fieldId, value);
  }

  shiftMonth(delta: number): void {
    const [yearText, monthText] = this.month.split("-");
    const date = new Date(Number(yearText), Number(monthText) - 1 + delta, 1);
    this.month = formatDate(date).slice(0, 7);
    this.refresh();
  }

  goToday(): void {
    this.month = formatDate(new Date()).slice(0, 7);
    this.refresh();
  }

  refocus(): void {
    if (this.activeCell) {
      this.activeCell.editing = true;
      this.focusCellInput();
    } else if (this.activeFormField) {
      this.focusFormInput();
    } else if (this.selectedCell) {
      this.focusGridInput();
    }
    this.renderOverlay();
    this.stage.render();
  }

  getSelection(): { start: number; end: number } | null {
    if (this.activeCell) return { start: this.activeCell.anchor, end: this.activeCell.focus };
    if (this.activeFormField) return { start: this.formAnchor, end: this.formFocus };
    return null;
  }

  replaceRange(start: number, end: number, text: string): void {
    if (this.activeCell) {
      const cell = this.activeCell;
      const field = this.fieldsById.get(cell.fieldId);
      if (
        this.snapshot &&
        (field?.type === "text" || field?.type === "url")
      ) {
        executeCommand(this.doc, {
          kind: "replaceText",
          target: {
            kind: "cell",
            databaseId: this.snapshot.props.id,
            rowId: cell.rowId,
            fieldId: cell.fieldId,
          },
          start,
          end,
          insert: text,
        });
      } else {
        const current = this.cellText(cell.rowId, cell.fieldId);
        const next = `${current.slice(0, start)}${text}${current.slice(end)}`;
        this.scheduleCellValue(next);
      }
      cell.anchor = start + text.length;
      cell.focus = start + text.length;
      this.renderOverlay();
      this.stage.render();
      this.focusCellInput();
      return;
    }
    if (this.activeFormField) {
      const current = String(this.formCells[this.activeFormField] ?? "");
      this.formCells[this.activeFormField] = `${current.slice(0, start)}${text}${current.slice(end)}`;
      this.formAnchor = start + text.length;
      this.formFocus = start + text.length;
      this.refresh();
    }
  }

  deleteBackward(): void {
    if (this.activeCell) {
      const current = this.cellText(this.activeCell.rowId, this.activeCell.fieldId);
      if (this.activeCell.anchor !== this.activeCell.focus) {
        const start = Math.min(this.activeCell.anchor, this.activeCell.focus);
        const end = Math.max(this.activeCell.anchor, this.activeCell.focus);
        this.replaceRange(start, end, "");
        return;
      }
      if (this.activeCell.focus > 0) {
        this.replaceRange(this.activeCell.focus - 1, this.activeCell.focus, "");
      }
      return;
    }
    if (this.activeFormField) {
      const current = String(this.formCells[this.activeFormField] ?? "");
      if (this.formFocus > 0) {
        this.replaceRange(this.formFocus - 1, this.formFocus, "");
      }
      void current;
    }
  }

  deleteForward(): void {
    if (this.activeCell) {
      const current = this.cellText(this.activeCell.rowId, this.activeCell.fieldId);
      if (this.activeCell.anchor !== this.activeCell.focus) {
        this.replaceRange(
          Math.min(this.activeCell.anchor, this.activeCell.focus),
          Math.max(this.activeCell.anchor, this.activeCell.focus),
          "",
        );
      } else if (this.activeCell.focus < current.length) {
        this.replaceRange(this.activeCell.focus, this.activeCell.focus + 1, "");
      }
    }
  }

  handleKey(event: KeyboardEvent): boolean {
    if (this.handleUndoShortcut(event)) return true;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      if (!this.onSearchFocus) return false;
      event.preventDefault();
      this.onSearchFocus();
      return true;
    }
    if (event.key === "Escape" && this.recordOpen && !this.activeCell && !this.activeFormField) {
      event.preventDefault();
      this.closeRecordPeek();
      return true;
    }
    if (!this.activeCell && !this.activeFormField && this.selectedCell) {
      const isMod = event.metaKey || event.ctrlKey;
      const selected = this.selectedCell;
      const field = this.fieldsById.get(selected.fieldId);
      if (!isMod && field && (event.key === "F2" || event.key === "Enter")) {
        if (field.type === "checkbox") {
          const row = this.snapshot?.props.rows.find((item) => item.id === selected.rowId);
          this.setCellValue(selected.rowId, selected.fieldId, row?.cells[field.id] !== true);
          return true;
        }
        const cell = this.renderedCells.find(
          (item) => item.rowId === selected.rowId && item.fieldId === selected.fieldId,
        );
        const rect = this.stage.app.canvas.getBoundingClientRect();
        if (
          this.openFieldCellMenu(
            selected.rowId,
            field,
            rect.left + (cell?.x ?? 0) + 12,
            rect.top + (cell?.y ?? 0) + 12,
          )
        ) {
          return true;
        }
        this.beginCellEdit(selected.rowId, selected.fieldId, true);
        return true;
      }
      if (isMod && event.key === "Enter") {
        event.preventDefault();
        this.openRecordPeek(this.selectedCell.rowId);
        return true;
      }
      if (!isMod && event.key === " " && field?.type === "checkbox") {
        event.preventDefault();
        const row = this.snapshot?.props.rows.find((item) => item.id === selected.rowId);
        this.setCellValue(selected.rowId, selected.fieldId, row?.cells[field.id] !== true);
        return true;
      }
      if (!isMod && event.key === " ") {
        event.preventDefault();
        this.openRecordPeek(this.selectedCell.rowId);
        return true;
      }
      if (event.key === "Escape") {
        this.selectedCell = null;
        this.selectionAnchor = null;
        this.input.blur();
        this.render();
        this.emitState();
        return true;
      }
      if (event.key.startsWith("Arrow")) {
        const delta = event.key === "ArrowLeft" ? [-1, 0] : event.key === "ArrowRight" ? [1, 0] : event.key === "ArrowUp" ? [0, -1] : [0, 1];
        this.moveGridSelection(delta[0], delta[1], event.shiftKey);
        return true;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        this.clearGridSelection();
        return true;
      }
      if (!isMod && !event.isComposing && event.key.length === 1 && event.key !== " ") {
        this.beginCellEdit(this.selectedCell.rowId, this.selectedCell.fieldId, false, event.key);
        return true;
      }
    }
    if (this.activeCell) {
      if (event.key === "Escape") {
        this.activeCell = null;
        this.input.blur();
        this.refresh();
        return true;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        this.commitCellAndMove(0, 1);
        return true;
      }
      if (event.key === "Tab") {
        event.preventDefault();
        this.commitCellAndMove(1, 0, event.shiftKey);
        return true;
      }
      if (event.key === "ArrowDown") {
        this.commitCellAndMove(0, 1);
        return true;
      }
      if (event.key === "ArrowUp") {
        this.commitCellAndMove(0, -1);
        return true;
      }
      return false;
    }
    if (this.activeFormField) {
      if (event.key === "Escape") {
        this.activeFormField = null;
        this.input.blur();
        this.refresh();
        return true;
      }
      if (event.key === "Enter") {
        this.submitForm();
        return true;
      }
      return false;
    }
    return false;
  }

  focusChanged(focused: boolean): void {
    if (!focused) {
      if (this.activeCell) this.activeCell.editing = false;
      this.renderOverlay();
      this.stage.render();
    }
  }

  compositionPreview(): void {
    // Committed at compositionend.
  }

  copySelectionText(): string {
    if (this.activeCell) {
      const text = this.cellText(this.activeCell.rowId, this.activeCell.fieldId);
      return text.slice(
        Math.min(this.activeCell.anchor, this.activeCell.focus),
        Math.max(this.activeCell.anchor, this.activeCell.focus),
      );
    }
    if (this.activeFormField) return this.formSelectionText();
    const range = this.gridSelectionRange();
    if (!range) return "";
    return encodeTsv(
      range.rows.map((row) =>
        range.fields.map((field) => cellToTsv(field, this.cellValue(row, field))),
      ),
    );
  }

  cutSelectionText(): string {
    if (this.activeCell) {
      const text = this.selectionText();
      this.replaceRange(
        Math.min(this.activeCell.anchor, this.activeCell.focus),
        Math.max(this.activeCell.anchor, this.activeCell.focus),
        "",
      );
      return text;
    }
    const text = this.copySelectionText();
    const range = this.gridSelectionRange();
    if (range) {
      const fields = range.fields.filter((field) => field.type !== "formula");
      if (fields.length > 0) {
        executeCommand(this.doc, {
          kind: "updateCells",
          databaseId: this.snapshot?.props.id ?? "main",
          updates: range.rows.flatMap((row) =>
            fields.map((field) => ({ rowId: row.id, fieldId: field.id, value: null })),
          ),
        });
      }
      this.refresh();
    }
    return text;
  }

  copySelection(): Promise<string> {
    return Promise.resolve(this.copySelectionText());
  }

  cutSelection(): Promise<string> {
    return Promise.resolve(this.cutSelectionText());
  }

  pasteText(text: string): void {
    if (this.activeCell) {
      if (text.includes("\t") || text.includes("\n")) {
        this.activeCell = null;
        this.input.blur();
        this.pasteGridTsv(text);
        return;
      }
      this.replaceRange(this.activeCell.anchor, this.activeCell.focus, text);
      return;
    }
    if (this.activeFormField) {
      this.replaceRange(this.formAnchor, this.formFocus, text);
      return;
    }
    this.pasteGridTsv(text);
  }

  private formSelectionText(): string {
    if (!this.activeFormField) return "";
    const text = String(this.formCells[this.activeFormField] ?? "");
    return text.slice(Math.min(this.formAnchor, this.formFocus), Math.max(this.formAnchor, this.formFocus));
  }

  private gridSelectionRange(): { rows: Row[]; fields: Field[] } | null {
    if (!this.snapshot || !this.selectedCell) return null;
    const view = this.activeView();
    if (!view || view.type !== "grid") return null;
    const rows = this.projectionRows().map((item) => item.row);
    const fields = view.config.visibleFieldIds
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    if (rows.length === 0 || fields.length === 0) return null;
    const focusRow = rows.findIndex((row) => row.id === this.selectedCell?.rowId);
    const focusField = fields.findIndex((field) => field.id === this.selectedCell?.fieldId);
    const anchor = this.selectionAnchor ?? this.selectedCell;
    const anchorRow = rows.findIndex((row) => row.id === anchor.rowId);
    const anchorField = fields.findIndex((field) => field.id === anchor.fieldId);
    if (focusRow < 0 || focusField < 0) return null;
    const rowStart = Math.min(anchorRow < 0 ? focusRow : anchorRow, focusRow);
    const rowEnd = Math.max(anchorRow < 0 ? focusRow : anchorRow, focusRow);
    const fieldStart = Math.min(anchorField < 0 ? focusField : anchorField, focusField);
    const fieldEnd = Math.max(anchorField < 0 ? focusField : anchorField, focusField);
    return {
      rows: rows.slice(rowStart, rowEnd + 1),
      fields: fields.slice(fieldStart, fieldEnd + 1),
    };
  }

  private pasteGridTsv(text: string): void {
    if (!this.snapshot || !this.selectedCell) return;
    this.notice = null;
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    const values = decodeTsv(text);
    if (values.length === 0) return;
    const rows = this.projectionRows().map((item) => item.row);
    const fields = view.config.visibleFieldIds
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    const startRow = rows.findIndex((row) => row.id === this.selectedCell?.rowId);
    const startField = fields.findIndex((field) => field.id === this.selectedCell?.fieldId);
    if (startRow < 0 || startField < 0) return;
    const updates: { rowId: string; fieldId: string; value: unknown }[] = [];
    const rejected: string[] = [];
    values.forEach((line, rowOffset) => {
      const row = rows[startRow + rowOffset];
      if (!row) return;
      line.forEach((raw, fieldOffset) => {
        const field = fields[startField + fieldOffset];
        if (!field) return;
        const parsed = parseTsvCell(field, raw);
        if (parsed.error) {
          rejected.push(`${field.name}: ${parsed.error}`);
          return;
        }
        updates.push({ rowId: row.id, fieldId: field.id, value: parsed.value });
      });
    });
    if (rejected.length > 0) {
      this.notice = `${rejected.length} cell${rejected.length === 1 ? "" : "s"} rejected — ${rejected[0]}`;
    }
    if (updates.length === 0) {
      this.emitState();
      return;
    }
    executeCommand(this.doc, {
      kind: "updateCells",
      databaseId: this.snapshot.props.id,
      updates,
    });
    const lastRow = rows[Math.min(rows.length - 1, startRow + values.length - 1)];
    const lastField = fields[Math.min(fields.length - 1, startField + Math.max(0, values[0].length - 1))];
    if (lastRow) this.selectedCell = { rowId: lastRow.id, fieldId: lastField?.id ?? this.selectedCell.fieldId };
    this.refresh();
  }

  private selectionText(): string {
    if (!this.activeCell) return "";
    const text = this.cellText(this.activeCell.rowId, this.activeCell.fieldId);
    return text.slice(
      Math.min(this.activeCell.anchor, this.activeCell.focus),
      Math.max(this.activeCell.anchor, this.activeCell.focus),
    );
  }

  private scheduleCellValue(text: string): void {
    if (!this.activeCell || !this.snapshot) return;
    const field = this.fieldsById.get(this.activeCell.fieldId);
    if (!field) return;
    let value: CellValue = text.length === 0 ? null : text;
    if (field.type === "number") {
      if (text.trim().length === 0) value = null;
      else {
        const parsed = Number(text);
        if (!Number.isFinite(parsed)) value = text as unknown as number;
        else value = parsed;
      }
    }
    if (field.type === "url" && text.length === 0) value = null;
    executeCommand(this.doc, {
      kind: "updateCell",
      databaseId: this.snapshot.props.id,
      rowId: this.activeCell.rowId,
      fieldId: this.activeCell.fieldId,
      value,
    });
  }

  private commitCellAndMove(deltaField: number, deltaRow: number, backwards = false): void {
    if (!this.activeCell || !this.snapshot) return;
    const view = this.activeView();
    if (!view) return;
    const fields = view.config.visibleFieldIds;
    let fieldIndex = fields.indexOf(this.activeCell.fieldId);
    const rows = this.projectionRows();
    let rowIndex = rows.findIndex((item) => item.row.id === this.activeCell?.rowId);
    if (fieldIndex < 0 || rowIndex < 0) return;
    fieldIndex += backwards ? -deltaField : deltaField;
    rowIndex += deltaRow;
    if (fieldIndex >= fields.length) {
      fieldIndex = 0;
      rowIndex += 1;
    }
    if (fieldIndex < 0) {
      fieldIndex = fields.length - 1;
      rowIndex -= 1;
    }
    if (rowIndex >= rows.length || rowIndex < 0) {
      this.activeCell = null;
      this.input.blur();
      this.refresh();
      return;
    }
    this.selectedCell = { rowId: rows[rowIndex].row.id, fieldId: fields[fieldIndex] };
    this.selectionAnchor = { ...this.selectedCell };
    this.selectedRowId = rows[rowIndex].row.id;
    const targetField = this.fieldsById.get(fields[fieldIndex]);
    if (targetField?.type === "text" || targetField?.type === "url" || targetField?.type === "number") {
      this.activeCell = {
        rowId: this.selectedCell.rowId,
        fieldId: this.selectedCell.fieldId,
        anchor: 0,
        focus: 0,
        editing: true,
      };
      this.refresh();
      this.focusCellInput();
    } else {
      this.activeCell = null;
      this.input.blur();
      this.refresh();
    }
  }

  private handleLoroBatch(batch: LoroEventBatch): void {
    if (!this.snapshot) {
      this.refresh();
      return;
    }
    const externalDirty = batch.events.some(
      (event) =>
        event.path[0] === "databases" &&
        event.path[1] !== this.databaseKey,
    );
    if (externalDirty) {
      this.formulaCache = new Map();
      this.dataRevision += 1;
      this.projectionCache = null;
      this.gridItemsCache = null;
      this.refreshFormulaTables();
    }
    let cellOnly = batch.events.length > 0;
    let collectionsOnly = batch.events.length > 0;
    let rowListChanged = false;
    let collectionChanged = false;
    let needsFullSync = false;
    let projectionDirty = false;
    let structureDirty = false;
    for (const event of batch.events) {
      if (!this.applyDatabaseCellChange(event)) {
        cellOnly = false;
        if (this.applyRowListChange(event)) {
          rowListChanged = true;
          collectionsOnly = false;
          continue;
        }
        if (this.isFieldOrViewEvent(event)) {
          collectionChanged = true;
          continue;
        }
        collectionsOnly = false;
        needsFullSync = true;
        continue;
      }
      for (const fieldId of this.cellFieldIds(event)) {
        if (this.projectionFields.has(fieldId)) projectionDirty = true;
        if (this.structureFields.has(fieldId)) structureDirty = true;
      }
    }
    if (rowListChanged && collectionChanged) needsFullSync = true;
    if (needsFullSync) {
      this.snapshotSynced = false;
      this.syncDatabase();
      this.render();
      this.emitState();
      if (this.activeCell?.editing) this.focusCellInput();
      if (this.activeFormField) this.focusFormInput();
      return;
    }
    if (rowListChanged) {
      const snapshot = this.snapshot;
      if (!snapshot) return;
      this.snapshotSynced = true;
      this.formulaCache = new Map();
      this.adoptDatabase(snapshot.props);
      this.render();
      this.emitState();
      if (this.activeCell?.editing) this.focusCellInput();
      if (this.activeFormField) this.focusFormInput();
      return;
    }
    if (cellOnly) {
      // Cell edits mutate rows in place, so the snapshot remains current.
      this.snapshotSynced = true;
      this.formulaCache = new Map();
      this.refreshCurrentFormulaTable();
      // Any cell edit changes what the non-grid views paint, even when the
      // field is not part of the current grid projection.
      this.dataRevision += 1;
      if (projectionDirty) this.projectionCache = null;
      if (projectionDirty || structureDirty) {
        this.gridItemsRevision += 1;
        this.gridItemsCache = null;
      }
      this.render();
      this.emitState();
      if (this.activeCell?.editing) this.focusCellInput();
      if (this.activeFormField) this.focusFormInput();
      return;
    }
    if (collectionsOnly) {
      this.syncCollections();
      this.render();
      this.emitState();
      if (this.activeCell?.editing) this.focusCellInput();
      if (this.activeFormField) this.focusFormInput();
      return;
    }
    this.snapshotSynced = false;
    this.syncDatabase();
    this.render();
    this.emitState();
    if (this.activeCell?.editing) this.focusCellInput();
    if (this.activeFormField) this.focusFormInput();
  }

  private applyTextCellChange(event: LoroEventBatch["events"][number]): boolean {
    const path = event.path as (string | number)[];
    if (
      event.diff.type !== "text" ||
      path.length !== 6 ||
      path[0] !== "databases" ||
      path[1] !== this.databaseKey ||
      path[2] !== "rows" ||
      typeof path[3] !== "number" ||
      path[4] !== "cells" ||
      typeof path[5] !== "string"
    ) {
      return false;
    }
    const snapshot = this.snapshot;
    if (!snapshot) return false;
    const index = path[3];
    const fieldId = path[5];
    const row = snapshot.props.rows[index];
    const field = this.fieldsById.get(fieldId);
    if (!row || !field || (field.type !== "text" && field.type !== "url")) {
      return false;
    }
    const main = this.databaseMap();
    const rows = main?.get("rows") as LoroMovableList | undefined;
    const rowMap = rows?.get(index) as LoroMap | undefined;
    if (!rowMap || String(rowMap.get("id")) !== row.id) return false;
    const cells = rowMap.get("cells") as LoroMap | undefined;
    const text = cells?.get(fieldId) as LoroText | undefined;
    if (!text) return false;
    const value = text.toString();
    row.cells[fieldId] = value.length > 0 ? value : null;
    this.rememberProjectionRow(row);
    return true;
  }

  private applyDatabaseCellChange(event: LoroEventBatch["events"][number]): boolean {
    if (this.applyTextCellChange(event)) return true;
    const path = event.path as (string | number)[];
    if (
      event.diff.type !== "map" ||
      path.length !== 5 ||
      path[0] !== "databases" ||
      path[1] !== this.databaseKey ||
      path[2] !== "rows" ||
      typeof path[3] !== "number" ||
      path[4] !== "cells"
    ) {
      return false;
    }
    const snapshot = this.snapshot;
    if (!snapshot) return false;
    const row = snapshot.props.rows[path[3]];
    if (!row) return false;
    const main = this.databaseMap();
    const rows = main?.get("rows") as LoroMovableList | undefined;
    const rowMap = rows?.get(path[3]) as LoroMap | undefined;
    if (!rowMap || String(rowMap.get("id")) !== row.id) return false;
    const updated = event.diff.updated as Record<string, unknown>;
    for (const [fieldId, value] of Object.entries(updated)) {
      if (value === undefined || value === null) {
        delete row.cells[fieldId];
      } else if (isContainer(value) && value.kind() === "Text") {
        const text = (value as LoroText).toString();
        if (text.length > 0) row.cells[fieldId] = text;
        else delete row.cells[fieldId];
      } else if (isContainer(value)) {
        // Unknown lazy container: let the full sync read it.
        return false;
      } else {
        row.cells[fieldId] = value as CellValue;
      }
    }
    this.rememberProjectionRow(row);
    return true;
  }

  private rememberProjectionRow(row: Row): void {
    if (
      this.projectionWorker &&
      this.snapshot &&
      this.snapshot.props.rows.length >= PROJECTION_WORKER_THRESHOLD
    ) {
      this.projectionWorkerDirtyRows.set(row.id, row);
    }
  }

  private applyRowListChange(event: LoroEventBatch["events"][number]): boolean {
    const path = event.path as (string | number)[];
    if (
      event.diff.type !== "list" ||
      path.length !== 3 ||
      path[0] !== "databases" ||
      path[1] !== this.databaseKey ||
      path[2] !== "rows"
    ) {
      return false;
    }
    const snapshot = this.snapshot;
    if (!snapshot) return false;
    for (const change of event.diff.diff) {
      if (!change.insert) continue;
      for (const value of change.insert) {
        if (!isContainer(value) || value.kind() !== "Map") return false;
      }
    }
    let cursor = 0;
    const rows = snapshot.props.rows;
    for (const change of event.diff.diff) {
      if (change.retain !== undefined) {
        cursor += change.retain;
        continue;
      }
      if (change.delete !== undefined) {
        rows.splice(cursor, change.delete);
        continue;
      }
      if (change.insert) {
        for (const value of change.insert) {
          rows.splice(cursor, 0, readRowMap(value as LoroMap, this.fieldsById));
          cursor += 1;
        }
      }
    }
    return true;
  }

  private isFieldOrViewEvent(event: LoroEventBatch["events"][number]): boolean {
    const path = event.path as (string | number)[];
    return (
      path[0] === "databases" &&
      path[1] === this.databaseKey &&
      (path[2] === "fields" || path[2] === "views")
    );
  }

  private cellFieldIds(event: LoroEventBatch["events"][number]): string[] {
    const path = event.path as (string | number)[];
    if (event.diff.type === "text" && path.length === 6 && typeof path[5] === "string") {
      return [path[5]];
    }
    if (event.diff.type === "map" && path.length === 5) {
      return Object.keys(event.diff.updated);
    }
    return [];
  }

  private rebuildViewDependencies(): void {
    const view = this.activeView();
    this.projectionFields.clear();
    this.structureFields.clear();
    if (!view) return;
    const projection = this.projectionFields;
    const structure = this.structureFields;
    const addFilterFields = (group: FilterGroup | undefined): void => {
      if (!group) return;
      for (const rule of group.rules ?? []) {
        if ("fieldId" in rule) projection.add(rule.fieldId);
        else addFilterFields(rule);
      }
    };
    addFilterFields(view.config.filters);
    for (const sort of view.config.sorts ?? []) projection.add(sort.fieldId);
    if (view.type === "search" || this.quickQuery().trim().length > 0) {
      for (const field of this.snapshot?.props.fields ?? []) projection.add(field.id);
    }
    if (view.type === "grid") {
      for (const id of resolveGroupFieldIds(view)) structure.add(id);
    } else if (view.type === "gantt") {
      if (view.config.startFieldId) structure.add(view.config.startFieldId);
      if (view.config.endFieldId) structure.add(view.config.endFieldId);
      if (view.config.progressFieldId) structure.add(view.config.progressFieldId);
    } else if (view.type === "kanban" && view.config.groupByFieldId) {
      structure.add(view.config.groupByFieldId);
    } else if (view.type === "calendar" && view.config.dateFieldId) {
      structure.add(view.config.dateFieldId);
    }
    this.expandFormulaDependencies(projection, structure);
  }

  private expandFormulaDependencies(
    projection: Set<string>,
    structure: Set<string>,
  ): void {
    const fields = this.snapshot?.props.fields ?? [];
    const fieldById = new Map(fields.map((field) => [field.id, field]));
    const seen = new Set<string>();
    const roots = new Set([...projection, ...structure]);
    const visit = (fieldId: string): void => {
      if (seen.has(fieldId)) return;
      seen.add(fieldId);
      const field = fieldById.get(fieldId);
      if (!field || field.type !== "formula") return;
      for (const reference of formulaReferences(
        field.config.expression,
        fields,
        this.snapshot?.props.name,
        this.formulaTableMap,
      )) {
        if (!fieldById.has(reference)) continue;
        projection.add(reference);
        visit(reference);
      }
    };
    for (const fieldId of roots) visit(fieldId);
  }

  private databaseMap(): LoroMap | undefined {
    return this.doc.getMap("databases").get(this.databaseKey) as LoroMap | undefined;
  }

  private refreshFormulaTables(): void {
    const databases = this.doc.getMap("databases");
    const entries: { key: string; data: DatabaseData }[] = [];
    for (const key of databases.keys()) {
      const map = databases.get(key) as LoroMap | undefined;
      if (!map) continue;
      entries.push({ key, data: readDatabaseMap(map, key) });
    }
    if (this.snapshot && !entries.some((entry) => entry.key === this.databaseKey)) {
      entries.push({ key: this.databaseKey, data: this.snapshot.props });
    }
    this.formulaTableMap = createFormulaTables(entries.map((entry) => entry.data));
    this.tableSummaries = entries.map((entry) => ({
      key: entry.key,
      id: entry.data.id,
      name: entry.data.name,
    }));
  }

  private refreshCurrentFormulaTable(): void {
    if (!this.snapshot) return;
    const key = formulaTableKey(this.snapshot.props.name);
    if (this.formulaTableMap.get(key) === this.snapshot.props) return;
    this.formulaTableMap = new Map(this.formulaTableMap);
    this.formulaTableMap.set(key, this.snapshot.props);
  }

  private syncDatabase(): void {
    if (!this.snapshot) return;
    const block = this.snapshot;
    const props = readDatabaseMap(this.databaseMap(), this.databaseKey);
    this.snapshot = { ...block, props };
    this.adoptDatabase(props);
    this.snapshotSynced = true;
    this.formulaCache = new Map();
  }

  private syncCollections(): void {
    const block = this.snapshot;
    if (!block) return;
    const map = this.databaseMap();
    const props = {
      ...block.props,
      fields: readFields(map),
      views: readViews(map),
    };
    this.snapshot = { ...block, props };
    this.adoptDatabase(props);
    this.snapshotSynced = true;
    this.formulaCache = new Map();
  }

  private adoptDatabase(props: DatabaseData): void {
    this.fieldsById = new Map(props.fields.map((field) => [field.id, field]));
    if (!this.activeViewId || !props.views.some((view) => view.id === this.activeViewId)) {
      this.activeViewId = props.views[0]?.id ?? null;
    }
    const currentView = props.views.find((view) => view.id === this.activeViewId);
    if (currentView?.type === "form") {
      this.recordOpen = false;
      this.recordReturnFocus = null;
    }
    for (const viewId of this.quickQueries.keys()) {
      if (!props.views.some((view) => view.id === viewId)) this.quickQueries.delete(viewId);
    }
    this.reconcileDrafts(props.views, props.fields);
    this.projectionCache = null;
    this.dataRevision += 1;
    this.projectionWorkerNeedsFullSync = true;
    this.projectionWorkerDataRevision = -1;
    this.projectionWorkerDirtyRows.clear();
    this.gridItemsRevision += 1;
    this.gridItemsCache = null;

    const rowExists = (id: string | null) =>
      Boolean(id && props.rows.some((row) => row.id === id));
    if (this.selectedRowId && !rowExists(this.selectedRowId)) {
      this.selectedRowId = null;
      this.selectedCell = null;
      this.selectionAnchor = null;
      this.activeCell = null;
      if (this.recordOpen) {
        this.recordOpen = false;
        this.recordReturnFocus = null;
      }
    }
    if (this.activeCell && !rowExists(this.activeCell.rowId)) this.activeCell = null;
    if (this.selectedCell && !rowExists(this.selectedCell.rowId)) {
      this.selectedCell = null;
      this.selectionAnchor = null;
    }
    if (this.selectedCell && !this.fieldsById.has(this.selectedCell.fieldId)) {
      this.selectedCell = null;
      this.selectionAnchor = null;
    }
    if (this.activeCell && !this.fieldsById.has(this.activeCell.fieldId)) {
      this.activeCell = null;
    }
    if (this.recordOpen && !rowExists(this.selectedRowId)) {
      this.recordOpen = false;
      this.recordReturnFocus = null;
      const first = this.firstVisibleCell();
      if (first) {
        this.selectedCell = first;
        this.selectionAnchor = { ...first };
        this.selectedRowId = first.rowId;
      }
    }
    this.refreshFormulaTables();
    this.refreshCurrentFormulaTable();
    this.rebuildViewDependencies();
    this.computeLayout();
  }

  private refresh(): void {
    if (this.destroyed) return;
    if (!this.snapshot) {
      const block: DatabaseBlock = {
        id: "block-default",
        type: "database",
        v: 1,
        props: readDatabaseMap(this.databaseMap(), this.databaseKey),
        children: [],
      };
      this.snapshot = block;
      this.adoptDatabase(block.props);
      this.snapshotSynced = true;
    }
    if (!this.snapshotSynced) this.syncDatabase();
    if (!this.snapshot) return;
    this.rebuildViewDependencies();
    const active = this.activeView();
    this.rowHeight =
      active?.type === "grid" && active.config.rowHeight
        ? active.config.rowHeight
        : DEFAULT_GRID_ROW;
    this.computeLayout();
    this.render();
    this.emitState();
    if (this.activeCell?.editing) this.focusCellInput();
    if (this.activeFormField) this.focusFormInput();
  }

  private computeLayout(): void {
    const width = Math.max(320, this.stage.width - this.sidePanelWidth);
    const height = this.stage.height;
    const view = this.activeView();
    const top = TABLE_TOP;
    const available = Math.max(200, height - top - 52);
    const gutter = width < 700 ? 12 : 40;
    let panelWidth = Math.max(320, width - gutter * 2);
    let panelHeight = available;
    if (view?.type === "grid") {
      const contentHeight = this.gridContentHeight(view);
      const visibleHeight = Math.min(contentHeight, 9 * this.rowHeight + 6 * GROUP_HEADER_HEIGHT);
      panelHeight = Math.min(available, 58 + HEADER_HEIGHT + 10 + visibleHeight + 44);
    } else if (view?.type === "form") {
      panelWidth = Math.min(panelWidth, 780);
      panelHeight = Math.min(available, 700);
    }
    this.layout = {
      panelX: (width - panelWidth) / 2,
      panelY: top,
      panelWidth,
      panelHeight,
      contentTop: top + 88,
    };
  }

  /**
   * Everything the six non-grid views read while painting. Grid has its own
   * cell pooling; these views are rebuilt as a whole, so an unchanged
   * signature means the previous frame is still pixel-identical.
   */
  private nonGridViewSignature(view: View): string {
    const query =
      this.quickQueries.get(view.id) ??
      (view.type === "search" ? view.config.searchText : "");
    return [
      view.type,
      view.id,
      view.name,
      JSON.stringify(view.config),
      this.layout.panelX,
      this.layout.panelY,
      this.layout.panelWidth,
      this.layout.panelHeight,
      this.ganttScrollY,
      this.galleryScrollY,
      this.formScroll,
      JSON.stringify([...this.boardScrollByGroup]),
      this.searchScrollY,
      this.dataRevision,
      this.selectedRowId ?? "",
      this.month,
      query,
      this.activeFormField ?? "",
      this.formError ?? "",
      JSON.stringify(this.formCells),
      this.textures.size,
    ].join("\u001f");
  }

  private pushRenderedCell(
    rowId: string,
    fieldId: string,
    x: number,
    y: number,
    width: number,
    height: number,
  ): void {
    const index = this.renderedCellsCount;
    const cell = this.renderedCells[index];
    if (cell) {
      cell.rowId = rowId;
      cell.fieldId = fieldId;
      cell.x = x;
      cell.y = y;
      cell.width = width;
      cell.height = height;
    } else {
      this.renderedCells.push({ rowId, fieldId, x, y, width, height });
    }
    this.renderedCellsCount += 1;
  }

  private scheduleRender(): void {
    if (this.destroyed || this.renderFrame !== null) return;
    this.renderFrame = requestAnimationFrame(() => {
      this.renderFrame = null;
      if (!this.destroyed) this.render();
    });
  }

  private markScrolling(): void {
    this.scrolling = true;
    if (this.scrollEndTimer !== null) window.clearTimeout(this.scrollEndTimer);
    this.scrollEndTimer = window.setTimeout(() => {
      this.scrollEndTimer = null;
      this.scrolling = false;
      if (!this.destroyed) this.render();
    }, 100);
  }

  private render(): void {
    const view = this.activeView();
    // The six non-grid views paint hundreds of Text/Graphics objects. When
    // nothing they read has changed, keep the previous frame (including the
    // hit-test arrays) instead of destroying and rebuilding it.
    if (view && view.type !== "grid") {
      const signature = this.nonGridViewSignature(view);
      if (signature === this.viewSignature) {
        this.renderOverlay();
        this.stage.render();
        return;
      }
      this.viewSignature = signature;
    } else {
      // Any grid frame replaces the content, so a later non-grid frame must
      // not be able to match an older signature.
      this.viewSignature = "";
    }

    // panelTitle and gridHeader are cached across frames; detach them so the
    // per-view redraw starts clean, but never destroy them here.
    this.content.removeChildren().forEach((child) => {
      if (child !== this.panelTitle && child !== this.gridHeader) {
        child.destroy({ children: true });
      }
    });
    this.formLayer.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.formLayer.visible = false;
    this.boardCardLayer.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.boardCardLayer.visible = false;
    this.searchLayer.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.searchLayer.visible = false;
    this.galleryLayer.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.galleryLayer.visible = false;
    this.boardColumnHitAreas.length = 0;
    this.beginCellPools();
    this.overlay.clear();
    // Clear in place: these hit-test arrays are rebuilt every frame and do
    // not need a fresh allocation each time.
    this.renderedRows.length = 0;
    this.renderedGroups.length = 0;
    this.renderedCellsCount = 0;
    this.renderedRecordHandles.length = 0;
    this.renderedRowHeaders.length = 0;
    this.background.clear();
    this.background.rect(0, 0, this.stage.width, this.stage.height).fill({ color: 0xf8f9f5 });
    if (!this.snapshot) return;
    if (!view) return;
    const selected = this.snapshot;
    this.background
      .roundRect(
        this.layout.panelX,
        this.layout.panelY,
        this.layout.panelWidth,
        this.layout.panelHeight,
        10,
      )
      .fill({ color: 0xfdfefb })
      .stroke({ color: 0xe1e6df, width: 1 });

    const compact = this.layout.panelWidth < 620;
    const titleLabel = this.truncate(
      this.rootTitle(),
      `${CELL_FONT}|400|30`,
      this.layout.panelWidth - 40,
    );
    const subtitleLabel = compact
      ? ""
      : `${selected.props.rows.length} ROWS / ${selected.props.fields.length} FIELDS / ${view.name.toUpperCase()}`;
    const titleKey = `${titleLabel}\u0000${this.layout.panelX}\u0000${this.layout.panelWidth}\u0000${subtitleLabel}`;
    if (!this.panelTitle || this.panelTitleKey !== titleKey) {
      if (this.panelTitle) {
        this.content.removeChild(this.panelTitle);
        this.panelTitle.destroy({ children: true });
      }
      const wrapper = new Container();
      const title = createText({
        text: titleLabel,
        style: {
          fontFamily: CELL_FONT,
          fontSize: 30,
          fontWeight: 400,
          letterSpacing: -0.6,
          fill: 0x0a1d08,
        },
      });
      title.x = this.layout.panelX + 20;
      title.y = this.layout.panelY + 12;
      wrapper.addChild(title);
      if (subtitleLabel) {
        const subtitle = createText({
          text: subtitleLabel,
          style: { fontFamily: MONO_FONT, fontSize: 9, fill: 0x6b7860, letterSpacing: 0.8 },
        });
        subtitle.x = title.x + title.width + 16;
        subtitle.y = this.layout.panelY + 30;
        if (subtitle.x + subtitle.width <= this.layout.panelX + this.layout.panelWidth - 20) {
          wrapper.addChild(subtitle);
        }
      }
      this.panelTitle = wrapper;
      this.panelTitleKey = titleKey;
    }
    if (this.panelTitle.parent !== this.content) this.content.addChild(this.panelTitle);

    this.gridLines.visible = false;
    this.ganttStatic.visible = false;
    this.ganttBody.visible = false;
    this.ganttScrollbar.visible = false;
    if (view.type === "grid") this.renderGrid(view);
    else {
      this.ruleLayer.visible = false;
      this.textLayer.visible = false;
      if (this.gridHeader) {
        this.content.removeChild(this.gridHeader);
        this.gridHeader.visible = false;
      }
      if (view.type === "gallery") this.renderGallery(view);
      else if (view.type === "form") this.renderForm(view);
      else if (view.type === "kanban") this.renderKanban(view);
      else if (view.type === "gantt") this.renderGantt(view);
      else if (view.type === "search") this.renderSearch(view);
      else this.renderCalendar(view);
    }
    this.renderedCells.length = this.renderedCellsCount;
    this.releaseCellPools();
    if (this.scrolling) this.overlay.clear();
    else this.renderOverlay();
    this.stage.render();
  }

  private startProjectionWorker(): void {
    // WebKit rejects the module worker under the COEP headers required for
    // SharedArrayBuffer; the synchronous projection path stays available.
    if (typeof Worker === "undefined" || IS_WEBKIT) {
      this.projectionWorkerFailed = true;
      return;
    }
    try {
      const worker = new ProjectionWorker();
      worker.onmessage = (event) => this.handleProjectionMessage(event);
      // Worker projection is an optimization; WebKit can reject module workers
      // under cross-origin isolation, so keep the failure local and use the
      // synchronous projection path.
      worker.onerror = (event) => {
        event.preventDefault();
        this.failProjectionWorker();
      };
      this.projectionWorker = worker;
    } catch {
      this.projectionWorkerFailed = true;
    }
  }

  private failProjectionWorker(): void {
    this.projectionWorkerFailed = true;
    this.projectionWorker?.terminate();
    this.projectionWorker = null;
    this.projectionWorkerDataRevision = -1;
    this.projectionWorkerNeedsFullSync = true;
    this.projectionWorkerDirtyRows.clear();
    this.projectionPendingKey = "";
    this.projectionWorkerRows = null;
    this.projectionCache = null;
    if (!this.destroyed) this.refresh();
  }

  private projectionSignature(view: View, query: string): string {
    return `${this.dataRevision}\u0000${view.id}\u0000${view.type}\u0000${JSON.stringify(view.config)}\u0000${query}`;
  }

  private requestProjection(view: View, query: string, key: string): void {
    if (!this.projectionWorker || !this.snapshot || this.projectionPendingKey === key) return;
    this.projectionPendingKey = key;
    const needsFull =
      this.projectionWorkerNeedsFullSync ||
      this.projectionWorkerDataRevision === -1 ||
      (this.projectionWorkerDataRevision !== this.dataRevision &&
        this.projectionWorkerDirtyRows.size === 0);
    const encoded = needsFull
      ? (() => {
          try {
            return encodeDatabaseColumns(
              this.snapshot.props,
              canShareDatabaseColumns(),
            );
          } catch {
            return encodeDatabaseColumns(this.snapshot.props, false);
          }
        })()
      : undefined;
    const rows =
      !needsFull && this.projectionWorkerDirtyRows.size > 0
        ? [...this.projectionWorkerDirtyRows.values()]
        : undefined;
    this.projectionWorkerDirtyRows.clear();
    if (encoded) {
      this.projectionWorkerNeedsFullSync = false;
      this.projectionWorkerDataRevision = this.dataRevision;
    } else if (rows) {
      this.projectionWorkerDataRevision = this.dataRevision;
    }
    this.projectionWorker.postMessage(
      {
        key,
        columns: encoded?.payload,
        rows,
        view,
        query,
      },
      encoded ? encoded.transfer : [],
    );
  }

  private handleProjectionMessage(
    event: MessageEvent<{
      key: string;
      indices?: Uint32Array;
      scores?: Float64Array;
      matches?: RowMatch[][];
      error?: string;
    }>,
  ): void {
    const { key, indices, scores, matches, error } = event.data;
    if (this.destroyed || key !== this.projectionWorkerKey) return;
    this.projectionPendingKey = "";
    const database = this.snapshot?.props;
    if (error || !indices || !scores || !database) {
      this.failProjectionWorker();
      return;
    }
    const rows: ProjectedRow[] = new Array(indices.length);
    for (let index = 0; index < indices.length; index += 1) {
      const row = database.rows[indices[index]];
      if (!row) {
        this.failProjectionWorker();
        return;
      }
      rows[index] = {
        row,
        score: scores[index] ?? 0,
        matches: matches?.[index] ?? [],
      };
    }
    this.projectionWorkerRows = rows;
    this.projectionCache = rows;
    this.gridItemsCache = null;
    this.gridItemsRevision += 1;
    this.refresh();
  }

  private projectionRows() {
    if (!this.snapshot) return [];
    const view = this.activeView();
    if (!view) return [];
    if (this.projectionCache) {
      this.lastProjectionCount = this.projectionCache.length;
      return this.projectionCache;
    }
    const query = this.quickQuery();
    if (
      this.projectionWorker &&
      !this.projectionWorkerFailed &&
      this.snapshot.props.rows.length >= PROJECTION_WORKER_THRESHOLD
    ) {
      const key = this.projectionSignature(view, query);
      if (this.projectionWorkerKey !== key) {
        this.projectionWorkerKey = key;
        this.projectionWorkerRows = null;
      }
      if (this.projectionWorkerRows) {
        this.projectionCache = this.projectionWorkerRows;
        this.lastProjectionCount = this.projectionCache.length;
        return this.projectionCache;
      }
      this.requestProjection(view, query, key);
      this.lastProjectionCount = 0;
      return [];
    }
    const rows = projectRows(this.snapshot.props, view, { query }).rows;
    this.projectionCache = rows;
    this.lastProjectionCount = rows.length;
    return rows;
  }

  private collapsedGroups(view: Extract<View, { type: "grid" }>): Set<string> {
    const local = this.collapsedGroupsByView.get(view.id);
    if (local) return local;
    return new Set(view.config.collapsedGroupIds ?? []);
  }

  private gridDisplay(view: Extract<View, { type: "grid" }>): GridDisplay {
    const rows = this.projectionRows();
    const cache = this.gridItemsCache;
    if (
      cache &&
      cache.viewId === view.id &&
      cache.revision === this.gridItemsRevision &&
      cache.rows === rows &&
      cache.rowHeight === this.rowHeight
    ) {
      return cache.display;
    }
    const display = this.gridDisplayItems(view, rows);
    this.gridItemsCache = {
      viewId: view.id,
      revision: this.gridItemsRevision,
      rows,
      rowHeight: this.rowHeight,
      display,
    };
    return display;
  }

  private gridContentHeight(view: Extract<View, { type: "grid" }>): number {
    return this.gridDisplay(view).totalHeight;
  }

  private virtualGridDisplay(rows: ProjectedRow[]): GridDisplay {
    const rowHeight = this.rowHeight;
    const item = rows[0]
      ? {
          kind: "row" as const,
          row: rows[0],
          rowIndex: 0,
          offset: 0,
          height: rowHeight,
        }
      : null;
    return {
      length: rows.length,
      totalHeight: rows.length * rowHeight,
      itemAt(index) {
        const row = rows[index];
        if (!row || !item) return undefined;
        item.row = row;
        item.rowIndex = index;
        item.offset = index * rowHeight;
        return item;
      },
      firstVisible(scrollY) {
        return Math.min(rows.length, Math.max(0, Math.floor(scrollY / rowHeight)));
      },
    };
  }

  private gridDisplayItems(
    view: Extract<View, { type: "grid" }>,
    rows: ProjectedRow[],
  ): GridDisplay {
    if (!this.snapshot) {
      return { length: 0, totalHeight: 0, itemAt: () => undefined, firstVisible: () => 0 };
    }
    const groups = buildGridGroups(this.snapshot.props, view, {
      databaseId: this.snapshot.props.id,
      viewId: view.id,
      viewType: "grid",
      rows,
    });
    if (!groups) return this.virtualGridDisplay(rows);
    const items: GridDisplayItem[] = [];
    let totalHeight = 0;
    const collapsed = this.collapsedGroups(view);
    const rowOrder = new Map(rows.map((item, index) => [item.row.id, index]));
    const appendGroups = (nodes: GridGroup[], level: number, path: string[]) => {
      for (const group of nodes) {
        const segment = `${group.fieldId}\u001e${group.key}`;
        const key =
          path.length === 0 ? group.key : `${path.join("\u001f")}\u001f${segment}`;
        items.push({
          kind: "group",
          key,
          label: group.label,
          color: group.color,
          count: gridGroupCount(group),
          level,
          offset: totalHeight,
          height: GROUP_HEADER_HEIGHT,
        });
        totalHeight += GROUP_HEADER_HEIGHT;
        if (collapsed.has(key)) continue;
        const nextPath = [...path, segment];
        if (group.children.length > 0) {
          appendGroups(group.children, level + 1, nextPath);
        } else {
          for (const row of group.rows) {
            items.push({
              kind: "row",
              row,
              rowIndex: rowOrder.get(row.row.id) ?? 0,
              offset: totalHeight,
              height: this.rowHeight,
            });
            totalHeight += this.rowHeight;
          }
        }
      }
    };
    appendGroups(groups, 0, []);
    return {
      length: items.length,
      totalHeight,
      itemAt: (index) => items[index],
      firstVisible: (scrollY) => this.firstVisibleGridItem(items, scrollY),
    };
  }

  private groupedGridFields(
    view: Extract<View, { type: "grid" }>,
    fields: Field[],
  ): Field[] {
    this.collapsedFieldGroupAnchors.clear();
    const groups = view.config.fieldGroups ?? [];
    if (groups.length === 0) return fields;
    const groupOf = new Map<string, (typeof groups)[number]>();
    for (const group of groups) {
      for (const fieldId of group.fieldIds) {
        if (!groupOf.has(fieldId)) groupOf.set(fieldId, group);
      }
    }
    const ordered: Field[] = [];
    const emitted = new Set<string>();
    for (const field of fields) {
      const group = groupOf.get(field.id);
      if (!group) {
        ordered.push(field);
        continue;
      }
      if (emitted.has(group.id)) continue;
      emitted.add(group.id);
      const members = fields.filter((member) => groupOf.get(member.id)?.id === group.id);
      if (group.collapsed) {
        const anchor = members[0];
        if (anchor) {
          this.collapsedFieldGroupAnchors.set(anchor.id, group);
          ordered.push(anchor);
        }
        continue;
      }
      ordered.push(...members);
    }
    return ordered;
  }

  private gridColumns(view: Extract<View, { type: "grid" }>, fields: Field[]) {
    const bodyLeft = this.layout.panelX + ROW_NUMBER_WIDTH;
    const bodyRight = this.layout.panelX + this.layout.panelWidth - 24;
    const widths = fields.map((field) =>
      this.collapsedFieldGroupAnchors.has(field.id)
        ? 180
        : Math.max(80, this.columnPreview.get(field.id) ?? view.config.fieldWidths[field.id] ?? 160),
    );
    if (widths.length > 0) {
      const total = widths.reduce((sum, width) => sum + width, 0);
      const available = bodyRight - bodyLeft;
      if (total < available) {
        let growIndex = widths.length - 1;
        while (growIndex >= 0 && this.collapsedFieldGroupAnchors.has(fields[growIndex].id)) {
          growIndex -= 1;
        }
        if (growIndex >= 0) widths[growIndex] += available - total;
      }
    }
    const frozenId = view.config.frozenFieldId;
    const frozenIndex = frozenId ? fields.findIndex((field) => field.id === frozenId) : -1;
    let frozenCount = Math.min(
      Math.max(1, frozenIndex + 1),
      Math.max(1, fields.length - 1),
    );
    let frozenWidth = widths.slice(0, frozenCount).reduce((sum, width) => sum + width, 0);
    while (frozenCount > 1 && frozenWidth > bodyRight - bodyLeft - 64) {
      frozenCount -= 1;
      frozenWidth -= widths[frozenCount];
    }
    const frozenEnd = bodyLeft + frozenWidth;
    const scrollWidth = widths.slice(frozenCount).reduce((sum, width) => sum + width, 0);
    const scrollViewport = Math.max(40, bodyRight - frozenEnd);
    this.gridScrollWidth = frozenWidth + scrollWidth;
    this.gridMaxScrollX = Math.max(0, scrollWidth - scrollViewport);
    this.gridScrollX = Math.min(this.gridScrollX, this.gridMaxScrollX);
    let scrollX = frozenEnd - this.gridScrollX;
    let frozenX = bodyLeft;
    return fields.map((field, index) => {
      const frozen = index < frozenCount;
      const column = {
        field,
        x: frozen ? frozenX : scrollX,
        width: widths[index],
        frozen,
      };
      if (frozen) frozenX += widths[index];
      else scrollX += widths[index];
      return column;
    });
  }

  private firstVisibleGridItem(items: GridDisplayItem[], scrollY: number): number {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const item = items[mid];
      if (item.offset + item.height <= scrollY) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  private renderGrid(view: Extract<View, { type: "grid" }>): void {
    if (!this.snapshot) return;
    this.ruleLayer.visible = true;
    this.textLayer.visible = true;
    if (this.gridHeader) this.gridHeader.visible = true;
    this.renderedFieldGroupBands.length = 0;
    const visibleFields = view.config.visibleFieldIds
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    const fields = this.groupedGridFields(view, visibleFields);
    const tableX = this.layout.panelX;
    const headerY = this.layout.panelY + 58;
    const width = this.layout.panelWidth;
    const columns = this.gridColumns(view, fields);
    const fieldGroups = view.config.fieldGroups ?? [];
    const visibleGroupFields = new Set(fields.map((field) => field.id));
    const groupBandHeight = fieldGroups.some((group) =>
      group.fieldIds.some((fieldId) => visibleGroupFields.has(fieldId)),
    )
      ? GROUP_BAND_HEIGHT
      : 0;
    const headerHeight = HEADER_HEIGHT + groupBandHeight;
    const bodyHeight = this.layout.panelHeight - 58 - headerHeight - 10;

    const bodyLeft = tableX + ROW_NUMBER_WIDTH;
    const bodyRight = tableX + width - 24;
    const frozenWidth = Math.min(
      columns.filter((column) => column.frozen).reduce((sum, column) => sum + column.width, 0),
      bodyRight - bodyLeft,
    );
    const frozenEnd = bodyLeft + frozenWidth;
    const headerKey = `${tableX}\u0000${headerY}\u0000${width}\u0000${bodyLeft}\u0000${bodyRight}\u0000${view.config.frozenFieldId ?? ""}\u0000${JSON.stringify(fieldGroups)}\u0000${columns
      .map((column) => `${column.field.id}\u0000${column.width}\u0000${column.frozen ? 1 : 0}`)
      .join("|")}`;
    if (!this.gridHeader || this.gridHeaderKey !== headerKey) {
      if (this.gridHeader) {
        this.content.removeChild(this.gridHeader);
        this.gridHeader.destroy({ children: true });
      }
      const header = new Container();
      header.addChild(
        new Graphics()
          .rect(tableX, headerY, width - 24, headerHeight)
          .fill({ color: 0xeff2e8 }),
      );
      const corner = createText({
        text: "#",
        style: { fontFamily: MONO_FONT, fontSize: 11, fill: 0xa5ac9f },
      });
      corner.x = tableX + 16;
      corner.y = headerY + groupBandHeight + 14;
      header.addChild(corner);
      const frozenHeader = new Container();
      const scrollHeader = new Container();
      const mask = new Graphics()
        .rect(frozenEnd, headerY, Math.max(0, bodyRight - frozenEnd), headerHeight)
        .fill({ color: 0xffffff });
      const frozenMask = new Graphics()
        .rect(bodyLeft, headerY, frozenWidth, headerHeight)
        .fill({ color: 0xffffff });
      scrollHeader.mask = mask;
      frozenHeader.mask = frozenMask;
      scrollHeader.x = -this.gridScrollX;
      const paintHeaderCell = (container: Container, field: Field, x: number, columnWidth: number) => {
        const headerTop = headerY + groupBandHeight;
        container.addChild(
          new Graphics().rect(x, headerTop, 1, HEADER_HEIGHT).fill({ color: 0xe1e6df }),
        );
        const collapsedGroup = this.collapsedFieldGroupAnchors.get(field.id);
        if (collapsedGroup) {
          container.addChild(
            new Graphics().rect(x, headerTop, columnWidth, HEADER_HEIGHT).fill({ color: 0xe9eee3 }),
          );
          const label = createText({
            text: this.truncate(
              `${collapsedGroup.fieldIds.length} fields`,
              `${CELL_FONT}|600|12`,
              columnWidth - 34,
            ),
            style: { fontFamily: CELL_FONT, fontSize: 12, fontWeight: 600, fill: 0x2b390a },
          });
          label.x = x + 10;
          label.y = headerTop + 14;
          container.addChild(label);
          container.addChild(
            new Graphics()
              .moveTo(x + columnWidth - 18, headerTop + 15)
              .lineTo(x + columnWidth - 13, headerTop + 20)
              .lineTo(x + columnWidth - 18, headerTop + 25)
              .stroke({ color: 0x6b7860, width: 1.4, cap: "round" }),
          );
          const chip = createText({
            text: "COLLAPSED",
            style: { fontFamily: MONO_FONT, fontSize: 8, fill: 0xa5ac9f, letterSpacing: 0.8 },
          });
          chip.x = x + 10;
          chip.y = headerTop + 28;
          container.addChild(chip);
          return;
        }
        const label = createText({
          text: this.truncate(field.name, `${CELL_FONT}|600|12`, columnWidth - 34),
          style: { fontFamily: CELL_FONT, fontSize: 12, fontWeight: 600, fill: 0x2b390a },
        });
        label.x = x + 10;
        label.y = headerTop + 14;
        container.addChild(label);
        container.addChild(
          new Graphics()
            .moveTo(x + columnWidth - 18, headerTop + 17)
            .lineTo(x + columnWidth - 14, headerTop + 21)
            .lineTo(x + columnWidth - 10, headerTop + 17)
            .stroke({ color: 0xa5ac9f, width: 1.3, cap: "round" }),
        );
        const chip = createText({
          text:
            field.type === "singleSelect"
              ? "SINGLE SELECT"
              : field.type === "multiSelect"
                ? "MULTI SELECT"
                : field.type.toUpperCase(),
          style: { fontFamily: MONO_FONT, fontSize: 8, fill: 0xa5ac9f, letterSpacing: 0.8 },
        });
        chip.x = x + 10;
        chip.y = headerTop + 28;
        container.addChild(chip);
      };
      const paintGroupBand = (
        container: Container,
        group: FieldGroup,
        segment: typeof columns,
        xOffset: number,
      ) => {
        if (segment.length === 0) return;
        const start = segment[0].x + xOffset;
        const end = segment[segment.length - 1].x + segment[segment.length - 1].width + xOffset;
        const bandWidth = Math.max(0, end - start);
        this.renderedFieldGroupBands.push({
          groupId: group.id,
          x: start - xOffset,
          y: headerY,
          width: bandWidth,
          height: groupBandHeight,
        });
        container.addChild(
          new Graphics()
            .rect(start, headerY, bandWidth, groupBandHeight)
            .fill({ color: 0xe4e9dd }),
        );
        const chevron = new Graphics();
        const chevronX = start + 8;
        const chevronY = headerY + 7;
        if (group.collapsed) {
          chevron
            .moveTo(chevronX, chevronY)
            .lineTo(chevronX + 4, chevronY + 4)
            .lineTo(chevronX, chevronY + 8);
        } else {
          chevron
            .moveTo(chevronX, chevronY + 1)
            .lineTo(chevronX + 4, chevronY + 5)
            .lineTo(chevronX + 8, chevronY + 1);
        }
        chevron.stroke({ color: 0x6b7860, width: 1.2, cap: "round" });
        container.addChild(chevron);
        const label = createText({
          text: this.truncate(group.name, `${CELL_FONT}|600|10`, Math.max(20, end - start - 30)),
          style: { fontFamily: CELL_FONT, fontSize: 10, fontWeight: 600, fill: 0x4b5b43 },
        });
        label.anchor.set(0.5, 0);
        label.x = (start + end) / 2;
        label.y = headerY + 5;
        container.addChild(label);
        container.addChild(
          new Graphics()
            .rect(start, headerY + groupBandHeight - 1, Math.max(0, end - start), 1)
            .fill({ color: 0xc8d1c0 }),
        );
      };
      for (const group of fieldGroups) {
        const members = columns.filter((column) => group.fieldIds.includes(column.field.id));
        let segment: typeof columns = [];
        for (const column of members) {
          if (segment.length > 0 && segment[0].frozen !== column.frozen) {
            paintGroupBand(
              segment[0].frozen ? frozenHeader : scrollHeader,
              group,
              segment,
              segment[0].frozen ? 0 : this.gridScrollX,
            );
            segment = [];
          }
          segment.push(column);
        }
        if (segment.length > 0) {
          paintGroupBand(
            segment[0].frozen ? frozenHeader : scrollHeader,
            group,
            segment,
            segment[0].frozen ? 0 : this.gridScrollX,
          );
        }
      }
      for (const column of columns) {
        if (column.frozen) continue;
        if (column.x + column.width <= frozenEnd || column.x >= bodyRight) continue;
        paintHeaderCell(scrollHeader, column.field, column.x + this.gridScrollX, column.width);
      }
      for (const column of columns) {
        if (!column.frozen) continue;
        paintHeaderCell(frozenHeader, column.field, column.x, column.width);
      }
      header.addChild(scrollHeader, frozenHeader, mask, frozenMask);
      this.gridHeader = header;
      this.gridHeaderScroll = scrollHeader;
      this.gridHeaderKey = headerKey;
    }
    if (this.gridHeader.parent !== this.content) this.content.addChild(this.gridHeader);
    if (this.gridHeaderScroll) this.gridHeaderScroll.x = -this.gridScrollX;

    const selection = this.gridSelectionRange();
    const selectedRowIds = new Set(selection?.rows.map((row) => row.id) ?? []);
    const selectedFieldIds = new Set(selection?.fields.map((field) => field.id) ?? []);
    const conditionalColors = view.config.conditionalColors ?? [];
    // Split the rule list once per frame instead of re-filtering it for every
    // visible cell (that was one array allocation per cell per frame).
    const rowRules = conditionalColors.filter((rule) => rule.target === "row");
    const cellRulesByField = new Map<string, typeof conditionalColors>();
    for (const rule of conditionalColors) {
      if (rule.target !== "cell") continue;
      const bucket = cellRulesByField.get(rule.fieldId);
      if (bucket) bucket.push(rule);
      else cellRulesByField.set(rule.fieldId, [rule]);
    }
    const columnColors = view.config.columnColors ?? {};
    const collapsedGroups = this.collapsedGroups(view);
    const display = this.gridDisplay(view);
    this.gridMaxScroll = Math.max(0, display.totalHeight - bodyHeight);
    this.gridScrollY = Math.min(this.gridScrollY, this.gridMaxScroll);

    const scrolledColumns = columns.filter((column) => !column.frozen);
    const frozenColumns = columns.filter((column) => column.frozen);
    const paintCell = (
      row: ProjectedRow,
      y: number,
      column: (typeof columns)[number],
      x: number,
      columnWidth: number,
    ) => {
      const { field } = column;
      this.pushRenderedCell(row.row.id, field.id, x, y, columnWidth, this.rowHeight);
      if (this.collapsedFieldGroupAnchors.has(field.id)) {
        this.takeCellRule()
          .rect(x + 1, y + 1, columnWidth - 2, this.rowHeight - 2)
          .fill({ color: 0xf1f4ec });
        this.takeCellRule()
          .rect(x, y + this.rowHeight, columnWidth, 1)
          .fill({ color: 0xe1e6df });
        return;
      }
      const value = this.cellValue(row.row, field);
      const columnColor = columnColors[field.id];
      if (columnColor) {
        this.takeCellRule()
          .rect(x + 1, y + 1, columnWidth - 2, this.rowHeight - 2)
          .fill({ color: parseInt(columnColor.slice(1), 16), alpha: 0.14 });
      }
      const cellRules = cellRulesByField.get(field.id);
      const cellRule = cellRules
        ? matchingConditionalColor(
            row.row,
            cellRules,
            this.fieldsById,
            this.snapshot?.props,
            this.formulaCache,
          )
        : undefined;
      if (cellRule) {
        this.takeCellRule()
          .rect(x + 1, y + 1, columnWidth - 2, this.rowHeight - 2)
          .fill({ color: parseInt(cellRule.color.slice(1), 16), alpha: 0.24 });
      }
      const isSelected = selectedRowIds.has(row.row.id) && selectedFieldIds.has(field.id);
      const isFocus =
        this.selectedCell?.rowId === row.row.id && this.selectedCell.fieldId === field.id;
      if (isSelected) {
        this.takeCellRule()
          .rect(x + 1, y + 1, columnWidth - 2, this.rowHeight - 2)
          .fill({ color: 0xc9d5c5, alpha: 0.5 });
      }
      if (isFocus) {
        this.takeCellRule()
          .rect(x + 1, y + 1, columnWidth - 2, this.rowHeight - 2)
          .stroke({ color: 0x2b6b5e, width: 1 });
      }
      this.drawCellValue(field, value, x + 10, y + 10, columnWidth - 20, row.row.id);
      this.takeCellRule()
        .rect(x, y + this.rowHeight, columnWidth, 1)
        .fill({ color: 0xe1e6df });
    };
    const drawRow = (row: ProjectedRow, rowIndex: number, y: number) => {
      this.renderedRows.push({ row: row.row, y, height: this.rowHeight });
      const rowRule = matchingConditionalColor(
        row.row,
        rowRules,
        this.fieldsById,
        this.snapshot?.props,
        this.formulaCache,
      );
      const rowColor = rowRule ? parseInt(rowRule.color.slice(1), 16) : null;
      if (rowColor !== null) {
        this.takeCellRule()
          .rect(tableX, y, width - 24, this.rowHeight)
          .fill({ color: rowColor, alpha: 0.16 });
      } else if (rowIndex % 2 === 1) {
        this.takeCellRule()
          .rect(tableX, y, width - 24, this.rowHeight)
          .fill({ color: 0xf8f9f5 });
      }
      const number = this.takeCellText(`row:${row.row.id}`, { fontFamily: MONO_FONT, fontSize: 11, fill: 0xa5ac9f });
      number.text = String(rowIndex + 1);
      number.x = tableX + 10;
      number.y = y + 12;
      this.renderedRowHeaders.push({
        rowId: row.row.id,
        x: tableX,
        y,
        width: ROW_NUMBER_WIDTH,
        height: this.rowHeight,
      });
      const handleX = tableX + 34;
      const handleY = y + this.rowHeight / 2;
      this.renderedRecordHandles.push({
        rowId: row.row.id,
        x: handleX - 5,
        y,
        width: 18,
        height: this.rowHeight,
      });
      this.takeCellRule()
        .moveTo(handleX, handleY - 4)
        .lineTo(handleX + 4, handleY)
        .lineTo(handleX, handleY + 4)
        .stroke({ color: 0xa5ac9f, width: 1.2, cap: "round" });
      for (const column of scrolledColumns) {
        let drawX = column.x;
        let drawWidth = column.width;
        if (drawX + drawWidth <= frozenEnd || drawX >= bodyRight) continue;
        if (drawX < frozenEnd) {
          drawWidth -= frozenEnd - drawX;
          drawX = frozenEnd;
        }
        if (drawX + drawWidth > bodyRight) drawWidth = bodyRight - drawX;
        if (drawWidth < 8) continue;
        paintCell(row, y, column, drawX, drawWidth);
      }
      for (const column of frozenColumns) {
        const drawWidth = Math.min(column.width, bodyRight - column.x);
        if (drawWidth > 0) paintCell(row, y, column, column.x, drawWidth);
      }
      this.takeCellRule()
        .rect(tableX, y + this.rowHeight, width - 24, 1)
        .fill({ color: 0xe1e6df });
    };

    const firstItem = display.firstVisible(this.gridScrollY);
    for (let index = firstItem; index < display.length; index += 1) {
      const item = display.itemAt(index);
      if (!item) break;
      const y = headerY + headerHeight + item.offset - this.gridScrollY;
      if (y > headerY + headerHeight + bodyHeight) break;
      if (item.kind === "group") {
        this.renderedGroups.push({ key: item.key, y, height: GROUP_HEADER_HEIGHT });
        const groupColor = item.color ? parseInt(item.color.slice(1), 16) : 0xeff2e8;
        this.content.addChild(
          new Graphics()
            .rect(tableX, y, width - 24, GROUP_HEADER_HEIGHT)
            .fill({ color: groupColor, alpha: item.color ? 0.2 : 1 }),
        );
        const levelIndent = item.level * 18;
        const colorDot = item.color ? parseInt(item.color.slice(1), 16) : 0xa5ac9f;
        this.content.addChild(
          new Graphics()
            .circle(tableX + 30 + levelIndent, y + GROUP_HEADER_HEIGHT / 2, 4)
            .fill({ color: colorDot }),
        );
        const chevron = new Graphics();
        const cx = tableX + 12 + levelIndent;
        const cy = y + GROUP_HEADER_HEIGHT / 2;
        if (collapsedGroups.has(item.key)) {
          chevron.moveTo(cx, cy - 4).lineTo(cx + 5, cy).lineTo(cx, cy + 4);
        } else {
          chevron.moveTo(cx, cy - 2).lineTo(cx + 5, cy + 3).lineTo(cx + 10, cy - 2);
        }
        chevron.stroke({ color: 0x6b7860, width: 1.4, cap: "round" });
        this.content.addChild(chevron);
        const label = createText({
          text: `${item.label}  ${item.count}`,
          style: { fontFamily: CELL_FONT, fontSize: 12, fontWeight: 600, fill: 0x2b390a },
        });
        label.x = tableX + 42 + levelIndent;
        label.y = y + 11;
        this.content.addChild(label);
        this.content.addChild(
          new Graphics().rect(tableX, y + GROUP_HEADER_HEIGHT - 1, width - 24, 1).fill({ color: 0xd3dacd }),
        );
        continue;
      }
      drawRow(item.row, item.rowIndex, y);
    }

    const fillBounds = selection ? this.cellBounds(selection.rows, selection.fields) : null;
    this.fillHandleRect = fillBounds
      ? { x: fillBounds.right - 4, y: fillBounds.bottom - 4, width: 8, height: 8 }
      : null;
    this.gridLines.visible = true;
    this.gridLines.clear();
    this.gridLines
      .rect(bodyLeft, headerY + headerHeight, 1, bodyHeight)
      .fill({ color: 0xe1e6df });
    for (const column of columns) {
      const x = column.x + column.width;
      if (x < bodyLeft || x > bodyRight) continue;
      if (!column.frozen && x <= frozenEnd) continue;
      this.gridLines
        .rect(x, headerY + headerHeight, 1, bodyHeight)
        .fill({ color: 0xe1e6df });
    }

    const newRowY = headerY + headerHeight + display.totalHeight - this.gridScrollY;
    const plus = createText({
      text: "+ New row",
      style: { fontFamily: CELL_FONT, fontSize: 12, fill: 0x2b6b5e },
    });
    plus.x = tableX + 16;
    plus.y = newRowY + 10;
    if (plus.y <= this.layout.panelY + this.layout.panelHeight - 26) {
      this.content.addChild(plus);
    }
    this.drawScrollbar(bodyHeight, display.totalHeight, headerY + headerHeight, this.gridScrollY);
    this.drawHorizontalScrollbar(frozenEnd, bodyRight);
  }

  private drawHorizontalScrollbar(left: number, right: number): void {
    const bodyLeft = this.layout.panelX + ROW_NUMBER_WIDTH;
    const content = Math.max(0, this.gridScrollWidth - (left - bodyLeft));
    const viewport = right - left;
    if (content <= viewport || viewport <= 0) return;
    const y = this.layout.panelY + this.layout.panelHeight - 10;
    const thumbWidth = Math.max(32, (viewport / content) * viewport);
    const thumbX = left + (this.gridScrollX / Math.max(1, content - viewport)) * (viewport - thumbWidth);
    this.content.addChild(
      new Graphics().roundRect(left, y, viewport, 4, 2).fill({ color: 0xe1e6df }),
    );
    this.content.addChild(
      new Graphics().roundRect(thumbX, y, thumbWidth, 4, 2).fill({ color: 0xa5ac9f }),
    );
  }

  private takeCellRule(): Graphics {
    const cursor = this.cellRuleCursor;
    let rule = this.cellRulePool[cursor];
    if (!rule) {
      rule = new Graphics();
      this.cellRulePool.push(rule);
    } else {
      rule.clear();
    }
    this.cellRuleCursor = cursor + 1;
    if (rule.parent !== this.ruleLayer) this.ruleLayer.addChild(rule);
    rule.visible = true;
    return rule;
  }

  private takeCellText(
    key: string,
    style: {
      fontFamily: string;
      fontSize: number;
      fill: number;
      fontWeight?: number;
    },
  ): Text {
    let label = this.cellTextByKey.get(key);
    if (!label) {
      label = this.cellTextFree.pop() ?? new Text();
      if (label.parent !== this.textLayer) this.textLayer.addChild(label);
      this.cellTextByKey.set(key, label);
    }
    this.cellTextActive.add(key);
    // Assigning a fresh style object marks the Text dirty and re-rasterizes
    // it every frame. Only touch .style when the resolved style actually
    // changed, so scrolling keeps the cached glyph texture.
    const styleKey = `${style.fontFamily}\u0000${style.fontSize}\u0000${style.fill}\u0000${style.fontWeight ?? 400}`;
    if (this.cellTextStyles.get(label) !== styleKey) {
      label.style = {
        fontFamily: style.fontFamily,
        fontSize: style.fontSize,
        fill: style.fill,
        fontWeight: String(style.fontWeight ?? 400) as TextStyleFontWeight,
      };
      this.cellTextStyles.set(label, styleKey);
    }
    label.visible = true;
    return label;
  }

  private beginCellPools(): void {
    this.cellRuleCursor = 0;
    this.cellTextActive.clear();
  }

  private releaseCellPools(): void {
    for (const [key, label] of this.cellTextByKey) {
      if (this.cellTextActive.has(key)) continue;
      this.cellTextByKey.delete(key);
      label.visible = false;
      this.cellTextFree.push(label);
    }
    for (let index = this.cellRuleCursor; index < this.cellRulePool.length; index += 1) {
      this.cellRulePool[index].visible = false;
    }
    this.cellRuleCursor = 0;
  }

  private drawCellValue(
    field: Field,
    value: CellValue | undefined,
    x: number,
    y: number,
    width: number,
    rowId: string,
  ): void {
    const textKey = `${rowId}:${field.id}`;
    if (field.type === "checkbox") {
      const checked = value === true;
      this.takeCellRule()
        .roundRect(x, y + 1, 16, 16, 4)
        .fill({ color: checked ? 0x2b6b5e : 0xfdfefb })
        .stroke({ color: checked ? 0x2b6b5e : 0xa5ac9f, width: 1 });
      if (checked) {
        this.takeCellRule()
          .moveTo(x + 4, y + 9)
          .lineTo(x + 7, y + 12)
          .lineTo(x + 13, y + 5)
          .stroke({ color: 0xfdfefb, width: 2 });
      }
      return;
    }
    if (field.type === "person") {
      const people = Array.isArray(value)
        ? (value as PersonValue[])
        : value && typeof value === "object"
          ? [value as PersonValue]
          : [];
      if (people.length === 0) {
        const placeholder = this.takeCellText(textKey, { fontFamily: CELL_FONT, fontSize: 13, fill: 0xa5ac9f });
        placeholder.text = "—";
        placeholder.x = x;
        placeholder.y = y;
        return;
      }
      const first = people[0];
      const chipWidth = Math.min(width, 20 + this.measure(`@${first.name}`, {
        fontFamily: "sans",
        fontSize: 12,
        fontWeight: 500,
        italic: false,
        lineHeight: 1.2,
        letterSpacing: 0,
        textColor: "#000000",
        codeFill: "#eff2e8",
        linkColor: "#2b6b5e",
        align: "left",
        maxWidth: width,
      }));
      this.takeCellRule()
        .roundRect(x, y + 2, Math.max(24, chipWidth), 20, 10)
        .fill({ color: 0xeff2e8 });
      const label = this.takeCellText(`${textKey}:person`, {
        fontFamily: CELL_FONT,
        fontSize: 12,
        fontWeight: 500,
        fill: 0x2b6b5e,
      });
      label.text = this.truncate(
        people.length > 1 ? `@${first.name} +${people.length - 1}` : `@${first.name}`,
        `${CELL_FONT}|500|12`,
        width - 12,
      );
      label.x = x + 8;
      label.y = y + 5;
      return;
    }
    if (field.type === "link") {
      const link = value && typeof value === "object" ? (value as LinkValue) : null;
      const label = this.takeCellText(textKey, {
        fontFamily: CELL_FONT,
        fontSize: 13,
        fill: link ? 0x2b6b5e : 0xa5ac9f,
      });
      label.text = this.truncate(link ? (link.text || link.url) : "—", `${CELL_FONT}|400|13`, width);
      label.x = x;
      label.y = y;
      if (link) {
        this.takeCellRule()
          .moveTo(x, y + 17)
          .lineTo(x + Math.min(width, Math.max(18, this.measure(label.text, {
            fontFamily: "sans",
            fontSize: 13,
            fontWeight: 400,
            italic: false,
            lineHeight: 1.2,
            letterSpacing: 0,
            textColor: "#000000",
            codeFill: "#eff2e8",
            linkColor: "#2b6b5e",
            align: "left",
            maxWidth: width,
          }))), y + 17)
          .stroke({ color: 0x2b6b5e, width: 0.7, alpha: 0.5 });
      }
      return;
    }
    if (field.type === "formula") {
      const isError = typeof value === "string" && value.startsWith("#");
      const cell = this.takeCellText(textKey, {
        fontFamily: MONO_FONT,
        fontSize: 12,
        fill: isError ? 0xb4544b : value === null || value === "" ? 0xa5ac9f : 0x2b390a,
      });
      cell.text = this.truncate(value === null ? "—" : String(value), `${MONO_FONT}|400|12`, width);
      cell.x = x;
      cell.y = y + 1;
      return;
    }
    if (field.type === "singleSelect") {
      const option = field.config.options.find((item) => item.id === value);
      if (option) {
        this.takeCellRule()
          .roundRect(x, y + 2, 7, 7, 3.5)
          .fill({ color: parseInt(option.color.slice(1), 16) });
        const label = this.takeCellText(textKey, { fontFamily: CELL_FONT, fontSize: 13, fill: 0x2b390a });
        label.text = this.truncate(option.label, `${CELL_FONT}|400|13`, width - 12);
        label.x = x + 13;
        label.y = y;
        return;
      }
      const placeholder = this.takeCellText(textKey, { fontFamily: CELL_FONT, fontSize: 13, fill: 0xa5ac9f });
      placeholder.text = "—";
      placeholder.x = x;
      placeholder.y = y;
      return;
    }
    const textValue =
      field.type === "number" && typeof value === "number"
        ? value.toFixed(field.config.precision)
        : formatCellText(field, value ?? null);
    const cell = this.takeCellText(textKey, {
      fontFamily: field.type === "number" ? MONO_FONT : CELL_FONT,
      fontSize: 13,
      fill: textValue ? 0x2b390a : 0xa5ac9f,
    });
    cell.text = this.truncate(textValue, `${CELL_FONT}|400|13`, width);
    cell.x = x;
    cell.y = y;
  }

  private renderGallery(view: Extract<View, { type: "gallery" }>): void {
    if (!this.snapshot) return;
    const allFields = this.snapshot.props.fields;
    const rows = this.projectionRows();
    const columns = this.layout.panelWidth > 900 ? 3 : 2;
    const gap = 14;
    const cardWidth = (this.layout.panelWidth - 48 - gap * (columns - 1)) / columns;
    const top = this.layout.panelY + 94;
    const cardHeight = 272;
    const viewportHeight = Math.max(0, this.layout.panelHeight - 94 - 24);
    const visible = galleryWindow(
      rows.length,
      columns,
      this.galleryScrollY,
      viewportHeight,
      cardHeight,
      gap,
    );
    this.galleryMaxScroll = visible.maxScroll;
    this.galleryScrollY = visible.scrollY;
    const rowStride = cardHeight + gap;
    const startIndex = visible.firstIndex;
    const endIndex = visible.endIndex;
    this.galleryLayer.visible = true;
    this.galleryMask
      .clear()
      .rect(
        this.layout.panelX + 20,
        top,
        this.layout.panelWidth - 40,
        viewportHeight,
      )
      .fill({ color: 0xffffff });
    const fallbackCovers = [0xc9d5c5, 0x729d92, 0xe3c9d0, 0xad9d80, 0xc27c93];
    const visibleFields = view.config.visibleFieldIds
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    const titleField = visibleFields[0] ?? allFields[0];
    const statusField = visibleFields.find((field) => field.type === "singleSelect");
    for (let index = startIndex; index < endIndex; index += 1) {
      const projected = rows[index];
      if (!projected) break;
      const column = index % columns;
      const rowIndex = Math.floor(index / columns);
      const x = this.layout.panelX + 24 + column * (cardWidth + gap);
      const y = top + rowIndex * rowStride - this.galleryScrollY;
      const selected = this.selectedRowId === projected.row.id;
      this.galleryLayer.addChild(
        new Graphics()
          .roundRect(x, y, cardWidth, cardHeight, 10)
          .fill({ color: 0xfdfefb })
          .stroke({ color: selected ? 0x2b6b5e : 0xe1e6df, width: selected ? 2 : 1 }),
      );
      const cover = this.coverFor(view, projected.row);
      const coverHeight = 120;
      this.galleryLayer.addChild(
        new Graphics()
          .roundRect(x + 10, y + 10, cardWidth - 20, coverHeight, 8)
          .fill({ color: cover?.color ?? fallbackCovers[index % fallbackCovers.length] }),
      );
      if (cover?.url) {
        const texture = this.textures.get(cover.url);
        if (texture) {
          const sprite = new Sprite(texture);
          const coverWidth = cardWidth - 20;
          const scale = Math.min(coverWidth / texture.width, coverHeight / texture.height);
          sprite.width = texture.width * scale;
          sprite.height = texture.height * scale;
          sprite.x = x + 10 + (coverWidth - sprite.width) / 2;
          sprite.y = y + 10 + (coverHeight - sprite.height) / 2;
          this.galleryLayer.addChild(sprite);
        } else {
          void this.loadCover(cover.url);
        }
      }
      const title = createText({
        text: this.truncate(
          titleField ? this.displayText(projected.row, titleField) : "Untitled",
          `${CELL_FONT}|500|16`,
          cardWidth - 32,
        ) || "Untitled",
        style: { fontFamily: CELL_FONT, fontSize: 16, fontWeight: 500, fill: 0x0a1d08 },
      });
      title.x = x + 16;
      title.y = y + 144;
      this.galleryLayer.addChild(title);

      const statusValue = statusField ? projected.row.cells[statusField.id] ?? null : null;
      const statusOption =
        statusField && statusField.type === "singleSelect"
          ? statusField.config.options.find((option) => option.id === statusValue)
          : undefined;
      if (statusOption) {
        const color = parseInt(statusOption.color.slice(1), 16);
        const label = createText({
          text: this.truncate(
            statusOption.label,
            `${CELL_FONT}|400|10`,
            cardWidth - 56,
          ),
          style: { fontFamily: CELL_FONT, fontSize: 10, fill: 0x2b390a },
        });
        const chipWidth = Math.min(cardWidth - 32, Math.max(58, label.width + 24));
        this.galleryLayer.addChild(
          new Graphics()
            .roundRect(x + 16, y + 174, chipWidth, 20, 999)
            .fill({ color, alpha: 0.18 })
            .stroke({ color, width: 1, alpha: 0.55 }),
        );
        label.x = x + 28;
        label.y = y + 179;
        this.galleryLayer.addChild(label);
      }

      const rest = visibleFields
        .filter((field) => field.id !== titleField?.id && field.id !== statusField?.id)
        .slice(0, 2)
        .map((field) => this.displayText(projected.row, field))
        .filter(Boolean)
        .join("  ·  ");
      if (rest) {
        const meta = createText({
          text: this.truncate(
            rest,
            `${MONO_FONT}|400|9`,
            Math.max(0, cardWidth - 36 - rest.length * 0.2),
          ),
          style: { fontFamily: MONO_FONT, fontSize: 9, fill: 0x6b7860, letterSpacing: 0.2 },
        });
        meta.x = x + 16;
        meta.y = y + 210;
        this.galleryLayer.addChild(meta);
      }
      if (y >= top && y + cardHeight <= top + viewportHeight) {
        this.pushRenderedCell(projected.row.id, "", x, y, cardWidth, cardHeight);
      }
    }
    this.drawScrollbar(viewportHeight, visible.contentHeight, top, this.galleryScrollY);
    if (rows.length === 0) this.drawEmpty("No cards yet", this.layout.panelX + 24, top);
  }

  private coverFor(view: Extract<View, { type: "gallery" }>, row: Row): { color: number; url?: string } | null {
    if (!view.config.coverFieldId) return null;
    const field = this.fieldsById.get(view.config.coverFieldId);
    if (!field || field.type !== "attachment") return null;
    const value = row.cells[field.id];
    if (!Array.isArray(value) || value.length === 0) return null;
    const attachment = value[0] as { url?: string };
    if (!attachment.url) return null;
    return { color: 0xeff2e8, url: attachment.url };
  }

  private async loadCover(url: string): Promise<void> {
    if (!url || this.textures.has(url) || this.pendingCovers.has(url)) return;
    this.pendingCovers.add(url);
    try {
      const texture = await Assets.load<Texture>(url);
      this.textures.set(url, texture);
      if (!this.destroyed) this.render();
    } catch {
      // Failed/CORS-blocked covers keep the neutral placeholder.
    } finally {
      this.pendingCovers.delete(url);
    }
  }

  private renderForm(view: Extract<View, { type: "form" }>): void {
    if (!this.snapshot) return;
    this.lastProjectionCount = this.snapshot.props.rows.length;
    const fields = view.config.formFieldIds
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    const viewportTop = this.layout.panelY + 108;
    const fullWidth = Math.max(320, this.layout.panelWidth - 60);
    const x = this.layout.panelX + 30;
    const fieldHeight = 84;
    const gap = 16;
    const halfWidth = (fullWidth - gap) / 2;
    const positions: { field: Field; x: number; y: number; width: number }[] = [];
    if (fields.length >= 5) {
      if (fields[0]) positions.push({ field: fields[0], x, y: 0, width: fullWidth });
      let row = 1;
      let index = 1;
      while (index < fields.length) {
        const remaining = fields.length - index;
        const fieldY = row * fieldHeight;
        if (remaining === 1) {
          positions.push({ field: fields[index], x, y: fieldY, width: fullWidth });
          index += 1;
        } else {
          positions.push({ field: fields[index], x, y: fieldY, width: halfWidth });
          positions.push({ field: fields[index + 1], x: x + halfWidth + gap, y: fieldY, width: halfWidth });
          index += 2;
        }
        row += 1;
      }
    } else {
      fields.forEach((field, index) => {
        positions.push({ field, x, y: index * fieldHeight, width: fullWidth });
      });
    }
    const lastFieldY = positions.reduce((max, position) => Math.max(max, position.y), 0);
    const buttonYLocal = lastFieldY + fieldHeight + 4;
    const contentHeight = buttonYLocal + 40;
    const visibleHeight = Math.max(0, this.layout.panelHeight - 128);
    this.formMaxScroll = Math.max(0, contentHeight - visibleHeight);
    this.formScroll = Math.min(this.formScroll, this.formMaxScroll);
    const offsetY = viewportTop - this.formScroll;
    const maskBottom = this.layout.panelY + this.layout.panelHeight - 16;
    this.formMask
      .clear()
      .rect(
        this.layout.panelX + 10,
        this.layout.panelY + 108,
        this.layout.panelWidth - 20,
        this.layout.panelHeight - 124,
      )
      .fill({ color: 0xffffff });
    this.formLayer.visible = true;
    for (const position of positions) {
      const { field, width } = position;
      const y = offsetY + position.y;
      const required = view.config.requiredFieldIds.includes(field.id);
      const active = this.activeFormField === field.id;
      const label = createText({
        text: this.truncate(
          `${field.name.toUpperCase()}${required ? "  *" : ""}`,
          `${MONO_FONT}|400|9`,
          Math.max(0, width - 10 - field.name.length * 0.8),
        ),
        style: {
          fontFamily: MONO_FONT,
          fontSize: 9,
          fill: 0x6b7860,
          letterSpacing: 0.8,
        },
      });
      label.x = position.x;
      label.y = y;
      this.formLayer.addChild(label);
      const box = new Graphics()
        .roundRect(position.x, y + 20, width, 52, 4)
        .fill({ color: 0xf8f9f5 })
        .stroke({ color: active ? 0x2b6b5e : 0xe1e6df, width: active ? 1.5 : 1 });
      this.formLayer.addChild(box);
      const value = this.formCells[field.id];
      const rendered = value === null || value === undefined ? "" : formatCellText(field, value);
      const placeholder =
        field.type === "singleSelect" || field.type === "multiSelect"
          ? "Select an option..."
          : field.type === "date"
            ? "Pick a date..."
            : field.type === "person"
              ? "Choose a person..."
              : field.type === "url" || field.type === "link"
                ? "Paste a link..."
                : field.type === "attachment"
                  ? "Add a file link..."
                  : field.type === "checkbox"
                    ? "Unchecked"
                    : field.type === "formula"
                      ? "Calculated after saving"
                      : "Type a value...";
      const valueText = createText({
        text: this.truncate(rendered || placeholder, `${CELL_FONT}|400|13`, width - 28),
        style: {
          fontFamily: CELL_FONT,
          fontSize: 13,
          fill: rendered ? 0x0a1d08 : 0xa5ac9f,
        },
      });
      if (field.type === "checkbox") {
        const checked = value === true;
        const check = new Graphics()
          .roundRect(position.x + 14, y + 38, 16, 16, 3)
          .fill({ color: checked ? 0x0a1d08 : 0xfdfefb })
          .stroke({ color: checked ? 0x0a1d08 : 0xa5ac9f, width: 1 });
        if (checked) {
          check
            .moveTo(position.x + 17.5, y + 46)
            .lineTo(position.x + 21, y + 49.5)
            .lineTo(position.x + 27, y + 42)
            .stroke({ color: 0xf8f9f5, width: 1.6 });
        }
        this.formLayer.addChild(check);
        valueText.text = checked ? "Checked" : "Unchecked";
        valueText.x = position.x + 38;
        valueText.style.fill = checked ? 0x0a1d08 : 0xa5ac9f;
      } else {
        valueText.x = position.x + 14;
      }
      valueText.y = y + 38;
      this.formLayer.addChild(valueText);
      const fieldTop = y + 20;
      if (fieldTop >= viewportTop && fieldTop + 52 <= maskBottom) {
        this.pushRenderedCell("", field.id, position.x, fieldTop, width, 52);
      }
    }
    const buttonY = offsetY + buttonYLocal;
    this.formSubmitRect =
      buttonY >= viewportTop && buttonY + 40 <= maskBottom
        ? { x, y: buttonY, width: 160, height: 40 }
        : null;
    this.formLayer.addChild(
      new Graphics().roundRect(x, buttonY, 160, 40, 999).fill({ color: 0x0a1d08 }),
    );
    const submit = createText({
      text: "Add record",
      style: { fontFamily: CELL_FONT, fontSize: 12, fontWeight: 500, fill: 0xf8f9f5 },
    });
    submit.x = x + 32;
    submit.y = buttonY + 13;
    this.formLayer.addChild(submit);
    if (this.formError) {
      const error = createText({
        text: this.truncate(
          this.formError,
          `${MONO_FONT}|400|10`,
          this.layout.panelX + this.layout.panelWidth - (x + 176) - 24,
        ),
        style: { fontFamily: MONO_FONT, fontSize: 10, fill: 0x991e4b },
      });
      error.x = x + 176;
      error.y = buttonY + 15;
      this.formLayer.addChild(error);
    }
    if (this.formMaxScroll > 0) {
      const trackX = this.layout.panelX + this.layout.panelWidth - 14;
      const trackY = this.layout.panelY + 108;
      const trackHeight = this.layout.panelHeight - 124;
      this.formLayer.addChild(
        new Graphics().roundRect(trackX, trackY, 4, trackHeight, 2).fill({ color: 0xe1e6df }),
      );
      const thumbHeight = Math.max(28, (visibleHeight / contentHeight) * trackHeight);
      const thumbY =
        trackY + (this.formScroll / Math.max(1, this.formMaxScroll)) * (trackHeight - thumbHeight);
      this.formLayer.addChild(
        new Graphics().roundRect(trackX, thumbY, 4, thumbHeight, 2).fill({ color: 0xa5ac9f }),
      );
    }
  }

  private renderKanban(view: Extract<View, { type: "kanban" }>): void {
    if (!this.snapshot) return;
    const projection = this.projectionRows();
    const groups = buildKanbanGroups(this.snapshot.props, view, {
      databaseId: this.snapshot.props.id,
      viewId: view.id,
      viewType: "kanban",
      rows: projection,
    });
    if (groups.length === 0) {
      this.drawEmpty("Choose a single-select field to group by", this.layout.panelX + 24, this.layout.panelY + 90);
      return;
    }
    const nonEmptyGroups = groups.filter((group) => group.rows.length > 0);
    const candidates = nonEmptyGroups.length > 0 ? nonEmptyGroups : groups;
    const gap = 14;
    const minimumColumnWidth = 210;
    const maximumColumnWidth = 340;
    const maxColumns = Math.max(
      1,
      Math.floor((this.layout.panelWidth - 48 + gap) / (minimumColumnWidth + gap)),
    );
    const visibleGroups = candidates.slice(0, maxColumns);
    const fields = this.snapshot.props.fields;
    const titleField = fields.find((field) => field.type === "text");
    const dateField = fields.find((field) => field.type === "date");
    const ownerField = fields.find(
      (field) => field.type === "text" && field.id !== titleField?.id,
    );
    const noteField = fields.find(
      (field) =>
        field.type === "text" &&
        field.id !== titleField?.id &&
        field.id !== ownerField?.id,
    );
    const columnWidth = Math.min(
      maximumColumnWidth,
      Math.max(
        minimumColumnWidth,
        (this.layout.panelWidth - 48 - gap * (visibleGroups.length - 1)) / visibleGroups.length,
      ),
    );
    const top = this.layout.panelY + 74;
    const height = this.layout.panelHeight - 90;
    this.boardCardLayer.visible = true;
    this.boardMask.clear();
    visibleGroups.forEach((group, index) => {
      const x = this.layout.panelX + 24 + index * (columnWidth + gap);
      this.content.addChild(
        new Graphics()
          .roundRect(x, top, columnWidth, height, 10)
          .fill({ color: 0xf8f9f5 })
          .stroke({ color: 0xe1e6df, width: 1 }),
      );
      const dot = group.color ? parseInt(group.color.slice(1), 16) : 0xa5ac9f;
      this.content.addChild(new Graphics().circle(x + 14, top + 16, 4).fill({ color: dot }));
      const count = createText({
        text: String(group.rows.length),
        style: { fontFamily: MONO_FONT, fontSize: 10, fill: 0xa5ac9f },
      });
      count.x = x + columnWidth - 16 - count.width;
      count.y = top + 12;
      const heading = createText({
        text: this.truncate(
          group.label,
          `${CELL_FONT}|600|13`,
          columnWidth - 48 - count.width - 12,
        ),
        style: { fontFamily: CELL_FONT, fontSize: 13, fontWeight: 600, fill: 0x0a1d08 },
      });
      heading.x = x + 24;
      heading.y = top + 9;
      this.content.addChild(heading, count);
      const cardHeight = 112;
      const cardGap = 10;
      const cardTop = top + 38;
      const cardViewportHeight = height - 38;
      const contentHeight =
        group.rows.length * cardHeight + Math.max(0, group.rows.length - 1) * cardGap;
      const maxScroll = Math.max(0, contentHeight - cardViewportHeight);
      const scrollKey = `${view.id}\u0000${group.key}`;
      const scroll = Math.min(maxScroll, this.boardScrollByGroup.get(scrollKey) ?? 0);
      this.boardScrollByGroup.set(scrollKey, scroll);
      this.boardColumnHitAreas.push({
        key: scrollKey,
        x,
        y: cardTop,
        width: columnWidth,
        height: cardViewportHeight,
        maxScroll,
      });
      this.boardMask
        .rect(x + 9, cardTop, columnWidth - 18, cardViewportHeight)
        .fill({ color: 0xffffff });
      let cardY = cardTop - scroll;
      for (const projected of group.rows) {
        const fullyVisible = cardY >= cardTop && cardY + cardHeight <= top + height;
        const intersects = cardY + cardHeight > cardTop && cardY < top + height;
        if (intersects) {
          const card = new Graphics()
            .roundRect(x + 10, cardY, columnWidth - 20, cardHeight, 8)
            .fill({ color: 0xfdfefb })
            .stroke({ color: this.selectedRowId === projected.row.id ? 0x2b6b5e : 0xe1e6df, width: 1 });
          this.boardCardLayer.addChild(card);
          const titleValue = titleField ? this.displayText(projected.row, titleField) : "Row";
          const text = createText({
            text: this.truncate(titleValue || "Untitled", `${CELL_FONT}|500|15`, columnWidth - 40),
            style: { fontFamily: CELL_FONT, fontSize: 15, fontWeight: 500, fill: 0x0a1d08 },
          });
          text.x = x + 20;
          text.y = cardY + 14;
          this.boardCardLayer.addChild(text);
          const dateValue = dateField ? this.displayText(projected.row, dateField) : "";
          const owner = ownerField ? this.displayText(projected.row, ownerField) : "";
          if (dateValue || owner) {
            const subLabel = [owner, dateValue].filter(Boolean).join(" · ");
            const sub = createText({
              text: this.truncate(
                subLabel,
                `${MONO_FONT}|400|9`,
                Math.max(0, columnWidth - 44 - subLabel.length * 0.2),
              ),
              style: { fontFamily: MONO_FONT, fontSize: 9, fill: 0x6b7860, letterSpacing: 0.2 },
            });
            sub.x = x + 20;
            sub.y = cardY + 84;
            this.boardCardLayer.addChild(sub);
          }
          const note = noteField ? this.displayText(projected.row, noteField) : "";
          if (note) {
            const noteText = createText({
              text: this.truncate(note, `${CELL_FONT}|400|12`, columnWidth - 40),
              style: { fontFamily: CELL_FONT, fontSize: 12, fill: 0x6b7860 },
            });
            noteText.x = x + 20;
            noteText.y = cardY + 44;
            this.boardCardLayer.addChild(noteText);
          }
          if (fullyVisible) {
            this.pushRenderedCell(
              projected.row.id,
              IMPORTANT,
              x + 10,
              cardY,
              columnWidth - 20,
              cardHeight,
            );
          }
        }
        cardY += cardHeight + cardGap;
      }
      if (maxScroll > 0) {
        const trackX = x + columnWidth - 8;
        const trackY = cardTop + 2;
        const trackHeight = cardViewportHeight - 8;
        this.content.addChild(
          new Graphics().roundRect(trackX, trackY, 3, trackHeight, 1.5).fill({ color: 0xe1e6df }),
        );
        const thumbHeight = Math.max(24, (cardViewportHeight / contentHeight) * trackHeight);
        const thumbY = trackY + (scroll / maxScroll) * (trackHeight - thumbHeight);
        this.content.addChild(
          new Graphics().roundRect(trackX, thumbY, 3, thumbHeight, 1.5).fill({ color: 0xa5ac9f }),
        );
      }
    });
    const hidden = candidates.length - visibleGroups.length;
    if (hidden > 0) {
      const more = createText({
        text: `+${hidden} more columns`,
        style: { fontFamily: MONO_FONT, fontSize: 10, fill: 0x6b7860, letterSpacing: 0.4 },
      });
      more.x = this.layout.panelX + 24;
      more.y = this.layout.panelY + this.layout.panelHeight - 24;
      this.content.addChild(more);
    }
  }

  private clearGanttRows(): void {
    for (const view of this.ganttRows.values()) {
      view.root.removeFromParent();
      view.root.destroy({ children: true });
    }
    this.ganttRows.clear();
    this.ganttActiveIds.clear();
  }

  private createGanttRow(rowHeight: number): GanttRowView {
    const root = new Container();
    const rule = new Graphics()
      .rect(this.layout.panelX + 24, rowHeight - 1, this.layout.panelWidth - 48, 1)
      .fill({ color: 0xe1e6df });
    const title = createText({
      text: "",
      style: { fontFamily: CELL_FONT, fontSize: 13, fontWeight: 500, fill: 0x0a1d08 },
    });
    title.x = this.layout.panelX + 24;
    title.y = 12;
    const meta = createText({
      text: "",
      style: { fontFamily: MONO_FONT, fontSize: 9, fill: 0x6b7860, letterSpacing: 0.2 },
    });
    meta.x = this.layout.panelX + 24;
    meta.y = 36;
    const bar = new Graphics();
    bar.visible = false;
    const progress = new Graphics();
    progress.visible = false;
    root.addChild(rule, title, meta, bar, progress);
    this.ganttBody.addChild(root);
    return { root, title, meta, bar, progress, key: "" };
  }

  private renderGantt(view: Extract<View, { type: "gantt" }>): void {
    if (!this.snapshot) return;
    const projection = this.projectionRows();
    const gantt = buildGantt(this.snapshot.props, view, {
      databaseId: this.snapshot.props.id,
      viewId: view.id,
      viewType: "gantt",
      rows: projection,
    });
    if (!gantt.range) {
      this.drawEmpty("Set start and end date fields", this.layout.panelX + 24, this.layout.panelY + 90);
      return;
    }
    const compact = this.layout.panelWidth < 620;
    const leftWidth = compact
      ? Math.min(140, Math.max(92, Math.round(this.layout.panelWidth * 0.4)))
      : 300;
    const top = this.layout.panelY + 76;
    const bodyTop = top + 30;
    const bodyHeight = Math.max(80, this.layout.panelHeight - (bodyTop - this.layout.panelY) - 18);
    const timelineX = this.layout.panelX + leftWidth;
    const timelineWidth = this.layout.panelWidth - leftWidth - 24;
    const days = Math.max(1, Math.round((new Date(`${gantt.range.end}T00:00:00`).getTime() - new Date(`${gantt.range.start}T00:00:00`).getTime()) / 86_400_000) + 1);
    const dayWidth = timelineWidth / days;
    const rowHeight = 64;
    const startDate = new Date(`${gantt.range.start}T00:00:00`);
    const staticKey = [
      this.layout.panelX,
      this.layout.panelY,
      this.layout.panelWidth,
      this.layout.panelHeight,
      gantt.range.start,
      gantt.range.end,
      dayWidth,
      bodyTop,
      bodyHeight,
    ].join("\u0000");
    if (this.ganttStaticKey !== staticKey) {
      this.ganttStaticKey = staticKey;
      this.clearGanttRows();
      this.ganttStatic.removeChildren().forEach((child) => child.destroy({ children: true }));
      const lines = new Graphics();
      const taskLabel = createText({
        text: "TASK",
        style: { fontFamily: MONO_FONT, fontSize: 9, fill: 0xa5ac9f, letterSpacing: 0.6 },
      });
      taskLabel.x = this.layout.panelX + 24;
      taskLabel.y = top + 8;
      const tickStep = Math.max(1, Math.ceil(8 / dayWidth));
      const labelStep = Math.max(tickStep, Math.ceil(days / 9));
      for (let day = 0; day < days; day += tickStep) {
        const x = timelineX + day * dayWidth;
        lines.rect(x, bodyTop, 1, bodyHeight).fill({ color: 0xeff2e8 });
        if (day % labelStep === 0) {
          const date = new Date(startDate);
          date.setDate(startDate.getDate() + day);
          const label = createText({
            text: `${date.getDate()}`,
            style: { fontFamily: MONO_FONT, fontSize: 9, fill: 0xa5ac9f },
          });
          label.x = x + 3;
          label.y = top + 12;
          this.ganttStatic.addChild(label);
        }
      }
      lines.rect(this.layout.panelX + 24, bodyTop, this.layout.panelWidth - 48, 1).fill({ color: 0xe1e6df });
      this.ganttStatic.addChild(lines, taskLabel);
    }
    this.ganttMask
      .clear()
      .rect(this.layout.panelX, bodyTop, this.layout.panelWidth, bodyHeight)
      .fill({ color: 0xffffff });
    this.ganttStatic.visible = true;
    this.ganttBody.visible = true;
    this.ganttScrollbar.visible = true;
    this.ganttScrollbar.clear();

    const titleField = this.snapshot.props.fields.find((field) => field.type === "text");
    const dateField = this.snapshot.props.fields.find((field) => field.type === "date");
    const totalRows = gantt.bars.length + gantt.unscheduled.length;
    this.ganttMaxScroll = Math.max(0, totalRows * rowHeight - bodyHeight);
    this.ganttScrollY = Math.min(this.ganttScrollY, this.ganttMaxScroll);
    this.ganttBody.y = bodyTop - this.ganttScrollY;
    const firstRow = Math.floor(this.ganttScrollY / rowHeight);
    const lastRow = Math.min(totalRows, firstRow + Math.ceil(bodyHeight / rowHeight) + 1);
    this.ganttActiveIds.clear();
    for (let index = firstRow; index < lastRow; index += 1) {
      const bar = index < gantt.bars.length ? gantt.bars[index] : null;
      const projected = bar ? null : gantt.unscheduled[index - gantt.bars.length];
      const row = bar?.row ?? projected?.row;
      if (!row) continue;
      const rowId = row.id;
      let rowView = this.ganttRows.get(rowId);
      if (!rowView) {
        rowView = this.createGanttRow(rowHeight);
        this.ganttRows.set(rowId, rowView);
      }
      this.ganttActiveIds.add(rowId);
      rowView.root.y = index * rowHeight;
      const titleText = bar
        ? this.truncate(
            titleField ? this.displayText(bar.row, titleField) : bar.row.id,
            `${CELL_FONT}|500|13`,
            leftWidth - 40,
          )
        : "Unscheduled";
     const metaValue = bar && dateField ? this.displayText(bar.row, dateField) : "";
      let barX = 0;
      let barWidth = 0;
      if (bar) {
        const offsetDays = Math.round(
          (new Date(`${bar.start}T00:00:00`).getTime() - startDate.getTime()) / 86_400_000,
        );
        barX = timelineX + offsetDays * dayWidth;
        barWidth = Math.max(8, bar.spanDays * dayWidth);
      }
      const barKey = bar ? `${bar.start}|${bar.spanDays}|${bar.progress}` : "unscheduled";
      const key = `${titleText}\u0000${metaValue}\u0000${barKey}`;
      if (rowView.key !== key) {
        rowView.key = key;
        rowView.title.text = titleText;
        rowView.title.style.fill = bar ? 0x0a1d08 : 0xa5ac9f;
        rowView.meta.text = metaValue;
        rowView.meta.visible = Boolean(metaValue);
        if (bar) {
          rowView.bar.visible = true;
          rowView.bar
            .clear()
            .roundRect(barX, 20, barWidth, 22, 6)
            .fill({ color: 0xc9d5c5 });
          rowView.progress.visible = bar.progress > 0;
          rowView.progress.clear();
          if (bar.progress > 0) {
            rowView.progress
              .roundRect(barX, 20, Math.max(6, (barWidth * bar.progress) / 100), 22, 6)
              .fill({ color: 0x4a6d47 });
          }
        } else {
          rowView.bar.visible = false;
          rowView.progress.visible = false;
        }
      }
      if (bar) {
        this.pushRenderedCell(
          bar.row.id,
          "gantt",
          barX,
          bodyTop + index * rowHeight - this.ganttScrollY + 20,
          barWidth,
          22,
        );
      }
    }
    for (const [id, rowView] of this.ganttRows) {
      if (this.ganttActiveIds.has(id)) continue;
      rowView.root.removeFromParent();
      rowView.root.destroy({ children: true });
      this.ganttRows.delete(id);
    }
    if (totalRows * rowHeight > bodyHeight) {
      const trackX = this.layout.panelX + this.layout.panelWidth - 10;
      const trackY = bodyTop + 4;
      const trackHeight = bodyHeight - 8;
      this.ganttScrollbar
        .roundRect(trackX, trackY, 4, trackHeight, 2)
        .fill({ color: 0xe1e6df });
      const thumbHeight = Math.max(28, (bodyHeight / (totalRows * rowHeight)) * trackHeight);
      const thumbY =
        trackY + (this.ganttScrollY / Math.max(1, totalRows * rowHeight - bodyHeight)) * (trackHeight - thumbHeight);
      this.ganttScrollbar
        .roundRect(trackX, thumbY, 4, thumbHeight, 2)
        .fill({ color: 0xa5ac9f });
    }
  }

  private renderSearch(view: Extract<View, { type: "search" }>): void {
    if (!this.snapshot) return;
    const query = this.quickQuery().trim();
    const projection = this.projectionRows();
    const top = this.layout.panelY + 88;
    if (query.length === 0) {
      this.drawEmpty(
        "Type in Search to query every field",
        this.layout.panelX + 24,
        top,
      );
      return;
    }
    const count = createText({
      text: `${projection.length} RESULT${projection.length === 1 ? "" : "S"} / ALL FIELDS`,
      style: { fontFamily: MONO_FONT, fontSize: 9, fill: 0x6b7860, letterSpacing: 0.8 },
    });
    count.x = this.layout.panelX + 24;
    count.y = this.layout.panelY + 62;
    this.content.addChild(count);
    const visibleRows = projection.slice(0, 12);
    const viewportHeight = Math.max(0, this.layout.panelHeight - 112);
    this.searchMaxScroll = Math.max(0, visibleRows.length * 98 - viewportHeight);
    this.searchScrollY = Math.min(this.searchScrollY, this.searchMaxScroll);
    this.searchLayer.visible = true;
    this.searchMask
      .clear()
      .rect(
        this.layout.panelX + 20,
        top,
        this.layout.panelWidth - 40,
        viewportHeight,
      )
      .fill({ color: 0xffffff });
    const fields = this.snapshot.props.fields;
    const titleField = fields.find((field) => field.type === "text") ?? fields[0];
    const statusField = fields.find((field) => field.type === "singleSelect");
    visibleRows.forEach((projected, index) => {
      const y = top + index * 98 - this.searchScrollY;
      if (y + 88 <= top || y >= top + viewportHeight) return;
      const selected = this.selectedRowId === projected.row.id;
      const cardX = this.layout.panelX + 24;
      const cardWidth = this.layout.panelWidth - 48;
      const statusValue = statusField ? projected.row.cells[statusField.id] ?? null : null;
      const statusOption =
        statusField && statusField.type === "singleSelect"
          ? statusField.config.options.find((option) => option.id === statusValue)
          : undefined;
      const chipMaxWidth = Math.max(58, Math.min(200, cardWidth - 160));
      const statusLabel = statusOption
        ? createText({
            text: this.truncate(
              statusOption.label,
              `${CELL_FONT}|400|10`,
              Math.max(32, chipMaxWidth - 24),
            ),
            style: { fontFamily: CELL_FONT, fontSize: 10, fill: 0x2b390a },
          })
        : null;
      const chipWidth = statusLabel
        ? Math.min(chipMaxWidth, Math.max(58, statusLabel.width + 24))
        : 0;
      const chipX = cardX + cardWidth - 34 - chipWidth;
      const titleMax = Math.max(
        40,
        (statusLabel ? chipX - 12 : cardX + cardWidth - 64) - (this.layout.panelX + 40),
      );
      this.searchLayer.addChild(
        new Graphics()
          .roundRect(cardX, y, cardWidth, 88, 10)
          .fill({ color: selected ? 0xeff2e8 : 0xfdfefb })
          .stroke({ color: selected ? 0x2b6b5e : 0xe1e6df, width: 1 }),
      );
      const title = createText({
        text: this.truncate(
          titleField ? this.displayText(projected.row, titleField) : "Row",
          `${CELL_FONT}|500|18`,
          titleMax,
        ),
        style: { fontFamily: CELL_FONT, fontSize: 18, fontWeight: 500, fill: 0x0a1d08 },
      });
      title.x = this.layout.panelX + 40;
      title.y = y + 14;
      this.searchLayer.addChild(title);
      const snippet = projected.matches[0];
      if (snippet) {
        this.searchLayer.addChild(
          new Graphics()
            .roundRect(this.layout.panelX + 40, y + 44, this.layout.panelWidth - 120, 34, 4)
            .fill({ color: 0xc9d5c5, alpha: 0.28 }),
        );
        const fieldLabel = createText({
          text: this.truncate(
            snippet.fieldName.toUpperCase(),
            `${MONO_FONT}|400|8`,
            Math.max(0, this.layout.panelWidth - 220 - snippet.fieldName.length * 0.6),
          ),
          style: { fontFamily: MONO_FONT, fontSize: 8, fill: 0x4a6d47, letterSpacing: 0.6 },
        });
        fieldLabel.x = this.layout.panelX + 48;
        fieldLabel.y = y + 48;
        this.searchLayer.addChild(fieldLabel);
        const detail = createText({
          text: this.truncate(
            snippet.snippet,
            `${CELL_FONT}|400|12`,
            this.layout.panelWidth - 190,
          ),
          style: { fontFamily: CELL_FONT, fontSize: 12, fill: 0x2b390a },
        });
        detail.x = this.layout.panelX + 48;
        detail.y = y + 62;
        this.searchLayer.addChild(detail);
      }
      if (statusOption && statusLabel) {
        const color = parseInt(statusOption.color.slice(1), 16);
        this.searchLayer.addChild(
          new Graphics()
            .roundRect(chipX, y + 16, chipWidth, 20, 999)
            .fill({ color, alpha: 0.18 })
            .stroke({ color, width: 1, alpha: 0.55 }),
        );
        statusLabel.x = chipX + 12;
        statusLabel.y = y + 21;
        this.searchLayer.addChild(statusLabel);
      }
      const open = createText({
        text: "↗",
        style: { fontFamily: CELL_FONT, fontSize: 14, fill: 0x2b6b5e },
      });
      open.x = this.layout.panelX + this.layout.panelWidth - 56;
      open.y = y + 18;
      this.searchLayer.addChild(open);
      if (y >= top && y + 88 <= top + viewportHeight) {
        this.pushRenderedCell(
          projected.row.id,
          "",
          cardX,
          y,
          cardWidth,
          88,
        );
      }
    });
    if (this.searchMaxScroll > 0) {
      const trackX = this.layout.panelX + this.layout.panelWidth - 12;
      const trackY = top + 4;
      const trackHeight = viewportHeight - 8;
      this.content.addChild(
        new Graphics().roundRect(trackX, trackY, 4, trackHeight, 2).fill({ color: 0xe1e6df }),
      );
      const thumbHeight = Math.max(28, (viewportHeight / (visibleRows.length * 98)) * trackHeight);
      const thumbY =
        trackY +
        (this.searchScrollY / Math.max(1, this.searchMaxScroll)) * (trackHeight - thumbHeight);
      this.content.addChild(
        new Graphics().roundRect(trackX, thumbY, 4, thumbHeight, 2).fill({ color: 0xa5ac9f }),
      );
    }
  }

  private renderCalendar(view: Extract<View, { type: "calendar" }>): void {
    if (!this.snapshot) return;
    const dateField = dateFieldOf(view, this.snapshot.props);
    if (!dateField) {
      this.drawEmpty("Choose a date field for this calendar", this.layout.panelX + 24, this.layout.panelY + 90);
      return;
    }
    const projection = this.projectionRows();
    const days = buildCalendarDays(this.snapshot.props, view, {
      databaseId: this.snapshot.props.id,
      viewId: view.id,
      viewType: "calendar",
      rows: projection,
    }, this.month);
    const top = this.layout.panelY + 76;
    const width = this.layout.panelWidth - 48;
    const cellWidth = width / 7;
    const cellHeight = (this.layout.panelHeight - 100) / 6;
    const eventSlots = Math.min(3, Math.max(0, Math.floor((cellHeight - 36) / 20)));
    const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    weekdays.forEach((label, index) => {
      const text = createText({
        text: label.toUpperCase(),
        style: { fontFamily: MONO_FONT, fontSize: 9, fill: 0xa5ac9f, letterSpacing: 0.6 },
      });
      text.x = this.layout.panelX + 24 + index * cellWidth + 8;
      text.y = this.layout.panelY + 56;
      this.content.addChild(text);
    });
    const fields = this.snapshot.props.fields;
    const titleField = fields.find((field) => field.type === "text");
    const statusField = fields.find((field) => field.type === "singleSelect");
    const statusColor = (projected: (typeof days)[number]["rows"][number]): number => {
      const statusValue = statusField ? projected.row.cells[statusField.id] ?? null : null;
      const option =
        statusField && statusField.type === "singleSelect"
          ? statusField.config.options.find((item) => item.id === statusValue)
          : undefined;
      return option ? Number.parseInt(option.color.slice(1), 16) : 0xc9d5c5;
    };
    days.forEach((day, index) => {
      const column = index % 7;
      const row = Math.floor(index / 7);
      const x = this.layout.panelX + 24 + column * cellWidth;
      const y = top + row * cellHeight;
      const outside = day.date.slice(0, 7) !== this.month;
      this.content.addChild(
        new Graphics()
          .rect(x, y, cellWidth, cellHeight)
          .fill({ color: outside ? 0xf8f9f5 : 0xfdfefb })
          .stroke({ color: 0xeff2e8, width: 1 }),
      );
      const number = createText({
        text: String(Number(day.date.slice(8))),
        style: {
          fontFamily: MONO_FONT,
          fontSize: 10,
          fill: outside ? 0xa5ac9f : 0x6b7860,
        },
      });
      number.x = x + 6;
      number.y = y + 6;
      this.content.addChild(number);
      const compactDay = cellWidth < 92;
      if (compactDay) {
        day.rows.slice(0, 4).forEach((projected, eventIndex) => {
          const dotX = x + 8 + eventIndex * 9;
          const dotY = y + 25;
          this.content.addChild(
            new Graphics().circle(dotX, dotY, 2.4).fill({ color: statusColor(projected) }),
          );
          this.pushRenderedCell(projected.row.id, dateField.id, dotX - 4, dotY - 4, 9, 12);
        });
        if (day.rows.length > 4) {
          const more = createText({
            text: `+${day.rows.length - 4}`,
            style: { fontFamily: MONO_FONT, fontSize: 8, fill: 0x2b6b5e },
          });
          if (cellHeight >= 48) {
            more.x = x + 8;
            more.y = y + 36;
            this.content.addChild(more);
          }
        }
      } else {
        day.rows.slice(0, eventSlots).forEach((projected, eventIndex) => {
          const eventY = y + 24 + eventIndex * 20;
          const label = titleField ? this.displayText(projected.row, titleField) : "Row";
          this.content.addChild(
            new Graphics()
              .roundRect(x + 5, eventY, cellWidth - 10, 17, 4)
              .fill({ color: statusColor(projected), alpha: 0.28 }),
          );
          const text = createText({
            text: this.truncate(label || "Untitled", `${CELL_FONT}|500|10`, cellWidth - 18),
            style: { fontFamily: CELL_FONT, fontSize: 10, fill: 0x2b390a },
          });
          text.x = x + 9;
          text.y = eventY + 3;
          this.content.addChild(text);
          this.pushRenderedCell(projected.row.id, dateField.id, x + 5, eventY, cellWidth - 10, 17);
        });
        if (day.rows.length > eventSlots && cellHeight >= 36) {
          const more = createText({
            text: `+${day.rows.length - eventSlots} more`,
            style: { fontFamily: CELL_FONT, fontSize: 9, fill: 0x2b6b5e },
          });
          more.x = x + 9;
          more.y = y + 24 + eventSlots * 20;
          this.content.addChild(more);
        }
      }
      this.pushRenderedCell("", `date:${day.date}`, x, y, cellWidth, cellHeight);
    });
  }

  private drawEmpty(message: string, x: number, y: number): void {
    const text = createText({
      text: message,
      style: { fontFamily: CELL_FONT, fontSize: 14, fill: 0xa5ac9f },
    });
    text.x = x;
    text.y = y;
    this.content.addChild(text);
  }

  private drawScrollbar(viewport: number, content: number, top: number, scroll: number): void {
    if (content <= viewport) return;
    const trackX = this.layout.panelX + this.layout.panelWidth - 10;
    const trackHeight = viewport - 8;
    this.content.addChild(
      new Graphics().roundRect(trackX, top + 4, 4, trackHeight, 2).fill({ color: 0xe1e6df }),
    );
    const thumbHeight = Math.max(28, (viewport / content) * trackHeight);
    const thumbY = top + 4 + (scroll / Math.max(1, content - viewport)) * (trackHeight - thumbHeight);
    this.content.addChild(
      new Graphics().roundRect(trackX, thumbY, 4, thumbHeight, 2).fill({ color: 0xa5ac9f }),
    );
  }

  private gridSelectionIndices(): {
    rows: Row[];
    fields: Field[];
    rowStart: number;
    rowEnd: number;
    fieldStart: number;
    fieldEnd: number;
  } | null {
    const range = this.gridSelectionRange();
    const view = this.activeView();
    if (!range || !view || view.type !== "grid") return null;
    const rows = this.projectionRows().map((item) => item.row);
    const fields = view.config.visibleFieldIds
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    const rowStart = rows.findIndex((row) => row.id === range.rows[0]?.id);
    const rowEnd = rows.findIndex((row) => row.id === range.rows[range.rows.length - 1]?.id);
    const fieldStart = fields.findIndex((field) => field.id === range.fields[0]?.id);
    const fieldEnd = fields.findIndex(
      (field) => field.id === range.fields[range.fields.length - 1]?.id,
    );
    if (rowStart < 0 || rowEnd < 0 || fieldStart < 0 || fieldEnd < 0) return null;
    return { rows, fields, rowStart, rowEnd, fieldStart, fieldEnd };
  }

  private cellBounds(rows: Row[], fields: Field[]): { x: number; y: number; right: number; bottom: number } | null {
    const rowIds = new Set(rows.map((row) => row.id));
    const fieldIds = new Set(fields.map((field) => field.id));
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const cell of this.renderedCells) {
      if (!rowIds.has(cell.rowId) || !fieldIds.has(cell.fieldId)) continue;
      minX = Math.min(minX, cell.x);
      minY = Math.min(minY, cell.y);
      maxX = Math.max(maxX, cell.x + cell.width);
      maxY = Math.max(maxY, cell.y + cell.height);
    }
    return Number.isFinite(minX) ? { x: minX, y: minY, right: maxX, bottom: maxY } : null;
  }

  private fillHandleBounds(): { x: number; y: number; width: number; height: number } | null {
    if (this.activeCell?.editing || this.activeView()?.type !== "grid") return null;
    return this.fillHandleRect;
  }

  private fillTargetRange(drag: FillDrag): {
    rows: Row[];
    fields: Field[];
  } {
    return {
      rows: drag.rows.slice(drag.targetRowStart, drag.targetRowEnd + 1),
      fields: drag.fields.slice(drag.targetFieldStart, drag.targetFieldEnd + 1),
    };
  }

  private cloneCellValue(value: CellValue): CellValue {
    if (value === null || typeof value !== "object") return value;
    return JSON.parse(JSON.stringify(value)) as CellValue;
  }

  private autoFillDown(): void {
    const indices = this.gridSelectionIndices();
    if (!indices || !this.snapshot) return;
    const neighborIndices = [indices.fieldStart - 1, indices.fieldEnd + 1].filter(
      (index) => index >= 0 && index < indices.fields.length,
    );
    if (neighborIndices.length === 0) return;
    let last = indices.rowEnd;
    for (let rowIndex = indices.rowEnd + 1; rowIndex < indices.rows.length; rowIndex += 1) {
      const row = indices.rows[rowIndex];
      const populated = neighborIndices.some((fieldIndex) => {
        const field = indices.fields[fieldIndex];
        if (!field) return false;
        const value = this.cellValue(row, field);
        return !(
          value === null ||
          value === undefined ||
          value === "" ||
          (Array.isArray(value) && value.length === 0)
        );
      });
      if (!populated) break;
      last = rowIndex;
    }
    if (last === indices.rowEnd) return;
    this.fillDrag = {
      rows: indices.rows,
      fields: indices.fields,
      sourceRowStart: indices.rowStart,
      sourceRowEnd: indices.rowEnd,
      sourceFieldStart: indices.fieldStart,
      sourceFieldEnd: indices.fieldEnd,
      targetRowStart: indices.rowStart,
      targetRowEnd: last,
      targetFieldStart: indices.fieldStart,
      targetFieldEnd: indices.fieldEnd,
      axis: "vertical",
    };
    this.applyFillRange();
  }

  private applyFillRange(): void {
    const drag = this.fillDrag;
    if (!drag || !this.snapshot) return;
    const updates: { rowId: string; fieldId: string; value: unknown }[] = [];
    if (drag.axis === "vertical") {
      const pattern = drag.sourceRowEnd - drag.sourceRowStart + 1;
      for (let rowIndex = drag.targetRowStart; rowIndex <= drag.targetRowEnd; rowIndex += 1) {
        if (rowIndex >= drag.sourceRowStart && rowIndex <= drag.sourceRowEnd) continue;
        const targetRow = drag.rows[rowIndex];
        if (!targetRow) continue;
        for (let fieldIndex = drag.sourceFieldStart; fieldIndex <= drag.sourceFieldEnd; fieldIndex += 1) {
          const field = drag.fields[fieldIndex];
          if (!field || field.type === "formula") continue;
          const offset = ((rowIndex - drag.sourceRowStart) % pattern + pattern) % pattern;
          const sourceRow = drag.rows[drag.sourceRowStart + offset];
          if (!sourceRow) continue;
          updates.push({
            rowId: targetRow.id,
            fieldId: field.id,
            value: this.cloneCellValue(sourceRow.cells[field.id] ?? null),
          });
        }
      }
    } else {
      const pattern = drag.sourceFieldEnd - drag.sourceFieldStart + 1;
      for (let fieldIndex = drag.targetFieldStart; fieldIndex <= drag.targetFieldEnd; fieldIndex += 1) {
        if (fieldIndex >= drag.sourceFieldStart && fieldIndex <= drag.sourceFieldEnd) continue;
        const targetField = drag.fields[fieldIndex];
        if (!targetField || targetField.type === "formula") continue;
        for (let rowIndex = drag.sourceRowStart; rowIndex <= drag.sourceRowEnd; rowIndex += 1) {
          const row = drag.rows[rowIndex];
          if (!row) continue;
          const offset = ((fieldIndex - drag.sourceFieldStart) % pattern + pattern) % pattern;
          const sourceField = drag.fields[drag.sourceFieldStart + offset];
          if (!sourceField || sourceField.type === "formula") continue;
          const sourceValue = row.cells[sourceField.id] ?? null;
          let value: CellValue = null;
          if (sourceField.type === targetField.type) {
            value = this.cloneCellValue(sourceValue);
            if (targetField.type === "person") {
              const people = Array.isArray(sourceValue)
                ? (sourceValue as PersonValue[])
                : sourceValue && typeof sourceValue === "object"
                  ? [sourceValue as PersonValue]
                  : [];
              value = targetField.config.multiple ? people : (people[0] ?? null);
            }
          } else {
            const parsed = parseTsvCell(targetField, cellToTsv(sourceField, sourceValue));
            if (parsed.error) continue;
            value = parsed.value;
          }
          updates.push({ rowId: row.id, fieldId: targetField.id, value });
        }
      }
    }
    if (updates.length > 0) {
      executeCommand(this.doc, {
        kind: "updateCells",
        databaseId: this.snapshot.props.id,
        updates,
      });
      this.notice = `Filled ${updates.length} cell${updates.length === 1 ? "" : "s"}`;
    }
    this.fillDrag = null;
    this.refresh();
  }

  private renderOverlay(): void {
    this.overlay.clear();
    if (this.hoveredCell && this.activeView()?.type === "grid") {
      const cell = this.renderedCells.find(
        (item) => item.rowId === this.hoveredCell?.rowId && item.fieldId === this.hoveredCell?.fieldId,
      );
      if (cell) {
        this.overlay
          .rect(cell.x + 1, cell.y + 1, cell.width - 2, cell.height - 2)
          .fill({ color: 0xc9d5c5, alpha: 0.16 });
      }
    }
    if (this.activeCell?.editing) {
      const cell = this.renderedCells.find(
        (item) => item.rowId === this.activeCell?.rowId && item.fieldId === this.activeCell?.fieldId,
      );
      if (cell) {
        this.overlay
          .rect(cell.x + 4, cell.y + 4, cell.width - 8, cell.height - 8)
          .stroke({ color: 0x2b6b5e, width: 1.5 });
      }
    }
    if (this.activeFormField) {
      const cell = this.renderedCells.find((item) => item.fieldId === this.activeFormField);
      if (cell) {
        this.overlay
          .rect(cell.x, cell.y, cell.width, cell.height)
          .stroke({ color: 0x2b6b5e, width: 1.5 });
      }
    }
    if (this.fillDrag) {
      const target = this.fillTargetRange(this.fillDrag);
      const bounds = this.cellBounds(target.rows, target.fields);
      if (bounds) {
        this.overlay
          .rect(bounds.x, bounds.y, bounds.right - bounds.x, bounds.bottom - bounds.y)
          .fill({ color: 0x2b6b5e, alpha: 0.08 })
          .stroke({ color: 0x2b6b5e, width: 1.2 });
      }
    } else {
      const handle = this.fillHandleBounds();
      if (handle) {
        this.overlay
          .rect(handle.x, handle.y, handle.width, handle.height)
          .fill({ color: 0xfdfefb })
          .stroke({ color: 0x2b6b5e, width: 1.4 });
      }
    }
    this.renderPeerOverlay();
  }

  private renderPeerOverlay(): void {
    const view = this.activeView();
    if (!view || view.type !== "grid" || !this.snapshot || this.peers.length === 0) {
      this.peerLayer.visible = false;
      if (this.peerLabels.size > 0) {
        for (const label of this.peerLabels.values()) {
          label.removeFromParent();
          label.destroy();
        }
        this.peerLabels.clear();
      }
      return;
    }
    const alive = new Set<string>();
    for (const peer of this.peers) {
      const target = peer.target;
      if (
        !target ||
        target.kind !== "grid" ||
        target.databaseId !== this.snapshot.props.id ||
        target.viewId !== view.id ||
        !target.rowId
      ) {
        continue;
      }
      let cell = target.fieldId
        ? this.renderedCells.find(
            (item) => item.rowId === target.rowId && item.fieldId === target.fieldId,
          )
        : undefined;
      if (!cell) cell = this.renderedCells.find((item) => item.rowId === target.rowId);
      if (!cell) continue;
      alive.add(peer.peerId);
      const color = /^#[0-9A-Fa-f]{6}$/.test(peer.color)
        ? Number.parseInt(peer.color.slice(1), 16)
        : 0x64748b;
      this.overlay
        .rect(cell.x + 1, cell.y + 1, Math.max(1, cell.width - 2), Math.max(1, cell.height - 2))
        .stroke({ color, width: 1.6 });
      let label = this.peerLabels.get(peer.peerId);
      if (!label) {
        label = createText({
          text: "",
          style: { fontFamily: CELL_FONT, fontSize: 9, fontWeight: 600, fill: 0xffffff },
        });
        this.peerLabels.set(peer.peerId, label);
        this.peerLayer.addChild(label);
      }
      const name = peer.name.slice(0, 24);
      if (label.text !== name) label.text = name;
      const labelWidth = Math.min(140, Math.max(30, label.width + 8));
      const labelX = Math.min(
        Math.max(this.layout.panelX + 4, cell.x),
        this.layout.panelX + this.layout.panelWidth - labelWidth - 4,
      );
      const bodyTop = this.layout.panelY + 58 + HEADER_HEIGHT;
      const labelY = Math.max(bodyTop + 2, cell.y - 14);
      this.overlay.roundRect(labelX, labelY, labelWidth, 14, 3).fill({ color, alpha: 0.92 });
      label.x = labelX + 4;
      label.y = labelY + 2;
    }
    for (const [peerId, label] of this.peerLabels) {
      if (alive.has(peerId)) continue;
      this.peerLabels.delete(peerId);
      label.removeFromParent();
      label.destroy();
    }
    this.peerLayer.visible = alive.size > 0;
  }

  private selectedRowCells(): Record<string, CellValue> {
    const row = this.snapshot?.props.rows.find((item) => item.id === this.selectedRowId);
    if (!row) return {};
    const cells: Record<string, CellValue> = { ...row.cells };
    for (const field of this.snapshot?.props.fields ?? []) {
      if (field.type === "formula") cells[field.id] = this.cellValue(row, field);
    }
    return cells;
  }

  private publishPresence(view: View | null): void {
    if (!view || view.type !== "grid" || !this.snapshot) return;
    const cell = this.selectedCell;
    const key = `${this.snapshot.props.id}\u0000${view.id}\u0000${cell?.rowId ?? ""}\u0000${cell?.fieldId ?? ""}`;
    if (key === this.presenceKey) return;
    this.presenceKey = key;
    this.onPresence({
      databaseId: this.snapshot.props.id,
      viewId: view.id,
      rowId: cell?.rowId,
      fieldId: cell?.fieldId,
    });
  }

  private emitState(): void {
    if (!this.snapshot) return;
    const view = this.activeView();
    this.publishPresence(view);
    const draft = view ? this.drafts.get(view.id) : undefined;
    const selection = this.gridSelectionRange();
    const selectedCellCount = selection
      ? selection.rows.length * selection.fields.length
      : this.selectedCell
        ? 1
        : 0;
    const selectedRowCount = selection
      ? selection.rows.length
      : this.selectedRowId
        ? 1
        : 0;
    const query = this.quickQuery();
    const state: DatabaseUiState = {
      databaseName: this.rootTitle(),
      tableName: this.snapshot.props.name,
      tables: this.tableSummaries,
      activeDatabaseKey: this.databaseKey,
      views: this.snapshot.props.views.map((item) => ({ id: item.id, name: item.name, type: item.type })),
      activeViewId: view?.id ?? "",
      viewType: view?.type ?? null,
      fields: this.snapshot.props.fields,
      rowCount: this.snapshot.props.rows.length,
      rowHeight: this.rowHeight,
      quickQuery: query,
      projectedRowCount: this.lastProjectionCount,
      canSaveQuery:
        view?.type === "search" && query.trim() !== view.config.searchText,
      filters: view?.config.filters ?? { op: "and", rules: [] },
      sorts: view?.config.sorts ?? [],
      groupByFieldIds:
        view?.type === "grid" ? resolveGroupFieldIds(view) : [],
      conditionalColors:
        view?.type === "grid" ? (view.config.conditionalColors ?? []) : [],
      columnColors:
        view?.type === "grid" ? (view.config.columnColors ?? {}) : {},
      frozenFieldId: view?.type === "grid" ? (view.config.frozenFieldId ?? null) : null,
      fieldGroups: view?.type === "grid" ? (view.config.fieldGroups ?? []) : [],
      visibleFieldIds: view?.config.visibleFieldIds ?? [],
      formFieldIds: view?.type === "form" ? view.config.formFieldIds : [],
      requiredFieldIds: view?.type === "form" ? view.config.requiredFieldIds : [],
      coverFieldId: view?.type === "gallery" ? view.config.coverFieldId : null,
      startFieldId: view?.type === "gantt" ? view.config.startFieldId : null,
      endFieldId: view?.type === "gantt" ? view.config.endFieldId : null,
      progressFieldId: view?.type === "gantt" ? view.config.progressFieldId : null,
      kanbanGroupByFieldId: view?.type === "kanban" ? view.config.groupByFieldId : null,
      calendarDateFieldId: view?.type === "calendar" ? view.config.dateFieldId : null,
      month: this.month,
      selectedRowId: this.selectedRowId,
      selectedRowCells: this.selectedRowCells(),
      selectedFieldId: this.selectedCell?.fieldId ?? null,
      selectedCellCount,
      selectedRowCount,
      recordOpen: this.recordOpen,
      draftDirtyCount: draft?.dirtyKeys.size ?? 0,
      draftConflictCount: draft?.conflicts.size ?? 0,
      draftConflictLabels: draft
        ? [...draft.conflicts].map((key) => draftKeyLabel(key, this.snapshot!.props.fields))
        : [],
      draftViewIds: [...this.drafts.values()]
        .filter((item) => item.dirtyKeys.size > 0 || item.conflicts.size > 0)
        .map((item) => item.viewId),
      canUndo: this.undoManager.canUndo(),
      canRedo: this.undoManager.canRedo(),
      canDeleteView: this.snapshot.props.views.length > 1,
      canDeleteField: this.snapshot.props.fields.length > 1,
      notice: this.notice,
    };
    const key = JSON.stringify({ ...state, formError: this.formError });
    if (key === this.lastStateKey) return;
    this.lastStateKey = key;
    this.onState(state);
  }

  private bindPointer(): void {
    const canvas = this.stage.app.canvas;
    const onPointerDown = (event: PointerEvent) => this.pointerDown(event);
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const view = this.activeView();
      if (view?.type === "grid") {
        const horizontal = event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY);
        if (horizontal) {
          const delta = event.deltaX !== 0 ? event.deltaX : event.deltaY;
          this.gridScrollX = Math.max(0, Math.min(this.gridMaxScrollX, this.gridScrollX + delta));
        } else {
          this.gridScrollY = Math.max(
            0,
            Math.min(this.gridMaxScroll, this.gridScrollY + event.deltaY),
          );
        }
        this.markScrolling();
        this.scheduleRender();
      } else if (view?.type === "form") {
        this.formScroll = Math.max(
          0,
          Math.min(this.formMaxScroll, this.formScroll + event.deltaY),
        );
        this.markScrolling();
        this.scheduleRender();
      } else if (view?.type === "gantt") {
        this.ganttScrollY = Math.max(
          0,
          Math.min(this.ganttMaxScroll, this.ganttScrollY + event.deltaY),
        );
        this.markScrolling();
        this.scheduleRender();
      } else if (view?.type === "gallery") {
        this.galleryScrollY = Math.max(
          0,
          Math.min(this.galleryMaxScroll, this.galleryScrollY + event.deltaY),
        );
        this.markScrolling();
        this.scheduleRender();
      } else if (view?.type === "search") {
        this.searchScrollY = Math.max(
          0,
          Math.min(this.searchMaxScroll, this.searchScrollY + event.deltaY),
        );
        this.markScrolling();
        this.scheduleRender();
      } else if (view?.type === "kanban") {
        const point = screenToLocal(canvas, event);
        const column = this.boardColumnHitAreas.find(
          (area) =>
            point.x >= area.x &&
            point.x <= area.x + area.width &&
            point.y >= area.y &&
            point.y <= area.y + area.height,
        );
        if (column) {
          const current = this.boardScrollByGroup.get(column.key) ?? 0;
          this.boardScrollByGroup.set(
            column.key,
            Math.max(0, Math.min(column.maxScroll, current + event.deltaY)),
          );
          this.markScrolling();
          this.scheduleRender();
        }
      }
    };
    const onMove = (event: PointerEvent) => {
      if (this.fillDrag) {
        const point = screenToLocal(canvas, event);
        if (event.buttons === 0) {
          this.fillDrag = null;
          this.renderOverlay();
          this.stage.render();
          return;
        }
        const cell = this.renderedCells.find(
          (item) =>
            point.x >= item.x &&
            point.x <= item.x + item.width &&
            point.y >= item.y &&
            point.y <= item.y + item.height,
        );
        if (!cell) return;
        const drag = this.fillDrag;
        const rowIndex = drag.rows.findIndex((row) => row.id === cell.rowId);
        const fieldIndex = drag.fields.findIndex((field) => field.id === cell.fieldId);
        if (rowIndex < 0 || fieldIndex < 0) return;
        const rowDistance =
          rowIndex < drag.sourceRowStart
            ? drag.sourceRowStart - rowIndex
            : rowIndex > drag.sourceRowEnd
              ? rowIndex - drag.sourceRowEnd
              : 0;
        const fieldDistance =
          fieldIndex < drag.sourceFieldStart
            ? drag.sourceFieldStart - fieldIndex
            : fieldIndex > drag.sourceFieldEnd
              ? fieldIndex - drag.sourceFieldEnd
              : 0;
        drag.axis = rowDistance >= fieldDistance ? "vertical" : "horizontal";
        if (drag.axis === "vertical") {
          drag.targetRowStart = Math.min(drag.sourceRowStart, rowIndex);
          drag.targetRowEnd = Math.max(drag.sourceRowEnd, rowIndex);
          drag.targetFieldStart = drag.sourceFieldStart;
          drag.targetFieldEnd = drag.sourceFieldEnd;
        } else {
          drag.targetRowStart = drag.sourceRowStart;
          drag.targetRowEnd = drag.sourceRowEnd;
          drag.targetFieldStart = Math.min(drag.sourceFieldStart, fieldIndex);
          drag.targetFieldEnd = Math.max(drag.sourceFieldEnd, fieldIndex);
        }
        this.renderOverlay();
        this.stage.render();
        return;
      }
      if (this.columnDrag) {
        const point = screenToLocal(canvas, event);
        const width = Math.max(80, Math.min(this.columnDrag.maxWidth, this.columnDrag.startWidth + point.x - this.columnDrag.startX));
        this.columnPreview.set(this.columnDrag.fieldId, width);
        this.scheduleRender();
        return;
      }
      if (this.dragging) {
        const point = screenToLocal(canvas, event);
        this.dragging.x = point.x;
        this.dragging.y = point.y;
        this.scheduleRender();
        return;
      }
      const active = this.activeView();
      if (active?.type !== "grid") return;
      const point = screenToLocal(canvas, event);
      const cell = this.renderedCells.find(
        (item) =>
          point.x >= item.x &&
          point.x <= item.x + item.width &&
          point.y >= item.y &&
          point.y <= item.y + item.height,
      );
      const next = cell ? { rowId: cell.rowId, fieldId: cell.fieldId } : null;
      const changed = next?.rowId !== this.hoveredCell?.rowId || next?.fieldId !== this.hoveredCell?.fieldId;
      let cursor = cell ? "cell" : "default";
      if (cell && this.collapsedFieldGroupAnchors.has(cell.fieldId)) cursor = "pointer";
      if (this.renderedGroups.some((item) => point.y >= item.y && point.y <= item.y + item.height)) {
        cursor = "pointer";
      }
      const headerY = this.layout.panelY + 58;
      const groupBandHeight = (active.config.fieldGroups ?? []).some((group) =>
        group.fieldIds.some((fieldId) => active.config.visibleFieldIds.includes(fieldId)),
      )
        ? GROUP_BAND_HEIGHT
        : 0;
      const headerTop = headerY + groupBandHeight;
      if (point.y >= headerY && point.y <= headerTop) {
        cursor = "pointer";
      } else if (point.y >= headerTop && point.y <= headerTop + HEADER_HEIGHT) {
        const visibleFields = active.config.visibleFieldIds
          .map((id) => this.fieldsById.get(id))
          .filter((field): field is Field => Boolean(field));
        const fields = this.groupedGridFields(active, visibleFields);
        const columns = this.gridColumns(active, fields);
        for (const column of columns) {
          if (this.collapsedFieldGroupAnchors.has(column.field.id)) continue;
          if (Math.abs(point.x - (column.x + column.width)) <= 5) cursor = "col-resize";
        }
        if (cursor !== "col-resize") {
          if (columns.some((column) => point.x >= column.x && point.x <= column.x + column.width)) {
            cursor = "pointer";
          }
        }
      }
      this.hoveredCell = next;
      if (
        this.renderedRecordHandles.some(
          (item) =>
            point.x >= item.x &&
            point.x <= item.x + item.width &&
            point.y >= item.y &&
            point.y <= item.y + item.height,
        )
      ) {
        cursor = "pointer";
      } else if (
        this.renderedRowHeaders.some(
          (item) =>
            point.x >= item.x &&
            point.x <= item.x + item.width &&
            point.y >= item.y &&
            point.y <= item.y + item.height,
        )
      ) {
        cursor = "context-menu";
      }
      const fillHandle = this.fillHandleBounds();
      if (
        fillHandle &&
        point.x >= fillHandle.x - 3 &&
        point.x <= fillHandle.x + fillHandle.width + 3 &&
        point.y >= fillHandle.y - 3 &&
        point.y <= fillHandle.y + fillHandle.height + 3
      ) {
        cursor = "crosshair";
      }
      canvas.style.cursor = cursor;
      if (changed) {
        this.renderOverlay();
        this.stage.render();
      }
    };
    const onCancel = () => {
      if (!this.fillDrag) return;
      this.fillDrag = null;
      this.renderOverlay();
      this.stage.render();
    };
    const onDblClick = (event: MouseEvent) => {
      const view = this.activeView();
      if (!view || view.type !== "grid") return;
      const point = screenToLocal(canvas, event);
      const handle = this.fillHandleBounds();
      if (
        handle &&
        point.x >= handle.x - 3 &&
        point.x <= handle.x + handle.width + 3 &&
        point.y >= handle.y - 3 &&
        point.y <= handle.y + handle.height + 3
      ) {
        event.preventDefault();
        this.autoFillDown();
        return;
      }
      const cell = this.renderedCells.find(
        (item) =>
          point.x >= item.x &&
          point.x <= item.x + item.width &&
          point.y >= item.y &&
          point.y <= item.y + item.height,
      );
      if (!cell) return;
      const collapsedGroup = this.collapsedFieldGroupAnchors.get(cell.fieldId);
      if (collapsedGroup) {
        event.preventDefault();
        this.toggleFieldGroupCollapse(collapsedGroup.id);
        return;
      }
      const field = this.fieldsById.get(cell.fieldId);
      if (
        !field ||
        (field.type !== "text" && field.type !== "url" && field.type !== "number")
      ) {
        return;
      }
      event.preventDefault();
      this.beginCellEdit(cell.rowId, cell.fieldId, true);
    };
    const onUp = (event: PointerEvent) => {
      if (this.fillDrag) {
        this.applyFillRange();
        return;
      }
      if (this.columnDrag) {
        const drag = this.columnDrag;
        this.columnDrag = null;
        const width = Math.max(80, Math.min(2000, drag.maxWidth, drag.startWidth + screenToLocal(canvas, event).x - drag.startX));
        const view = this.savedView();
        this.columnPreview.clear();
        if (view?.type === "grid") {
          const draft = this.drafts.get(view.id);
          if (draft) {
            setDraftFieldWidth(draft, drag.fieldId, width);
            this.projectionCache = null;
            this.refresh();
          } else {
            this.patchViewConfig({ fieldWidths: { [drag.fieldId]: width } });
          }
        }
        return;
      }
      if (!this.dragging) return;
      const drag = this.dragging;
      this.dragging = null;
      const point = screenToLocal(canvas, event);
      this.handleCardDrop(drag.rowId, drag.originalStatus, drag.startX, drag.startY, point.x, point.y);
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerleave", () => {
      if (!this.hoveredCell) return;
      this.hoveredCell = null;
      canvas.style.cursor = "default";
      this.renderOverlay();
      this.stage.render();
    });
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDblClick);
    canvas.addEventListener("pointercancel", onCancel);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("blur", onCancel);
    this.cleanups.push(() => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDblClick);
      canvas.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("blur", onCancel);
    });
  }

  private clearGridSelection(): void {
    const range = this.gridSelectionRange();
    if (!range || !this.snapshot) return;
    const fields = range.fields.filter((field) => field.type !== "formula");
    if (fields.length === 0) return;
    executeCommand(this.doc, {
      kind: "updateCells",
      databaseId: this.snapshot.props.id,
      updates: range.rows.flatMap((row) =>
        fields.map((field) => ({ rowId: row.id, fieldId: field.id, value: null })),
      ),
    });
    this.refresh();
  }

  private openFieldCellMenu(rowId: string, field: Field, x: number, y: number): boolean {
    if (!this.snapshot) return false;
    const row = this.snapshot.props.rows.find((item) => item.id === rowId);
    if (field.type === "singleSelect" || field.type === "multiSelect") {
      const raw = row?.cells[field.id];
      this.onCellMenu({
        kind: "select",
        rowId,
        fieldId: field.id,
        multi: field.type === "multiSelect",
        value:
          field.type === "multiSelect"
            ? Array.isArray(raw) ? (raw as string[]) : []
            : typeof raw === "string" ? raw : null,
        x,
        y,
      });
      this.refresh();
      return true;
    }
    if (field.type === "date") {
      const raw = row?.cells[field.id];
      this.onCellMenu({
        kind: "date",
        rowId,
        fieldId: field.id,
        value: typeof raw === "string" ? raw : null,
        x,
        y,
      });
      this.refresh();
      return true;
    }
    if (field.type === "attachment") {
      const raw = row?.cells[field.id];
      this.onCellMenu({
        kind: "attachment",
        rowId,
        fieldId: field.id,
        value: Array.isArray(raw) ? (raw as Attachment[]) : [],
        x,
        y,
      });
      this.refresh();
      return true;
    }
    if (field.type === "person") {
      const raw = row?.cells[field.id];
      const value = Array.isArray(raw)
        ? (raw as PersonValue[])
        : raw && typeof raw === "object"
          ? [raw as PersonValue]
          : [];
      this.onCellMenu({ kind: "person", rowId, fieldId: field.id, value, x, y });
      this.refresh();
      return true;
    }
    if (field.type === "link") {
      const raw = row?.cells[field.id];
      this.onCellMenu({
        kind: "link",
        rowId,
        fieldId: field.id,
        value: raw && typeof raw === "object" ? (raw as LinkValue) : null,
        x,
        y,
      });
      this.refresh();
      return true;
    }
    return false;
  }

  private pointerDown(event: PointerEvent): void {
    if (!this.snapshot) return;
    event.preventDefault();
    const point = screenToLocal(this.stage.app.canvas, event);
    const view = this.activeView();
    if (!view) return;

    if (view.type === "form") {
      const cell = this.renderedCells.find(
        (item) =>
          point.x >= item.x &&
          point.x <= item.x + item.width &&
          point.y >= item.y &&
          point.y <= item.y + item.height,
      );
      if (cell && cell.fieldId) {
        const field = this.fieldsById.get(cell.fieldId);
        if (!field) return;
        if (field.type === "text" || field.type === "url" || field.type === "number") {
          this.activeFormField = field.id;
          this.formAnchor = String(this.formCells[field.id] ?? "").length;
          this.formFocus = this.formAnchor;
          this.refresh();
          this.focusFormInput();
        } else if (field.type === "checkbox") {
          this.formCells[field.id] = this.formCells[field.id] !== true;
          this.refresh();
        } else if (field.type === "singleSelect" || field.type === "multiSelect") {
          const current = this.formCells[field.id];
          this.onCellMenu({
            kind: "form-select",
            fieldId: field.id,
            multi: field.type === "multiSelect",
            value: field.type === "multiSelect"
              ? Array.isArray(current) ? (current as string[]) : []
              : typeof current === "string" ? current : null,
            x: event.clientX,
            y: event.clientY,
          });
        } else if (field.type === "date") {
          const current = this.formCells[field.id];
          this.onCellMenu({
            kind: "form-date",
            fieldId: field.id,
            value: typeof current === "string" ? current : null,
            x: event.clientX,
            y: event.clientY,
          });
        } else if (field.type === "person") {
          const current = this.formCells[field.id];
          this.onCellMenu({
            kind: "form-person",
            fieldId: field.id,
            value: Array.isArray(current)
              ? (current as PersonValue[])
              : current && typeof current === "object"
                ? [current as PersonValue]
                : [],
            x: event.clientX,
            y: event.clientY,
          });
        } else if (field.type === "link") {
          const current = this.formCells[field.id];
          this.onCellMenu({
            kind: "form-link",
            fieldId: field.id,
            value: current && typeof current === "object" ? (current as LinkValue) : null,
            x: event.clientX,
            y: event.clientY,
          });
        } else if (field.type === "attachment") {
          const current = this.formCells[field.id];
          this.onCellMenu({
            kind: "form-attachment",
            fieldId: field.id,
            value: Array.isArray(current) ? (current as Attachment[]) : [],
            x: event.clientX,
            y: event.clientY,
          });
        } else if (field.type === "formula") {
          return;
        }
        return;
      }
      if (
        this.formSubmitRect &&
        point.x >= this.formSubmitRect.x &&
        point.x <= this.formSubmitRect.x + this.formSubmitRect.width &&
        point.y >= this.formSubmitRect.y &&
        point.y <= this.formSubmitRect.y + this.formSubmitRect.height
      ) {
        this.submitForm();
      }
      return;
    }

    if (view.type === "kanban") {
      const card = this.renderedCells.find(
        (item) =>
          item.fieldId === IMPORTANT &&
          point.x >= item.x &&
          point.x <= item.x + item.width &&
          point.y >= item.y &&
          point.y <= item.y + item.height,
      );
      if (card) {
        const row = this.snapshot.props.rows.find((item) => item.id === card.rowId);
        this.selectedRowId = card.rowId;
        this.dragging = {
          rowId: card.rowId,
          startX: point.x,
          startY: point.y,
          x: point.x,
          y: point.y,
          originalStatus: this.statusValue(row),
        };
        this.refresh();
        return;
      }
    }

    if (view.type === "calendar") {
      const cell = this.renderedCells.find(
        (item) =>
          point.x >= item.x &&
          point.x <= item.x + item.width &&
          point.y >= item.y &&
          point.y <= item.y + item.height,
      );
      if (cell) {
        if (cell.rowId) {
          this.selectedRowId = cell.rowId;
          this.refresh();
        } else if (cell.fieldId.startsWith("date:")) {
          this.addCalendarRow(cell.fieldId.slice(5));
        }
      }
      return;
    }

    if (view.type === "gallery" || view.type === "search" || view.type === "gantt") {
      const cell = this.renderedCells.find(
        (item) =>
          point.x >= item.x &&
          point.x <= item.x + item.width &&
          point.y >= item.y &&
          point.y <= item.y + item.height,
      );
      if (cell) {
        this.selectedRowId = cell.rowId;
        this.refresh();
        this.onPresence({
          databaseId: this.snapshot.props.id,
          viewId: view.id,
          rowId: cell.rowId,
        });
      }
      return;
    }

    if (view.type !== "grid") return;
    const group = this.renderedGroups.find(
      (item) =>
        point.x >= this.layout.panelX &&
        point.x <= this.layout.panelX + this.layout.panelWidth &&
        point.y >= item.y &&
        point.y <= item.y + item.height,
    );
    if (group) {
      this.toggleGridGroup(group.key);
      return;
    }
    const fieldGroupBand = this.renderedFieldGroupBands.find(
      (band) =>
        point.x >= band.x &&
        point.x <= band.x + band.width &&
        point.y >= band.y &&
        point.y <= band.y + band.height,
    );
    if (fieldGroupBand) {
      this.toggleFieldGroupCollapse(fieldGroupBand.groupId);
      return;
    }
    const headerY = this.layout.panelY + 58;
    const visibleFields = view.config.visibleFieldIds
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    const fields = this.groupedGridFields(view, visibleFields);
    const columns = this.gridColumns(view, fields);
    const visibleGroupFields = new Set(fields.map((field) => field.id));
    const groupBandHeight = (view.config.fieldGroups ?? []).some((group) =>
      group.fieldIds.some((fieldId) => visibleGroupFields.has(fieldId)),
    )
      ? GROUP_BAND_HEIGHT
      : 0;
    const headerTop = headerY + groupBandHeight;
    if (point.y >= headerTop && point.y <= headerTop + HEADER_HEIGHT) {
      for (const column of columns) {
        if (this.collapsedFieldGroupAnchors.has(column.field.id)) continue;
        if (Math.abs(point.x - (column.x + column.width)) > 5) continue;
        const available = this.layout.panelWidth - 24 - ROW_NUMBER_WIDTH;
        const others = columns
          .filter((item) => item.field.id !== column.field.id)
          .reduce((sum, item) => sum + item.width, 0);
        this.columnDrag = {
          fieldId: column.field.id,
          startX: point.x,
          startWidth: column.width,
          maxWidth: Math.max(80, available - others),
        };
        this.input.blur();
        this.stage.app.canvas.style.cursor = "col-resize";
        this.render();
        return;
      }
      const hit = columns.find(
        (column) => point.x >= column.x && point.x <= column.x + column.width,
      );
      if (hit) {
        const collapsedGroup = this.collapsedFieldGroupAnchors.get(hit.field.id);
        if (collapsedGroup) {
          this.toggleFieldGroupCollapse(collapsedGroup.id);
          return;
        }
        this.input.blur();
        this.onFieldMenu({
          fieldId: hit.field.id,
          x: event.clientX,
          y: event.clientY,
        });
        return;
      }
    }
    const recordHandle = this.renderedRecordHandles.find(
      (item) =>
        point.x >= item.x &&
        point.x <= item.x + item.width &&
        point.y >= item.y &&
        point.y <= item.y + item.height,
    );
    if (recordHandle) {
      this.openRecordPeek(recordHandle.rowId);
      return;
    }
    const rowHeader = this.renderedRowHeaders.find(
      (item) =>
        point.x >= item.x &&
        point.x <= item.x + item.width &&
        point.y >= item.y &&
        point.y <= item.y + item.height,
    );
    if (rowHeader) {
      this.selectedRowId = rowHeader.rowId;
      this.activeCell = null;
      this.input.blur();
      this.render();
      this.emitState();
      this.onRowMenu?.({
        rowId: rowHeader.rowId,
        x: event.clientX,
        y: event.clientY,
      });
      return;
    }
    const handle = this.fillHandleBounds();
    if (
      handle &&
      point.x >= handle.x - 3 &&
      point.x <= handle.x + handle.width + 3 &&
      point.y >= handle.y - 3 &&
      point.y <= handle.y + handle.height + 3
    ) {
      if (event.detail >= 2) {
        this.autoFillDown();
        return;
      }
      const indices = this.gridSelectionIndices();
      if (indices) {
        this.fillDrag = {
          rows: indices.rows,
          fields: indices.fields,
          sourceRowStart: indices.rowStart,
          sourceRowEnd: indices.rowEnd,
          sourceFieldStart: indices.fieldStart,
          sourceFieldEnd: indices.fieldEnd,
          targetRowStart: indices.rowStart,
          targetRowEnd: indices.rowEnd,
          targetFieldStart: indices.fieldStart,
          targetFieldEnd: indices.fieldEnd,
          axis: "vertical",
        };
        this.input.blur();
        this.renderOverlay();
        this.stage.render();
        return;
      }
    }
    const cell = this.renderedCells.find(
      (item) =>
        point.x >= item.x &&
        point.x <= item.x + item.width &&
        point.y >= item.y &&
        point.y <= item.y + item.height,
    );
    if (!cell) {
      const headerHeight =
        HEADER_HEIGHT + ((view.config.fieldGroups ?? []).length > 0 ? GROUP_BAND_HEIGHT : 0);
      const newRow = this.layout.panelY + 58 + headerHeight + this.gridContentHeight(view);
      const inTable = point.x >= this.layout.panelX + 24 && point.x <= this.layout.panelX + this.layout.panelWidth - 24;
      if (inTable && point.y >= newRow - 12 && point.y <= newRow + this.rowHeight + 8) {
        this.addRow();
      } else {
        this.activeCell = null;
        this.selectedCell = null;
        this.selectionAnchor = null;
        this.input.blur();
        this.refresh();
      }
      return;
    }
    const collapsedGroup = this.collapsedFieldGroupAnchors.get(cell.fieldId);
    if (collapsedGroup) {
      this.toggleFieldGroupCollapse(collapsedGroup.id);
      return;
    }
    const field = this.fieldsById.get(cell.fieldId);
    if (!field) return;
    this.selectedRowId = cell.rowId;
    if (event.shiftKey && this.selectionAnchor) {
      this.selectedCell = { rowId: cell.rowId, fieldId: cell.fieldId };
    } else {
      this.selectedCell = { rowId: cell.rowId, fieldId: cell.fieldId };
      this.selectionAnchor = { ...this.selectedCell };
    }
    this.activeFormField = null;
    this.activeCell = null;
    this.onPresence({
      databaseId: this.snapshot.props.id,
      viewId: view.id,
      rowId: cell.rowId,
      fieldId: cell.fieldId,
    });
    if (field.type === "checkbox") {
      const row = this.snapshot.props.rows.find((item) => item.id === cell.rowId);
      const value = row?.cells[field.id] === true;
      this.setCellValue(cell.rowId, cell.fieldId, !value);
      return;
    }
    if (this.openFieldCellMenu(cell.rowId, field, event.clientX, event.clientY)) return;
    if (field.type === "formula") {
      this.activeCell = null;
      this.render();
      this.emitState();
      this.focusGridInput();
      return;
    }
    const coarse =
      event.pointerType === "touch" ||
      (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches);
    if (coarse) {
      const now = performance.now();
      const previous = this.lastCellTap;
      const repeated =
        previous !== null &&
        previous.rowId === cell.rowId &&
        previous.fieldId === cell.fieldId &&
        now - previous.time < 360 &&
        Math.abs(point.x - previous.x) < 20 &&
        Math.abs(point.y - previous.y) < 20;
      this.lastCellTap = {
        rowId: cell.rowId,
        fieldId: cell.fieldId,
        time: now,
        x: point.x,
        y: point.y,
      };
      if (repeated) {
        this.lastCellTap = null;
        this.beginCellEdit(cell.rowId, cell.fieldId, true);
        return;
      }
    } else if (event.detail >= 2) {
      this.beginCellEdit(cell.rowId, cell.fieldId, true);
    } else {
      this.activeCell = null;
      this.render();
      this.emitState();
      this.focusGridInput();
    }
  }

  private handleCardDrop(rowId: string, originalStatus: string | null, startX: number, startY: number, x: number, y: number): void {
    const view = this.activeView();
    if (!view || view.type !== "kanban" || !this.snapshot) return;
    if (Math.abs(x - startX) < 4 && Math.abs(y - startY) < 4) {
      this.refresh();
      return;
    }
    const groupField = this.fieldsById.get(view.config.groupByFieldId ?? "");
    if (!groupField || groupField.type !== "singleSelect") return;
    const allGroups = buildKanbanGroups(this.snapshot.props, view, {
      databaseId: this.snapshot.props.id,
      viewId: view.id,
      viewType: "kanban",
      rows: this.projectionRows(),
    });
    const nonEmpty = allGroups.filter((group) => group.rows.length > 0);
    const groups = nonEmpty.length > 0 ? nonEmpty : allGroups;
    const gap = 14;
    const columnWidth = Math.max(210, (this.layout.panelWidth - 48 - gap * (groups.length - 1)) / groups.length);
    const top = this.layout.panelY + 74;
    const index = Math.floor((x - this.layout.panelX - 24) / (columnWidth + gap));
    const group = groups[Math.max(0, Math.min(groups.length - 1, index))];
    if (!group) return;
    const next = group.key.length > 0 ? group.key : null;
    if (next !== originalStatus) {
      this.setCellValue(rowId, groupField.id, next);
    } else {
      this.refresh();
    }
  }

  private statusValue(row: Row | undefined): string | null {
    const view = this.activeView();
    if (!view || view.type !== "kanban" || !row || !view.config.groupByFieldId) return null;
    const value = row.cells[view.config.groupByFieldId];
    return typeof value === "string" ? value : null;
  }

  private beginCellEdit(rowId: string, fieldId: string, selectAll = false, initialText?: string): void {
    const field = this.fieldsById.get(fieldId);
    if (!field || (field.type !== "text" && field.type !== "url" && field.type !== "number")) return;
    const text = this.cellText(rowId, fieldId);
    this.selectedCell = { rowId, fieldId };
    this.activeCell = {
      rowId,
      fieldId,
      anchor: selectAll && !initialText ? 0 : text.length,
      focus: text.length,
      editing: true,
    };
    this.focusCellInput();
    if (initialText !== undefined) {
      this.replaceRange(0, text.length, initialText);
      return;
    }
    this.renderOverlay();
    this.stage.render();
  }

  private focusGridInput(): void {
    if (!this.selectedCell) return;
    const cell = this.renderedCells.find(
      (item) => item.rowId === this.selectedCell?.rowId && item.fieldId === this.selectedCell?.fieldId,
    );
    if (!cell) return;
    const canvasRect = this.stage.app.canvas.getBoundingClientRect();
    this.input.focus(
      {
        x: canvasRect.left + cell.x + 10,
        y: canvasRect.top + cell.y + 10,
        height: 18,
      },
      { start: 0, end: 0 },
    );
  }

  private moveGridSelection(dx: number, dy: number, extend: boolean): void {
    if (!this.selectedCell) return;
    const view = this.activeView();
    if (!view || view.type !== "grid") return;
    const rows = this.projectionRows().map((item) => item.row);
    const fields = view.config.visibleFieldIds
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    const rowIndex = rows.findIndex((row) => row.id === this.selectedCell?.rowId);
    const fieldIndex = fields.findIndex((field) => field.id === this.selectedCell?.fieldId);
    if (rowIndex < 0 || fieldIndex < 0) return;
    const nextRow = Math.max(0, Math.min(rows.length - 1, rowIndex + dy));
    const nextField = Math.max(0, Math.min(fields.length - 1, fieldIndex + dx));
    this.selectedCell = { rowId: rows[nextRow].id, fieldId: fields[nextField].id };
    this.selectedRowId = this.selectedCell.rowId;
    if (!extend) this.selectionAnchor = { ...this.selectedCell };
    this.render();
    this.emitState();
    this.focusGridInput();
  }

  private focusCellInput(): void {
    if (!this.activeCell) return;
    const cell = this.renderedCells.find(
      (item) => item.rowId === this.activeCell?.rowId && item.fieldId === this.activeCell?.fieldId,
    );
    if (!cell) return;
    const canvasRect = this.stage.app.canvas.getBoundingClientRect();
    this.input.focus(
      {
        x: canvasRect.left + cell.x + 10,
        y: canvasRect.top + cell.y + 10,
        height: 18,
      },
      { start: this.activeCell.anchor, end: this.activeCell.focus },
    );
  }

  private focusFormInput(): void {
    if (!this.activeFormField) return;
    const cell = this.renderedCells.find((item) => item.fieldId === this.activeFormField);
    if (!cell) return;
    const canvasRect = this.stage.app.canvas.getBoundingClientRect();
    this.input.focus(
      {
        x: canvasRect.left + cell.x + 10,
        y: canvasRect.top + cell.y + 10,
        height: 18,
      },
      { start: this.formAnchor, end: this.formFocus },
    );
  }

  private displayText(row: Row, field: Field): string {
    return formatCellText(field, this.cellValue(row, field));
  }

  private cellValue(row: Row, field: Field): CellValue {
    if (!this.snapshot) return null;
    return field.type === "formula"
      ? formulaValueOf(
          this.snapshot.props,
          row,
          field.id,
          this.formulaCache,
          undefined,
          this.formulaTableMap,
        )
      : (row.cells[field.id] ?? null);
  }

  private cellText(rowId: string, fieldId: string): string {
    if (!this.snapshot) return "";
    const row = this.snapshot.props.rows.find((item) => item.id === rowId);
    const field = this.fieldsById.get(fieldId);
    if (!row || !field) return "";
    const value = this.cellValue(row, field);
    if (value === null) return "";
    if (field.type === "singleSelect") {
      return field.config.options.find((option) => option.id === value)?.label ?? "";
    }
    if (field.type === "multiSelect") {
      if (!Array.isArray(value)) return "";
      return (value as string[]).map((id) => field.config.options.find((option) => option.id === id)?.label ?? id).join(", ");
    }
    if (field.type === "attachment") return "";
    if (field.type === "person" || field.type === "link" || field.type === "formula") {
      return formatCellText(field, value);
    }
    return String(value);
  }

  private truncate(text: string, styleKey: string, maxWidth: number): string {
    if (!text) return "";
    const cacheKey = `${styleKey}\u0000${maxWidth}\u0000${text}`;
    const cached = this.truncateCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const parts = styleKey.split("|");
    const style: BlockTextStyle = {
      fontFamily: parts[0] === MONO_FONT ? "mono" : "sans",
      fontSize: Number(parts[2] ?? 13),
      fontWeight: Number(parts[1] ?? 400) as 400 | 500 | 600 | 700,
      italic: false,
      lineHeight: 1.2,
      letterSpacing: 0,
      textColor: "#000000",
      codeFill: "#eff2e8",
      linkColor: "#2b6b5e",
      align: "left",
      maxWidth,
    };
    const result =
      this.measure(text, style) <= maxWidth ? text : this.binaryTruncate(text, style, maxWidth);
    if (this.truncateCache.size >= TRUNCATE_CACHE_LIMIT) {
      const oldest = this.truncateCache.keys().next();
      if (!oldest.done) this.truncateCache.delete(oldest.value);
    }
    this.truncateCache.set(cacheKey, result);
    return result;
  }

  private binaryTruncate(text: string, style: BlockTextStyle, maxWidth: number): string {
    const segments = graphemeSegmenter
      ? [...graphemeSegmenter.segment(text)].map((item) => item.segment)
      : Array.from(text);
    let low = 0;
    let high = segments.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (this.measure(`${segments.slice(0, mid).join("")}…`, style) <= maxWidth) low = mid;
      else high = mid - 1;
    }
    return `${segments.slice(0, low).join("")}…`;
  }
}

const IMPORTANT = "__card__";

function defaultFieldName(type: Field["type"]): string {
  switch (type) {
    case "number": return "Number";
    case "checkbox": return "Checkbox";
    case "singleSelect": return "Status";
    case "multiSelect": return "Tags";
    case "date": return "Date";
    case "url": return "URL";
    case "attachment": return "Files";
    case "person": return "People";
    case "link": return "Link";
    case "formula": return "Formula";
    default: return "Text";
  }
}

function createField(type: Field["type"], name: string): Field {
  const id = newBlockId();
  switch (type) {
    case "number":
      return { id, name, type, config: { precision: 0 } };
    case "checkbox":
    case "date":
    case "url":
    case "attachment":
      return { id, name, type, config: {} };
    case "person":
      return { id, name, type, config: { multiple: false } };
    case "link":
      return { id, name, type, config: {} };
    case "formula":
      return { id, name, type, config: { expression: "" } };
    case "singleSelect":
    case "multiSelect":
      return {
        id,
        name,
        type,
        config: {
          options: [
            { id: newBlockId(), label: "Option 1", color: "#9CA3AF" },
            { id: newBlockId(), label: "Option 2", color: "#0F766E" },
          ],
        },
      };
    default:
      return { id, name, type: "text", config: {} };
  }
}
