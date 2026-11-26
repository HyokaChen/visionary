import { Container, Graphics, Text } from "pixi.js";
import { createText } from "./pixiText.js";
import { LoroDoc, UndoManager } from "loro-crdt";
import type {
  DatabaseBlock,
  DeltaOp,
  DocumentSnapshot,
  FlowBlock,
  TextFlowType,
  TextMarks,
} from "@visionary/core";
import {
  BlockCommandError,
  defaultDatabaseData,
  executeCommand,
  materializeSnapshot,
  newBlockId,
  paragraphBlock,
} from "@visionary/core";
import {
  FlowLayoutIndex,
  TextInputController,
  createCanvasMeasure,
  flowTextStyle,
  layoutRichText,
  type BlockTextStyle,
  type LayoutLine,
  type RichTextLayout,
  type TextInputHost,
} from "@visionary/pixi-editor";
import { createRichTextDisplay } from "./textRender.js";
import { screenToLocal, type PixiStage } from "./pixi.js";

export interface DocumentUiState {
  title: string;
  blockType: string;
  marks: TextMarks;
  canUndo: boolean;
  canRedo: boolean;
  activeBlockId: string | null;
  blockCount: number;
}

interface FlatBlock {
  block: FlowBlock;
  depth: number;
  parentId: string | null;
  order: number;
  number: number;
  layout: RichTextLayout | null;
  style: BlockTextStyle | null;
  height: number;
  textX: number;
  textY: number;
  textWidth: number;
  marginTop: number;
  listMarker: boolean;
}

type ActiveText =
  | { kind: "title"; anchor: number; focus: number }
  | { kind: "flow"; blockId: string; anchor: number; focus: number };

const PAPER_MIN_WIDTH = 720;
const PAPER_MAX_WIDTH = 860;
const TITLE_FONT_SIZE = 40;
const TITLE_TOP = 64;
const graphemeSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

function previousBoundary(text: string, offset: number): number {
  if (offset <= 0) return 0;
  const slice = text.slice(0, offset);
  if (graphemeSegmenter) {
    let last = 0;
    for (const item of graphemeSegmenter.segment(slice)) last = item.index;
    return last;
  }
  const points = Array.from(slice);
  return offset - (points[points.length - 1]?.length ?? 1);
}

function nextBoundary(text: string, offset: number): number {
  if (offset >= text.length) return text.length;
  const slice = text.slice(offset);
  if (graphemeSegmenter) {
    for (const item of graphemeSegmenter.segment(slice)) return offset + item.segment.length;
  }
  return offset + (Array.from(slice)[0]?.length ?? 1);
}

function textOf(source: FlowBlock | DeltaOp[] | undefined): string {
  if (!source) return "";
  if (Array.isArray(source)) return source.map((op) => op.insert).join("");
  return "text" in source ? source.text.map((op) => op.insert).join("") : "";
}

export class DocumentEditor implements TextInputHost {
  private readonly stage: PixiStage;
  private readonly doc: LoroDoc;
  private readonly documentId: string;
  private readonly input = new TextInputController();
  private readonly undoManager: UndoManager;
  private readonly measure = createCanvasMeasure();
  private readonly onState: (state: DocumentUiState) => void;
  private readonly onPresence: (blockId: string | null) => void;
  private snapshot: DocumentSnapshot | null = null;
  private blocks: FlatBlock[] = [];
  private index = new FlowLayoutIndex();
  private titleLayout: RichTextLayout | null = null;
  private active: ActiveText | null = null;
  private selectedId: string | null = null;
  private editing = false;
  private scrollY = 0;
  private contentTop = 0;
  private paperX = 0;
  private paperWidth = 0;
  private contentWidth = 0;
  private padding = 64;
  private caretVisible = true;
  private blinkTimer: number | null = null;
  private unsubscribe: (() => void) | null = null;
  private cleanups: (() => void)[] = [];
  private lastStateKey = "";
  private destroyed = false;
  private readonly root = new Container();
  private readonly background = new Graphics();
  private readonly content = new Container();
  private readonly overlay = new Graphics();

