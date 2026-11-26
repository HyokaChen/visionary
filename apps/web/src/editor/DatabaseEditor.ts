import { Assets, Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import { createText } from "./pixiText.js";
import { LoroDoc } from "loro-crdt";
import type {
  Attachment,
  CellValue,
  DatabaseBlock,
  DatabaseData,
  Field,
  FilterGroup,
  Row,
  SortSpec,
  View,
  ViewType,
} from "@visionary/core";
import {
  buildCalendarDays,
  buildGantt,
  buildKanbanGroups,
  cellText,
  dateFieldOf,
  executeCommand,
  formatDate,
  materializeSnapshot,
  newBlockId,
  projectRows,
} from "@visionary/core";
import {
  TextInputController,
  createCanvasMeasure,
  type BlockTextStyle,
  type TextInputHost,
} from "@visionary/pixi-editor";
import type { PixiStage } from "./pixi.js";
import { screenToLocal } from "./pixi.js";

export type DatabaseUiState = {
  databaseName: string;
  views: { id: string; name: string; type: View["type"] }[];
  activeViewId: string;
  viewType: View["type"] | null;
  fields: Field[];
  rowCount: number;
  searchText: string;
  filters: FilterGroup;
  sorts: SortSpec[];
  visibleFieldIds: string[];
  requiredFieldIds: string[];
  month: string;
  selectedRowId: string | null;
  selectedFieldId: string | null;
  canDeleteView: boolean;
  canDeleteField: boolean;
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
    };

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

const CELL_FONT = '"Inter", "Noto Sans SC", "PingFang SC", system-ui, sans-serif';
const MONO_FONT = '"JetBrains Mono", "SFMono-Regular", monospace';
const ROW_HEIGHT = 36;
const HEADER_HEIGHT = 40;
const ROW_NUMBER_WIDTH = 48;
const TABLE_TOP = 96;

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
        name: "Kanban",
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
  private readonly documentId: string;
  private readonly onState: (state: DatabaseUiState) => void;
  private readonly onCellMenu: (request: CellMenuRequest) => void;
  private readonly onPresence: (state: { databaseId: string; viewId: string; rowId?: string; fieldId?: string }) => void;
  private readonly input = new TextInputController();
  private readonly measure = createCanvasMeasure();
  private readonly root = new Container();
  private readonly background = new Graphics();
  private readonly content = new Container();
  private readonly overlay = new Graphics();
  private snapshot: DatabaseBlock | null = null;
  private activeViewId: string | null = null;
  private selectedCell: { rowId: string; fieldId: string } | null = null;
  private activeCell: ActiveCell | null = null;
  private selectedRowId: string | null = null;
  private gridScrollY = 0;
  private month = formatDate(new Date()).slice(0, 7);
  private unsubscribe: (() => void) | null = null;
  private cleanups: (() => void)[] = [];
  private layout: LayoutState = {
    panelX: 24,
    panelY: TABLE_TOP,
    panelWidth: 800,
    panelHeight: 500,
    contentTop: TABLE_TOP + 60,
  };
  private fieldsById = new Map<string, Field>();
  private renderedRows: { row: Row; y: number; height: number }[] = [];
  private renderedCells: {
    rowId: string;
    fieldId: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }[] = [];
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
  private destroyed = false;

  constructor(
    stage: PixiStage,
    doc: LoroDoc,
    documentId: string,
    onState: (state: DatabaseUiState) => void,
    onCellMenu: (request: CellMenuRequest) => void,
    onPresence: (state: { databaseId: string; viewId: string; rowId?: string; fieldId?: string }) => void,
  ) {
    this.stage = stage;
    this.doc = doc;
    this.documentId = documentId;
    this.onState = onState;
    this.onCellMenu = onCellMenu;
    this.onPresence = onPresence;
    this.input.attach(this);
    stage.app.stage.addChild(this.root);
    this.root.addChild(this.background, this.content, this.overlay);
    this.bindPointer();
    this.unsubscribe = doc.subscribe(() => this.refresh());
    this.refresh();
  }

  destroy(): void {
    this.destroyed = true;
    this.unsubscribe?.();
    for (const cleanup of this.cleanups) cleanup();
    this.input.destroy();
    this.stage.app.stage.removeChild(this.root);
    this.root.destroy({ children: true });
  }

  scrollToTop(): void {
    this.gridScrollY = 0;
    this.formScroll = 0;
    this.refresh();
  }

  setActiveView(viewId: string): void {
    if (!this.snapshot) return;
    if (!this.snapshot.props.views.some((view) => view.id === viewId)) return;
    this.activeViewId = viewId;
    this.activeCell = null;
    this.selectedCell = null;
    this.input.blur();
    this.gridScrollY = 0;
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
    const view = this.activeView();
    if (!view || name.trim().length === 0) return;
    this.updateActiveView({ ...view, name: name.trim() });
  }

  deleteActiveView(): void {
    const view = this.activeView();
    if (!view) return;
    executeCommand(this.doc, {
      kind: "deleteView",
      databaseId: this.snapshot?.props.id ?? "main",
      viewId: view.id,
    });
    this.activeViewId = null;
    this.refresh();
  }

  addField(field: Field): void {
    if (!this.snapshot) return;
    executeCommand(this.doc, {
      kind: "insertField",
      databaseId: this.snapshot.props.id,
      field,
    });
    this.refresh();
  }

  addFieldOfType(type: Field["type"], name: string): void {
    const field = createField(type, name || defaultFieldName(type));
    this.addField(field);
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
    this.updateActiveView({
      ...view,
      config: { ...view.config, requiredFieldIds: [...ids] },
    } as View);
  }

  toggleFieldVisibility(fieldId: string): void {
    const view = this.activeView();
    if (!view) return;
    const ids = view.config.visibleFieldIds.includes(fieldId)
      ? view.config.visibleFieldIds.filter((id) => id !== fieldId)
      : [...view.config.visibleFieldIds, fieldId];
    this.updateActiveView({
      ...view,
      config: { ...view.config, visibleFieldIds: ids },
    } as View);
  }

  setSearchText(text: string): void {
    const view = this.activeView();
    if (!view) return;
    this.updateActiveView({
      ...view,
      config: { ...view.config, searchText: text },
    } as View);
  }

  setFilters(filters: FilterGroup): void {
    const view = this.activeView();
    if (!view) return;
    this.updateActiveView({ ...view, config: { ...view.config, filters } } as View);
  }

  setSorts(sorts: SortSpec[]): void {
    const view = this.activeView();
    if (!view) return;
    this.updateActiveView({ ...view, config: { ...view.config, sorts } } as View);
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
      this.activeCell = { rowId: row.id, fieldId: firstField.id, anchor: 0, focus: 0, editing: true };
    }
    this.refresh();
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
    this.refresh();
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
      const current = this.cellText(this.activeCell.rowId, this.activeCell.fieldId);
      const next = `${current.slice(0, start)}${text}${current.slice(end)}`;
      this.scheduleCellValue(next);
      this.activeCell.anchor = start + text.length;
      this.activeCell.focus = start + text.length;
      this.refresh();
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

  copySelection(): Promise<string> {
    if (!this.activeCell) return Promise.resolve("");
    const text = this.cellText(this.activeCell.rowId, this.activeCell.fieldId);
    return Promise.resolve(
      text.slice(
        Math.min(this.activeCell.anchor, this.activeCell.focus),
        Math.max(this.activeCell.anchor, this.activeCell.focus),
      ),
    );
  }

  cutSelection(): Promise<string> {
    if (!this.activeCell) return Promise.resolve("");
    const text = this.selectionText();
    this.replaceRange(
      Math.min(this.activeCell.anchor, this.activeCell.focus),
      Math.max(this.activeCell.anchor, this.activeCell.focus),
      "",
    );
    return Promise.resolve(text);
  }

  pasteText(text: string): void {
    if (this.activeCell) {
      this.replaceRange(this.activeCell.anchor, this.activeCell.focus, text);
    } else if (this.activeFormField) {
      this.replaceRange(this.formAnchor, this.formFocus, text);
    }
  }

  private selectionText(): string {
    if (!this.activeCell) return "";
    const text = this.cellText(this.activeCell.rowId, this.activeCell.fieldId);
    return text.slice(
      Math.min(this.activeCell.anchor, this.activeCell.focus),
      Math.max(this.activeCell.anchor, this.activeCell.focus),
    );
  }

  private activeView(): View | null {
    if (!this.snapshot) return null;
    const view =
      this.snapshot.props.views.find((item) => item.id === this.activeViewId) ??
      this.snapshot.props.views[0] ??
      null;
    return view;
  }

  private updateActiveView(next: View): void {
    if (!this.snapshot) return;
    executeCommand(this.doc, {
      kind: "updateView",
      databaseId: this.snapshot.props.id,
      view: next,
    });
    this.refresh();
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

  private refresh(): void {
    if (this.destroyed) return;
    const snapshot = materializeSnapshot(this.doc, this.documentId, "database");
    const block = snapshot.blocks[0];
    if (!block || block.type !== "database") return;
    this.snapshot = block;
    this.fieldsById = new Map(block.props.fields.map((field) => [field.id, field]));
    if (!this.activeViewId || !block.props.views.some((view) => view.id === this.activeViewId)) {
      this.activeViewId = block.props.views[0]?.id ?? null;
    }
    if (this.activeCell) {
      const row = block.props.rows.find((item) => item.id === this.activeCell?.rowId);
      if (!row) this.activeCell = null;
    }
    this.computeLayout();
    this.render();
    this.emitState();
    if (this.activeCell?.editing) this.focusCellInput();
    if (this.activeFormField) this.focusFormInput();
  }

  private computeLayout(): void {
    const width = this.stage.width;
    const height = this.stage.height;
    this.layout = {
      panelX: width < 700 ? 12 : 28,
      panelY: TABLE_TOP,
      panelWidth: Math.max(320, width - (width < 700 ? 24 : 56)),
      panelHeight: Math.max(200, height - TABLE_TOP - 24),
      contentTop: TABLE_TOP + 88,
    };
  }

  private render(): void {
    this.content.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.overlay.clear();
    this.renderedRows = [];
    this.renderedCells = [];
    this.background.clear();
    this.background.rect(0, 0, this.stage.width, this.stage.height).fill({ color: 0xf4f0e8 });
    if (!this.snapshot) return;
    const view = this.activeView();
    if (!view) return;
    const selected = this.snapshot;
    this.background
      .roundRect(
        this.layout.panelX - 8,
        this.layout.panelY - 8,
        this.layout.panelWidth + 16,
        this.layout.panelHeight + 16,
        16,
      )
      .fill({ color: 0xe7e0d4, alpha: 0.45 })
      .roundRect(
        this.layout.panelX,
        this.layout.panelY,
        this.layout.panelWidth,
        this.layout.panelHeight,
        12,
      )
      .fill({ color: 0xfffdf8 })
      .stroke({ color: 0xe7e1d6, width: 1 });

    const title = createText({
      text: this.rootTitle(),
      style: { fontFamily: CELL_FONT, fontSize: 22, fontWeight: 700, fill: 0x1c1917 },
    });
    title.x = this.layout.panelX + 20;
    title.y = this.layout.panelY + 18;
    this.content.addChild(title);
    const subtitle = createText({
      text: `${selected.props.rows.length} rows · ${selected.props.fields.length} fields · ${view.name}`,
      style: { fontFamily: CELL_FONT, fontSize: 12, fill: 0x78716c },
    });
    subtitle.x = this.layout.panelX + 20 + title.width + 14;
    subtitle.y = this.layout.panelY + 26;
    this.content.addChild(subtitle);

    if (view.type === "grid") this.renderGrid(view);
    else if (view.type === "gallery") this.renderGallery(view);
    else if (view.type === "form") this.renderForm(view);
    else if (view.type === "kanban") this.renderKanban(view);
    else if (view.type === "gantt") this.renderGantt(view);
    else if (view.type === "search") this.renderSearch(view);
    else this.renderCalendar(view);
    this.renderOverlay();
    this.stage.render();
  }

  private projectionRows() {
    if (!this.snapshot) return [];
    const view = this.activeView();
    if (!view) return [];
    return projectRows(this.snapshot.props, view).rows;
  }

  private renderGrid(view: Extract<View, { type: "grid" }>): void {
    if (!this.snapshot) return;
    const fields = view.config.visibleFieldIds
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    const rows = this.projectionRows();
    const tableX = this.layout.panelX;
    const headerY = this.layout.panelY + 58;
    const width = this.layout.panelWidth;
    const fixedWidth = ROW_NUMBER_WIDTH;
    const columnWidth = Math.max(120, (width - fixedWidth - 24) / Math.max(1, fields.length));
    const bodyHeight = this.layout.panelHeight - 58 - HEADER_HEIGHT - 10;
    const maxScroll = Math.max(0, rows.length * ROW_HEIGHT - bodyHeight + ROW_HEIGHT);
    this.gridScrollY = Math.min(this.gridScrollY, maxScroll);

    const header = new Graphics()
      .rect(tableX, headerY, width - 24, HEADER_HEIGHT)
      .fill({ color: 0xf7f4ee });
    this.content.addChild(header);
    const corner = createText({
      text: "#",
      style: { fontFamily: MONO_FONT, fontSize: 11, fill: 0x9ca3af },
    });
    corner.x = tableX + 16;
    corner.y = headerY + 14;
    this.content.addChild(corner);

    fields.forEach((field, index) => {
      const x = tableX + fixedWidth + index * columnWidth;
      this.content.addChild(
        new Graphics().rect(x, headerY, 1, this.layout.panelHeight - 58).fill({ color: 0xf0ece3 }),
      );
      const label = this.truncate(field.name, `${CELL_FONT}|600|12`, columnWidth - 20);
      const text = createText({
        text: label,
        style: { fontFamily: CELL_FONT, fontSize: 12, fontWeight: 600, fill: 0x44403c },
      });
      text.x = x + 10;
      text.y = headerY + 14;
      this.content.addChild(text);
      const chip = createText({
        text: field.type.replace("Select", "").toUpperCase(),
        style: { fontFamily: MONO_FONT, fontSize: 8, fill: 0xa8a29e, letterSpacing: 0.8 },
      });
      chip.x = x + 10;
      chip.y = headerY + 28;
      this.content.addChild(chip);
    });

    const firstRow = Math.floor(this.gridScrollY / ROW_HEIGHT);
    const offsetY = this.gridScrollY - firstRow * ROW_HEIGHT;
    const visibleCount = Math.ceil(bodyHeight / ROW_HEIGHT) + 1;
    for (let index = 0; index < visibleCount; index += 1) {
      const rowIndex = firstRow + index;
      const row = rows[rowIndex];
      if (!row) break;
      const y = headerY + HEADER_HEIGHT + index * ROW_HEIGHT - offsetY;
      this.renderedRows.push({ row: row.row, y, height: ROW_HEIGHT });
      if (index % 2 === 1) {
        this.content.addChild(
          new Graphics().rect(tableX, y, width - 24, ROW_HEIGHT).fill({ color: 0xfbf9f5 }),
        );
      }
      const number = createText({
        text: String(rowIndex + 1),
        style: { fontFamily: MONO_FONT, fontSize: 11, fill: 0xa8a29e },
      });
      number.x = tableX + 16;
      number.y = y + 12;
      this.content.addChild(number);
      fields.forEach((field, fieldIndex) => {
        const x = tableX + fixedWidth + fieldIndex * columnWidth;
        const value = row.row.cells[field.id] ?? null;
        const cellRect = { rowId: row.row.id, fieldId: field.id, x, y, width: columnWidth, height: ROW_HEIGHT };
        this.renderedCells.push(cellRect);
        const isSelected =
          this.selectedCell?.rowId === row.row.id && this.selectedCell.fieldId === field.id;
        if (isSelected) {
          this.content.addChild(
            new Graphics()
              .rect(x + 1, y + 1, columnWidth - 2, ROW_HEIGHT - 2)
              .fill({ color: 0xe8f1ff })
              .stroke({ color: 0x0f766e, width: 1.5 }),
          );
        }
        this.drawCellValue(field, value, x + 10, y + 10, columnWidth - 20);
        this.content.addChild(
          new Graphics().rect(x, y + ROW_HEIGHT, columnWidth, 1).fill({ color: 0xf0ece3 }),
        );
      });
      this.content.addChild(
        new Graphics().rect(tableX, y + ROW_HEIGHT, width - 24, 1).fill({ color: 0xf0ece3 }),
      );
    }

    const newRowY = headerY + HEADER_HEIGHT + Math.min(rows.length, visibleCount) * ROW_HEIGHT - offsetY;
    const plus = createText({
      text: "+ New row",
      style: { fontFamily: CELL_FONT, fontSize: 12, fill: 0x0f766e },
    });
    plus.x = tableX + 16;
    plus.y = Math.min(newRowY + 10, this.layout.panelY + this.layout.panelHeight - 26);
    this.content.addChild(plus);
    this.drawScrollbar(bodyHeight, rows.length * ROW_HEIGHT, headerY + HEADER_HEIGHT, this.gridScrollY);
  }

  private drawCellValue(field: Field, value: CellValue | undefined, x: number, y: number, width: number): void {
    if (field.type === "checkbox") {
      const checked = value === true;
      this.content.addChild(
        new Graphics()
          .roundRect(x, y + 1, 16, 16, 4)
          .fill({ color: checked ? 0x0f766e : 0xffffff })
          .stroke({ color: checked ? 0x0f766e : 0xc7c2b8, width: 1 }),
      );
      if (checked) {
        this.content.addChild(
          new Graphics()
            .moveTo(x + 4, y + 9)
            .lineTo(x + 7, y + 12)
            .lineTo(x + 13, y + 5)
            .stroke({ color: 0xffffff, width: 2 }),
        );
      }
      return;
    }
    if (field.type === "singleSelect") {
      const option = field.config.options.find((item) => item.id === value);
      if (option) {
        this.content.addChild(
          new Graphics().roundRect(x, y + 2, 7, 7, 3.5).fill({ color: parseInt(option.color.slice(1), 16) }),
        );
        const text = createText({
          text: this.truncate(option.label, `${CELL_FONT}|400|13`, width - 12),
          style: { fontFamily: CELL_FONT, fontSize: 13, fill: 0x374151 },
        });
        text.x = x + 13;
        text.y = y;
        this.content.addChild(text);
        return;
      }
      const placeholder = createText({
        text: "—",
        style: { fontFamily: CELL_FONT, fontSize: 13, fill: 0xc7c2b8 },
      });
      placeholder.x = x;
      placeholder.y = y;
      this.content.addChild(placeholder);
      return;
    }
    const textValue = cellText(field, value ?? null);
    const text = createText({
      text: this.truncate(textValue, `${CELL_FONT}|400|13`, width),
      style: {
        fontFamily: field.type === "number" ? MONO_FONT : CELL_FONT,
        fontSize: 13,
        fill: textValue ? 0x44403c : 0xc7c2b8,
      },
    });
    text.x = x;
    text.y = y;
    this.content.addChild(text);
  }

  private renderGallery(view: Extract<View, { type: "gallery" }>): void {
    if (!this.snapshot) return;
    const rows = this.projectionRows();
    const columns = this.layout.panelWidth > 900 ? 4 : 3;
    const gap = 16;
    const cardWidth = (this.layout.panelWidth - 48 - gap * (columns - 1)) / columns;
    const cardHeight = 210;
    const top = this.layout.panelY + 72;
    const visibleRows = Math.ceil((this.layout.panelHeight - 90) / (cardHeight + gap)) * columns;
    rows.slice(0, visibleRows).forEach((projected, index) => {
      const column = index % columns;
      const rowIndex = Math.floor(index / columns);
      const x = this.layout.panelX + 24 + column * (cardWidth + gap);
      const y = top + rowIndex * (cardHeight + gap);
      const selected = this.selectedRowId === projected.row.id;
      this.content.addChild(
        new Graphics()
          .roundRect(x, y, cardWidth, cardHeight, 12)
          .fill({ color: 0xffffff })
          .stroke({ color: selected ? 0x0f766e : 0xe7e1d6, width: selected ? 2 : 1 }),
      );
      const cover = this.coverFor(view, projected.row);
      this.content.addChild(
        new Graphics()
          .roundRect(x + 8, y + 8, cardWidth - 16, 96, 8)
          .fill({ color: cover?.color ?? 0xf1ede4 }),
      );
      if (cover?.url) {
        const texture = this.textures.get(cover.url);
        if (texture) {
          const sprite = new Sprite(texture);
          const coverWidth = cardWidth - 16;
          const coverHeight = 96;
          const scale = Math.min(coverWidth / texture.width, coverHeight / texture.height);
          sprite.width = texture.width * scale;
          sprite.height = texture.height * scale;
          sprite.x = x + 8 + (coverWidth - sprite.width) / 2;
          sprite.y = y + 8 + (coverHeight - sprite.height) / 2;
          this.content.addChild(sprite);
        } else {
          void this.loadCover(cover.url);
        }
      }
      const titleField =
        this.fieldsById.get(view.config.visibleFieldIds[0] ?? "") ??
        this.snapshot?.props.fields[0];
      const title = createText({
        text: this.truncate(
          titleField ? cellText(titleField, projected.row.cells[titleField.id] ?? null) : "Untitled",
          `${CELL_FONT}|600|15`,
          cardWidth - 32,
        ) || "Untitled",
        style: { fontFamily: CELL_FONT, fontSize: 15, fontWeight: 600, fill: 0x1c1917 },
      });
      title.x = x + 16;
      title.y = y + 116;
      this.content.addChild(title);
      const rest = view.config.visibleFieldIds
        .slice(1, 3)
        .map((id) => this.fieldsById.get(id))
        .filter((field): field is Field => Boolean(field));
      rest.forEach((field, fieldIndex) => {
        const text = createText({
          text: this.truncate(
            `${field.name}: ${cellText(field, projected.row.cells[field.id] ?? null)}`,
            `${CELL_FONT}|400|12`,
            cardWidth - 32,
          ),
          style: { fontFamily: CELL_FONT, fontSize: 12, fill: 0x78716c },
        });
        text.x = x + 16;
        text.y = y + 144 + fieldIndex * 19;
        this.content.addChild(text);
      });
      this.renderedCells.push({ rowId: projected.row.id, fieldId: "", x, y, width: cardWidth, height: cardHeight });
    });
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
    return { color: 0xe2e8f0, url: attachment.url };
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
    const fields = view.config.formFieldIds
      .map((id) => this.fieldsById.get(id))
      .filter((field): field is Field => Boolean(field));
    const top = this.layout.panelY + 76;
    const width = Math.min(560, this.layout.panelWidth - 80);
    const x = this.layout.panelX + 40;
    let y = top;
    const fieldHeight = 66;
    const visible = Math.ceil((this.layout.panelHeight - 150) / fieldHeight);
    fields.slice(0, visible).forEach((field) => {
      const required = view.config.requiredFieldIds.includes(field.id);
      const active = this.activeFormField === field.id;
      const label = createText({
        text: `${field.name}${required ? " *" : ""}`,
        style: { fontFamily: CELL_FONT, fontSize: 12, fontWeight: 600, fill: 0x57534e },
      });
      label.x = x;
      label.y = y;
      this.content.addChild(label);
      const box = new Graphics()
        .roundRect(x, y + 20, width, 36, 8)
        .fill({ color: 0xffffff })
        .stroke({ color: active ? 0x0f766e : 0xe0dbd0, width: active ? 1.5 : 1 });
      this.content.addChild(box);
      const value = this.formCells[field.id];
      const rendered = value === null || value === undefined ? "" : cellText(field, value);
      const valueText = createText({
        text: rendered || "Type a value…",
        style: {
          fontFamily: CELL_FONT,
          fontSize: 13,
          fill: rendered ? 0x292524 : 0xb4aea3,
        },
      });
      valueText.x = x + 10;
      valueText.y = y + 30;
      this.content.addChild(valueText);
      this.renderedCells.push({ rowId: "", fieldId: field.id, x, y: y + 20, width, height: 36 });
      y += fieldHeight;
    });
    const buttonY = Math.min(y + 8, this.layout.panelY + this.layout.panelHeight - 54);
    this.formSubmitRect = { x, y: buttonY, width: 150, height: 38 };
    this.content.addChild(
      new Graphics().roundRect(x, buttonY, 150, 38, 8).fill({ color: 0x0f766e }),
    );
    const submit = createText({
      text: "Submit entry",
      style: { fontFamily: CELL_FONT, fontSize: 13, fontWeight: 600, fill: 0xffffff },
    });
    submit.x = x + 30;
    submit.y = buttonY + 12;
    this.content.addChild(submit);
    if (this.formError) {
      const error = createText({
        text: this.formError,
        style: { fontFamily: CELL_FONT, fontSize: 12, fill: 0xb91c1c },
      });
      error.x = x + 166;
      error.y = buttonY + 12;
      this.content.addChild(error);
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
    const gap = 14;
    const columnWidth = Math.max(210, (this.layout.panelWidth - 48 - gap * (groups.length - 1)) / groups.length);
    const top = this.layout.panelY + 74;
    const height = this.layout.panelHeight - 90;
    groups.forEach((group, index) => {
      const x = this.layout.panelX + 24 + index * (columnWidth + gap);
      this.content.addChild(
        new Graphics()
          .roundRect(x, top, columnWidth, height, 10)
          .fill({ color: 0xf8f5ef }),
      );
      const dot = group.color ? parseInt(group.color.slice(1), 16) : 0xc7c2b8;
      this.content.addChild(new Graphics().circle(x + 14, top + 16, 4).fill({ color: dot }));
      const heading = createText({
        text: `${group.label}  ${group.rows.length}`,
        style: { fontFamily: CELL_FONT, fontSize: 12, fontWeight: 600, fill: 0x57534e },
      });
      heading.x = x + 24;
      heading.y = top + 9;
      this.content.addChild(heading);
      let cardY = top + 38;
      group.rows.slice(0, Math.floor((height - 48) / 74)).forEach((projected) => {
        const card = new Graphics()
          .roundRect(x + 10, cardY, columnWidth - 20, 64, 8)
          .fill({ color: 0xffffff })
          .stroke({ color: this.selectedRowId === projected.row.id ? 0x0f766e : 0xe7e1d6, width: 1 });
        this.content.addChild(card);
        const titleField = this.snapshot?.props.fields.find((field) => field.type === "text");
        const titleValue = titleField ? cellText(titleField, projected.row.cells[titleField.id] ?? null) : "Row";
        const text = createText({
          text: this.truncate(titleValue || "Untitled", `${CELL_FONT}|600|13`, columnWidth - 40),
          style: { fontFamily: CELL_FONT, fontSize: 13, fontWeight: 600, fill: 0x292524 },
        });
        text.x = x + 20;
        text.y = cardY + 10;
        this.content.addChild(text);
        const secondaryField = this.snapshot?.props.fields.find(
          (field) => field.id !== titleField?.id && field.type === "date",
        );
        const secondary = secondaryField
          ? cellText(secondaryField, projected.row.cells[secondaryField.id] ?? null)
          : "";
        if (secondary) {
          const sub = createText({
            text: secondary,
            style: { fontFamily: MONO_FONT, fontSize: 10, fill: 0x78716c },
          });
          sub.x = x + 20;
          sub.y = cardY + 36;
          this.content.addChild(sub);
        }
        this.renderedCells.push({
          rowId: projected.row.id,
          fieldId: IMPORTANT,
          x: x + 10,
          y: cardY,
          width: columnWidth - 20,
          height: 64,
        });
        cardY += 74;
      });
    });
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
    const leftWidth = 180;
    const top = this.layout.panelY + 76;
    const timelineX = this.layout.panelX + leftWidth + 24;
    const timelineWidth = this.layout.panelWidth - leftWidth - 48;
    const days = Math.max(1, Math.round((new Date(`${gantt.range.end}T00:00:00`).getTime() - new Date(`${gantt.range.start}T00:00:00`).getTime()) / 86_400_000) + 1);
    const dayWidth = timelineWidth / days;
    const startDate = new Date(`${gantt.range.start}T00:00:00`);
    this.content.addChild(
      new Graphics()
        .roundRect(this.layout.panelX + 24, top, this.layout.panelWidth - 48, this.layout.panelHeight - 100, 10)
        .fill({ color: 0xffffff })
        .stroke({ color: 0xe7e1d6, width: 1 }),
    );
    for (let day = 0; day < days; day += 1) {
      const date = new Date(startDate);
      date.setDate(startDate.getDate() + day);
      const x = timelineX + day * dayWidth;
      this.content.addChild(
        new Graphics().rect(x, top + 36, 1, this.layout.panelHeight - 154).fill({ color: 0xf1ede4 }),
      );
      if (day % Math.max(1, Math.round(days / 14)) === 0) {
        const label = createText({
          text: `${date.getMonth() + 1}/${date.getDate()}`,
          style: { fontFamily: MONO_FONT, fontSize: 9, fill: 0x9ca3af },
        });
        label.x = x + 3;
        label.y = top + 12;
        this.content.addChild(label);
      }
    }
    const byId = new Map(gantt.bars.map((bar) => [bar.row.id, bar]));
    gantt.bars.forEach((bar, index) => {
      const titleField = this.snapshot?.props.fields.find((field) => field.type === "text");
      const title = createText({
        text: this.truncate(titleField ? cellText(titleField, bar.row.cells[titleField.id] ?? null) : bar.row.id, `${CELL_FONT}|500|12`, leftWidth),
        style: { fontFamily: CELL_FONT, fontSize: 12, fill: 0x44403c },
      });
      title.x = this.layout.panelX + 32;
      title.y = top + 48 + index * 30;
      this.content.addChild(title);
      const offsetDays = Math.round(
        (new Date(`${bar.start}T00:00:00`).getTime() - startDate.getTime()) / 86_400_000,
      );
      const barX = timelineX + offsetDays * dayWidth;
      const barWidth = Math.max(8, bar.spanDays * dayWidth);
      this.content.addChild(
        new Graphics()
          .roundRect(barX, top + 42 + index * 30, barWidth, 18, 5)
          .fill({ color: 0x99f6e4 }),
      );
      if (bar.progress > 0) {
        this.content.addChild(
          new Graphics()
            .roundRect(barX, top + 42 + index * 30, (barWidth * bar.progress) / 100, 18, 5)
            .fill({ color: 0x0f766e }),
        );
      }
      this.renderedCells.push({
        rowId: bar.row.id,
        fieldId: byId.has(bar.row.id) ? "gantt" : "",
        x: barX,
        y: top + 42 + index * 30,
        width: barWidth,
        height: 18,
      });
    });
    gantt.unscheduled.forEach((projected, index) => {
      const title = createText({
        text: "Unscheduled",
        style: { fontFamily: CELL_FONT, fontSize: 11, fill: 0xa8a29e },
      });
      title.x = this.layout.panelX + 32;
      title.y = top + 48 + (gantt.bars.length + index) * 22;
      this.content.addChild(title);
    });
  }

  private renderSearch(view: Extract<View, { type: "search" }>): void {
    if (!this.snapshot) return;
    const projection = this.projectionRows();
    const top = this.layout.panelY + 84;
    if (view.config.searchText.trim().length === 0) {
      this.drawEmpty("Type above to search every field", this.layout.panelX + 24, top);
      return;
    }
    const count = createText({
      text: `${projection.length} result${projection.length === 1 ? "" : "s"} for “${view.config.searchText.trim()}”`,
      style: { fontFamily: CELL_FONT, fontSize: 12, fill: 0x78716c },
    });
    count.x = this.layout.panelX + 24;
    count.y = this.layout.panelY + 58;
    this.content.addChild(count);
    projection.slice(0, 12).forEach((projected, index) => {
      const y = top + index * 58;
      const selected = this.selectedRowId === projected.row.id;
      this.content.addChild(
        new Graphics()
          .roundRect(this.layout.panelX + 24, y, this.layout.panelWidth - 48, 48, 8)
          .fill({ color: selected ? 0xf0fdfa : 0xffffff })
          .stroke({ color: selected ? 0x0f766e : 0xe7e1d6, width: 1 }),
      );
      const titleField =
        this.snapshot?.props.fields.find((field) => projected.matches[0]?.fieldId === field.id) ??
        this.snapshot?.props.fields.find((field) => field.type === "text") ??
        this.snapshot?.props.fields[0];
      const title = createText({
        text: this.truncate(
          titleField ? cellText(titleField, projected.row.cells[titleField.id] ?? null) : "Row",
          `${CELL_FONT}|600|13`,
          260,
        ),
        style: { fontFamily: CELL_FONT, fontSize: 13, fontWeight: 600, fill: 0x292524 },
      });
      title.x = this.layout.panelX + 36;
      title.y = y + 9;
      this.content.addChild(title);
      const snippet = projected.matches[0];
      if (snippet) {
        const detail = createText({
          text: `${snippet.fieldName}: ${snippet.snippet}`,
          style: { fontFamily: CELL_FONT, fontSize: 11, fill: 0x78716c },
        });
        detail.x = this.layout.panelX + 36;
        detail.y = y + 28;
        this.content.addChild(detail);
      }
      this.renderedCells.push({
        rowId: projected.row.id,
        fieldId: "",
        x: this.layout.panelX + 24,
        y,
        width: this.layout.panelWidth - 48,
        height: 48,
      });
    });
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
    const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    weekdays.forEach((label, index) => {
      const text = createText({
        text: label,
        style: { fontFamily: CELL_FONT, fontSize: 11, fontWeight: 600, fill: 0x9ca3af },
      });
      text.x = this.layout.panelX + 24 + index * cellWidth + 8;
      text.y = this.layout.panelY + 56;
      this.content.addChild(text);
    });
    days.forEach((day, index) => {
      const column = index % 7;
      const row = Math.floor(index / 7);
      const x = this.layout.panelX + 24 + column * cellWidth;
      const y = top + row * cellHeight;
      const outside = day.date.slice(0, 7) !== this.month;
      this.content.addChild(
        new Graphics()
          .rect(x, y, cellWidth, cellHeight)
          .fill({ color: outside ? 0xfaf8f3 : 0xffffff })
          .stroke({ color: 0xf1ede4, width: 1 }),
      );
      const number = createText({
        text: String(Number(day.date.slice(8))),
        style: {
          fontFamily: MONO_FONT,
          fontSize: 10,
          fill: outside ? 0xc7c2b8 : 0x78716c,
        },
      });
      number.x = x + 6;
      number.y = y + 6;
      this.content.addChild(number);
      day.rows.slice(0, 3).forEach((projected, eventIndex) => {
        const eventY = y + 24 + eventIndex * 20;
        const titleField = this.snapshot?.props.fields.find((field) => field.type === "text");
        const label = titleField ? cellText(titleField, projected.row.cells[titleField.id] ?? null) : "Row";
        this.content.addChild(
          new Graphics()
            .roundRect(x + 5, eventY, cellWidth - 10, 17, 4)
            .fill({ color: 0xccfbf1 }),
        );
        const text = createText({
          text: this.truncate(label || "Untitled", `${CELL_FONT}|500|10`, cellWidth - 18),
          style: { fontFamily: CELL_FONT, fontSize: 10, fill: 0x115e59 },
        });
        text.x = x + 9;
        text.y = eventY + 3;
        this.content.addChild(text);
        this.renderedCells.push({
          rowId: projected.row.id,
          fieldId: dateField.id,
          x: x + 5,
          y: eventY,
          width: cellWidth - 10,
          height: 17,
        });
      });
      if (day.rows.length > 3) {
        const more = createText({
          text: `+${day.rows.length - 3} more`,
          style: { fontFamily: CELL_FONT, fontSize: 9, fill: 0x0f766e },
        });
        more.x = x + 9;
        more.y = y + 24 + 3 * 20;
        this.content.addChild(more);
      }
      this.renderedCells.push({
        rowId: "",
        fieldId: `date:${day.date}`,
        x,
        y,
        width: cellWidth,
        height: cellHeight,
      });
    });
  }

  private drawEmpty(message: string, x: number, y: number): void {
    const text = createText({
      text: message,
      style: { fontFamily: CELL_FONT, fontSize: 14, fill: 0x9ca3af },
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
      new Graphics().roundRect(trackX, top + 4, 4, trackHeight, 2).fill({ color: 0xefeae1 }),
    );
    const thumbHeight = Math.max(28, (viewport / content) * trackHeight);
    const thumbY = top + 4 + (scroll / Math.max(1, content - viewport)) * (trackHeight - thumbHeight);
    this.content.addChild(
      new Graphics().roundRect(trackX, thumbY, 4, thumbHeight, 2).fill({ color: 0xc7c2b8 }),
    );
  }

  private renderOverlay(): void {
    this.overlay.clear();
    if (this.activeCell?.editing) {
      const cell = this.renderedCells.find(
        (item) => item.rowId === this.activeCell?.rowId && item.fieldId === this.activeCell?.fieldId,
      );
      if (cell) {
        this.overlay
          .rect(cell.x + 4, cell.y + 4, cell.width - 8, cell.height - 8)
          .stroke({ color: 0x0f766e, width: 1.5 });
      }
    }
    if (this.activeFormField) {
      const cell = this.renderedCells.find((item) => item.fieldId === this.activeFormField);
      if (cell) {
        this.overlay
          .rect(cell.x, cell.y, cell.width, cell.height)
          .stroke({ color: 0x0f766e, width: 1.5 });
      }
    }
  }

  private emitState(): void {
    if (!this.snapshot) return;
    const view = this.activeView();
    const state: DatabaseUiState = {
      databaseName: this.rootTitle(),
      views: this.snapshot.props.views.map((item) => ({ id: item.id, name: item.name, type: item.type })),
      activeViewId: view?.id ?? "",
      viewType: view?.type ?? null,
      fields: this.snapshot.props.fields,
      rowCount: this.snapshot.props.rows.length,
      searchText: view?.config.searchText ?? "",
      filters: view?.config.filters ?? { op: "and", rules: [] },
      sorts: view?.config.sorts ?? [],
      visibleFieldIds: view?.config.visibleFieldIds ?? [],
      requiredFieldIds: view?.type === "form" ? view.config.requiredFieldIds : [],
      month: this.month,
      selectedRowId: this.selectedRowId,
      selectedFieldId: this.selectedCell?.fieldId ?? null,
      canDeleteView: this.snapshot.props.views.length > 1,
      canDeleteField: this.snapshot.props.fields.length > 1,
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
        const max = Math.max(0, this.projectionRows().length * ROW_HEIGHT);
        this.gridScrollY = Math.max(0, Math.min(max, this.gridScrollY + event.deltaY));
        this.refresh();
      } else if (view?.type === "form") {
        this.formScroll = Math.max(0, this.formScroll + event.deltaY);
      }
    };
    const onMove = (event: PointerEvent) => {
      if (!this.dragging) return;
      const point = screenToLocal(canvas, event);
      this.dragging.x = point.x;
      this.dragging.y = point.y;
      this.render();
    };
    const onUp = (event: PointerEvent) => {
      if (!this.dragging) return;
      const drag = this.dragging;
      this.dragging = null;
      const point = screenToLocal(canvas, event);
      this.handleCardDrop(drag.rowId, drag.originalStatus, drag.startX, drag.startY, point.x, point.y);
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    this.cleanups.push(() => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    });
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
    const cell = this.renderedCells.find(
      (item) =>
        point.x >= item.x &&
        point.x <= item.x + item.width &&
        point.y >= item.y &&
        point.y <= item.y + item.height,
    );
    if (!cell) {
      const newRow = this.layout.panelY + 58 + HEADER_HEIGHT + Math.min(this.projectionRows().length, 20) * ROW_HEIGHT;
      if (point.y >= newRow - 20) {
        this.addRow();
      } else {
        this.activeCell = null;
        this.selectedCell = null;
        this.input.blur();
        this.refresh();
      }
      return;
    }
    const field = this.fieldsById.get(cell.fieldId);
    if (!field) return;
    this.selectedRowId = cell.rowId;
    this.selectedCell = { rowId: cell.rowId, fieldId: cell.fieldId };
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
    if (field.type === "singleSelect" || field.type === "multiSelect") {
      const row = this.snapshot.props.rows.find((item) => item.id === cell.rowId);
      const raw = row?.cells[field.id];
      this.onCellMenu({
        kind: "select",
        rowId: cell.rowId,
        fieldId: cell.fieldId,
        multi: field.type === "multiSelect",
        value:
          field.type === "multiSelect"
            ? Array.isArray(raw) ? (raw as string[]) : []
            : typeof raw === "string" ? raw : null,
        x: event.clientX,
        y: event.clientY,
      });
      this.refresh();
      return;
    }
    if (field.type === "date") {
      const row = this.snapshot.props.rows.find((item) => item.id === cell.rowId);
      const raw = row?.cells[field.id];
      this.onCellMenu({
        kind: "date",
        rowId: cell.rowId,
        fieldId: cell.fieldId,
        value: typeof raw === "string" ? raw : null,
        x: event.clientX,
        y: event.clientY,
      });
      this.refresh();
      return;
    }
    if (field.type === "attachment") {
      const url = window.prompt("Attachment URL (https://…)");
      if (url && /^https?:\/\//i.test(url)) {
        const existing = this.snapshot.props.rows.find((item) => item.id === cell.rowId)?.cells[field.id];
        const attachment = {
          id: newBlockId(),
          name: url.split("/").pop() || "File",
          url,
          mimeType: "application/octet-stream",
          size: 0,
        };
        const next = Array.isArray(existing) ? [...(existing as Attachment[]), attachment] : [attachment];
        this.setCellValue(cell.rowId, cell.fieldId, next);
      }
      this.refresh();
      return;
    }
    this.activeCell = {
      rowId: cell.rowId,
      fieldId: cell.fieldId,
      anchor: 0,
      focus: this.cellText(cell.rowId, cell.fieldId).length,
      editing: true,
    };
    this.refresh();
    this.focusCellInput();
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
    const groups = buildKanbanGroups(this.snapshot.props, view, {
      databaseId: this.snapshot.props.id,
      viewId: view.id,
      viewType: "kanban",
      rows: this.projectionRows(),
    });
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

  private cellText(rowId: string, fieldId: string): string {
    if (!this.snapshot) return "";
    const row = this.snapshot.props.rows.find((item) => item.id === rowId);
    const field = this.fieldsById.get(fieldId);
    if (!row || !field) return "";
    const value = row.cells[fieldId] ?? null;
    if (value === null) return "";
    if (field.type === "singleSelect") {
      return field.config.options.find((option) => option.id === value)?.label ?? "";
    }
    if (field.type === "multiSelect") {
      if (!Array.isArray(value)) return "";
      return (value as string[]).map((id) => field.config.options.find((option) => option.id === id)?.label ?? id).join(", ");
    }
    if (field.type === "attachment") return "";
    return String(value);
  }

  private truncate(text: string, styleKey: string, maxWidth: number): string {
    if (!text) return "";
    const parts = styleKey.split("|");
    const style: BlockTextStyle = {
      fontFamily: "sans",
      fontSize: Number(parts[2] ?? 13),
      fontWeight: Number(parts[1] ?? 400) as 400 | 500 | 600 | 700,
      italic: false,
      lineHeight: 1.2,
      textColor: "#000000",
      codeFill: "#f3f4f6",
      linkColor: "#2563eb",
      align: "left",
      maxWidth,
    };
    if (this.measure(text, style) <= maxWidth) return text;
    let low = 0;
    let high = text.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (this.measure(`${text.slice(0, mid)}…`, style) <= maxWidth) low = mid;
      else high = mid - 1;
    }
    return `${text.slice(0, low)}…`;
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