  constructor(
    stage: PixiStage,
    doc: LoroDoc,
    documentId: string,
    onState: (state: DocumentUiState) => void,
    onPresence: (blockId: string | null) => void,
  ) {
    this.stage = stage;
    this.doc = doc;
    this.documentId = documentId;
    this.onState = onState;
    this.onPresence = onPresence;
    this.undoManager = new UndoManager(doc, {
      mergeInterval: 600,
      maxUndoSteps: 200,
    });
    this.input.attach(this);
    stage.app.stage.addChild(this.root);
    this.root.addChild(this.background, this.content, this.overlay);
    this.bindPointer();
    this.unsubscribe = doc.subscribe(() => this.refresh());
    this.refresh();
    this.blinkTimer = window.setInterval(() => {
      if (!this.editing) return;
      this.caretVisible = !this.caretVisible;
      this.renderOverlay();
      this.stage.render();
    }, 530);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.blinkTimer) window.clearInterval(this.blinkTimer);
    this.unsubscribe?.();
    for (const cleanup of this.cleanups) cleanup();
    this.input.destroy();
    this.stage.app.stage.removeChild(this.root);
    this.root.destroy({ children: true });
  }

  get activeText(): ActiveText | null {
    return this.active;
  }

  refocus(): void {
    if (!this.active) return;
    this.editing = true;
    this.caretVisible = true;
    this.focusInput();
    this.renderOverlay();
    this.stage.render();
  }

  blur(): void {
    this.editing = false;
    this.input.blur();
    this.renderOverlay();
    this.stage.render();
  }

  scrollTo(blockId: string): void {
    const placed = this.index.placed().find((item) => item.id === blockId);
    if (!placed) return;
    this.scrollY = Math.max(0, this.contentTop + placed.y - 120);
    this.refresh();
  }

  setBlockType(type: TextFlowType | "todo"): void {
    const block = this.activeBlock();
    if (!block) {
      this.insertBlock(type);
      return;
    }
    if (block.type === "database" || block.type === "divider") return;
    executeCommand(this.doc, {
      kind: "updateFlowBlock",
      blockId: block.id,
      blockType: type,
      ...(type === "todo" ? { checked: false } : {}),
    });
    this.refresh();
    this.refocus();
  }

  insertBlock(type: TextFlowType | "todo" | "divider" | "container" | "database"): void {
    const active = this.active;
    const afterId = active?.kind === "flow" ? active.blockId : null;
    let block: FlowBlock;
    if (type === "divider") {
      block = { id: newBlockId(), type: "divider", v: 1, props: {}, children: [] };
    } else if (type === "container") {
      block = {
        id: newBlockId(),
        type: "container",
        v: 1,
        props: { role: "section" },
        children: [],
      };
    } else if (type === "database") {
      block = {
        id: newBlockId(),
        type: "database",
        v: 1,
        props: defaultDatabaseData(newBlockId()),
        children: [],
      };
    } else if (type === "todo") {
      block = {
        ...paragraphBlock(newBlockId()),
        type: "todo",
        props: { align: "left", checked: false },
      };
    } else {
      block = {
        ...paragraphBlock(newBlockId()),
        type,
        props: { align: "left" },
      };
    }
    executeCommand(this.doc, {
      kind: "insertFlowBlock",
      block,
      ...(afterId ? { afterId } : {}),
    });
    if (block.type !== "divider" && block.type !== "database" && block.type !== "container") {
      this.active = { kind: "flow", blockId: block.id, anchor: 0, focus: 0 };
      this.selectedId = block.id;
      this.editing = true;
    } else {
      this.active = null;
      this.selectedId = block.id;
      this.editing = false;
    }
    this.refresh();
    this.refocus();
  }

  convertActiveTo(typeText: string): void {
    if (typeText === "database") {
      this.insertBlock("database");
      return;
    }
    if (typeText === "divider") {
      this.insertBlock("divider");
      return;
    }
    if (typeText === "todo") {
      this.setBlockType("todo");
      return;
    }
    this.setBlockType(typeText as TextFlowType);
  }

  toggleMark(mark: keyof TextMarks): void {
    const active = this.active;
    if (!active || active.kind !== "flow") return;
    const block = this.findBlock(active.blockId);
    if (!block) return;
    const start = Math.min(active.anchor, active.focus);
    const end = Math.max(active.anchor, active.focus);
    if (start === end) return;
    const allMarked = this.selectionHasMark(block, start, end, mark);
    if (allMarked) {
      executeCommand(this.doc, {
        kind: "unmarkText",
        target: { kind: "flow", blockId: block.block.id },
        start,
        end,
        marks: [mark],
      });
    } else {
      executeCommand(this.doc, {
        kind: "markText",
        target: { kind: "flow", blockId: block.block.id },
        start,
        end,
        marks: { [mark]: mark === "link" || mark === "color" ? undefined : true },
      });
    }
    this.refresh();
    this.refocus();
  }

  toggleTodoActive(): void {
    const block = this.activeBlock();
    if (!block || block.type === "database" || block.type === "divider" || block.type === "container") {
      return;
    }
    if (block.type === "todo") {
      executeCommand(this.doc, {
        kind: "updateFlowBlock",
        blockId: block.id,
        blockType: "paragraph",
      });
    } else {
      executeCommand(this.doc, {
        kind: "updateFlowBlock",
        blockId: block.id,
        blockType: "todo",
        checked: false,
      });
    }
    this.refresh();
  }

  insertDatabase(): void {
    this.insertBlock("database");
  }

  deleteActiveBlock(): void {
    const active = this.active;
    const blockId = active?.kind === "flow" ? active.blockId : this.selectedId;
    if (!blockId) return;
    executeCommand(this.doc, { kind: "deleteFlowBlock", blockId });
    this.active = null;
    this.selectedId = null;
    this.editing = false;
    this.refresh();
  }

  undo(): void {
    try {
      if (this.undoManager.undo()) this.refresh();
    } catch (error) {
      console.warn("Undo failed", error);
    }
  }

  redo(): void {
    try {
      if (this.undoManager.redo()) this.refresh();
    } catch (error) {
      console.warn("Redo failed", error);
    }
  }

  getSelection(): { start: number; end: number } | null {
    if (!this.active) return null;
    return { start: this.active.anchor, end: this.active.focus };
  }

  replaceRange(start: number, end: number, text: string): void {
    const active = this.active;
    if (!active) return;
    if (active.kind === "title") {
      executeCommand(this.doc, { kind: "replaceTitle", start, end, insert: text });
      this.active = { kind: "title", anchor: start + text.length, focus: start + text.length };
      this.refresh();
      this.refocus();
      return;
    }
    executeCommand(this.doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId: active.blockId },
      start,
      end,
      insert: text,
    });
    this.active = {
      kind: "flow",
      blockId: active.blockId,
      anchor: start + text.length,
      focus: start + text.length,
    };
    this.refresh();
    this.refocus();
  }

  deleteBackward(): void {
    const active = this.active;
    if (!active) return;
    if (active.anchor !== active.focus) {
      this.replaceRange(
        Math.min(active.anchor, active.focus),
        Math.max(active.anchor, active.focus),
        "",
      );
      return;
    }
    if (active.kind === "title") {
      const title = this.snapshot?.manifest.title ?? "";
      if (active.focus > 0) {
        this.replaceRange(previousBoundary(title, active.focus), active.focus, "");
      }
      return;
    }
    const block = this.findBlock(active.blockId);
    if (!block || !block.layout) return;
    if (active.focus > 0) {
      this.replaceRange(previousBoundary(textOf(block.block), active.focus), active.focus, "");
      return;
    }
    try {
      const result = executeCommand(this.doc, {
        kind: "mergeFlowBlock",
        blockId: active.blockId,
      });
      if (result.selection?.kind === "flow") {
        this.active = {
          kind: "flow",
          blockId: result.selection.focus.blockId,
          anchor: result.selection.focus.offset,
          focus: result.selection.focus.offset,
        };
        this.selectedId = result.selection.focus.blockId;
        this.refresh();
        this.refocus();
      }
    } catch (error) {
      if (!(error instanceof BlockCommandError)) throw error;
    }
  }

  deleteForward(): void {
    const active = this.active;
    if (!active) return;
    if (active.anchor !== active.focus) {
      this.replaceRange(
        Math.min(active.anchor, active.focus),
        Math.max(active.anchor, active.focus),
        "",
      );
      return;
    }
    if (active.kind === "title") {
      const title = this.snapshot?.manifest.title ?? "";
      if (active.focus < title.length) {
        this.replaceRange(active.focus, nextBoundary(title, active.focus), "");
      }
      return;
    }
    const block = this.findBlock(active.blockId);
    if (!block || !block.layout) return;
    const text = textOf(block.block);
    if (active.focus < text.length) {
      this.replaceRange(active.focus, nextBoundary(text, active.focus), "");
    }
  }

  handleKey(event: KeyboardEvent): boolean {
    const active = this.active;
    if (!active) return false;
    const isMod = event.metaKey || event.ctrlKey;
    if (isMod) {
      const key = event.key.toLowerCase();
      if (key === "b" || key === "i" || key === "u") {
        this.toggleMark(key === "b" ? "bold" : key === "i" ? "italic" : "underline");
        return true;
      }
      if (key === "e") {
        this.toggleMark("code");
        return true;
      }
      if (key === "z") {
        if (event.shiftKey) this.redo();
        else this.undo();
        return true;
      }
      if (key === "y") {
        this.redo();
        return true;
      }
      if (key === "enter" && active.kind === "flow") {
        this.blur();
        return true;
      }
    }

    if (event.key === "Enter") {
      if (active.kind === "title") {
        this.blur();
        this.ensureTitle();
        return true;
      }
      if (active.kind === "flow") {
        const block = this.findBlock(active.blockId);
        if (block?.block.type === "code") {
          this.replaceRange(active.focus, active.focus, "\n");
          return true;
        }
      }
      this.splitActiveBlock();
      return true;
    }
    if (event.key === "Backspace") {
      this.deleteBackward();
      return true;
    }
    if (event.key === "Delete") {
      this.deleteForward();
      return true;
    }
    if (event.key === "Escape") {
      this.blur();
      return true;
    }
    if (event.key === "ArrowLeft") {
      this.moveCaret("left", event.shiftKey);
      return true;
    }
    if (event.key === "ArrowRight") {
      this.moveCaret("right", event.shiftKey);
      return true;
    }
    if (event.key === "ArrowUp") {
      this.moveCaret("up", event.shiftKey);
      return true;
    }
    if (event.key === "ArrowDown") {
      this.moveCaret("down", event.shiftKey);
      return true;
    }
    if (event.key === "Home") {
      this.moveCaret("home", event.shiftKey);
      return true;
    }
    if (event.key === "End") {
      this.moveCaret("end", event.shiftKey);
      return true;
    }
    if (event.key === "Tab") {
      this.changeIndent(event.shiftKey);
      return true;
    }
    if (event.key === "PageUp") {
      this.scrollY = Math.max(0, this.scrollY - this.stage.height * 0.8);
      this.refresh();
      return true;
    }
    if (event.key === "PageDown") {
      this.scrollY = Math.min(this.maxScroll(), this.scrollY + this.stage.height * 0.8);
      this.refresh();
      return true;
    }
    return false;
  }

  copySelection(): Promise<string> {
    const active = this.active;
    if (!active) return Promise.resolve("");
    const text = this.selectionText();
    return Promise.resolve(text);
  }

  cutSelection(): Promise<string> {
    const text = this.selectionText();
    this.deleteSelection();
    return Promise.resolve(text);
  }

  pasteText(text: string): void {
    const active = this.active;
    if (!active) return;
    this.replaceRange(
      Math.min(active.anchor, active.focus),
      Math.max(active.anchor, active.focus),
      text,
    );
  }

  focusChanged(focused: boolean): void {
    if (!focused) {
      this.editing = false;
      this.ensureTitle();
      this.renderOverlay();
      this.stage.render();
    }
  }

  private ensureTitle(): void {
    if (!this.snapshot) return;
    if (this.snapshot.manifest.title.trim().length > 0) return;
    executeCommand(this.doc, { kind: "replaceTitle", start: 0, end: 0, insert: "Untitled" });
    this.refresh();
  }

  compositionPreview(_text: string | null): void {
    // The final composition is committed once on compositionend.
  }

  private selectionText(): string {
    const active = this.active;
    if (!active) return "";
    if (active.kind === "title") {
      const title = this.snapshot?.manifest.title ?? "";
      return title.slice(Math.min(active.anchor, active.focus), Math.max(active.anchor, active.focus));
    }
    const block = this.findBlock(active.blockId);
    if (!block) return "";
    return textOf(block.block).slice(
      Math.min(active.anchor, active.focus),
      Math.max(active.anchor, active.focus),
    );
  }

  private deleteSelection(): void {
    const active = this.active;
    if (!active || active.anchor === active.focus) return;
    this.replaceRange(
      Math.min(active.anchor, active.focus),
      Math.max(active.anchor, active.focus),
      "",
    );
  }

  private splitActiveBlock(): void {
    const active = this.active;
    if (!active || active.kind !== "flow") {
      if (active?.kind === "title") {
        this.active = null;
        this.refresh();
      }
      return;
    }
    if (active.anchor !== active.focus) this.deleteSelection();
    const block = this.findBlock(active.blockId);
    if (!block) return;
    if (block.block.type === "todo" || block.block.type === "bulleted" || block.block.type === "numbered") {
      const text = textOf(block.block);
      if (text.trim().length === 0) {
        executeCommand(this.doc, {
          kind: "updateFlowBlock",
          blockId: block.block.id,
          blockType: "paragraph",
        });
        this.refresh();
        this.refocus();
        return;
      }
    }
    try {
      const result = executeCommand(this.doc, {
        kind: "splitFlowBlock",
        blockId: active.blockId,
        offset: Math.min(active.focus, textOf(block.block).length),
      });
      const nextId = result.newBlockIds?.[0];
      if (nextId) {
        if (
          block.block.type === "heading1" ||
          block.block.type === "heading2" ||
          block.block.type === "heading3" ||
          block.block.type === "quote"
        ) {
          executeCommand(this.doc, {
            kind: "updateFlowBlock",
            blockId: nextId,
            blockType: "paragraph",
          });
        }
        this.active = { kind: "flow", blockId: nextId, anchor: 0, focus: 0 };
        this.selectedId = nextId;
      }
      this.refresh();
      this.refocus();
    } catch (error) {
      if (!(error instanceof BlockCommandError)) throw error;
    }
  }

  private moveCaret(
    direction: "left" | "right" | "up" | "down" | "home" | "end",
    extend: boolean,
  ): void {
    const active = this.active;
    if (!active) return;
    const anchor = extend ? active.anchor : active.focus;
    let focus = active.focus;
    if (active.kind === "title") {
      const text = this.snapshot?.manifest.title ?? "";
      if (direction === "left") focus = previousBoundary(text, focus);
      if (direction === "right") focus = nextBoundary(text, focus);
      if (direction === "home") focus = 0;
      if (direction === "end") focus = text.length;
      this.active = { kind: "title", anchor, focus };
      this.refresh();
      this.refocus();
      return;
    }
    const block = this.findBlock(active.blockId);
    if (!block || !block.layout || !block.style) return;
    const text = textOf(block.block);
    if (direction === "left") focus = previousBoundary(text, focus);
    if (direction === "right") focus = nextBoundary(text, focus);
    if (direction === "home" || direction === "end") {
      const line = this.lineAt(block.layout, focus);
      focus = direction === "home" ? line.start : line.end;
    }
    if (direction === "up" || direction === "down") {
      const caret = block.layout.caretRect(focus);
      const line = this.lineAt(block.layout, focus);
      if (direction === "up" && line.index === 0) {
        this.moveToAdjacentBlock(block, -1, extend, false);
        return;
      }
      if (direction === "down" && line.index === block.layout.lines.length - 1) {
        this.moveToAdjacentBlock(block, 1, extend, true);
        return;
      }
      const targetY = direction === "up" ? line.y - 1 : line.y + line.height + 1;
      focus = block.layout.hitTest({ x: caret.x, y: targetY });
    }
    this.active = { kind: "flow", blockId: active.blockId, anchor, focus };
    this.refresh();
    this.refocus();
  }

  private moveToAdjacentBlock(block: FlatBlock, direction: -1 | 1, extend: boolean, toStart: boolean): void {
    const next = this.blocks[block.order + direction];
    if (!next) {
      const fallback = direction < 0 ? 0 : textOf(block.block).length;
      this.active = { kind: "flow", blockId: block.block.id, anchor: extend ? (this.active as { anchor: number }).anchor : fallback, focus: fallback };
    } else if (next.layout) {
      const offset = toStart ? 0 : textOf(next.block).length;
      this.active = {
        kind: "flow",
        blockId: next.block.id,
        anchor: extend ? (this.active as { anchor: number }).anchor : offset,
        focus: offset,
      };
      this.selectedId = next.block.id;
    }
    this.refresh();
    this.refocus();
  }

  private changeIndent(outdent: boolean): void {
    const active = this.active;
    if (!active || active.kind !== "flow") return;
    const block = this.findBlock(active.blockId);
    if (!block) return;
    if (!outdent) {
      const previous = this.blocks[block.order - 1];
      if (!previous || previous.depth !== block.depth) return;
      executeCommand(this.doc, {
        kind: "moveFlowBlock",
        blockId: block.block.id,
        parentId: previous.block.id,
        afterId: null,
      });
    } else if (block.parentId) {
      const parent = this.findBlock(block.parentId);
      if (!parent) return;
      executeCommand(this.doc, {
        kind: "moveFlowBlock",
        blockId: block.block.id,
        parentId: parent.parentId ?? null,
        afterId: parent.block.id,
      });
    }
    this.refresh();
    this.refocus();
  }

  private lineAt(layout: RichTextLayout, offset: number): LayoutLine {
    return layout.lines.find((line) => offset <= line.end) ?? layout.lines[layout.lines.length - 1];
  }

  private selectionHasMark(block: FlatBlock, start: number, end: number, mark: keyof TextMarks): boolean {
    let offset = 0;
    let any = false;
    if (!("text" in block.block)) return false;
    for (const op of block.block.text) {
      const opStart = offset;
      const opEnd = offset + op.insert.length;
      offset = opEnd;
      if (opEnd <= start || opStart >= end) continue;
      any = true;
      if (!op.attributes || !op.attributes[mark]) {
        return false;
      }
    }
    return any;
  }

  private activeBlock(): FlowBlock | null {
    const active = this.active;
    if (!active || active.kind !== "flow") return null;
    return this.findBlock(active.blockId)?.block ?? null;
  }

  private findBlock(id: string): FlatBlock | undefined {
    return this.blocks.find((item) => item.block.id === id);
  }

  private bindPointer(): void {
    const canvas = this.stage.app.canvas;
    const onPointerDown = (event: PointerEvent) => this.pointerDown(event);
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      this.scrollY = Math.max(0, Math.min(this.maxScroll(), this.scrollY + event.deltaY));
      this.refresh();
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    this.cleanups.push(() => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("wheel", onWheel);
    });
  }

  private pointerDown(event: PointerEvent): void {
    if (!this.snapshot) return;
    event.preventDefault();
    const point = screenToLocal(this.stage.app.canvas, event);
    const contentY = point.y + this.scrollY - this.contentTop;
    const titleY = TITLE_TOP - this.scrollY;
    if (
      point.y >= titleY &&
      point.y <= titleY + (this.titleLayout?.height ?? 0) &&
      point.x >= this.paperX + this.padding
    ) {
      const offset =
        this.titleLayout?.hitTest({
          x: point.x - (this.paperX + this.padding),
          y: point.y - titleY,
        }) ?? 0;
      this.active = { kind: "title", anchor: offset, focus: offset };
      this.selectedId = null;
      this.editing = true;
      this.refresh();
      this.refocus();
      return;
    }
    const placed = this.index.placed();
    const item = placed.find((entry) => contentY >= entry.y && contentY < entry.y + entry.height);
    if (!item) {
      this.active = null;
      this.selectedId = null;
      this.blur();
      this.refresh();
      return;
    }
    const block = this.findBlock(item.id);
    if (!block) return;
    this.selectedId = block.block.id;
    this.onPresence(block.block.id);
    if (!block.layout) {
      this.active = null;
      this.editing = false;
      this.refresh();
      return;
    }
    const localY = contentY - item.y - block.marginTop;
    const localX = point.x - block.textX;
    const offset = block.layout.hitTest({ x: localX, y: Math.max(0, localY) });
    this.active = { kind: "flow", blockId: block.block.id, anchor: offset, focus: offset };
    this.editing = true;
    this.refresh();
    this.refocus();
  }

  private refresh(): void {
    if (this.destroyed) return;
    const snapshot = materializeSnapshot(this.doc, this.documentId, "document");
    this.snapshot = snapshot;
    this.blocks = this.flatten(snapshot.blocks.filter((block): block is FlowBlock => block.type !== "page"));
    this.layout();
    if (this.active) {
      if (this.active.kind === "flow") {
        const block = this.findBlock(this.active.blockId);
        if (!block) this.active = null;
        else {
          const length = textOf(block.block).length;
          this.active = {
            kind: "flow",
            blockId: this.active.blockId,
            anchor: Math.min(this.active.anchor, length),
            focus: Math.min(this.active.focus, length),
          };
        }
      } else {
        const length = snapshot.manifest.title.length;
        this.active = {
          kind: "title",
          anchor: Math.min(this.active.anchor, length),
          focus: Math.min(this.active.focus, length),
        };
      }
    }
    this.render();
    this.emitState();
    if (this.editing) this.focusInput();
  }

  private flatten(blocks: FlowBlock[]): FlatBlock[] {
    const result: FlatBlock[] = [];
    const visit = (items: FlowBlock[], depth: number, parentId: string | null) => {
      const counters = new Map<string, number>();
      for (const block of items) {
        const key = parentId ?? "root";
        let number = 0;
        if (block.type === "numbered") {
          number = (counters.get(key) ?? 0) + 1;
          counters.set(key, number);
        } else {
          counters.set(key, 0);
        }
        const flat: FlatBlock = {
          block,
          depth,
          parentId,
          order: result.length,
          number,
          layout: null,
          style: null,
          height: 0,
          textX: 0,
          textY: 0,
          textWidth: 0,
          marginTop: 0,
          listMarker:
            block.type === "bulleted" ||
            block.type === "numbered" ||
            block.type === "todo",
        };
        result.push(flat);
        if ("children" in block && block.children.length > 0) {
          visit(block.children, depth + 1, block.id);
        }
      }
    };
    visit(blocks, 0, null);
    return result;
  }

  private layout(): void {
    const width = this.stage.width;
    const height = this.stage.height;
    this.paperWidth = Math.max(360, Math.min(PAPER_MAX_WIDTH, width - 48));
    this.paperX = (width - this.paperWidth) / 2;
    this.padding = width < 700 ? 32 : 64;
    this.contentWidth = this.paperWidth - this.padding * 2;

    const title = this.snapshot?.manifest.title ?? "";
    const titleStyle: BlockTextStyle = {
      ...flowTextStyle("heading1", "left", this.contentWidth),
      fontSize: TITLE_FONT_SIZE,
      fontWeight: 700,
      lineHeight: 1.2,
    };
    this.titleLayout = layoutRichText([{ insert: title }], titleStyle, this.contentWidth, this.measure);
    this.contentTop = TITLE_TOP + this.titleLayout.height + 20;

    for (const flat of this.blocks) {
      this.layoutBlock(flat);
    }
    this.index = new FlowLayoutIndex(
      this.blocks.map((item) => ({ id: item.block.id, height: item.height })),
    );
    this.scrollY = Math.min(this.scrollY, this.maxScroll());
    this.stage.app.renderer.background.color = 0xf4f0e8;
    this.stage.app.stage.hitArea = undefined;
    this.drawBackground(width, height);
  }

  private layoutBlock(flat: FlatBlock): void {
    const block = flat.block;
    const indent = Math.min(flat.depth, 8) * 24;
    const markerOffset = flat.listMarker ? 28 : 0;
    const baseWidth = Math.max(80, this.contentWidth - indent);
    if (block.type === "divider") {
      flat.height = 37;
      flat.textX = this.paperX + this.padding + indent;
      flat.textWidth = baseWidth;
      return;
    }
    if (block.type === "container") {
      flat.height = 20;
      flat.textX = this.paperX + this.padding + indent;
      flat.textWidth = baseWidth;
      return;
    }
    if (block.type === "database") {
      flat.height = 92 + Math.min(block.props.rows.length, 4) * 30;
      flat.textX = this.paperX + this.padding + indent;
      flat.textWidth = baseWidth;
      return;
    }
    const kind = block.type;
    const styleKind = kind === "todo" ? "todo" : kind;
    const style = flowTextStyle(styleKind, block.props.align, baseWidth - markerOffset);
    const innerPadding = block.type === "code" ? 12 : 0;
    const layout = layoutRichText(
      block.text,
      style,
      Math.max(40, baseWidth - markerOffset - innerPadding * 2),
      this.measure,
    );
    const spec = {
      paragraph: { top: 4, bottom: 4 },
      heading1: { top: 24, bottom: 8 },
      heading2: { top: 20, bottom: 6 },
      heading3: { top: 16, bottom: 4 },
      quote: { top: 4, bottom: 4 },
      code: { top: 0, bottom: 0 },
      bulleted: { top: 4, bottom: 4 },
      numbered: { top: 4, bottom: 4 },
      todo: { top: 4, bottom: 4 },
    }[
      block.type === "todo" ? "todo" : (block.type as Exclude<typeof block.type, "divider" | "container" | "database">)
    ];
    flat.layout = layout;
    flat.style = style;
    flat.marginTop = spec.top + (block.type === "code" ? 12 : 0);
    flat.textX = this.paperX + this.padding + indent + markerOffset + innerPadding;
    flat.textY = flat.marginTop + (block.type === "code" ? 12 : 0);
    flat.textWidth = Math.max(40, baseWidth - markerOffset - innerPadding * 2);
    flat.height = flat.marginTop + layout.height + spec.bottom + (block.type === "code" ? 12 : 0);
  }

  private maxScroll(): number {
    const contentHeight = this.contentTop + this.index.totalHeight + 80;
    return Math.max(0, contentHeight - this.stage.height + 20);
  }

  private drawBackground(width: number, height: number): void {
    this.background.clear();
    this.background.rect(0, 0, width, height).fill({ color: 0xf4f0e8 });
    this.background
      .roundRect(this.paperX - 18, 8, this.paperWidth + 36, height - 16, 20)
      .fill({ color: 0xe7e0d4, alpha: 0.45 })
      .roundRect(this.paperX, 0, this.paperWidth, height, 15)
      .fill({ color: 0xfffdf8 })
      .stroke({ color: 0xe7e1d6, width: 1 });
  }

  private render(): void {
    this.content.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.overlay.clear();
    if (!this.snapshot || !this.titleLayout) return;
    const titleY = TITLE_TOP - this.scrollY;
    const titleDisplay = createRichTextDisplay(this.titleLayout);
    titleDisplay.x = this.paperX + this.padding;
    titleDisplay.y = titleY;
    this.content.addChild(titleDisplay);

    const visible = this.index
      .placed()
      .filter((entry) => {
        const y = this.contentTop + entry.y - this.scrollY;
        return y + entry.height >= -80 && y <= this.stage.height + 120;
      });
    for (const entry of visible) {
      const block = this.findBlock(entry.id);
      if (!block) continue;
      if (block.layout && block.style) {
        const blockY = this.contentTop + entry.y - this.scrollY;
        if (this.selectedId === block.block.id) {
          const selection = new Graphics()
            .roundRect(
              this.paperX + this.padding - 10,
              blockY + 1,
              this.contentWidth + 20,
              Math.max(24, block.height - 2),
              6,
            )
            .fill({ color: 0xeef4ff, alpha: 0.7 });
          this.content.addChild(selection);
        }
        if (block.block.type === "code") {
          const codeBox = new Graphics()
            .roundRect(
              block.textX - 12,
              blockY + block.marginTop - 12,
              block.textWidth + 24,
              block.layout.height + 24,
              8,
            )
            .fill({ color: 0xf9fafb })
            .stroke({ color: 0xe5e7eb, width: 1 });
          this.content.addChild(codeBox);
        }
        if (block.block.type === "quote") {
          const quoteBar = new Graphics()
            .rect(block.textX - 12, blockY + block.marginTop, 3, block.layout.height)
            .fill({ color: 0xd1d5db });
          this.content.addChild(quoteBar);
        }
        if (block.block.type === "container" && block.block.props.role === "footer") {
          const line = new Graphics()
            .rect(block.textX, blockY + 8, block.textWidth, 1)
            .fill({ color: 0xe5e7eb });
          this.content.addChild(line);
        }
        const display = createRichTextDisplay(block.layout);
        display.x = block.textX;
        display.y = blockY + block.textY;
        this.content.addChild(display);
        if (block.layout.text.length === 0 && !(this.active?.kind === "flow" && this.active.blockId === block.block.id)) {
          const placeholderLabel =
            block.block.type === "heading1" ? "Heading 1"
              : block.block.type === "heading2" ? "Heading 2"
                : block.block.type === "heading3" ? "Heading 3"
                  : block.block.type === "code" ? "Type code…"
                    : "Type '/' for commands…";
          const placeholder = createText({
            text: placeholderLabel,
            style: {
              fontFamily: block.style.fontFamily === "mono" ? "JetBrains Mono" : "Inter",
              fontSize: block.style.fontSize,
              fill: 0xc7c2b8,
            },
          });
          placeholder.x = block.textX;
          placeholder.y = blockY + block.textY;
          this.content.addChild(placeholder);
        }
        this.drawMarker(block, blockY);
      } else {
        this.drawSpecialBlock(block, this.contentTop + entry.y - this.scrollY);
      }
    }
    this.drawScrollbar();
    this.renderOverlay();
    this.stage.render();
  }

  private drawMarker(block: FlatBlock, blockY: number): void {
    if (!block.listMarker || !block.layout) return;
    const markerX = block.textX - 24;
    const lineY = blockY + block.textY + (block.layout.lines[0]?.height ?? 16) / 2;
    if (block.block.type === "todo") {
      const box = new Graphics()
        .roundRect(markerX - 3, lineY - 8, 16, 16, 4)
        .fill({ color: block.block.props.checked ? 0x0f766e : 0xffffff })
        .stroke({ color: block.block.props.checked ? 0x0f766e : 0xc7c2b8, width: 1.5 });
      this.content.addChild(box);
      if (block.block.props.checked) {
        const check = new Graphics()
          .moveTo(markerX + 1, lineY)
          .lineTo(markerX + 5, lineY + 4)
          .lineTo(markerX + 12, lineY - 4)
          .stroke({ color: 0xffffff, width: 2 });
        this.content.addChild(check);
      }
    } else if (block.block.type === "numbered") {
      const text = createText({
        text: `${block.number}.`,
        style: {
          fontFamily: '"Inter", "Noto Sans SC", sans-serif',
          fontSize: 15,
          fontWeight: 500,
          fill: 0x6b7280,
        },
      });
      text.x = markerX - 8;
      text.y = lineY - 10;
      this.content.addChild(text);
    } else {
      const bullet = new Graphics().circle(markerX + 3, lineY, 2.6).fill({ color: 0x6b7280 });
      this.content.addChild(bullet);
    }
  }

  private drawSpecialBlock(block: FlatBlock, y: number): void {
    const blockY = y;
    if (block.block.type === "divider") {
      const selected =
        this.selectedId === block.block.id
          ? new Graphics()
              .roundRect(this.paperX + this.padding - 10, blockY, this.contentWidth + 20, block.height, 6)
              .fill({ color: 0xeef4ff, alpha: 0.7 })
          : null;
      if (selected) this.content.addChild(selected);
      this.content.addChild(
        new Graphics()
          .rect(block.textX, blockY + 12, block.textWidth, 1)
          .fill({ color: 0xe5e7eb }),
      );
      return;
    }
    if (block.block.type === "container") {
      if (block.block.props.role === "footer") {
        const label = createText({
          text: "Footer",
          style: { fontFamily: "Inter", fontSize: 12, fill: 0x9ca3af },
        });
        label.x = block.textX;
        label.y = blockY;
        this.content.addChild(label);
      }
      return;
    }
    if (block.block.type === "database") {
      this.drawDatabaseBlock(block, blockY);
    }
  }

  private drawDatabaseBlock(flat: FlatBlock, y: number): void {
    const block = flat.block as DatabaseBlock;
    const width = flat.textWidth;
    const box = new Graphics()
      .roundRect(flat.textX, y, width, flat.height, 10)
      .fill({ color: 0xffffff })
      .stroke({ color: 0xe5e7eb, width: 1 });
    this.content.addChild(box);
    const title = createText({
      text: `${block.props.name.toUpperCase()}  ·  ${block.props.rows.length} ROWS`,
      style: {
        fontFamily: "Inter",
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: 0.8,
        fill: 0x6b7280,
      },
    });
    title.x = flat.textX + 16;
    title.y = y + 14;
    this.content.addChild(title);

    const fields = block.props.fields.slice(0, 4);
    const columnWidth = (width - 32) / Math.max(1, fields.length);
    for (let index = 0; index < fields.length; index += 1) {
      const field = fields[index];
      const text = createText({
        text: field.name,
        style: { fontFamily: "Inter", fontSize: 12, fontWeight: 600, fill: 0x374151 },
      });
      text.x = flat.textX + 16 + index * columnWidth;
      text.y = y + 42;
      this.content.addChild(text);
    }
    const rows = block.props.rows.slice(0, 4);
    rows.forEach((row, rowIndex) => {
      const rowY = y + 68 + rowIndex * 30;
      this.content.addChild(
        new Graphics()
          .rect(flat.textX + 16, rowY, width - 32, 1)
          .fill({ color: 0xf3f4f6 }),
      );
      fields.forEach((field, fieldIndex) => {
        const value = row.cells[field.id];
        const rendered =
          field.type === "singleSelect"
            ? field.config.options.find((option) => option.id === value)?.label ?? ""
            : field.type === "multiSelect"
              ? (Array.isArray(value) ? value.length : 0) > 0
                ? `${(value as string[]).length} selected`
                : ""
              : field.type === "checkbox"
                ? value === true ? "✓" : ""
                : value === null || value === undefined
                  ? ""
                  : String(value);
        const text = createText({
          text: rendered,
          style: { fontFamily: "Inter", fontSize: 13, fill: 0x4b5563 },
        });
        text.x = flat.textX + 16 + fieldIndex * columnWidth;
        text.y = rowY + 8;
        this.content.addChild(text);
      });
    });
    if (rows.length === 0) {
      const empty = createText({
        text: "No rows yet",
        style: { fontFamily: "Inter", fontSize: 13, fill: 0x9ca3af },
      });
      empty.x = flat.textX + 16;
      empty.y = y + 68;
      this.content.addChild(empty);
    }
  }

  private drawScrollbar(): void {
    const max = this.maxScroll();
    if (max <= 0) return;
    const trackX = this.paperX + this.paperWidth + 7;
    const trackHeight = this.stage.height - 28;
    this.background
      .roundRect(trackX, 14, 5, trackHeight, 3)
      .fill({ color: 0xe7e0d4, alpha: 0.7 });
    const thumbHeight = Math.max(36, (this.stage.height / (max + this.stage.height)) * trackHeight);
    const thumbY = 14 + (this.scrollY / max) * (trackHeight - thumbHeight);
    this.background
      .roundRect(trackX, thumbY, 5, thumbHeight, 3)
      .fill({ color: 0xb9b0a1 });
  }

  private renderOverlay(): void {
    this.overlay.clear();
    if (!this.snapshot) return;
    const active = this.active;
    if (!active) return;
    if (active.kind === "title") {
      if (!this.titleLayout) return;
      const titleY = TITLE_TOP - this.scrollY;
      const start = Math.min(active.anchor, active.focus);
      const end = Math.max(active.anchor, active.focus);
      if (start !== end) {
        for (const rect of this.titleLayout.selectionRects(start, end)) {
          this.overlay
            .rect(this.paperX + this.padding + rect.x, titleY + rect.y, rect.width, rect.height)
            .fill({ color: 0xbfdbfe, alpha: 0.55 });
        }
      }
      if (active.anchor === active.focus && this.editing && this.caretVisible) {
        const caret = this.titleLayout.caretRect(active.focus);
        this.overlay
          .rect(this.paperX + this.padding + caret.x, titleY + caret.y, 1.5, caret.height)
          .fill({ color: 0x111827 });
      }
      return;
    }
    const block = this.findBlock(active.blockId);
    if (!block || !block.layout) return;
    const placed = this.index.placed().find((entry) => entry.id === block.block.id);
    if (!placed) return;
    const blockY = this.contentTop + placed.y - this.scrollY + block.textY;
    const start = Math.min(active.anchor, active.focus);
    const end = Math.max(active.anchor, active.focus);
    if (start !== end) {
      for (const rect of block.layout.selectionRects(start, end)) {
        this.overlay
          .rect(block.textX + rect.x, blockY + rect.y, rect.width, rect.height)
          .fill({ color: 0xbfdbfe, alpha: 0.55 });
      }
    }
    if (active.anchor === active.focus && this.editing && this.caretVisible) {
      const caret = block.layout.caretRect(active.focus);
      this.overlay
        .rect(block.textX + caret.x, blockY + caret.y, 1.5, caret.height)
        .fill({ color: 0x111827 });
    }
  }

  private focusInput(): void {
    const active = this.active;
    if (!active) return;
    const canvasRect = this.stage.app.canvas.getBoundingClientRect();
    let caret: { x: number; y: number; height: number } | null = null;
    let selection: { start: number; end: number } = { start: 0, end: 0 };
    if (active.kind === "title" && this.titleLayout) {
      caret = this.titleLayout.caretRect(active.focus);
      caret = {
        x: canvasRect.left + this.paperX + this.padding + caret.x,
        y: canvasRect.top + TITLE_TOP - this.scrollY + caret.y,
        height: caret.height,
      };
      selection = { start: active.anchor, end: active.focus };
    } else if (active.kind === "flow") {
      const block = this.findBlock(active.blockId);
      const placed = this.index.placed().find((entry) => entry.id === active.blockId);
      if (block?.layout && placed) {
        const caretRect = block.layout.caretRect(active.focus);
        caret = {
          x: canvasRect.left + block.textX + caretRect.x,
          y: canvasRect.top + this.contentTop + placed.y - this.scrollY + block.textY + caretRect.y,
          height: caretRect.height,
        };
        selection = { start: active.anchor, end: active.focus };
      }
    }
    if (caret) this.input.focus(caret, selection);
  }

  private emitState(): void {
    const block = this.activeBlock();
    const marks: TextMarks = {};
    if (block && this.active?.kind === "flow") {
      const start = Math.min(this.active.anchor, this.active.focus);
      const end = Math.max(this.active.anchor, this.active.focus);
      if (start !== end) {
        for (const mark of ["bold", "italic", "underline", "strike", "code"] as const) {
          if (this.selectionHasMark(this.findBlock(block.id)!, start, end, mark)) marks[mark] = true;
        }
      }
    }
    const state: DocumentUiState = {
      title: this.snapshot?.manifest.title ?? "",
      blockType: block?.type ?? "none",
      marks,
      canUndo: this.undoManager.canUndo(),
      canRedo: this.undoManager.canRedo(),
      activeBlockId: this.selectedId,
      blockCount: this.blocks.length,
    };
    const key = JSON.stringify(state);
    if (key === this.lastStateKey) return;
    this.lastStateKey = key;
    this.onState(state);
  }
}

