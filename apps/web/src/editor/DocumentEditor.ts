import { Container, Graphics, Text } from "pixi.js";
import { createText } from "./pixiText.js";
import {
  LoroDoc,
  UndoManager,
  type LoroEventBatch,
  type LoroText,
  type LoroTreeNode,
  type TreeID,
} from "loro-crdt";
import type {
  DatabaseBlock,
  DeltaOp,
  DocumentCommand,
  DocumentSnapshot,
  FlowBlock,
  FlowReadCache,
  TextFlowType,
  TextMarks,
} from "@visionary/core";
import {
  BlockCommandError,
  applyTextDeltaDiff,
  defaultDatabaseData,
  deltaFromLoroText,
  executeCommand,
  createComment,
  deleteComment,
  materializeSnapshot,
  newBlockId,
  readComments,
  readFlowBlock,
  resolveCommentRange,
  rootTitle,
  paragraphBlock,
  setCommentResolved,
  type CommentRecord,
} from "@visionary/core";
import { localIdentity, type PeerPresence } from "@/collab/session";
import {
  encodeDocPoint,
  insertedAtCaret,
  relocatedOffset,
  resolveDocPoint,
  type DocPresencePoint,
  type DocSelectionPresence,
  type DocumentPresence,
} from "@/collab/docPresence.js";
import {
  FlowLayoutIndex,
  TextInputController,
  createCanvasMeasure,
  flowTextStyle,
  layoutRichText,
  layoutRichTextIncremental,
  nextBoundary,
  previousBoundary,
  wordRangeAt,
  type BlockTextStyle,
  type LayoutLine,
  type PlacedFlowEntry,
  type RichTextLayout,
  type TextInputHost,
} from "@visionary/pixi-editor";
import { createRichTextDisplay, updateRichTextDisplay } from "./textRender.js";
import { screenToLocal, type PixiStage } from "./pixi.js";
import { normalizeLinkUrl } from "@/interaction/documentLink";
import { COMMAND_PALETTE_EVENT } from "@/interaction/keyboard";

export type SlashOptionId =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulleted"
  | "numbered"
  | "todo"
  | "quote"
  | "code"
  | "divider"
  | "database";

export interface SlashCommandOption {
  id: SlashOptionId;
  label: string;
  description: string;
  shortcut: string;
}

export interface SlashMenuState {
  blockId: string;
  query: string;
  selectedIndex: number;
  x: number;
  y: number;
  options: SlashCommandOption[];
}

export interface TextSelectionBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type DocumentSelectionKind = "none" | "title" | "text" | "blocks";

export interface DocumentCaret {
  blockId: string | null;
  offset: number;
  line: number;
  column: number;
}

type CrossBlockRange = {
  anchorBlockId: string;
  anchorOffset: number;
  focusBlockId: string;
  focusOffset: number;
};

export interface BlockMenuState {
  blockId: string;
  x: number;
  y: number;
}

export interface ContextMenuState {
  x: number;
  y: number;
  kind: "text" | "blocks" | "title";
}

export interface DocumentCommentView {
  id: string;
  authorName: string;
  body: string;
  quote: string;
  resolved: boolean;
  orphaned: boolean;
  createdAt: number;
}

export interface DocumentUiState {
  title: string;
  blockType: string;
  comments: DocumentCommentView[];
  marks: TextMarks;
  canUndo: boolean;
  canRedo: boolean;
  activeBlockId: string | null;
  blockCount: number;
  slash: SlashMenuState | null;
  selection: TextSelectionBox | null;
  blockMenu: BlockMenuState | null;
  contextMenu: ContextMenuState | null;
  selectionKind: DocumentSelectionKind;
  selectedBlockIds: string[];
  selectedCharacters: number;
  selectedWords: number;
  selectedLines: number;
  selectionPercent: number;
  selectionAnchor: { blockId: string | null; offset: number; order: number | null } | null;
  selectionFocus: { blockId: string | null; offset: number; order: number | null } | null;
  wordCount: number;
  characterCount: number;
  caret: DocumentCaret | null;
  align: "left" | "center" | "right";
  indent: number;
  composing: boolean;
  editing: boolean;
  activeBlockOrder: number | null;
  blockRange: { start: number; end: number } | null;
  selectionDirection: "forward" | "backward" | "none";
  scrollPercent: number;
}

const SLASH_OPTIONS: SlashCommandOption[] = [
  { id: "paragraph", label: "Text", description: "Plain paragraph", shortcut: "/text" },
  { id: "heading1", label: "Heading 1", description: "Large section heading", shortcut: "/h1" },
  { id: "heading2", label: "Heading 2", description: "Medium section heading", shortcut: "/h2" },
  { id: "heading3", label: "Heading 3", description: "Small section heading", shortcut: "/h3" },
  { id: "bulleted", label: "Bulleted list", description: "Simple unordered list", shortcut: "/bullet" },
  { id: "numbered", label: "Numbered list", description: "Ordered sequence", shortcut: "/number" },
  { id: "todo", label: "To-do", description: "Track a task", shortcut: "/todo" },
  { id: "quote", label: "Quote", description: "Set text apart", shortcut: "/quote" },
  { id: "code", label: "Code", description: "Monospace code block", shortcut: "/code" },
  { id: "divider", label: "Divider", description: "Visual separator", shortcut: "/divider" },
  { id: "database", label: "Table", description: "Embed a database", shortcut: "/table" },
];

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
  characterCount: number;
  wordCount: number;
}

type ActiveText =
  | { kind: "title"; anchor: number; focus: number }
  | { kind: "flow"; blockId: string; anchor: number; focus: number };

const PAPER_MAX_WIDTH = 860;
const TITLE_TEXT_OWNER = "__title__";
/** Selection bursts collapse to one awareness publish, below the sync ack. */
const PRESENCE_PUBLISH_DELAY = 140;
const EMPTY_DIRTY: ReadonlySet<string> = new Set();
const TITLE_FONT_SIZE = 48;
const TITLE_TOP = 64;
const UNDO_MERGE_INTERVAL_MS = 600;
const FLOW_SPEC = {
  paragraph: { top: 4, bottom: 4 },
  heading1: { top: 24, bottom: 8 },
  heading2: { top: 20, bottom: 6 },
  heading3: { top: 16, bottom: 4 },
  quote: { top: 4, bottom: 4 },
  code: { top: 8, bottom: 8 },
  bulleted: { top: 4, bottom: 4 },
  numbered: { top: 4, bottom: 4 },
  todo: { top: 4, bottom: 4 },
} as const;

function textOf(source: FlowBlock | DeltaOp[] | undefined): string {
  if (!source) return "";
  if (Array.isArray(source)) return source.map((op) => op.insert).join("");
  return "text" in source ? source.text.map((op) => op.insert).join("") : "";
}

const wordSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;

function countWords(text: string): number {
  if (!text.trim()) return 0;
  if (wordSegmenter) {
    let count = 0;
    for (const segment of wordSegmenter.segment(text)) {
      if (segment.isWordLike) count += 1;
    }
    return count;
  }
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function countCharacters(text: string): number {
  return Array.from(text).length;
}

function blockText(block: FlowBlock): string {
  return "text" in block ? textOf(block) : "";
}

/** Content-exact mark identity for the layout reuse cache, without JSON. */
function deltaAttributesKey(delta: DeltaOp[]): string {
  let key = "";
  for (const op of delta) {
    const marks = op.attributes;
    if (!marks) continue;
    key += `${op.insert.length}:${marks.bold ? 1 : 0}${marks.italic ? 1 : 0}${marks.underline ? 1 : 0}${marks.strike ? 1 : 0}${marks.code ? 1 : 0}`;
    if (marks.fontSize !== undefined) key += `f${marks.fontSize}`;
    if (marks.link !== undefined) key += `l${marks.link.length}:${marks.link}`;
    if (marks.color !== undefined) key += `c${marks.color.length}:${marks.color}`;
    key += "\u0000";
  }
  return key;
}

function paintCodeBackground(
  graphics: Graphics,
  textX: number,
  marginTop: number,
  textWidth: number,
  height: number,
): void {
  graphics
    .clear()
    .roundRect(textX - 12, marginTop - 12, textWidth + 24, height + 24, 8)
    .fill({ color: 0xeff2e8 })
    .stroke({ color: 0xe1e6df, width: 1 });
}

function paintQuoteLine(graphics: Graphics, textX: number, marginTop: number, height: number): void {
  graphics
    .clear()
    .rect(textX - 12, marginTop, 3, height)
    .fill({ color: 0xc5ccb6 });
}

function paintFooterLine(graphics: Graphics, textX: number, textWidth: number): void {
  graphics
    .clear()
    .rect(textX, 8, textWidth, 1)
    .fill({ color: 0xe1e6df });
}

interface LocalOriginPoint {
  blockId: string | null;
  offset: number;
  text: string;
}

interface LocalSelectionOrigin {
  anchor: LocalOriginPoint;
  focus: LocalOriginPoint;
}

interface BlockViewMeta {
  blockType: string;
  display: Container | undefined;
  firstLine: number;
  lastLine: number;
  codeBackground?: Graphics;
  quoteLine?: Graphics;
  footerLine?: Graphics;
  placeholder?: Text;
  marker?: Container;
}

export class DocumentEditor implements TextInputHost {
  private readonly stage: PixiStage;
  private readonly doc: LoroDoc;
  private readonly documentId: string;
  private readonly input = new TextInputController();
  private readonly undoManager: UndoManager;
  private readonly measure = createCanvasMeasure();
  private readonly onState: (state: DocumentUiState) => void;
  private readonly onPresence: (presence: DocumentPresence) => void;
  private readonly onLinkRequest: (() => void) | null;
  private snapshot: DocumentSnapshot | null = null;
  private blocks: FlatBlock[] = [];
  private index = new FlowLayoutIndex();
  private titleLayout: RichTextLayout | null = null;
  private active: ActiveText | null = null;
  private docRange: CrossBlockRange | null = null;
  private selectedIds: string[] = [];
  private blockSelectionAnchor: string | null = null;
  private marquee: {
    startX: number;
    startY: number;
    x: number;
    y: number;
    moved: boolean;
    base: string[];
    startBlockId: string | null;
  } | null = null;
  private composing = false;
  private statsDirty = true;
  private words = 0;
  private characters = 0;
  private titleWordCount = 0;
  private titleCharacterCount = 0;
  private totalWordCount = 0;
  private totalCharacterCount = 0;
  private autoScrollFrame: number | null = null;
  private autoScrollDirection: -1 | 0 | 1 = 0;
  private selectionPoint: { x: number; y: number } | null = null;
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
  private unsubscribeResize: (() => void) | null = null;
  private cleanups: (() => void)[] = [];
  private lastStateKey = "";
  private destroyed = false;
  private readonly root = new Container();
  private readonly background = new Graphics();
  // The scrollbar changes on every scroll frame while the paper sheet only
  // changes on resize, so it lives on its own Graphics to stay cheap.
  private readonly scrollbar = new Graphics();
  private readonly selectionHighlights = new Graphics();
  private backgroundSize = 0;
  private backgroundHeight = 0;
  // Reused by render() so scrolling allocates no entries or ids.
  private visibleEntries: PlacedFlowEntry[] = [];
  private readonly visibleIds = new Set<string>();
  private readonly selectedIdSet = new Set<string>();
  // Hover affordances are cached and repositioned, not rebuilt every frame.
  private hoverControls: Container | null = null;
  private readonly content = new Container();
  private readonly hoverLayer = new Container();
  private readonly overlay = new Graphics();
  private readonly peerLayer = new Container();
  private readonly peerGraphics = new Graphics();
  private readonly peerLabels = new Container();
  private readonly peerLabelViews = new Map<string, Text>();
  private readonly textContainerOwners = new Map<string, string>();
  private readonly blockTexts = new Map<string, LoroText>();
  private peers: PeerPresence[] = [];
  private localSelection: DocSelectionPresence | null = null;
  private localOrigin: LocalSelectionOrigin | null = null;
  private lastPresenceKey = "";
  private presenceTimer: number | null = null;
  private pendingPresence: DocumentPresence | null = null;
  private sentPresenceKey = "";
  private suppressPresence = false;
  private pendingFocusAfterComposition = false;
  private readonly compositionLayer = new Container();
  private readonly blockViews = new Map<string, Container>();
  private readonly blockViewMeta = new WeakMap<Container, BlockViewMeta>();
  private blockById = new Map<string, FlatBlock>();
  private readonly textLayouts = new Map<string, RichTextLayout>();
  private readonly textLayoutKeys = new Map<string, string>();
  private readonly textCounts = new Map<string, { characters: number; words: number }>();
  private readonly layoutDirty = new Set<string>();
  private comments: CommentRecord[] = [];
  private readonly commentRanges = new Map<string, { start: number; end: number }>();
  private titleView: Container | null = null;
  private dropLabel: Text | null = null;
  private compositionText: string | null = null;
  private slash: SlashMenuState | null = null;
  private manualSlashStart: number | null = null;
  private blockMenu: BlockMenuState | null = null;
  private contextMenu: ContextMenuState | null = null;
  private hoveredId: string | null = null;
  private textSelecting: { kind: "title" | "flow"; blockId?: string; anchor: number } | null = null;
  private drag: {
    id: string;
    ids: string[];
    startX: number;
    startY: number;
    moved: boolean;
    target: { id: string; side: "before" | "after" } | null;
  } | null = null;

  private get selectedId(): string | null {
    return this.selectedIds[this.selectedIds.length - 1] ?? null;
  }

  private set selectedId(id: string | null) {
    this.selectedIds = id ? [id] : [];
    this.blockSelectionAnchor = id;
  }

  constructor(
    stage: PixiStage,
    doc: LoroDoc,
    documentId: string,
    onState: (state: DocumentUiState) => void,
    onPresence: (presence: DocumentPresence) => void,
    onLinkRequest?: () => void,
  ) {
    this.stage = stage;
    this.doc = doc;
    this.documentId = documentId;
    this.onState = onState;
    this.onPresence = onPresence;
    this.onLinkRequest = onLinkRequest ?? null;
    this.undoManager = new UndoManager(doc, {
      mergeInterval: UNDO_MERGE_INTERVAL_MS,
      maxUndoSteps: 200,
      excludeOriginPrefixes: ["comment:"],
    });
    this.input.attach(this);
    const canvas = stage.app.canvas;
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "application");
    canvas.setAttribute("aria-label", "Document canvas");
    stage.app.stage.addChild(this.root);
    this.peerLayer.addChild(this.peerGraphics, this.peerLabels);
    this.peerLayer.eventMode = "none";
    this.peerLabels.eventMode = "none";
    this.root.addChild(this.background, this.selectionHighlights, this.content, this.hoverLayer, this.overlay, this.peerLayer, this.compositionLayer, this.scrollbar);
    this.bindPointer();
    this.bindBlockSelectionKeyboard();
    this.unsubscribeResize = this.stage.onResize(() => {
      if (this.destroyed || !this.snapshot) return;
      this.layout();
      this.render(this.layoutDirty);
      this.emitState();
    });
    this.unsubscribe = doc.subscribe((batch) => this.handleLoroBatch(batch));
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
    if (this.presenceTimer !== null) window.clearTimeout(this.presenceTimer);
    this.presenceTimer = null;
    if (this.autoScrollFrame !== null) cancelAnimationFrame(this.autoScrollFrame);
    this.unsubscribe?.();
    this.unsubscribeResize?.();
    for (const cleanup of this.cleanups) cleanup();
    this.input.destroy();
    this.stage.app.stage.removeChild(this.root);
    this.root.destroy({ children: true });
  }

  get activeText(): ActiveText | null {
    return this.active;
  }

  refocus(): void {
    if (this.docRange) {
      const wasEditing = this.editing;
      this.editing = true;
      this.caretVisible = true;
      this.focusDocRangeInput();
      this.renderOverlay();
      this.stage.render();
      if (!wasEditing) this.emitState();
      return;
    }
    if (!this.active) {
      const wasEditing = this.editing;
      this.focusSurface();
      if (wasEditing) this.emitState();
      return;
    }
    const wasEditing = this.editing;
    this.editing = true;
    this.caretVisible = true;
    this.focusInput();
    this.renderOverlay();
    this.stage.render();
    if (!wasEditing) this.emitState();
  }

  focusSurface(): void {
    this.editing = false;
    this.input.blur();
    const canvas = this.stage.app.canvas;
    if (canvas.isConnected) canvas.focus({ preventScroll: true });
    this.renderOverlay();
    this.stage.render();
  }

  hasTextSelection(): boolean {
    if (this.docRange) return this.rangeSegments().length > 0;
    return this.active?.kind === "flow" && this.active.anchor !== this.active.focus;
  }

  commitCompositionAndInput(): void {
    this.input.commitComposition();
  }

  blockTypeOf(blockId: string): string | null {
    return this.findBlock(blockId)?.block.type ?? null;
  }

  blur(): void {
    const wasEditing = this.editing;
    this.editing = false;
    this.closeSlash();
    this.input.blur();
    this.renderOverlay();
    this.stage.render();
    if (wasEditing) this.emitState();
  }

  scrollTo(blockId: string): void {
    const y = this.index.getY(blockId);
    if (y === undefined) return;
    this.scrollY = Math.max(0, this.contentTop + y - 120);
    this.render();
    this.emitState();
  }

  private executeBatch(commands: DocumentCommand[]) {
    if (commands.length === 0) return null;
    return executeCommand(this.doc, { kind: "batch", commands });
  }

  setBlockType(type: TextFlowType | "todo"): void {
    if (this.active?.kind === "title" && !this.docRange) return;
    if (this.docRange) {
      const commands: DocumentCommand[] = [];
      const seen = new Set<string>();
      for (const { flat } of this.rangeSegments()) {
        if (seen.has(flat.block.id)) continue;
        seen.add(flat.block.id);
        commands.push({
          kind: "updateFlowBlock",
          blockId: flat.block.id,
          blockType: type,
          ...(type === "todo" ? { checked: false } : {}),
        });
      }
      this.executeBatch(commands);
      this.refresh();
      this.refocus();
      return;
    }
    const block = this.activeBlock();
    if (!block) {
      const selected = this.active?.kind === "title" ? [] : this.topLevelSelectedBlocks();
      const targets = selected.filter(
        (item) =>
          item.block.type !== "database" &&
          item.block.type !== "divider" &&
          item.block.type !== "container",
      );
      if (selected.length > 0) {
        if (targets.length > 0) {
          this.executeBatch(
            targets.map((item) => ({
              kind: "updateFlowBlock",
              blockId: item.block.id,
              blockType: type,
              ...(type === "todo" ? { checked: false } : {}),
            })),
          );
          this.refresh();
        }
        return;
      }
      this.insertBlock(type);
      return;
    }
    if (block.type === "database" || block.type === "divider" || block.type === "container") return;
    executeCommand(this.doc, {
      kind: "updateFlowBlock",
      blockId: block.id,
      blockType: type,
      ...(type === "todo" ? { checked: false } : {}),
    });
    this.render();
    this.refocus();
  }

  insertBlock(
    type: TextFlowType | "todo" | "divider" | "container" | "database",
    afterBlockId?: string,
  ): string {
    const active = this.active;
    const afterId =
      afterBlockId ?? (active?.kind === "flow" ? active.blockId : null);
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
    const afterFlat = afterId ? this.findBlock(afterId) : undefined;
    executeCommand(this.doc, {
      kind: "insertFlowBlock",
      block,
      ...(afterId ? { afterId } : {}),
      ...(afterFlat?.parentId ? { parentId: afterFlat.parentId } : {}),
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
    return block.id;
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
    if (this.docRange) {
      const segments = this.rangeSegments();
      if (segments.length === 0) return;
      const allMarked = this.rangeHasMark(mark);
      const commands: DocumentCommand[] = segments.map(({ flat, start, end }) =>
        allMarked
          ? {
              kind: "unmarkText",
              target: { kind: "flow", blockId: flat.block.id },
              start,
              end,
              marks: [mark],
            }
          : {
              kind: "markText",
              target: { kind: "flow", blockId: flat.block.id },
              start,
              end,
              marks: { [mark]: true },
            },
      );
      this.executeBatch(commands);
      this.render();
      this.emitState();
      this.stage.render();
      this.refocus();
      return;
    }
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
    this.render();
    this.refocus();
  }

  setTextColor(color: string): void {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return;
    if (this.docRange) {
      this.executeBatch(
        this.rangeSegments().map(({ flat, start, end }) => ({
          kind: "markText",
          target: { kind: "flow", blockId: flat.block.id },
          start,
          end,
          marks: { color },
        })),
      );
      this.render();
      this.emitState();
      this.stage.render();
      this.refocus();
      return;
    }
    const active = this.active;
    if (!active || active.kind !== "flow") return;
    const block = this.findBlock(active.blockId);
    if (!block) return;
    const start = Math.min(active.anchor, active.focus);
    const end = Math.max(active.anchor, active.focus);
    if (start === end) return;
    executeCommand(this.doc, {
      kind: "markText",
      target: { kind: "flow", blockId: block.block.id },
      start,
      end,
      marks: { color },
    });
    this.render();
    this.refocus();
  }

  clearTextFormatting(): void {
    const marks: (keyof TextMarks)[] = ["bold", "italic", "underline", "strike", "code", "link", "color"];
    const commands: DocumentCommand[] = [];
    if (this.docRange) {
      for (const { flat, start, end } of this.rangeSegments()) {
        commands.push({
          kind: "unmarkText",
          target: { kind: "flow", blockId: flat.block.id },
          start,
          end,
          marks,
        });
      }
    } else {
      const active = this.active;
      if (!active || active.kind !== "flow") return;
      const start = Math.min(active.anchor, active.focus);
      const end = Math.max(active.anchor, active.focus);
      if (start === end) return;
      commands.push({
        kind: "unmarkText",
        target: { kind: "flow", blockId: active.blockId },
        start,
        end,
        marks,
      });
    }
    if (commands.length === 0) return;
    this.executeBatch(commands);
    this.render();
    this.emitState();
    this.stage.render();
    this.refocus();
  }

  setLink(url: string | null): void {
    let value: string | null = null;
    if (url !== null) {
      const normalized = normalizeLinkUrl(url);
      if (!normalized.valid) return;
      value = normalized.url;
    }
    if (this.docRange) {
      const commands: DocumentCommand[] = this.rangeSegments().map(({ flat, start, end }) =>
        value === null
          ? {
              kind: "unmarkText",
              target: { kind: "flow", blockId: flat.block.id },
              start,
              end,
              marks: ["link"],
            }
          : {
              kind: "markText",
              target: { kind: "flow", blockId: flat.block.id },
              start,
              end,
              marks: { link: value },
            },
      );
      this.executeBatch(commands);
      this.render();
      this.emitState();
      this.stage.render();
      this.refocus();
      return;
    }
    const active = this.active;
    if (!active || active.kind !== "flow") return;
    const block = this.findBlock(active.blockId);
    if (!block) return;
    const start = Math.min(active.anchor, active.focus);
    const end = Math.max(active.anchor, active.focus);
    if (start === end) return;
    if (value === null) {
      executeCommand(this.doc, {
        kind: "unmarkText",
        target: { kind: "flow", blockId: block.block.id },
        start,
        end,
        marks: ["link"],
      });
    } else {
      executeCommand(this.doc, {
        kind: "markText",
        target: { kind: "flow", blockId: block.block.id },
        start,
        end,
        marks: { link: value },
      });
    }
    this.render();
    this.refocus();
  }

  convertBlock(id: string, type: TextFlowType | "todo"): void {
    const block = this.findBlock(id);
    if (!block || block.block.type === "database" || block.block.type === "divider" || block.block.type === "container") {
      return;
    }
    try {
      executeCommand(this.doc, {
        kind: "updateFlowBlock",
        blockId: id,
        blockType: type,
      });
      this.blockMenu = null;
      this.selectedId = id;
      this.refresh();
    } catch (error) {
      if (!(error instanceof BlockCommandError)) throw error;
    }
  }


  selectTitleAll(): void {
    const text = this.snapshot?.manifest.title ?? "";
    this.docRange = null;
    this.selectedIds = [];
    this.blockSelectionAnchor = null;
    this.active = { kind: "title", anchor: 0, focus: text.length };
    this.editing = true;
    this.render();
    this.refocus();
    this.emitState();
  }

  clearBlockSelection(): void {
    if (this.selectedIds.length === 0 && !this.docRange) return;
    this.docRange = null;
    this.selectedIds = [];
    this.blockSelectionAnchor = null;
    this.active = null;
    this.editing = false;
    this.input.blur();
    this.render();
    this.emitState();
    this.focusSurface();
  }

  editBlockSelection(): void {
    const target = this.topLevelSelectedBlocks().at(-1);
    if (!target || !("text" in target.block)) return;
    this.editBlock(target.block.id);
  }

  editBlock(id: string): void {
    const target = this.findBlock(id);
    if (!target || !("text" in target.block)) return;
    const length = textOf(target.block).length;
    this.selectedIds = [target.block.id];
    this.blockSelectionAnchor = target.block.id;
    this.active = { kind: "flow", blockId: target.block.id, anchor: length, focus: length };
    this.editing = true;
    this.render();
    this.refocus();
    this.emitState();
  }

  deleteTextSelection(): void {
    if (this.docRange) {
      this.deleteDocRange();
      return;
    }
    if (!this.active || this.active.anchor === this.active.focus) return;
    this.deleteSelection();
  }

  private deleteDocRange(): void {
    this.replaceDocRange(null);
  }

  private replaceDocRangeWithText(text: string): void {
    this.replaceDocRange(text);
  }

  private replaceDocRange(insert: string | null): void {
    const range = this.docRange;
    if (!range) return;
    const merged = this.replaceCrossBlockRange(range, insert);
    if (merged) {
      this.docRange = null;
      this.selectedIds = [];
      this.blockSelectionAnchor = null;
      this.active = {
        kind: "flow",
        blockId: merged.blockId,
        anchor: merged.caret,
        focus: merged.caret,
      };
      this.editing = true;
      this.refresh();
      this.refocus();
      return;
    }
    const segments = this.rangeSegments();
    const edits: {
      blockId: string;
      start: number;
      end: number;
      insert: string;
    }[] = [];
    for (const { flat, start, end } of segments) {
      if (end <= start) continue;
      edits.push({ blockId: flat.block.id, start, end, insert: "" });
    }
    if (insert !== null && insert.length > 0) {
      edits.push({
        blockId: range.anchorBlockId,
        start: range.anchorOffset,
        end: range.anchorOffset,
        insert,
      });
    }
    const caret = range.anchorOffset + (insert?.length ?? 0);
    if (edits.length > 0) {
      executeCommand(this.doc, { kind: "replaceFlowRange", edits });
    }
    this.docRange = null;
    this.selectedIds = [];
    this.blockSelectionAnchor = null;
    this.active = {
      kind: "flow",
      blockId: range.anchorBlockId,
      anchor: caret,
      focus: caret,
    };
    this.editing = true;
    this.refresh();
    this.refocus();
  }

  /**
   * A selection that spans sibling text blocks is a single replacement, not one
   * edit per block: drop the selected tails, delete the blocks between, then
   * merge the tail of the last block into the first. Batched so undo restores
   * the whole operation at once.
   */
  private replaceCrossBlockRange(
    range: CrossBlockRange,
    insert: string | null,
  ): { blockId: string; caret: number } | null {
    const anchor = this.findBlock(range.anchorBlockId);
    const focus = this.findBlock(range.focusBlockId);
    if (
      !anchor ||
      !focus ||
      anchor.block.id === focus.block.id ||
      anchor.parentId !== focus.parentId ||
      !("text" in anchor.block) ||
      !("text" in focus.block)
    ) {
      return null;
    }
    const forward = anchor.order < focus.order;
    const start = forward ? anchor : focus;
    const end = forward ? focus : anchor;
    if (!("text" in start.block) || !("text" in end.block)) return null;
    const startLength = textOf(start.block).length;
    const endLength = textOf(end.block).length;
    const startOffset = Math.min(forward ? range.anchorOffset : range.focusOffset, startLength);
    const endOffset = Math.min(forward ? range.focusOffset : range.anchorOffset, endLength);
    const inserted = insert ?? "";
    const commands: DocumentCommand[] = [];
    if (startOffset < startLength) {
      commands.push({
        kind: "replaceText",
        target: { kind: "flow", blockId: start.block.id },
        start: startOffset,
        end: startLength,
        insert: "",
      });
    }
    if (inserted.length > 0) {
      commands.push({
        kind: "replaceText",
        target: { kind: "flow", blockId: start.block.id },
        start: startOffset,
        end: startOffset,
        insert: inserted,
      });
    }
    if (endOffset > 0) {
      commands.push({
        kind: "replaceText",
        target: { kind: "flow", blockId: end.block.id },
        start: 0,
        end: endOffset,
        insert: "",
      });
    }
    const between = this.blocks.slice(start.order + 1, end.order);
    const betweenIds = new Set(between.map((flat) => flat.block.id));
    for (let index = between.length - 1; index >= 0; index -= 1) {
      const flat = between[index];
      if (!flat || (flat.parentId && betweenIds.has(flat.parentId))) continue;
      commands.push({ kind: "deleteFlowBlock", blockId: flat.block.id });
    }
    commands.push({ kind: "mergeFlowBlock", blockId: end.block.id });
    this.executeBatch(commands);
    return { blockId: start.block.id, caret: startOffset + inserted.length };
  }

  deleteBlockSelection(): void {
    const selected = this.topLevelSelectedBlocks();
    if (selected.length === 0) return;
    const deletedIds = new Set<string>();
    for (const item of selected) {
      for (let index = item.order; index <= this.subtreeEndOrder(item); index += 1) {
        deletedIds.add(this.blocks[index].block.id);
      }
    }
    const lastOrder = Math.max(...selected.map((item) => this.subtreeEndOrder(item)));
    const firstOrder = Math.min(...selected.map((item) => item.order));
    const fallback =
      this.blocks.find((item) => item.order > lastOrder && !deletedIds.has(item.block.id)) ??
      this.blocks
        .filter((item) => item.order < firstOrder && !deletedIds.has(item.block.id))
        .at(-1) ??
      null;
    const commands: DocumentCommand[] = [...selected]
      .sort((a, b) => b.order - a.order)
      .map((item) => ({ kind: "deleteFlowBlock", blockId: item.block.id }));
    this.executeBatch(commands);
    this.selectedIds = [];
    this.blockSelectionAnchor = null;
    this.active = null;
    this.editing = false;
    this.input.blur();
    this.refresh();
    if (fallback && this.findBlock(fallback.block.id)) {
      this.selectedIds = [fallback.block.id];
      this.blockSelectionAnchor = fallback.block.id;
      this.render();
      this.emitState();
    }
    this.focusSurface();
  }

  duplicateBlockSelection(): void {
    const selected = this.topLevelSelectedBlocks();
    if (selected.length === 0) return;
    const commands: DocumentCommand[] = selected.map((item) => ({
      kind: "duplicateFlowBlock",
      blockId: item.block.id,
    }));
    const result = this.executeBatch(commands);
    const created = result?.newBlockIds ?? [];
    if (created.length === 0) return;
    this.selectedIds = created;
    this.blockSelectionAnchor = created[0] ?? null;
    this.active = null;
    this.editing = false;
    this.input.blur();
    this.refresh();
    this.focusSurface();
  }

  setSelectionAlign(align: "left" | "center" | "right"): void {
    if (this.docRange) {
      const commands: DocumentCommand[] = [];
      const seen = new Set<string>();
      for (const { flat } of this.rangeSegments()) {
        if (seen.has(flat.block.id)) continue;
        seen.add(flat.block.id);
        commands.push({ kind: "updateFlowBlock", blockId: flat.block.id, align });
      }
      this.executeBatch(commands);
      this.refresh();
      this.refocus();
      return;
    }
    const targets = this.active?.kind === "flow"
      ? [this.findBlock(this.active.blockId)].filter((item): item is FlatBlock => Boolean(item))
      : this.topLevelSelectedBlocks();
    const candidates = targets.filter(
      (item) =>
        item.block.type !== "database" &&
        item.block.type !== "divider" &&
        item.block.type !== "container",
    );
    if (candidates.length === 0) return;
    this.executeBatch(
      candidates.map((item) => ({
        kind: "updateFlowBlock",
        blockId: item.block.id,
        align,
      })),
    );
    this.refresh();
    if (this.active) this.refocus();
    else this.focusSurface();
  }

  moveBlockSelection(direction: -1 | 1, extend = false): void {
    if (this.selectedIds.length === 0) return;
    if (extend) {
      const anchorId = this.blockSelectionAnchor ?? this.selectedIds[0];
      const edgeId = direction > 0 ? this.selectedIds[this.selectedIds.length - 1] : this.selectedIds[0];
      const edge = this.findBlock(edgeId);
      if (!edge) return;
      const next = this.blocks[edge.order + direction];
      if (!next) return;
      this.selectBlockIds(this.blockIdsBetween(anchorId, next.block.id), anchorId);
      return;
    }
    const current = this.findBlock(this.selectedIds[this.selectedIds.length - 1]);
    if (!current) return;
    const next = this.blocks[current.order + direction];
    if (!next) return;
    this.selectedIds = [next.block.id];
    this.blockSelectionAnchor = next.block.id;
    this.active = null;
    this.editing = false;
    this.input.blur();
    this.render();
    this.emitState();
    this.focusSurface();
  }

  selectAllBlocks(): void {
    if (this.blocks.length === 0) return;
    this.docRange = null;
    this.selectedIds = this.blocks.map((item) => item.block.id);
    this.blockSelectionAnchor = this.blocks[0]?.block.id ?? null;
    this.active = null;
    this.editing = false;
    this.input.blur();
    this.render();
    this.emitState();
    this.focusSurface();
  }

  private orderedSelectedBlocks(): FlatBlock[] {
    const selected = new Set(this.selectedIds);
    return this.blocks.filter((item) => selected.has(item.block.id));
  }

  private topLevelSelectedBlocks(): FlatBlock[] {
    this.selectedIdSet.clear();
    for (const id of this.selectedIds) this.selectedIdSet.add(id);
    return this.blocks.filter(
      (item) => this.selectedIdSet.has(item.block.id) && !this.hasSelectedAncestor(item, this.selectedIdSet),
    );
  }

  private subtreeEndOrder(block: FlatBlock): number {
    let end = block.order;
    for (let index = block.order + 1; index < this.blocks.length; index += 1) {
      if (this.blocks[index].depth <= block.depth) break;
      end = index;
    }
    return end;
  }

  private hasSelectedAncestor(block: FlatBlock, selected: Set<string>): boolean {
    let parentId = block.parentId;
    while (parentId) {
      if (selected.has(parentId)) return true;
      parentId = this.findBlock(parentId)?.parentId ?? null;
    }
    return false;
  }

  private blockIdsBetween(anchorId: string, focusId: string): string[] {
    const anchor = this.findBlock(anchorId);
    const focus = this.findBlock(focusId);
    if (!anchor || !focus) return [];
    const start = Math.min(anchor.order, focus.order);
    const end = Math.max(anchor.order, focus.order);
    return this.blocks.slice(start, end + 1).map((item) => item.block.id);
  }

  private selectBlockIds(ids: string[], anchorId: string | null): void {
    const selected = new Set(ids);
    this.docRange = null;
    this.selectedIds = this.blocks.filter((item) => selected.has(item.block.id)).map((item) => item.block.id);
    this.blockSelectionAnchor = anchorId && selected.has(anchorId) ? anchorId : this.selectedIds[0] ?? null;
    this.active = null;
    this.editing = false;
    this.input.blur();
    this.render();
    this.emitState();
    this.focusSurface();
  }

  private beginBlockMarquee(point: { x: number; y: number }, additive: boolean): void {
    this.docRange = null;
    const contentY = point.y + this.scrollY - this.contentTop;
    const startBlockId = this.index.entryAt(contentY)?.id ?? null;
    this.marquee = {
      startX: point.x,
      startY: point.y,
      x: point.x,
      y: point.y,
      moved: false,
      base: additive ? [...this.selectedIds] : [],
      startBlockId,
    };
    if (!additive) this.selectedIds = [];
    this.blockSelectionAnchor = startBlockId;
    this.active = null;
    this.editing = false;
    this.closeSlash();
    this.input.blur();
    this.render();
    this.emitState();
  }

  private updateBlockMarquee(point: { x: number; y: number }): void {
    if (!this.marquee) return;
    if (Math.hypot(point.x - this.marquee.startX, point.y - this.marquee.startY) > 8) {
      this.marquee.moved = true;
    }
    this.marquee.x = point.x;
    this.marquee.y = point.y;
    if (!this.marquee.moved) {
      this.render();
      return;
    }
    const top = Math.min(this.marquee.startY, this.marquee.y);
    const bottom = Math.max(this.marquee.startY, this.marquee.y);
    const topContent = Math.max(0, top + this.scrollY - this.contentTop);
    const bottomContent = Math.max(0, bottom + this.scrollY - this.contentTop);
    const inBand = this.index
      .visibleRange(topContent, bottomContent)
      .filter((entry) => entry.y < bottomContent && entry.y + entry.height > topContent)
      .map((entry) => this.findBlock(entry.id))
      .filter((item): item is FlatBlock => Boolean(item));
    const merged = new Set([...this.marquee.base, ...inBand.map((item) => item.block.id)]);
    this.selectedIds = this.blocks.filter((item) => merged.has(item.block.id)).map((item) => item.block.id);
    this.blockSelectionAnchor = this.selectedIds[0] ?? null;
    this.render();
    this.emitState();
  }

  private finishBlockMarquee(): void {
    const marquee = this.marquee;
    if (!marquee) return;
    this.marquee = null;
    if (!marquee.moved) {
      if (marquee.startBlockId && this.findBlock(marquee.startBlockId)) {
        this.selectedIds = [marquee.startBlockId];
        this.blockSelectionAnchor = marquee.startBlockId;
      } else {
        this.selectedIds = [];
        this.blockSelectionAnchor = null;
      }
    } else if (marquee.startBlockId) {
      this.blockSelectionAnchor = marquee.startBlockId;
    }
    this.render();
    this.emitState();
    this.focusSurface();
  }

  private blockSelectionText(): string {
    return this.orderedSelectedBlocks()
      .map((item) => {
        if (item.block.type === "database") return item.block.props.name;
        if (item.block.type === "divider" || item.block.type === "container") return "";
        return blockText(item.block);
      })
      .filter((text) => text.length > 0)
      .join("\n");
  }

  private blockSelectionBox(): TextSelectionBox | null {
    const selected = this.orderedSelectedBlocks();
    if (selected.length === 0) return null;
    const boxes = selected
      .map((item) => {
        const y = this.index.getY(item.block.id);
        if (y === undefined) return null;
        return {
          x: this.paperX + this.padding - 10,
          y: this.contentTop + y - this.scrollY,
          width: this.contentWidth + 20,
          height: Math.max(24, item.height),
        };
      })
      .filter((box): box is TextSelectionBox => box !== null);
    if (boxes.length === 0) return null;
    const minX = Math.min(...boxes.map((box) => box.x));
    const minY = Math.min(...boxes.map((box) => box.y));
    const maxX = Math.max(...boxes.map((box) => box.x + box.width));
    const maxY = Math.max(...boxes.map((box) => box.y + box.height));
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  private selectionText(): string {
    if (this.docRange) return this.rangeText();
    if (!this.active && this.selectedIds.length > 0) return this.blockSelectionText();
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
  toggleTodoActive(): void {
    const block = this.activeBlock();
    const targets = block
      ? [this.findBlock(block.id)].filter((item): item is FlatBlock => Boolean(item))
      : this.topLevelSelectedBlocks();
    const candidates = targets.filter(
      (item) =>
        item.block.type !== "database" &&
        item.block.type !== "divider" &&
        item.block.type !== "container",
    );
    if (candidates.length === 0) return;
    for (const item of candidates) {
      if (item.block.type === "todo") {
        executeCommand(this.doc, {
          kind: "updateFlowBlock",
          blockId: item.block.id,
          blockType: "paragraph",
        });
      } else {
        executeCommand(this.doc, {
          kind: "updateFlowBlock",
          blockId: item.block.id,
          blockType: "todo",
          checked: false,
        });
      }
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
      if (this.undoManager.undo()) {
        this.refresh();
        this.settleHistorySelection();
      }
    } catch (error) {
      console.warn("Undo failed", error);
    }
  }

  redo(): void {
    try {
      if (this.undoManager.redo()) {
        this.refresh();
        this.settleHistorySelection();
      }
    } catch (error) {
      console.warn("Redo failed", error);
    }
  }

  /**
   * History can delete the block the caret lives in. Keep the toolbar in a
   * state that still accepts the next shortcut instead of leaving
   * `editing` set with no active text to edit.
   */
  private settleHistorySelection(): void {
    if (this.active || this.docRange) {
      if (this.editing) this.focusAfterRemote();
      return;
    }
    if (this.editing) {
      this.editing = false;
      this.input.blur();
      this.emitState();
    }
    this.focusSurface();
  }

  addComment(body: string): boolean {
    const text = body.trim();
    if (!text || this.docRange) return false;
    const target = this.commentTarget();
    if (!target || target.end <= target.start) return false;
    const user = localIdentity();
    try {
      createComment(this.doc, {
        blockId: target.blockId,
        start: target.start,
        end: target.end,
        quote: target.quote,
        body: text,
        authorId: user.id,
        authorName: user.name,
      });
    } catch (error) {
      console.warn("Comment creation failed", error);
      return false;
    }
    this.refreshComments();
    this.renderOverlay();
    this.emitState();
    return true;
  }

  resolveComment(commentId: string, resolved: boolean): void {
    setCommentResolved(this.doc, commentId, resolved);
    this.refreshComments();
    this.renderOverlay();
    this.emitState();
  }

  removeComment(commentId: string): void {
    deleteComment(this.doc, commentId);
    this.refreshComments();
    this.renderOverlay();
    this.emitState();
  }

  focusComment(commentId: string): void {
    const comment = this.comments.find((item) => item.id === commentId);
    const range = this.commentRanges.get(commentId);
    if (!comment || !range || comment.blockId === null) return;
    const block = this.findBlock(comment.blockId);
    const y = block ? this.index.getY(block.block.id) : undefined;
    if (y === undefined) return;
    this.scrollY = Math.max(0, Math.min(this.maxScroll(), y - 80));
    this.render();
    this.emitState();
  }

  private commentTarget(): { blockId: string | null; start: number; end: number; quote: string } | null {
    const active = this.active;
    if (!active) {
      if (this.selectedIds.length !== 1) return null;
      const block = this.findBlock(this.selectedIds[0]);
      if (!block || !("text" in block.block)) return null;
      const text = textOf(block.block);
      return { blockId: block.block.id, start: 0, end: text.length, quote: text };
    }
    if (active.kind === "title") {
      const text = this.snapshot?.manifest.title ?? "";
      const start = active.anchor === active.focus ? 0 : Math.min(active.anchor, active.focus);
      const end = active.anchor === active.focus ? text.length : Math.max(active.anchor, active.focus);
      return { blockId: null, start, end, quote: text.slice(start, end) };
    }
    const block = this.findBlock(active.blockId);
    if (!block || !("text" in block.block)) return null;
    const text = textOf(block.block);
    const start = active.anchor === active.focus ? 0 : Math.min(active.anchor, active.focus);
    const end = active.anchor === active.focus ? text.length : Math.max(active.anchor, active.focus);
    return { blockId: active.blockId, start, end, quote: text.slice(start, end) };
  }

  private refreshComments(): void {
    this.comments = readComments(this.doc).filter((comment) => !comment.deleted);
    this.commentRanges.clear();
    for (const comment of this.comments) {
      const range = resolveCommentRange(this.doc, comment);
      if (range) this.commentRanges.set(comment.id, range);
    }
  }

  getSelection(): { start: number; end: number } | null {
    if (!this.active) return null;
    return { start: this.active.anchor, end: this.active.focus };
  }

  replaceRange(start: number, end: number, text: string): void {
    if (this.docRange) {
      this.replaceDocRangeWithText(text);
      return;
    }
    const active = this.active;
    if (!active) return;
    if (active.kind === "title") {
      executeCommand(this.doc, { kind: "replaceTitle", start, end, insert: text });
      this.active = { kind: "title", anchor: start + text.length, focus: start + text.length };
      this.closeSlash();
      this.renderOverlay();
      this.stage.render();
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
    this.renderOverlay();
    this.stage.render();
    this.refocus();
    if (this.applyMarkdownShortcut(active.blockId)) {
      this.updateSlashMenu();
      this.emitState();
      return;
    }
    this.updateSlashMenu();
    this.emitState();
  }

  private applyMarkdownShortcut(blockId: string): boolean {
    const active = this.active;
    const block = this.findBlock(blockId);
    if (!active || active.kind !== "flow" || !block || !("text" in block.block)) return false;
    const text = textOf(block.block);
    if (active.focus !== text.length) return false;
    const rules: { prefix: string; type: TextFlowType | "todo" }[] = [
      { prefix: "# ", type: "heading1" },
      { prefix: "## ", type: "heading2" },
      { prefix: "### ", type: "heading3" },
      { prefix: "- ", type: "bulleted" },
      { prefix: "* ", type: "bulleted" },
      { prefix: "1. ", type: "numbered" },
      { prefix: "[] ", type: "todo" },
      { prefix: "> ", type: "quote" },
    ];
    const rule = rules.find((item) => text === item.prefix);
    if (!rule) return false;
    // The conversion is its own undo step: Cmd+Z restores the literal prefix
    // and block type together, leaving the typed space above it intact.
    this.undoManager.setMergeInterval(0);
    try {
      executeCommand(this.doc, {
        kind: "replaceText",
        target: { kind: "flow", blockId },
        start: 0,
        end: rule.prefix.length,
        insert: "",
      });
    } finally {
      this.undoManager.setMergeInterval(UNDO_MERGE_INTERVAL_MS);
    }
    executeCommand(this.doc, {
      kind: "updateFlowBlock",
      blockId,
      blockType: rule.type,
      ...(rule.type === "todo" ? { checked: false } : {}),
    });
    this.active = { kind: "flow", blockId, anchor: 0, focus: 0 };
    this.selectedId = blockId;
    this.render();
    this.refocus();
    return true;
  }

  deleteBackward(): void {
    if (this.docRange) {
      this.deleteDocRange();
      return;
    }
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
    if (this.slash && active.focus === 0) {
      this.closeSlash();
      return;
    }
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
        this.render();
        this.refocus();
        this.emitState();
      }
    } catch (error) {
      if (!(error instanceof BlockCommandError)) throw error;
    }
  }

  deleteForward(): void {
    if (this.docRange) {
      this.deleteDocRange();
      return;
    }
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
      return;
    }
    const next = this.adjacentTextBlock(block.order, 1);
    if (!next) return;
    try {
      const result = executeCommand(this.doc, { kind: "mergeFlowBlock", blockId: next.block.id });
      if (result.selection?.kind === "flow") {
        this.active = {
          kind: "flow",
          blockId: result.selection.focus.blockId,
          anchor: result.selection.focus.offset,
          focus: result.selection.focus.offset,
        };
        this.selectedId = result.selection.focus.blockId;
        this.render();
        this.refocus();
        this.emitState();
      }
    } catch (error) {
      if (!(error instanceof BlockCommandError)) throw error;
    }
  }

  handleKey(event: KeyboardEvent): boolean {
    if (this.destroyed || event.isComposing || this.input.isComposing || this.composing) return false;
    const isMod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    if (this.docRange) {
      if (event.key === "Escape") {
        this.exitTextToBlockSelection();
        return true;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        this.deleteDocRange();
        return true;
      }
      if (event.key === "Enter") {
        this.deleteDocRange();
        this.splitActiveBlock();
        return true;
      }
      if (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") {
        if (!event.shiftKey) {
          this.collapseDocRangeToFocus();
          return true;
        }
        const direction =
          event.key === "ArrowLeft"
            ? "left"
            : event.key === "ArrowRight"
              ? "right"
              : event.key === "ArrowUp"
                ? "up"
                : event.key === "ArrowDown"
                  ? "down"
                  : event.key === "Home"
                    ? "home"
                    : "end";
        this.extendDocRange(direction);
        return true;
      }
      if (isMod && key === "a") {
        this.clearDocRange();
        this.selectAllBlocks();
        return true;
      }
      if (isMod && key === "z") {
        if (event.shiftKey) this.redo();
        else this.undo();
        return true;
      }
      if (isMod && (key === "b" || key === "i" || key === "u" || key === "e")) {
        this.toggleMark(key === "b" ? "bold" : key === "i" ? "italic" : key === "u" ? "underline" : "code");
        return true;
      }
      if (isMod && key === "k") {
        this.onLinkRequest?.();
        return true;
      }
      if (isMod && key === "d") {
        this.duplicateCurrentBlock();
        return true;
      }
    }
    const active = this.active;
    if (!active) return false;
    if (this.slash) {
      if (event.key === "Escape") {
        this.closeSlash();
        return true;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const delta = event.key === "ArrowDown" ? 1 : -1;
        this.setSlashIndex((this.slash.selectedIndex + delta + this.slash.options.length) % this.slash.options.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        this.chooseSlash(this.slash.selectedIndex);
        return true;
      }
      // The menu owns navigation; text still flows through beforeinput so
      // typing filters the query. Formatting/history shortcuts must not fire.
      if (event.key === "Backspace" || event.key === "Delete") return false;
      if (isMod) return true;
      if (event.key.length === 1) return false;
      return true;
    }
    if (isMod) {
      if (key === "b" || key === "i" || key === "u") {
        this.toggleMark(key === "b" ? "bold" : key === "i" ? "italic" : "underline");
        return true;
      }
      if (key === "e") {
        this.toggleMark("code");
        return true;
      }
      if (key === "a") {
        this.selectAllInActiveText();
        return true;
      }
      if (key === "k") {
        if (this.hasTextSelection()) this.onLinkRequest?.();
        else window.dispatchEvent(new CustomEvent(COMMAND_PALETTE_EVENT));
        return true;
      }
      if (key === "d") {
        if (active.kind === "flow") this.duplicateCurrentBlock();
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
        this.exitTitleEditing(true);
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
      this.exitTextToBlockSelection();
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
      const active = this.active;
      const block = active?.kind === "flow" ? this.findBlock(active.blockId) : undefined;
      if (active?.kind === "flow" && block?.block.type === "code") {
        if (event.shiftKey) {
          this.outdentCodeLine(active.blockId, active.focus, block);
        } else {
          this.replaceRange(active.focus, active.focus, "  ");
        }
        return true;
      }
      this.changeIndent(event.shiftKey);
      return true;
    }
    if (event.key === "PageUp") {
      this.scrollY = Math.max(0, this.scrollY - this.stage.height * 0.8);
      this.render();
      this.emitState();
      return true;
    }
    if (event.key === "PageDown") {
      this.scrollY = Math.min(this.maxScroll(), this.scrollY + this.stage.height * 0.8);
      this.render();
      this.emitState();
      return true;
    }
    return false;
  }

  private selectAllInActiveText(): void {
    const active = this.active;
    if (!active) return;
    if (active.kind === "title") {
      const length = this.snapshot?.manifest.title.length ?? 0;
      this.active = { kind: "title", anchor: 0, focus: length };
      this.render();
      this.refocus();
      this.emitState();
      return;
    }
    const flat = this.findBlock(active.blockId);
    if (!flat || !("text" in flat.block)) return;
    const length = textOf(flat.block).length;
    const alreadyWholeBlock = active.anchor === 0 && active.focus === length;
    if (!alreadyWholeBlock) {
      this.active = { kind: "flow", blockId: active.blockId, anchor: 0, focus: length };
      this.selectedId = active.blockId;
      this.render();
      this.refocus();
      this.emitState();
      return;
    }
    this.selectBlockIds([flat.block.id], flat.block.id);
  }

  private duplicateCurrentBlock(): void {
    const active = this.active;
    if (!active || active.kind !== "flow") return;
    this.duplicateBlock(active.blockId);
  }

  private exitTitleEditing(selectFirstBlock: boolean): void {
    this.ensureTitle();
    this.active = null;
    this.editing = false;
    this.input.blur();
    if (selectFirstBlock && this.blocks[0]) {
      this.selectedIds = [this.blocks[0].block.id];
      this.blockSelectionAnchor = this.blocks[0].block.id;
    } else {
      this.selectedIds = [];
      this.blockSelectionAnchor = null;
    }
    this.render();
    this.emitState();
    this.focusSurface();
  }

  exitTextToBlockSelection(): void {
    const range = this.docRange;
    if (range) {
      const ids = this.orderedRangeBlocks().map((item) => item.block.id);
      const anchor = ids.includes(range.anchorBlockId) ? range.anchorBlockId : ids[0] ?? null;
      this.docRange = null;
      this.compositionText = null;
      this.composing = false;
      this.active = null;
      this.editing = false;
      this.selectedIds = ids;
      this.blockSelectionAnchor = anchor;
      this.input.blur();
      this.closeSlash();
      this.render();
      this.emitState();
      this.focusSurface();
      return;
    }
    const active = this.active;
    if (!active) return;
    if (active.kind === "title") {
      this.exitTitleEditing(false);
      return;
    }
    this.active = null;
    this.editing = false;
    this.selectedIds = [active.blockId];
    this.blockSelectionAnchor = active.blockId;
    this.input.blur();
    this.closeSlash();
    this.render();
    this.emitState();
    this.focusSurface();
  }

  copySelectionText(): string {
    if (this.docRange) return this.rangeText();
    if (!this.active && this.selectedIds.length > 0) return this.blockSelectionText();
    return this.selectionText();
  }

  cutSelectionText(): string {
    if (this.docRange) {
      const text = this.rangeText();
      this.deleteDocRange();
      return text;
    }
    if (!this.active && this.selectedIds.length > 0) {
      const text = this.blockSelectionText();
      this.deleteBlockSelection();
      return text;
    }
    const text = this.selectionText();
    this.deleteSelection();
    return text;
  }

  copySelection(): Promise<string> {
    return Promise.resolve(this.copySelectionText());
  }

  cutSelection(): Promise<string> {
    return Promise.resolve(this.cutSelectionText());
  }

  pasteText(text: string): void {
    const normalized = text.replace(/\r\n?/g, "\n");
    if (!normalized) return;
    const lines = normalized.split("\n");
    const first = lines.shift() ?? "";
    const boundary = (action: () => void) => {
      this.undoManager.setMergeInterval(0);
      try {
        action();
      } finally {
        this.undoManager.setMergeInterval(UNDO_MERGE_INTERVAL_MS);
      }
    };
    if (this.docRange) {
      boundary(() => this.replaceDocRangeWithText(first));
      if (lines.length > 0) this.appendPastedLines(lines, "paragraph");
      return;
    }
    const active = this.active;
    if (!active) return;
    if (active.kind === "title") {
      this.replaceRange(
        Math.min(active.anchor, active.focus),
        Math.max(active.anchor, active.focus),
        normalized.replace(/\n/g, " "),
      );
      return;
    }
    const block = this.findBlock(active.blockId);
    if (!block || !("text" in block.block)) return;
    const start = Math.min(active.anchor, active.focus);
    const end = Math.max(active.anchor, active.focus);
    if (block.block.type === "code" || lines.length === 0) {
      this.replaceRange(start, end, normalized);
      return;
    }
    boundary(() => {
      executeCommand(this.doc, {
        kind: "replaceText",
        target: { kind: "flow", blockId: block.block.id },
        start,
        end,
        insert: first,
      });
      this.active = {
        kind: "flow",
        blockId: block.block.id,
        anchor: start + first.length,
        focus: start + first.length,
      };
    });
    this.appendPastedLines(lines, block.block.type);
  }

  /** Splits the active block once per pasted line, preserving list types. */
  private appendPastedLines(lines: string[], sourceType: FlowBlock["type"]): void {
    let active = this.active;
    if (!active || active.kind !== "flow") return;
    const listType =
      sourceType === "bulleted" || sourceType === "numbered" || sourceType === "todo"
        ? sourceType
        : null;
    for (const line of lines) {
      const current = this.findBlock(active.blockId);
      if (!current || !("text" in current.block)) return;
      const offset = Math.min(active.focus, textOf(current.block).length);
      let nextId: string | undefined;
      try {
        const result = executeCommand(this.doc, {
          kind: "splitFlowBlock",
          blockId: active.blockId,
          offset,
        });
        nextId = result.newBlockIds?.[0];
      } catch (error) {
        if (!(error instanceof BlockCommandError)) throw error;
        return;
      }
      if (!nextId) return;
      if (listType) {
        executeCommand(this.doc, {
          kind: "updateFlowBlock",
          blockId: nextId,
          blockType: listType,
          ...(listType === "todo" ? { checked: false } : {}),
        });
      }
      if (line.length > 0) {
        executeCommand(this.doc, {
          kind: "replaceText",
          target: { kind: "flow", blockId: nextId },
          start: 0,
          end: 0,
          insert: line,
        });
      }
      active = { kind: "flow", blockId: nextId, anchor: line.length, focus: line.length };
      this.selectedId = nextId;
    }
    this.active = active;
    this.refresh();
    this.refocus();
    this.emitState();
  }

  focusChanged(focused: boolean): void {
    if (focused) {
      if (this.docRange && !this.editing) {
        this.editing = true;
        this.emitState();
      }
      return;
    }
    if (!focused) {
      const wasEditing = this.editing;
      this.editing = false;
      this.closeSlash();
      this.ensureTitle();
      this.renderOverlay();
      this.stage.render();
      if (wasEditing) this.emitState();
    }
  }

  private ensureTitle(): void {
    if (!this.snapshot) return;
    if (this.snapshot.manifest.title.trim().length > 0) return;
    executeCommand(this.doc, {
      kind: "replaceTitle",
      start: 0,
      end: this.snapshot.manifest.title.length,
      insert: "Untitled",
    });
    this.render();
  }

  compositionPreview(text: string | null): void {
    this.compositionText = text;
    this.composing = text !== null;
    this.renderCompositionPreview();
    this.emitState();
    this.stage.render();
    if (text === null && this.pendingFocusAfterComposition) {
      this.pendingFocusAfterComposition = false;
      window.setTimeout(() => {
        if (!this.destroyed && this.editing) this.focusAfterRemote();
      }, 0);
    }
  }

  private focusAfterRemote(): void {
    if (this.input.isComposing || this.composing) {
      this.pendingFocusAfterComposition = true;
      return;
    }
    if (this.docRange) {
      if (this.editing) this.focusDocRangeInput();
    } else if (this.editing) {
      this.focusInput();
    }
  }

  private renderCompositionPreview(): void {
    this.compositionLayer.removeChildren().forEach((child) => child.destroy({ children: true }));
    if (!this.compositionText || !this.docRange) return;
    const focus = this.findBlock(this.docRange.focusBlockId);
    if (!focus?.layout || !focus.style) return;
    const offset = Math.min(this.docRange.focusOffset, textOf(focus.block).length);
    const caret = focus.layout.caretRect(offset);
    const blockY = this.index.getY(focus.block.id);
    if (blockY === undefined) return;
    const label = createText({
      text: this.compositionText,
      style: {
        fontFamily:
          focus.style.fontFamily === "mono"
            ? "Fragment Mono"
            : focus.style.fontFamily === "serif"
              ? "Newsreader"
              : "Inter",
        fontSize: focus.style.fontSize,
        fontWeight: focus.style.fontWeight,
        fill: 0x0a1d08,
      },
    });
    label.x = focus.textX + caret.x;
    label.y = this.contentTop + blockY - this.scrollY + focus.textY + caret.y;
    this.compositionLayer.addChild(label);
  }


  private deleteSelection(): void {
    if (this.docRange) {
      this.deleteDocRange();
      return;
    }
    if (!this.active && this.selectedIds.length > 0) {
      this.deleteBlockSelection();
      return;
    }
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
        this.render();
        this.refocus();
        this.emitState();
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
      this.render();
      this.refocus();
      this.emitState();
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
    if (!extend && active.anchor !== active.focus) {
      const start = Math.min(active.anchor, active.focus);
      const end = Math.max(active.anchor, active.focus);
      let target = direction === "left" || direction === "up" || direction === "home" ? start : end;
      if (active.kind === "title") {
        if (direction === "home") target = 0;
        if (direction === "end") target = this.snapshot?.manifest.title.length ?? 0;
      } else if (direction === "home" || direction === "end") {
        const block = this.findBlock(active.blockId);
        if (block?.layout) {
          const line = this.lineAt(block.layout, target);
          target = direction === "home" ? line.start : line.end;
        }
      }
      this.active = { ...active, anchor: target, focus: target };
      this.render();
      this.refocus();
      this.emitState();
      return;
    }
    let focus = active.focus;
    if (active.kind === "title") {
      const text = this.snapshot?.manifest.title ?? "";
      if (direction === "left") focus = previousBoundary(text, focus);
      if (direction === "right") focus = nextBoundary(text, focus);
      if (direction === "home") focus = 0;
      if (direction === "end") focus = text.length;
      this.active = { kind: "title", anchor: extend ? active.anchor : focus, focus };
      this.render();
      this.refocus();
      this.emitState();
      return;
    }
    const block = this.findBlock(active.blockId);
    if (!block || !block.layout || !block.style) return;
    const text = textOf(block.block);
    if (direction === "left") {
      if (focus === 0) {
        this.moveToAdjacentBlock(block, -1, extend, false);
        return;
      }
      focus = previousBoundary(text, focus);
    }
    if (direction === "right") {
      if (focus === text.length) {
        this.moveToAdjacentBlock(block, 1, extend, true);
        return;
      }
      focus = nextBoundary(text, focus);
    }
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
    this.active = {
      kind: "flow",
      blockId: active.blockId,
      anchor: extend ? active.anchor : focus,
      focus,
    };
    this.render();
    this.refocus();
    this.emitState();
  }

  private moveToAdjacentBlock(block: FlatBlock, direction: -1 | 1, extend: boolean, toStart: boolean): void {
    const next = this.adjacentTextBlock(block.order, direction);
    if (extend && next?.layout && this.active?.kind === "flow") {
      this.setDocRange({
        anchorBlockId: this.active.blockId,
        anchorOffset: this.active.anchor,
        focusBlockId: next.block.id,
        focusOffset: direction > 0 ? 0 : textOf(next.block).length,
      });
      this.textSelecting = null;
      return;
    }
    if (extend && next) {
      const anchorId = this.active?.kind === "flow" ? this.active.blockId : block.block.id;
      this.selectBlockIds(this.blockIdsBetween(anchorId, next.block.id), anchorId);
      return;
    }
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
    this.render();
    this.refocus();
    this.emitState();
  }

  changeBlockSelectionIndent(outdent: boolean): void {
    const selected = this.topLevelSelectedBlocks();
    if (selected.length === 0) return;
    const commands: DocumentCommand[] = [];
    const byParent = new Map<string | null, FlatBlock[]>();
    for (const block of selected) {
      const key = block.parentId ?? null;
      const group = byParent.get(key);
      if (group) group.push(block);
      else byParent.set(key, [block]);
    }
    if (outdent) {
      for (const [parentId, group] of byParent) {
        if (!parentId) continue;
        const parent = this.findBlock(parentId);
        if (!parent) continue;
        for (const block of [...group].sort((a, b) => b.order - a.order)) {
          commands.push({
            kind: "moveFlowBlock",
            blockId: block.block.id,
            parentId: parent.parentId ?? null,
            afterId: parent.block.id,
          });
        }
      }
    } else {
      for (const [parentId, group] of byParent) {
        const siblings = this.blocks.filter((block) => block.parentId === parentId);
        const selectedIds = new Set(group.map((block) => block.block.id));
        let run: FlatBlock[] = [];
        const flush = () => {
          if (run.length === 0) return;
          const firstIndex = siblings.findIndex((block) => block.block.id === run[0].block.id);
          const previous = firstIndex > 0 ? siblings[firstIndex - 1] : null;
          if (previous) {
            for (const block of [...run].reverse()) {
              commands.push({
                kind: "moveFlowBlock",
                blockId: block.block.id,
                parentId: previous.block.id,
                afterId: null,
              });
            }
          }
          run = [];
        };
        for (const sibling of siblings) {
          if (selectedIds.has(sibling.block.id)) run.push(sibling);
          else flush();
        }
        flush();
      }
    }
    if (commands.length === 0) return;
    this.executeBatch(commands);
    this.refresh();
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
    this.render();
    this.refocus();
  }

  private outdentCodeLine(blockId: string, offset: number, block: FlatBlock): void {
    if (!block.layout) return;
    const text = textOf(block.block);
    const line = this.lineAt(block.layout, offset);
    const leading = text.startsWith("  ", line.start) ? 2 : text[line.start] === " " ? 1 : 0;
    if (leading === 0) return;
    executeCommand(this.doc, {
      kind: "replaceText",
      target: { kind: "flow", blockId },
      start: line.start,
      end: line.start + leading,
      insert: "",
    });
    const caret = Math.max(line.start, offset - leading);
    this.active = { kind: "flow", blockId, anchor: caret, focus: caret };
    this.render();
    this.refocus();
    this.emitState();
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

  private selectionMarkValue(
    block: FlatBlock,
    start: number,
    end: number,
    mark: "link" | "color",
  ): string | undefined {
    if (!("text" in block.block)) return undefined;
    let offset = 0;
    let value: string | undefined;
    let any = false;
    for (const op of block.block.text) {
      const opStart = offset;
      const opEnd = offset + op.insert.length;
      offset = opEnd;
      if (opEnd <= start || opStart >= end) continue;
      const next = op.attributes?.[mark];
      if (typeof next !== "string") return undefined;
      if (!any) value = next;
      else if (value !== next) return undefined;
      any = true;
    }
    return any ? value : undefined;
  }

  private orderedRangeBlocks(): FlatBlock[] {
    if (!this.docRange) return [];
    const anchor = this.findBlock(this.docRange.anchorBlockId);
    const focus = this.findBlock(this.docRange.focusBlockId);
    if (!anchor || !focus) return [];
    const start = Math.min(anchor.order, focus.order);
    const end = Math.max(anchor.order, focus.order);
    return this.blocks.slice(start, end + 1);
  }

  private rangeSegments(): { flat: FlatBlock; start: number; end: number }[] {
    const range = this.docRange;
    if (!range) return [];
    const segments: { flat: FlatBlock; start: number; end: number }[] = [];
    for (const flat of this.orderedRangeBlocks()) {
      if (!("text" in flat.block) || !flat.layout) continue;
      const length = textOf(flat.block).length;
      let start = 0;
      let end = length;
      if (flat.block.id === range.anchorBlockId) start = Math.min(range.anchorOffset, length);
      if (flat.block.id === range.focusBlockId) end = Math.min(range.focusOffset, length);
      if (flat.block.id === range.anchorBlockId && flat.block.id === range.focusBlockId) {
        start = Math.min(range.anchorOffset, range.focusOffset);
        end = Math.max(range.anchorOffset, range.focusOffset);
      }
      if (start < end) segments.push({ flat, start, end });
    }
    return segments;
  }

  private rangeText(): string {
    return this.rangeSegments()
      .map(({ flat, start, end }) => textOf(flat.block).slice(start, end))
      .join("\n");
  }

  private rangeLineCount(): number {
    return this.rangeSegments().reduce((total, { flat, start, end }) => {
      if (!flat.layout) return total;
      return total + flat.layout.lines.filter((line) => line.end > start && line.start < end).length;
    }, 0);
  }

  private rangeBox(): TextSelectionBox | null {
    const boxes: TextSelectionBox[] = [];
    for (const { flat, start, end } of this.rangeSegments()) {
      const blockY = this.index.getY(flat.block.id);
      if (blockY === undefined || !flat.layout) continue;
      for (const rect of flat.layout.selectionRects(start, end)) {
        boxes.push({
          x: flat.textX + rect.x,
          y: this.contentTop + blockY - this.scrollY + flat.textY + rect.y,
          width: rect.width,
          height: rect.height,
        });
      }
    }
    if (boxes.length === 0) return null;
    const minX = Math.min(...boxes.map((box) => box.x));
    const minY = Math.min(...boxes.map((box) => box.y));
    const maxX = Math.max(...boxes.map((box) => box.x + box.width));
    const maxY = Math.max(...boxes.map((box) => box.y + box.height));
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  private rangeHasMark(mark: keyof TextMarks): boolean {
    const segments = this.rangeSegments();
    return segments.length > 0 && segments.every(({ flat, start, end }) =>
      this.selectionHasMark(flat, start, end, mark),
    );
  }

  private rangeMarkValue(mark: "link" | "color"): string | undefined {
    const segments = this.rangeSegments();
    let value: string | undefined;
    for (const { flat, start, end } of segments) {
      const next = this.selectionMarkValue(flat, start, end, mark);
      if (!next) return undefined;
      if (value === undefined) value = next;
      else if (value !== next) return undefined;
    }
    return value;
  }

  private setDocRange(range: CrossBlockRange | null): void {
    this.docRange = range;
    this.compositionText = null;
    this.composing = false;
    this.active = null;
    this.selectedIds = [];
    this.blockSelectionAnchor = null;
    this.editing = range !== null;
    if (!range) this.input.blur();
    this.render();
    if (range) this.focusDocRangeInput();
    this.emitState();
    this.stage.render();
  }

  private focusDocRangeInput(): void {
    if (!this.docRange) return;
    const focus = this.findBlock(this.docRange.focusBlockId);
    if (!focus?.layout) return;
    const offset = Math.min(this.docRange.focusOffset, textOf(focus.block).length);
    const caret = focus.layout.caretRect(offset);
    const canvasRect = this.stage.app.canvas.getBoundingClientRect();
    const blockY = this.index.getY(focus.block.id);
    if (blockY === undefined) return;
    this.editing = true;
    this.input.focus(
      {
        x: canvasRect.left + focus.textX + caret.x,
        y: canvasRect.top + this.contentTop + blockY - this.scrollY + focus.textY + caret.y,
        height: caret.height,
      },
      { start: 0, end: 0 },
    );
  }

  private clearDocRange(): void {
    if (!this.docRange) return;
    this.docRange = null;
    this.compositionText = null;
    this.composing = false;
    this.editing = false;
    this.input.blur();
    this.render();
    this.emitState();
  }

  private adjacentTextBlock(order: number, direction: -1 | 1): FlatBlock | undefined {
    for (let index = order + direction; index >= 0 && index < this.blocks.length; index += direction) {
      const candidate = this.blocks[index];
      if (candidate && "text" in candidate.block && candidate.layout) return candidate;
    }
    return undefined;
  }

  private collapseDocRangeToFocus(): void {
    const range = this.docRange;
    if (!range) return;
    const focus = this.findBlock(range.focusBlockId);
    if (!focus) return;
    const offset = Math.min(range.focusOffset, textOf(focus.block).length);
    this.docRange = null;
    this.active = { kind: "flow", blockId: focus.block.id, anchor: offset, focus: offset };
    this.selectedIds = [focus.block.id];
    this.blockSelectionAnchor = focus.block.id;
    this.editing = true;
    this.render();
    this.refocus();
    this.emitState();
  }

  private extendDocRange(direction: "left" | "right" | "up" | "down" | "home" | "end"): void {
    const range = this.docRange;
    if (!range) return;
    const focus = this.findBlock(range.focusBlockId);
    if (!focus || !focus.layout) return;
    const text = textOf(focus.block);
    let offset = Math.min(range.focusOffset, text.length);
    let blockId = focus.block.id;
    if (direction === "home" || direction === "end") {
      const line = this.lineAt(focus.layout, offset);
      offset = direction === "home" ? line.start : line.end;
    } else if (direction === "left") {
      offset = offset > 0 ? previousBoundary(text, offset) : offset;
      if (offset === 0 && range.focusOffset === 0) {
        const previous = this.adjacentTextBlock(focus.order, -1);
        if (previous) {
          blockId = previous.block.id;
          offset = textOf(previous.block).length;
        }
      }
    } else if (direction === "right") {
      offset = offset < text.length ? nextBoundary(text, offset) : offset;
      if (offset === text.length && range.focusOffset >= text.length) {
        const next = this.adjacentTextBlock(focus.order, 1);
        if (next) {
          blockId = next.block.id;
          offset = 0;
        }
      }
    } else {
      const line = this.lineAt(focus.layout, offset);
      const caret = focus.layout.caretRect(offset);
      if (direction === "up" && line.index === 0) {
        const previous = this.adjacentTextBlock(focus.order, -1);
        if (previous) {
          blockId = previous.block.id;
          offset = textOf(previous.block).length;
        }
      } else if (direction === "down" && line.index === focus.layout.lines.length - 1) {
        const next = this.adjacentTextBlock(focus.order, 1);
        if (next) {
          blockId = next.block.id;
          offset = 0;
        }
      } else {
        const targetLine = direction === "up" ? line.y - 1 : line.y + line.height + 1;
        offset = focus.layout.hitTest({ x: caret.x, y: targetLine });
      }
    }
    this.docRange = {
      ...range,
      focusBlockId: blockId,
      focusOffset: Math.min(offset, textOf(this.findBlock(blockId)?.block).length),
    };
    this.render();
    this.emitState();
    this.stage.render();
  }

  private activeBlock(): FlowBlock | null {
    const active = this.active;
    if (!active || active.kind !== "flow") return null;
    return this.findBlock(active.blockId)?.block ?? null;
  }

  private findBlock(id: string): FlatBlock | undefined {
    return this.blockById.get(id);
  }

  private textPointAt(point: { x: number; y: number }):
    | { kind: "title"; offset: number }
    | { kind: "flow"; block: FlatBlock; offset: number }
    | null {
    const titleY = TITLE_TOP - this.scrollY;
    if (
      this.titleLayout &&
      point.y >= titleY &&
      point.y <= titleY + this.titleLayout.height &&
      point.x >= this.paperX + this.padding
    ) {
      return {
        kind: "title",
        offset: this.titleLayout.hitTest({
          x: point.x - (this.paperX + this.padding),
          y: point.y - titleY,
        }),
      };
    }
    const contentY = point.y + this.scrollY - this.contentTop;
    const item = this.index.entryAt(contentY);
    if (!item) return null;
    const block = this.findBlock(item.id);
    if (!block?.layout) return null;
    if (point.x < this.paperX + this.padding - 4 || point.x > this.paperX + this.padding + this.contentWidth + 4) {
      return null;
    }
    const localY = contentY - item.y - block.marginTop;
    return {
      kind: "flow",
      block,
      offset: block.layout.hitTest({
        x: point.x - block.textX,
        y: Math.max(0, localY),
      }),
    };
  }


  private handleDoubleClick(event: MouseEvent): void {
    const target = this.textPointAt(screenToLocal(this.stage.app.canvas, event));
    if (!target) return;
    if (target.kind === "title") {
      const text = this.snapshot?.manifest.title ?? "";
      const range = wordRangeAt(text, target.offset);
      this.active = { kind: "title", anchor: range.start, focus: range.end };
      this.selectedId = null;
    } else {
      const range = wordRangeAt(textOf(target.block.block), target.offset);
      this.active = { kind: "flow", blockId: target.block.block.id, anchor: range.start, focus: range.end };
      this.selectedId = target.block.block.id;
    }
    this.textSelecting = null;
    this.editing = true;
    this.render();
    this.refocus();
    this.emitState();
  }

  private handleTripleClick(event: MouseEvent): void {
    if (event.detail < 3) return;
    const target = this.textPointAt(screenToLocal(this.stage.app.canvas, event));
    if (!target) return;
    if (target.kind === "title") {
      const text = this.snapshot?.manifest.title ?? "";
      this.active = { kind: "title", anchor: 0, focus: text.length };
      this.selectedId = null;
    } else {
      const text = textOf(target.block.block);
      this.active = { kind: "flow", blockId: target.block.block.id, anchor: 0, focus: text.length };
      this.selectedId = target.block.block.id;
    }
    this.textSelecting = null;
    this.editing = true;
    this.render();
    this.refocus();
    this.emitState();
  }


  private bindPointer(): void {
    const canvas = this.stage.app.canvas;
    const onPointerDown = (event: PointerEvent) => this.pointerDown(event);
    const onPointerMove = (event: PointerEvent) => this.pointerMove(event);
    const onPointerUp = (event: PointerEvent) => this.pointerUp(event);
    const onPointerLeave = () => {
      this.stopAutoScroll();
      if (this.drag || this.marquee) return;
      if (this.hoveredId) {
        this.hoveredId = null;
        this.render();
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      this.contextMenu = null;
      this.blockMenu = null;
      this.scrollY = Math.max(0, Math.min(this.maxScroll(), this.scrollY + event.deltaY));
      this.render();
      this.emitState();
    };
    const onDoubleClick = (event: MouseEvent) => {
      if (event.target !== canvas && event.target !== this.input.element) return;
      this.handleDoubleClick(event);
    };
    const onTripleClick = (event: MouseEvent) => {
      if (event.target !== canvas && event.target !== this.input.element) return;
      this.handleTripleClick(event);
    };
    const onContextMenu = (event: MouseEvent) => {
      if (event.target !== canvas && event.target !== this.input.element) return;
      event.preventDefault();
      this.openContextMenu(screenToLocal(canvas, event));
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("pointerup", onPointerUp);
    window.addEventListener("dblclick", onDoubleClick);
    window.addEventListener("click", onTripleClick);
    window.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    this.cleanups.push(() => {
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("dblclick", onDoubleClick);
      window.removeEventListener("click", onTripleClick);
      window.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
    });
  }

  private bindBlockSelectionKeyboard(): void {
    const handler = (event: KeyboardEvent) => {
      if (this.destroyed || this.editing || this.active) return;
      if (event.defaultPrevented || event.isComposing || this.input.isComposing) return;
      if (event.key === "Escape" && (this.contextMenu || this.blockMenu || this.slash)) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest("input, textarea, select, button, a, [contenteditable='true'], [role='dialog'], [role='menu'], .popover")
      ) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (this.docRange) {
        if (event.key === "Escape") {
          event.preventDefault();
          this.exitTextToBlockSelection();
          return;
        }
        if (event.key === "Backspace" || event.key === "Delete") {
          event.preventDefault();
          this.deleteDocRange();
          return;
        }
        if (mod && event.key.toLowerCase() === "a") {
          event.preventDefault();
          this.clearDocRange();
          this.selectAllBlocks();
          return;
        }
        if (mod && event.key.toLowerCase() === "z") {
          event.preventDefault();
          if (event.shiftKey) this.redo();
          else this.undo();
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          this.deleteDocRange();
          this.splitActiveBlock();
          return;
        }
        if (!mod && !event.isComposing && event.key.length === 1) {
          event.preventDefault();
          this.replaceDocRangeWithText(event.key);
          return;
        }
        if (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") {
          event.preventDefault();
          if (!event.shiftKey) {
            this.collapseDocRangeToFocus();
            return;
          }
          const direction =
            event.key === "ArrowLeft"
              ? "left"
              : event.key === "ArrowRight"
                ? "right"
                : event.key === "ArrowUp"
                  ? "up"
                  : event.key === "ArrowDown"
                    ? "down"
                    : event.key === "Home"
                      ? "home"
                      : "end";
          this.extendDocRange(direction);
          return;
        }
        return;
      }
      if (mod && event.key.toLowerCase() === "a") {
        event.preventDefault();
        if (this.blocks.length > 0) this.selectAllBlocks();
        return;
      }
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) this.redo();
        else this.undo();
        return;
      }
      if (this.selectedIds.length === 0) return;
      if (event.key === "Tab") {
        event.preventDefault();
        this.changeBlockSelectionIndent(event.shiftKey);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        this.clearBlockSelection();
        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        this.deleteBlockSelection();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        this.editBlockSelection();
        return;
      }
      if (mod && event.key.toLowerCase() === "d") {
        event.preventDefault();
        this.duplicateBlockSelection();
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        this.moveBlockSelection(event.key === "ArrowUp" ? -1 : 1, event.shiftKey);
      }
    };
    window.addEventListener("keydown", handler);
    this.cleanups.push(() => window.removeEventListener("keydown", handler));
  }

  private stopAutoScroll(): void {
    this.autoScrollDirection = 0;
    if (this.autoScrollFrame !== null) {
      cancelAnimationFrame(this.autoScrollFrame);
      this.autoScrollFrame = null;
    }
  }

  private updateAutoScroll(point: { x: number; y: number }): void {
    this.selectionPoint = point;
    if (!this.textSelecting && !this.marquee && !this.drag) {
      this.stopAutoScroll();
      return;
    }
    const edge = 52;
    const direction: -1 | 0 | 1 =
      point.y < edge ? -1 : point.y > this.stage.height - edge ? 1 : 0;
    this.autoScrollDirection = direction;
    if (direction === 0) {
      this.stopAutoScroll();
      return;
    }
    if (this.autoScrollFrame !== null) return;
    const tick = () => {
      this.autoScrollFrame = null;
      if (this.destroyed || (this.autoScrollDirection as number) === 0) return;
      if (!this.textSelecting && !this.marquee && !this.drag) return;
      const max = this.maxScroll();
      const next = Math.max(0, Math.min(max, this.scrollY + this.autoScrollDirection * 10));
      if (next === this.scrollY) {
        this.stopAutoScroll();
        return;
      }
      this.scrollY = next;
      this.render();
      if (this.textSelecting && this.selectionPoint) {
        this.updateTextSelectionAt(this.selectionPoint);
      } else if (this.marquee && this.selectionPoint) {
        this.updateBlockMarquee(this.selectionPoint);
      } else if (this.drag && this.selectionPoint) {
        this.updateDragTarget(this.selectionPoint);
      }
      if (this.destroyed || (this.autoScrollDirection as number) === 0) return;
      this.autoScrollFrame = requestAnimationFrame(tick);
    };
    this.autoScrollFrame = requestAnimationFrame(tick);
  }

  private updateDragTarget(point: { x: number; y: number }): void {
    if (!this.drag) return;
    const contentY = point.y + this.scrollY - this.contentTop;
    const entry = this.index.entryAt(contentY);
    if (!entry) {
      this.drag.target = null;
    } else {
      const flat = this.findBlock(entry.id);
      const selected = new Set(this.drag.ids);
      if (flat && !selected.has(flat.block.id) && !this.hasSelectedAncestor(flat, selected)) {
        const local = contentY - entry.y;
        this.drag.target = {
          id: flat.block.id,
          side: local < entry.height / 2 ? "before" : "after",
        };
      } else {
        this.drag.target = null;
      }
    }
    this.render();
  }

  private updateTextSelectionAt(point: { x: number; y: number }): void {
    if (!this.textSelecting) return;
    if (this.textSelecting.kind === "flow" && this.textSelecting.blockId) {
      const contentY = point.y + this.scrollY - this.contentTop;
      const entry = this.index.entryAt(contentY);
      if (entry && entry.id !== this.textSelecting.blockId) {
        const anchorId = this.textSelecting.blockId;
        const target = this.findBlock(entry.id);
        if (target?.layout) {
          const targetOffset = target.layout.hitTest({
            x: point.x - target.textX,
            y: Math.max(0, point.y + this.scrollY - this.contentTop - entry.y - target.marginTop),
          });
          this.setDocRange({
            anchorBlockId: anchorId,
            anchorOffset: this.textSelecting.anchor,
            focusBlockId: target.block.id,
            focusOffset: targetOffset,
          });
          return;
        }
      }
      if (this.docRange && entry?.id === this.textSelecting.blockId) {
        this.docRange = null;
      }
    }
    if (this.textSelecting.kind === "title" && this.titleLayout) {
      const titleY = TITLE_TOP - this.scrollY;
      const offset = this.titleLayout.hitTest({
        x: point.x - (this.paperX + this.padding),
        y: point.y - titleY,
      });
      this.active = { kind: "title", anchor: this.textSelecting.anchor, focus: offset };
    } else if (this.textSelecting.kind === "flow" && this.textSelecting.blockId) {
      const flat = this.findBlock(this.textSelecting.blockId);
      const blockY = this.index.getY(this.textSelecting.blockId);
      if (flat?.layout && blockY !== undefined) {
        const localY = point.y + this.scrollY - this.contentTop - blockY - flat.marginTop;
        const offset = flat.layout.hitTest({
          x: point.x - flat.textX,
          y: Math.max(0, localY),
        });
        this.active = {
          kind: "flow",
          blockId: this.textSelecting.blockId,
          anchor: this.textSelecting.anchor,
          focus: offset,
        };
      }
    }
    this.renderOverlay();
    this.focusInput();
    this.emitState();
    this.stage.render();
  }

  private containsPoint(box: TextSelectionBox | null, point: { x: number; y: number }): boolean {
    return Boolean(
      box &&
        point.x >= box.x &&
        point.x <= box.x + box.width &&
        point.y >= box.y &&
        point.y <= box.y + box.height,
    );
  }

  private openContextMenu(point: { x: number; y: number }): void {
    this.stopAutoScroll();
    this.commitCompositionAndInput();
    this.closeSlash();
    this.blockMenu = null;
    const titleY = TITLE_TOP - this.scrollY;
    const titleHit =
      this.titleLayout &&
      point.y >= titleY &&
      point.y <= titleY + this.titleLayout.height &&
      point.x >= this.paperX + this.padding;
    const keepText =
      (this.docRange && this.containsPoint(this.rangeBox(), point)) ||
      (this.active?.kind === "title" && this.containsPoint(this.titleSelectionBox(), point)) ||
      (this.active?.kind === "flow" &&
        this.active.anchor !== this.active.focus &&
        this.containsPoint(this.textSelectionBox(), point));
    const keepBlocks =
      !this.active && this.selectedIds.length > 0 && this.containsPoint(this.blockSelectionBox(), point);
    let hasTarget = keepText || keepBlocks;
    if (!keepText && !keepBlocks) {
      this.docRange = null;
      this.active = null;
      this.selectedIds = [];
      this.blockSelectionAnchor = null;
      this.editing = false;
      this.input.blur();
      if (titleHit && this.titleLayout) {
        const offset = this.titleLayout.hitTest({
          x: point.x - (this.paperX + this.padding),
          y: point.y - titleY,
        });
        this.active = { kind: "title", anchor: offset, focus: offset };
        hasTarget = true;
      } else {
        const target = this.textPointAt(point);
        if (target?.kind === "flow") {
          this.selectedIds = [target.block.block.id];
          this.blockSelectionAnchor = target.block.block.id;
          hasTarget = true;
        }
      }
    }
    if (!hasTarget) {
      this.contextMenu = null;
      this.blockMenu = null;
      this.input.blur();
      this.render();
      this.emitState();
      this.focusSurface();
      return;
    }
    const kind: ContextMenuState["kind"] =
      this.docRange
        ? "text"
        : this.active?.kind === "title"
          ? "title"
          : this.active
            ? "text"
            : "blocks";
    this.contextMenu = { x: point.x, y: point.y, kind };
    this.blockMenu = null;
    this.render();
    this.emitState();
    this.stage.render();
  }

  private titleSelectionBox(): TextSelectionBox | null {
    if (this.active?.kind !== "title" || !this.titleLayout) return null;
    const start = Math.min(this.active.anchor, this.active.focus);
    const end = Math.max(this.active.anchor, this.active.focus);
    const rects = this.titleLayout.selectionRects(start, end);
    if (rects.length === 0) return null;
    const minX = Math.min(...rects.map((rect) => rect.x));
    const minY = Math.min(...rects.map((rect) => rect.y));
    const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
    const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
    return {
      x: this.paperX + this.padding + minX,
      y: TITLE_TOP - this.scrollY + minY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }

  private textSelectionBox(): TextSelectionBox | null {
    if (this.active?.kind !== "flow") return null;
    const flat = this.findBlock(this.active.blockId);
    const blockY = this.index.getY(this.active.blockId);
    if (!flat?.layout || blockY === undefined) return null;
    const start = Math.min(this.active.anchor, this.active.focus);
    const end = Math.max(this.active.anchor, this.active.focus);
    const rects = flat.layout.selectionRects(start, end);
    if (rects.length === 0) return null;
    const minX = Math.min(...rects.map((rect) => rect.x));
    const minY = Math.min(...rects.map((rect) => rect.y));
    const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
    const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
    return {
      x: flat.textX + minX,
      y: this.contentTop + blockY - this.scrollY + flat.textY + minY,
      width: maxX - minX,
      height: maxY - minY,
    };
  }

  closeContextMenu(): void {
    if (!this.contextMenu) return;
    this.contextMenu = null;
    this.emitState();
  }

  private pointerDown(event: PointerEvent): void {
    if (!this.snapshot) return;
    this.commitCompositionAndInput();
    event.preventDefault();
    this.stopAutoScroll();
    if (event.button !== 0) return;
    if (this.contextMenu) {
      this.contextMenu = null;
      this.emitState();
    }
    this.closeSlash();
    if (!event.shiftKey) this.docRange = null;
    if (this.blockMenu) {
      this.blockMenu = null;
      this.emitState();
    }
    const point = screenToLocal(this.stage.app.canvas, event);
    const control = this.hitHoverControl(point);
    if (control && this.hoveredId) {
      const block = this.findBlock(this.hoveredId);
      if (!block) return;
      if (control === "add") {
        this.openSlashForBlock(block.block.id);
        return;
      }
      this.closeSlash();
      this.input.blur();
      this.editing = false;
      this.active = null;
      if (event.shiftKey) {
        const anchorId =
          this.blockSelectionAnchor ?? this.selectedIds[0] ?? block.block.id;
        this.selectBlockIds(this.blockIdsBetween(anchorId, block.block.id), anchorId);
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        const exists = this.selectedIds.includes(block.block.id);
        const next = exists
          ? this.selectedIds.filter((id) => id !== block.block.id)
          : [...this.selectedIds, block.block.id];
        this.selectBlockIds(next, block.block.id);
        return;
      }
      const preserveSelection = this.selectedIds.length > 1 && this.selectedIds.includes(block.block.id);
      if (!preserveSelection) this.selectedId = block.block.id;
      const dragIds = preserveSelection
        ? this.topLevelSelectedBlocks().map((item) => item.block.id)
        : [block.block.id];
      this.drag = {
        id: block.block.id,
        ids: dragIds,
        startX: point.x,
        startY: point.y,
        moved: false,
        target: null,
      };
      this.stage.app.canvas.setPointerCapture(event.pointerId);
      this.stage.app.canvas.style.cursor = "grabbing";
      this.render();
      return;
    }
    const inMargin =
      point.x < this.paperX + this.padding - 4 ||
      point.x > this.paperX + this.padding + this.contentWidth + 4;
    if (event.button === 0 && inMargin) {
      const marginY = point.y + this.scrollY - this.contentTop;
      const marginBlock = this.index.entryAt(marginY);
      if (marginBlock && event.shiftKey) {
        const anchorId = this.blockSelectionAnchor ?? marginBlock.id;
        this.selectBlockIds(this.blockIdsBetween(anchorId, marginBlock.id), anchorId);
        return;
      }
      if (marginBlock && (event.metaKey || event.ctrlKey)) {
        const exists = this.selectedIds.includes(marginBlock.id);
        this.selectBlockIds(
          exists ? this.selectedIds.filter((id) => id !== marginBlock.id) : [...this.selectedIds, marginBlock.id],
          marginBlock.id,
        );
        return;
      }
      this.beginBlockMarquee(point, false);
      this.stage.app.canvas.setPointerCapture(event.pointerId);
      return;
    }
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
      this.docRange = null;
      const anchor = event.shiftKey && this.active?.kind === "title" ? this.active.anchor : offset;
      this.active = { kind: "title", anchor, focus: offset };
      this.textSelecting = { kind: "title", anchor };
      this.selectedId = null;
      this.editing = true;
      this.closeSlash();
      this.render();
      this.refocus();
      this.emitState();
      return;
    }
    const item = this.index.entryAt(contentY);
    if (!item) {
      this.blur();
      this.contextMenu = null;
      this.blockMenu = null;
      this.docRange = null;
      this.active = null;
      this.selectedId = null;
      this.editing = false;
      this.input.blur();
      this.render();
      this.emitState();
      this.focusSurface();
      return;
    }
    const block = this.findBlock(item.id);
    if (!block) return;
    const localY = contentY - item.y - block.marginTop;
    const localX = point.x - block.textX;
    const targetOffset = block.layout
      ? block.layout.hitTest({ x: localX, y: Math.max(0, localY) })
      : 0;
    if (event.shiftKey && this.active?.kind === "flow" && this.active.blockId !== block.block.id && block.layout) {
      const anchorBlockId = this.active.blockId;
      const anchorOffset = this.active.anchor;
      this.setDocRange({
        anchorBlockId,
        anchorOffset,
        focusBlockId: block.block.id,
        focusOffset: targetOffset,
      });
      this.textSelecting = { kind: "flow", blockId: anchorBlockId, anchor: anchorOffset };
      return;
    }
    if (event.shiftKey && this.docRange && block.layout) {
      const anchor = this.docRange.anchorBlockId;
      const anchorOffset = this.docRange.anchorOffset;
      this.setDocRange({
        anchorBlockId: anchor,
        anchorOffset,
        focusBlockId: block.block.id,
        focusOffset: targetOffset,
      });
      this.textSelecting = { kind: "flow", blockId: anchor, anchor: anchorOffset };
      return;
    }
    const shiftAnchor =
      event.shiftKey
        ? this.active?.kind === "flow"
          ? this.active.blockId
          : this.blockSelectionAnchor ?? this.selectedIds[0] ?? null
        : null;
    if (shiftAnchor && shiftAnchor !== block.block.id) {
      this.selectBlockIds(this.blockIdsBetween(shiftAnchor, block.block.id), shiftAnchor);
      return;
    }
    this.selectedId = block.block.id;
    if (!block.layout) {
      this.active = null;
      this.editing = false;
      this.render();
      this.emitState();
      this.focusSurface();
      return;
    }
    const offset = targetOffset;
    const anchor =
      event.shiftKey && this.active?.kind === "flow" && this.active.blockId === block.block.id
        ? this.active.anchor
        : offset;
    this.active = { kind: "flow", blockId: block.block.id, anchor, focus: offset };
    this.textSelecting = { kind: "flow", blockId: block.block.id, anchor };
    this.editing = true;
    this.render();
    this.refocus();
    this.updateSlashMenu();
    this.emitState();
  }

  private pointerMove(event: PointerEvent): void {
    if (!this.snapshot) return;
    const point = screenToLocal(this.stage.app.canvas, event);
    if (this.marquee) {
      this.updateAutoScroll(point);
      this.updateBlockMarquee(point);
      return;
    }
    if (this.drag) {
      if (Math.hypot(point.x - this.drag.startX, point.y - this.drag.startY) > 8) {
        this.drag.moved = true;
      }
      this.updateAutoScroll(point);
      this.updateDragTarget(point);
      return;
    }
    if (this.textSelecting) {
      this.updateAutoScroll(point);
      this.updateTextSelectionAt(point);
      return;
    }
    const contentY = point.y + this.scrollY - this.contentTop;
    const entry = this.index.entryAt(contentY);
    const next = entry && this.findBlock(entry.id) ? entry.id : null;
    if (next !== this.hoveredId) {
      this.hoveredId = next;
      this.stage.app.canvas.style.cursor = "default";
      this.render();
    }
    const control = this.hitHoverControl(point);
    this.stage.app.canvas.style.cursor = control === "grip" ? "grab" : control === "add" ? "pointer" : "default";
  }

  private pointerUp(_event: PointerEvent): void {
    this.stopAutoScroll();
    if (this.marquee) {
      this.finishBlockMarquee();
      return;
    }
    if (this.textSelecting) {
      this.textSelecting = null;
      this.emitState();
      this.renderOverlay();
      this.stage.render();
      return;
    }
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    this.hoveredId = null;
    this.stage.app.canvas.style.cursor = "default";
    try {
      const target = drag.target;
      if (!drag.moved) {
        const block = this.findBlock(drag.id);
        const y = this.index.getY(drag.id);
        if (block && y !== undefined) {
          this.blockMenu = {
            blockId: drag.id,
            x: Math.max(12, drag.startX - 210),
            y: Math.min(window.innerHeight - 200, drag.startY + 24),
          };
          this.emitState();
        }
        return;
      }
      if (!target || drag.ids.includes(target.id)) return;
      const targetBlock = this.findBlock(target.id);
      if (!targetBlock) return;
      const parentId = targetBlock.parentId;
      let afterId: string | null = null;
      if (target.side === "after") {
        afterId = targetBlock.block.id;
      } else {
        const siblings = this.blocks.filter((item) => item.parentId === parentId);
        const index = siblings.findIndex((item) => item.block.id === targetBlock.block.id);
        afterId = index > 0 ? siblings[index - 1].block.id : null;
      }
      if (afterId && drag.ids.includes(afterId)) return;
      const moving = drag.ids.length > 1
        ? this.blocks.filter((item) => drag.ids.includes(item.block.id)).map((item) => item.block.id)
        : [drag.id];
      executeCommand(this.doc, {
        kind: "moveFlowBlocks",
        blockIds: moving,
        parentId,
        afterId,
      });
      this.selectedIds = moving;
    } catch (error) {
      if (!(error instanceof BlockCommandError)) console.error("Block drag failed", error);
    } finally {
      this.render();
      this.emitState();
      this.focusSurface();
    }
  }

  private hitHoverControl(point: { x: number; y: number }): "add" | "grip" | null {
    if (!this.hoveredId || this.drag) return null;
    const block = this.findBlock(this.hoveredId);
    const y = this.index.getY(this.hoveredId);
    if (!block || y === undefined) return null;
    const top = this.contentTop + y - this.scrollY;
    const x = this.paperX + this.padding - 58;
    if (point.y < top + 1 || point.y > top + 28) return null;
    if (point.x >= x && point.x <= x + 22) return "add";
    if (point.x >= x + 25 && point.x <= x + 47) return "grip";
    return null;
  }

  private renderHoverControls(): void {
    // The two hover affordances only need rebuilding when the hovered block
    // or its position changes; everything else just repositions them.
    const hoveredId = this.hoveredId;
    const canShow = Boolean(
      this.snapshot && hoveredId && !this.drag && !this.textSelecting &&
      (!this.active || this.active.anchor === this.active.focus),
    );
    const blockY = canShow && hoveredId ? this.index.getY(hoveredId) : undefined;
    if (!this.hoverControls) {
      this.hoverControls = new Container();
      this.hoverLayer.addChild(this.hoverControls);
      const x = this.paperX + this.padding - 58;
      const addPlate = new Graphics()
        .roundRect(x, 0, 22, 22, 5)
        .fill({ color: 0xfdfefb })
        .stroke({ color: 0xe1e6df, width: 1 });
      const plus = new Graphics()
        .moveTo(x + 7, 11)
        .lineTo(x + 15, 11)
        .moveTo(x + 11, 7)
        .lineTo(x + 11, 15)
        .stroke({ color: 0x6b7860, width: 1.5, cap: "round" });
      const gripPlate = new Graphics()
        .roundRect(x + 25, 0, 22, 22, 5)
        .fill({ color: 0xfdfefb })
        .stroke({ color: 0xe1e6df, width: 1 });
      const dots = new Graphics();
      for (const column of [8, 14]) {
        for (const row of [8, 12, 16]) {
          dots.circle(x + 25 + column, row, 1.1).fill({ color: 0x6b7860 });
        }
      }
      this.hoverControls.addChild(addPlate, plus, gripPlate, dots);
    }
    if (!canShow || blockY === undefined) {
      this.hoverControls.visible = false;
      return;
    }
    this.hoverControls.visible = true;
    this.hoverControls.y = this.contentTop + blockY - this.scrollY + 2;
  }

  private renderDropIndicator(): void {
    const drag = this.drag;
    if (!drag?.moved || !drag.target) {
      if (this.dropLabel) this.dropLabel.visible = false;
      return;
    }
    const block = this.findBlock(drag.target.id);
    const y = this.index.getY(drag.target.id);
    if (!block || y === undefined) {
      if (this.dropLabel) this.dropLabel.visible = false;
      return;
    }
    const top = this.contentTop + y - this.scrollY + (drag.target.side === "after" ? block.height : 0);
    this.overlay
      .rect(this.paperX + this.padding - 8, top, this.contentWidth + 16, 2)
      .fill({ color: 0x2b6b5e });
    this.overlay
      .circle(this.paperX + this.padding - 12, top + 1, 3)
      .fill({ color: 0x2b6b5e });
    if (drag.ids.length <= 1) {
      if (this.dropLabel) this.dropLabel.visible = false;
      return;
    }
    if (!this.dropLabel) {
      this.dropLabel = createText({
        text: "",
        style: { fontFamily: "Fragment Mono", fontSize: 9, fill: 0x2b6b5e, letterSpacing: 0.6 },
      });
      this.hoverLayer.addChild(this.dropLabel);
    }
    this.dropLabel.text = `MOVE ${drag.ids.length} BLOCKS`;
    this.dropLabel.x = this.paperX + this.padding + 4;
    this.dropLabel.y = top - 16;
    this.dropLabel.visible = true;
  }

  private indexTextContainers(): void {
    this.textContainerOwners.clear();
    this.blockTexts.clear();
    const title = this.doc.getText("title");
    this.textContainerOwners.set(title.id, TITLE_TEXT_OWNER);
    const visit = (nodes: LoroTreeNode[]): void => {
      for (const node of nodes) {
        try {
          const id = String(node.data.get("id") ?? "");
          const text = node.data.get("text") as LoroText | undefined;
          if (id && text) {
            this.textContainerOwners.set(text.id, id);
            this.blockTexts.set(id, text);
          }
          visit(node.children() ?? []);
        } catch {
          // A node being removed by a concurrent edit is already gone.
        }
      }
    };
    try {
      visit(this.doc.getTree("blocks").roots());
    } catch {
      // The tree can be absent while another document kind is loading.
    }
  }

  private captureLocalSelection(): DocSelectionPresence | null {
    const active = this.active;
    if (!active) {
      this.localOrigin = null;
      return null;
    }
    const text = active.kind === "title" ? this.doc.getText("title") : this.blockTexts.get(active.blockId);
    if (!text) {
      this.localOrigin = null;
      return null;
    }
    const anchor = encodeDocPoint(text, active.anchor);
    const focus = encodeDocPoint(text, active.focus);
    if (!anchor || !focus) {
      this.localOrigin = null;
      return null;
    }
    if (active.kind === "title") {
      const title = this.snapshot?.manifest.title ?? "";
      this.localOrigin = {
        anchor: { blockId: null, offset: active.anchor, text: title },
        focus: { blockId: null, offset: active.focus, text: title },
      };
    } else {
      const block = this.findBlock(active.blockId);
      const source = block && "text" in block.block ? textOf(block.block) : "";
      this.localOrigin = {
        anchor: { blockId: active.blockId, offset: active.anchor, text: source },
        focus: { blockId: active.blockId, offset: active.focus, text: source },
      };
    }
    return { anchor, focus };
  }

  private refineStoredPoint(
    point: { owner: string; offset: number },
    origin: LocalOriginPoint | undefined,
    relocate: boolean,
  ): { owner: string; offset: number } {
    if (!origin || origin.blockId !== point.owner) return point;
    const block = this.findBlock(point.owner);
    if (!block || !("text" in block.block)) return point;
    const current = textOf(block.block);
    if (current === origin.text) return point;
    if (insertedAtCaret(origin.text, current, origin.offset)) {
      return { owner: point.owner, offset: origin.offset };
    }
    if (!relocate || origin.offset <= current.length) return point;
    const next = this.nextSiblingBlock(block);
    if (!next || !("text" in next.block)) return point;
    const relocated = relocatedOffset(origin.text, current, origin.offset, textOf(next.block));
    return relocated === null
      ? point
      : { owner: next.block.id, offset: relocated };
  }

  private nextSiblingBlock(block: FlatBlock): FlatBlock | null {
    for (const candidate of this.blocks) {
      if (candidate.parentId === block.parentId && candidate.order > block.order) {
        return candidate;
      }
    }
    return null;
  }

  private presenceKey(presence: DocumentPresence): string {
    const selection = presence.selection;
    return selection
      ? `${presence.blockId ?? ""}\u0000${selection.anchor.cursor}\u0000${selection.focus.cursor}`
      : (presence.blockId ?? "");
  }

  private flushPresence(): void {
    const pending = this.pendingPresence;
    if (this.destroyed || !pending) return;
    const key = this.presenceKey(pending);
    if (key === this.sentPresenceKey) return;
    this.sentPresenceKey = key;
    this.onPresence(pending);
  }

  private publishPresence(): void {
    if (this.suppressPresence) return;
    const selection = this.captureLocalSelection();
    const blockId = this.active
      ? this.active.kind === "flow"
        ? this.active.blockId
        : null
      : this.docRange?.anchorBlockId ?? this.selectedId;
    const pending: DocumentPresence = { blockId, selection };
    const key = this.presenceKey(pending);
    if (key === this.lastPresenceKey) return;
    this.lastPresenceKey = key;
    this.localSelection = selection;
    this.pendingPresence = pending;
    if (this.presenceTimer !== null) return;
    this.flushPresence();
    // Leading + trailing throttle: the first change is visible immediately,
    // a sustained burst still publishes once per window.
    this.presenceTimer = window.setTimeout(() => {
      this.presenceTimer = null;
      this.flushPresence();
    }, PRESENCE_PUBLISH_DELAY);
  }

  private restoreSelection(
    kind: "title" | "flow",
    relocate = false,
  ): { blockId: string; anchor: number; focus: number } | null {
    const selection = this.localSelection;
    if (!selection) return null;
    const anchorPosition = resolveDocPoint(this.doc, selection.anchor);
    const focusPosition = resolveDocPoint(this.doc, selection.focus);
    if (!anchorPosition || !focusPosition) return null;
    const anchorOwner = this.textContainerOwners.get(anchorPosition.containerId);
    const focusOwner = this.textContainerOwners.get(focusPosition.containerId);
    if (!anchorOwner || !focusOwner) return null;
    const anchor = this.refineStoredPoint(
      { owner: anchorOwner, offset: anchorPosition.offset },
      this.localOrigin?.anchor,
      relocate,
    );
    const focus = this.refineStoredPoint(
      { owner: focusOwner, offset: focusPosition.offset },
      this.localOrigin?.focus,
      relocate,
    );
    if (anchor.owner !== focus.owner) return null;
    const owner = anchor.owner;
    if (kind === "title") {
      if (owner !== TITLE_TEXT_OWNER) return null;
      const length = this.snapshot?.manifest.title.length ?? 0;
      return {
        blockId: "",
        anchor: Math.min(anchor.offset, length),
        focus: Math.min(focus.offset, length),
      };
    }
    if (owner === TITLE_TEXT_OWNER) return null;
    const block = this.findBlock(owner);
    if (!block || !("text" in block.block)) return null;
    const length = textOf(block.block).length;
    return {
      blockId: owner,
      anchor: Math.min(anchor.offset, length),
      focus: Math.min(focus.offset, length),
    };
  }

  private markFlowDirty(node: LoroTreeNode, dirty: Set<string>): boolean {
    let current: LoroTreeNode | undefined = node;
    while (current) {
      try {
        const id = String(current.data.get("id") ?? "");
        if (id) dirty.add(id);
      } catch {
        return false;
      }
      try {
        current = current.parent();
      } catch {
        return false;
      }
    }
    return true;
  }

  private handleLoroBatch(batch: LoroEventBatch): void {
    if (!this.snapshot) {
      this.refresh();
      return;
    }
    const remote = batch.by === "import";
    let structural = false;
    let treeCreated = false;
    let cacheSafe = true;
    let titleDirty = false;
    let commentsDirty = false;
    const dirty = new Set<string>();
    const structuralDirty = new Set<string>();
    const tree = this.doc.getTree("blocks");

    for (const event of batch.events) {
      const path = event.path as (string | number)[];
      if (path[0] === "comments") {
        commentsDirty = true;
        continue;
      }
      if (path[0] === "title") {
        titleDirty = true;
        continue;
      }
      if (path[0] !== "blocks") continue;
      if (event.diff.type === "tree") {
        structural = true;
        for (const item of event.diff.diff) {
          if (item.action === "create") treeCreated = true;
          try {
            const target = tree.getNodeByID(item.target);
            if (target && !this.markFlowDirty(target, structuralDirty)) cacheSafe = false;
            const parentId = "parent" in item ? item.parent : undefined;
            const oldParentId = "oldParent" in item ? item.oldParent : undefined;
            const parent = parentId ? tree.getNodeByID(parentId) : undefined;
            if (parentId && !parent) cacheSafe = false;
            if (parent && !this.markFlowDirty(parent, structuralDirty)) cacheSafe = false;
            const oldParent = oldParentId ? tree.getNodeByID(oldParentId) : undefined;
            if (oldParentId && !oldParent) cacheSafe = false;
            if (oldParent && !this.markFlowDirty(oldParent, structuralDirty)) cacheSafe = false;
            if (!target && !parent && !oldParent) cacheSafe = false;
          } catch {
            cacheSafe = false;
          }
        }
        continue;
      }
      if (path.length < 3) {
        structural = true;
        cacheSafe = false;
        continue;
      }
      const node = tree.getNodeByID(String(path[1]) as TreeID);
      if (!node || node.isDeleted()) {
        structural = true;
        cacheSafe = false;
        continue;
      }
      const id = String(node.data.get("id") ?? "");
      const flat = this.findBlock(id);
      if (!flat) {
        structural = true;
        cacheSafe = false;
        continue;
      }
      try {
        if (event.diff.type === "text" && path[2] === "text" && "text" in flat.block) {
          const text = node.data.get("text") as LoroText | undefined;
          if (text) {
            const applied = applyTextDeltaDiff(flat.block.text, event.diff.diff);
            flat.block.text = applied ?? deltaFromLoroText(text);
          }
        } else {
          const next = readFlowBlock(node);
          flat.block = next;
          if (flat.parentId) {
            const parent = this.findBlock(flat.parentId);
            if (parent && "children" in parent.block) {
              const index = parent.block.children.findIndex((child) => child.id === id);
              if (index >= 0) parent.block.children[index] = next;
              else cacheSafe = false;
            } else {
              cacheSafe = false;
            }
          }
        }
        dirty.add(id);
      } catch {
        structural = true;
      }
    }

    if (structural) {
      const active = this.active;
      this.suppressPresence = remote;
      try {
        this.refresh(cacheSafe ? structuralDirty : undefined);
      } finally {
        this.suppressPresence = false;
      }
      if (remote) {
        if (active) {
          const restored = this.restoreSelection(active.kind, treeCreated);
          if (restored) {
            this.active =
              active.kind === "title"
                ? { kind: "title", anchor: restored.anchor, focus: restored.focus }
                : { kind: "flow", blockId: restored.blockId, anchor: restored.anchor, focus: restored.focus };
            this.render();
            this.focusAfterRemote();
          }
        }
        // `refresh` emitted while presence was suppressed; publish the
        // clamped/restored selection once the projection is stable.
        this.emitState();
      }
      return;
    }

    if (titleDirty) {
      this.snapshot.manifest.title = rootTitle(this.doc);
      const titleCharacters = this.titleCharacterCount;
      const titleWords = this.titleWordCount;
      this.layoutTitle();
      this.totalCharacterCount += this.titleCharacterCount - titleCharacters;
      this.totalWordCount += this.titleWordCount - titleWords;
      if (this.active?.kind === "title") {
        const restored = remote ? this.restoreSelection("title") : null;
        const length = this.snapshot.manifest.title.length;
        this.active = restored
          ? { kind: "title", anchor: restored.anchor, focus: restored.focus }
          : {
              kind: "title",
              anchor: Math.min(this.active.anchor, length),
              focus: Math.min(this.active.focus, length),
            };
      }
    }
    for (const id of dirty) {
      const flat = this.findBlock(id);
      if (!flat) continue;
      const characters = flat.characterCount;
      const words = flat.wordCount;
      this.layoutBlock(flat);
      this.index.updateHeight(id, flat.height);
      this.totalCharacterCount += flat.characterCount - characters;
      this.totalWordCount += flat.wordCount - words;
      if (this.active?.kind === "flow" && this.active.blockId === id) {
        const restored = remote ? this.restoreSelection("flow") : null;
        const length = textOf(flat.block).length;
        this.active = restored
          ? { kind: "flow", blockId: restored.blockId, anchor: restored.anchor, focus: restored.focus }
          : {
              kind: "flow",
              blockId: id,
              anchor: Math.min(this.active.anchor, length),
              focus: Math.min(this.active.focus, length),
            };
      }
    }
    if (commentsDirty) this.refreshComments();
    if (titleDirty || dirty.size > 0) this.statsDirty = true;
    if (titleDirty || dirty.size > 0 || commentsDirty) {
      this.render(dirty);
      this.updateSlashMenu();
      this.emitState();
      this.focusAfterRemote();
    }
  }

  private refresh(dirty?: ReadonlySet<string>): void {
    if (this.destroyed) return;
    let cache: FlowReadCache | undefined;
    if (dirty) {
      const previous = new Map<string, FlowBlock>();
      for (const flat of this.blocks) previous.set(flat.block.id, flat.block);
      cache = { previous, dirty };
    }
    const snapshot = materializeSnapshot(this.doc, this.documentId, "document", cache);
    this.snapshot = snapshot;
    this.blocks = this.flatten(snapshot.blocks.filter((block): block is FlowBlock => block.type !== "page"));
    const existing = new Set(this.blocks.map((item) => item.block.id));
    for (const id of this.textLayouts.keys()) {
      if (!existing.has(id)) this.textLayouts.delete(id);
    }
    for (const id of this.textLayoutKeys.keys()) {
      if (!existing.has(id)) {
        this.textLayoutKeys.delete(id);
        this.textCounts.delete(id);
      }
    }
    for (const flat of this.blocks) {
      const previous = this.textLayouts.get(flat.block.id);
      if (previous) flat.layout = previous;
    }
    this.blockById = new Map(this.blocks.map((item) => [item.block.id, item]));
    this.indexTextContainers();
    this.selectedIds = this.selectedIds.filter((id) => existing.has(id));
    if (this.blockSelectionAnchor && !existing.has(this.blockSelectionAnchor)) {
      this.blockSelectionAnchor = this.selectedIds[0] ?? null;
    }
    if (this.docRange) {
      const anchor = this.findBlock(this.docRange.anchorBlockId);
      const focus = this.findBlock(this.docRange.focusBlockId);
      if (!anchor || !focus || !("text" in anchor.block) || !("text" in focus.block)) {
        this.docRange = null;
      } else {
        this.docRange = {
          ...this.docRange,
          anchorOffset: Math.min(this.docRange.anchorOffset, textOf(anchor.block).length),
          focusOffset: Math.min(this.docRange.focusOffset, textOf(focus.block).length),
        };
      }
    }
    this.statsDirty = true;
    this.layout();
    this.refreshComments();
    if (!this.active && !this.docRange && this.editing) this.editing = false;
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
    this.render(this.layoutDirty);
    this.emitState();
    this.focusAfterRemote();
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
          characterCount: 0,
          wordCount: 0,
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

  private layoutTitle(): void {
    const title = this.snapshot?.manifest.title ?? "";
    const titleStyle: BlockTextStyle = {
      ...flowTextStyle("heading1", "left", this.contentWidth),
      fontFamily: "serif",
      fontSize: TITLE_FONT_SIZE,
      fontWeight: 300,
      lineHeight: 1.04,
      letterSpacing: TITLE_FONT_SIZE * -0.02,
    };
    this.titleLayout = layoutRichTextIncremental(
      [{ insert: title }],
      titleStyle,
      this.contentWidth,
      this.measure,
      this.titleLayout,
    );
    this.contentTop = TITLE_TOP + this.titleLayout.height + 20;
    this.titleCharacterCount = countCharacters(title);
    this.titleWordCount = countWords(title);
  }

  private layout(): void {
    this.layoutDirty.clear();
    const width = this.stage.width;
    const height = this.stage.height;
    this.paperWidth = Math.max(360, Math.min(PAPER_MAX_WIDTH, width - 48));
    this.paperX = (width - this.paperWidth) / 2;
    this.padding = width < 700 ? 32 : 64;
    this.contentWidth = this.paperWidth - this.padding * 2;

    this.layoutTitle();

    for (const flat of this.blocks) {
      this.layoutBlock(flat);
    }
    this.index = new FlowLayoutIndex(
      this.blocks.map((item) => ({ id: item.block.id, height: item.height })),
    );
    this.totalCharacterCount = this.titleCharacterCount;
    this.totalWordCount = this.titleWordCount;
    for (const flat of this.blocks) {
      this.totalCharacterCount += flat.characterCount;
      this.totalWordCount += flat.wordCount;
    }
    this.scrollY = Math.min(this.scrollY, this.maxScroll());
    this.stage.app.renderer.background.color = 0xf8f9f5;
    this.stage.app.stage.hitArea = undefined;
    this.drawBackground(width, height);
  }

  private layoutBlock(flat: FlatBlock): void {
    const block = flat.block;
    flat.style = null;
    if (!("text" in block)) {
      this.textLayouts.delete(block.id);
      this.textLayoutKeys.delete(block.id);
      this.textCounts.delete(block.id);
      flat.layout = null;
    }
    const indent = Math.min(flat.depth, 8) * 24;
    const markerOffset = flat.listMarker ? 28 : 0;
    const baseWidth = Math.max(80, this.contentWidth - indent);
    if (block.type === "divider") {
      this.layoutDirty.add(block.id);
      flat.height = 37;
      flat.textX = this.paperX + this.padding + indent;
      flat.textWidth = baseWidth;
      return;
    }
    if (block.type === "container") {
      this.layoutDirty.add(block.id);
      flat.height = 20;
      flat.textX = this.paperX + this.padding + indent;
      flat.textWidth = baseWidth;
      return;
    }
    if (block.type === "database") {
      this.layoutDirty.add(block.id);
      flat.height = 92 + Math.min(block.props.rows.length, 4) * 30;
      flat.textX = this.paperX + this.padding + indent;
      flat.textWidth = baseWidth;
      return;
    }
    const kind = block.type;
    const styleKind = kind === "todo" ? "todo" : kind;
    const style = flowTextStyle(styleKind, block.props.align, baseWidth - markerOffset);
    const innerPadding = block.type === "code" ? 12 : 0;
    const maxWidth = Math.max(40, baseWidth - markerOffset - innerPadding * 2);
    const text = textOf(block);
    const markerState = `${flat.number}:${block.type === "todo" && block.props.checked ? 1 : 0}`;
    const layoutKey = `${kind}\u0000${block.props.align}\u0000${this.paperX}\u0000${this.padding}\u0000${this.contentWidth}\u0000${indent}\u0000${markerOffset}\u0000${innerPadding}\u0000${maxWidth}\u0000${markerState}\u0000${deltaAttributesKey(block.text)}\u0000${text}`;
    let layout: RichTextLayout;
    let counts = this.textCounts.get(block.id);
    if (flat.layout && this.textLayoutKeys.get(block.id) === layoutKey) {
      layout = flat.layout;
      if (!counts) {
        counts = { characters: countCharacters(text), words: countWords(text) };
        this.textCounts.set(block.id, counts);
      }
    } else {
      layout = layoutRichTextIncremental(block.text, style, maxWidth, this.measure, flat.layout);
      counts = { characters: countCharacters(text), words: countWords(text) };
      this.textLayoutKeys.set(block.id, layoutKey);
      this.textCounts.set(block.id, counts);
      this.textLayouts.set(block.id, layout);
      this.layoutDirty.add(block.id);
    }
    const spec = FLOW_SPEC[
      block.type === "todo" ? "todo" : (block.type as Exclude<typeof block.type, "divider" | "container" | "database">)
    ];
    flat.layout = layout;
    flat.style = style;
    flat.characterCount = counts.characters;
    flat.wordCount = counts.words;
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
    // The sheet geometry only changes on resize, so repaint it just then.
    if (this.backgroundSize === width && this.backgroundHeight === height) return;
    this.backgroundSize = width;
    this.backgroundHeight = height;
    this.background.clear();
    this.background.rect(0, 0, width, height).fill({ color: 0xf8f9f5 });
    this.background
      .roundRect(this.paperX, 0, this.paperWidth, height, 10)
      .fill({ color: 0xfdfefb })
      .stroke({ color: 0xe1e6df, width: 1 });
  }

  private render(dirty: ReadonlySet<string> = EMPTY_DIRTY): void {
    if (!this.snapshot || !this.titleLayout) return;
    if (!this.titleView) {
      this.titleView = createRichTextDisplay(this.titleLayout, {
        resolution: this.stage.app.renderer.resolution,
      });
      this.content.addChild(this.titleView);
    } else {
      updateRichTextDisplay(this.titleView, this.titleLayout, {
        resolution: this.stage.app.renderer.resolution,
      });
    }
    this.titleView.x = this.paperX + this.padding;
    this.titleView.y = TITLE_TOP - this.scrollY;

    const startY = this.scrollY - this.contentTop - 160;
    const endY = this.scrollY + this.stage.height - this.contentTop + 160;
    // Both the entry list and the id set are reused across frames, so a
    // scroll allocates neither.
    const visible = this.index.visibleRangeInto(Math.max(0, startY), endY, this.visibleEntries);
    const visibleIds = this.visibleIds;
    visibleIds.clear();
    for (const entry of visible) {
      const block = this.findBlock(entry.id);
      if (!block) continue;
      visibleIds.add(block.block.id);
      const window = this.blockLineWindow(block, entry.y);
      let view = this.blockViews.get(block.block.id);
      const meta = view ? this.blockViewMeta.get(view) : undefined;
      const windowChanged = Boolean(
        meta && (meta.firstLine !== window.first || meta.lastLine !== window.last),
      );
      const dirtyBlock = dirty.has(block.block.id);
      if (!view || dirtyBlock || windowChanged) {
        if (view && this.canUpdateBlockView(view, block)) {
          this.updateBlockView(view, block, window);
        } else {
          if (view) {
            this.content.removeChild(view);
            view.destroy({ children: true });
          }
          view = this.createBlockContainer(block, window);
          this.blockViews.set(block.block.id, view);
          this.content.addChild(view);
        }
      }
      view.y = this.contentTop + entry.y - this.scrollY;
    }
    for (const [id, view] of this.blockViews) {
      if (visibleIds.has(id)) continue;
      this.content.removeChild(view);
      view.destroy({ children: true });
      this.blockViews.delete(id);
    }
    this.drawBackground(this.stage.width, this.stage.height);
    this.drawSelectedBackground();
    this.drawScrollbar();
    this.renderHoverControls();
    this.renderOverlay();
    this.renderCompositionPreview();
    this.renderDropIndicator();
    this.stage.render();
  }

  private drawSelectedBackground(): void {
    this.selectionHighlights.clear();
    if (this.selectedIds.length === 0) return;
    const multiple = this.selectedIds.length > 1 && !this.active;
    const activeFlowId = this.active?.kind === "flow" ? this.active.blockId : null;
    const selected = this.topLevelSelectedBlocks();
    for (const block of selected) {
      if (activeFlowId === block.block.id) continue;
      const y = this.index.getY(block.block.id);
      if (y === undefined) continue;
      this.selectionHighlights
        .roundRect(
          this.paperX + this.padding - 10,
          this.contentTop + y - this.scrollY + 1,
          this.contentWidth + 20,
          Math.max(24, block.height - 2),
          multiple ? 4 : 6,
        )
        .fill({ color: 0xe1e6df, alpha: multiple ? 0.54 : 0.7 });
    }
  }

  private createBlockContainer(block: FlatBlock, window: { first: number; last: number }): Container {
    const container = new Container();
    if (!block.layout || !block.style) {
      this.drawSpecialBlock(block, 0, container);
      return container;
    }
    let codeBackground: Graphics | undefined;
    let quoteLine: Graphics | undefined;
    let footerLine: Graphics | undefined;
    if (block.block.type === "code") {
      codeBackground = new Graphics();
      paintCodeBackground(codeBackground, block.textX, block.marginTop, block.textWidth, block.layout.height);
      container.addChild(codeBackground);
    }
    if (block.block.type === "quote") {
      quoteLine = new Graphics();
      paintQuoteLine(quoteLine, block.textX, block.marginTop, block.layout.height);
      container.addChild(quoteLine);
    }
    if (block.block.type === "container" && block.block.props.role === "footer") {
      footerLine = new Graphics();
      paintFooterLine(footerLine, block.textX, block.textWidth);
      container.addChild(footerLine);
    }
    const display = createRichTextDisplay(block.layout, {
      resolution: this.stage.app.renderer.resolution,
      firstLine: window.first,
      lastLine: window.last,
    });
    display.x = block.textX;
    display.y = block.textY;
    container.addChild(display);
    this.blockViewMeta.set(container, {
      blockType: block.block.type,
      display,
      firstLine: window.first,
      lastLine: window.last,
      codeBackground,
      quoteLine,
      footerLine,
    });
    if (block.layout.text.length === 0) {
      const placeholder = this.createPlaceholder(this.placeholderOptions(block));
      container.addChild(placeholder);
      const meta = this.blockViewMeta.get(container);
      if (meta) meta.placeholder = placeholder;
    }
    const marker = new Container();
    this.drawMarker(block, 0, marker);
    if (marker.children.length > 0) {
      container.addChild(marker);
      const meta = this.blockViewMeta.get(container);
      if (meta) meta.marker = marker;
    }
    return container;
  }

  private createPlaceholder(options: {
    blockType: string;
    fontFamily: string;
    fontSize: number;
    textX: number;
    textY: number;
  }): Text {
    const placeholderLabel =
      options.blockType === "heading1" ? "Heading 1"
        : options.blockType === "heading2" ? "Heading 2"
          : options.blockType === "heading3" ? "Heading 3"
            : options.blockType === "code" ? "Type code…"
              : "Type '/' for commands…";
    const placeholder = createText({
      text: placeholderLabel,
      style: {
        fontFamily: options.fontFamily,
        fontSize: options.fontSize,
        fill: 0xa5ac9f,
      },
    });
    placeholder.x = options.textX;
    placeholder.y = options.textY;
    return placeholder;
  }

  private placeholderOptions(block: FlatBlock): {
    blockType: string;
    fontFamily: string;
    fontSize: number;
    textX: number;
    textY: number;
  } {
    return {
      blockType: block.block.type,
      fontFamily: block.style?.fontFamily === "mono" ? "JetBrains Mono" : "Inter",
      fontSize: block.style?.fontSize ?? 16,
      textX: block.textX,
      textY: block.textY,
    };
  }

  private blockLineWindow(block: FlatBlock, indexY: number): { first: number; last: number } {
    const layout = block.layout;
    if (!layout) return { first: 0, last: 0 };
    const lastLine = layout.lines.length - 1;
    if (lastLine <= 40) return { first: 0, last: Math.max(0, lastLine) };
    const lineHeight = layout.lines[0]?.height ?? layout.style.fontSize * layout.style.lineHeight;
    const viewTop = this.contentTop + indexY - this.scrollY + block.textY;
    const first = Math.max(0, Math.floor(-viewTop / lineHeight) - 8);
    const last = Math.min(lastLine, Math.ceil((this.stage.height - viewTop) / lineHeight) + 8);
    return { first, last: Math.max(first, last) };
  }

  private canUpdateBlockView(view: Container, block: FlatBlock): boolean {
    const meta = this.blockViewMeta.get(view);
    if (!meta || !block.layout || !block.style) return false;
    if (meta.blockType !== block.block.type) return false;
    return Boolean(meta.display);
  }

  private updateBlockView(
    view: Container,
    block: FlatBlock,
    window: { first: number; last: number },
  ): void {
    const meta = this.blockViewMeta.get(view);
    if (!meta || !block.layout || !block.style) return;
    const display = meta.display;
    if (display) {
      updateRichTextDisplay(display, block.layout, {
        resolution: this.stage.app.renderer.resolution,
        firstLine: window.first,
        lastLine: window.last,
      });
      meta.firstLine = window.first;
      meta.lastLine = window.last;
      display.x = block.textX;
      display.y = block.textY;
    }
    if (meta.codeBackground) {
      paintCodeBackground(meta.codeBackground, block.textX, block.marginTop, block.textWidth, block.layout.height);
    }
    if (meta.quoteLine) {
      paintQuoteLine(meta.quoteLine, block.textX, block.marginTop, block.layout.height);
    }
    if (meta.footerLine) {
      paintFooterLine(meta.footerLine, block.textX, block.textWidth);
    }
    const hasText = block.layout.text.length > 0;
    const placeholder = meta.placeholder;
    if (!hasText) {
      if (placeholder) {
        placeholder.visible = true;
        placeholder.x = block.textX;
        placeholder.y = block.textY;
      } else {
        const next = this.createPlaceholder(this.placeholderOptions(block));
        view.addChild(next);
        meta.placeholder = next;
      }
    } else if (placeholder) {
      placeholder.visible = false;
    }
    if (block.listMarker && block.layout) {
      if (meta.marker) {
        view.removeChild(meta.marker);
        meta.marker.destroy({ children: true });
      }
      const marker = new Container();
      this.drawMarker(block, 0, marker);
      if (marker.children.length > 0) {
        view.addChild(marker);
        meta.marker = marker;
      }
    } else if (meta.marker) {
      view.removeChild(meta.marker);
      meta.marker.destroy({ children: true });
      meta.marker = undefined;
    }
  }

  private drawMarker(block: FlatBlock, blockY: number, target: Container): void {
    if (!block.listMarker || !block.layout) return;
    const markerX = block.textX - 24;
    const lineY = blockY + block.textY + (block.layout.lines[0]?.height ?? 16) / 2;
    if (block.block.type === "todo") {
      target.addChild(
        new Graphics()
          .roundRect(markerX - 3, lineY - 8, 16, 16, 4)
          .fill({ color: block.block.props.checked ? 0x4a6d47 : 0xfdfefb })
          .stroke({ color: block.block.props.checked ? 0x4a6d47 : 0xa5ac9f, width: 1.5 }),
      );
      if (block.block.props.checked) {
        target.addChild(
          new Graphics()
            .moveTo(markerX + 1, lineY)
            .lineTo(markerX + 5, lineY + 4)
            .lineTo(markerX + 12, lineY - 4)
            .stroke({ color: 0xfdfefb, width: 2 }),
        );
      }
    } else if (block.block.type === "numbered") {
      const text = createText({
        text: `${block.number}.`,
        style: {
          fontFamily: '"Inter", "Noto Sans SC", sans-serif',
          fontSize: 15,
          fontWeight: 500,
          fill: 0x6b7860,
        },
      });
      text.x = markerX - 8;
      text.y = lineY - 10;
      target.addChild(text);
    } else {
      target.addChild(new Graphics().circle(markerX + 3, lineY, 2.6).fill({ color: 0x6b7860 }));
    }
  }

  private drawSpecialBlock(block: FlatBlock, y: number, target: Container): void {
    if (block.block.type === "divider") {
      target.addChild(
        new Graphics()
          .rect(block.textX, y + 12, block.textWidth, 1)
          .fill({ color: 0xe1e6df }),
      );
      return;
    }
    if (block.block.type === "container") {
      if (block.block.props.role === "footer") {
        const label = createText({
          text: "Footer",
          style: { fontFamily: "Inter", fontSize: 12, fill: 0xa5ac9f },
        });
        label.x = block.textX;
        label.y = y;
        target.addChild(label);
      }
      return;
    }
    if (block.block.type === "database") {
      this.drawDatabaseBlock(block, y, target);
    }
  }

  private fitText(text: Text, maxWidth: number): void {
    if (maxWidth <= 0) {
      text.text = "";
      return;
    }
    if (text.width <= maxWidth) return;
    const full = text.text;
    let low = 0;
    let high = full.length;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      text.text = `${full.slice(0, mid)}…`;
      if (text.width <= maxWidth) low = mid;
      else high = mid - 1;
    }
    text.text = `${full.slice(0, low)}…`;
  }

  private drawDatabaseBlock(flat: FlatBlock, y: number, target: Container): void {
    const block = flat.block as DatabaseBlock;
    const width = flat.textWidth;
    target.addChild(
      new Graphics()
        .roundRect(flat.textX, y, width, flat.height, 10)
        .fill({ color: 0xfdfefb })
        .stroke({ color: 0xe1e6df, width: 1 }),
    );
    const title = createText({
      text: `${block.props.name.toUpperCase()}  ·  ${block.props.rows.length} ROWS`,
      style: {
        fontFamily: "Inter",
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: 0.8,
        fill: 0x6b7860,
      },
    });
    this.fitText(title, width - 32);
    title.x = flat.textX + 16;
    title.y = y + 14;
    target.addChild(title);

    const fields = block.props.fields.slice(0, 4);
    const columnWidth = (width - 32) / Math.max(1, fields.length);
    for (let index = 0; index < fields.length; index += 1) {
      const field = fields[index];
      const text = createText({
        text: field.name,
        style: { fontFamily: "Inter", fontSize: 12, fontWeight: 600, fill: 0x4a6d47 },
      });
      this.fitText(text, columnWidth - 10);
      text.x = flat.textX + 16 + index * columnWidth;
      text.y = y + 42;
      target.addChild(text);
    }
    const rows = block.props.rows.slice(0, 4);
    rows.forEach((row, rowIndex) => {
      const rowY = y + 68 + rowIndex * 30;
      target.addChild(
        new Graphics()
          .rect(flat.textX + 16, rowY, width - 32, 1)
          .fill({ color: 0xeff2e8 }),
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
          style: { fontFamily: "Inter", fontSize: 13, fill: 0x6b7860 },
        });
        this.fitText(text, columnWidth - 10);
        text.x = flat.textX + 16 + fieldIndex * columnWidth;
        text.y = rowY + 8;
        target.addChild(text);
      });
    });
    if (rows.length === 0) {
      const empty = createText({
        text: "No rows yet",
        style: { fontFamily: "Inter", fontSize: 13, fill: 0xa5ac9f },
      });
      empty.x = flat.textX + 16;
      empty.y = y + 68;
      target.addChild(empty);
    }
  }

  private drawScrollbar(): void {
    this.scrollbar.clear();
    const max = this.maxScroll();
    if (max <= 0) return;
    const trackX = this.paperX + this.paperWidth + 7;
    const trackHeight = this.stage.height - 28;
    this.scrollbar
      .roundRect(trackX, 14, 5, trackHeight, 3)
      .fill({ color: 0xe1e6df, alpha: 0.7 });
    const thumbHeight = Math.max(36, (this.stage.height / (max + this.stage.height)) * trackHeight);
    const thumbY = 14 + (this.scrollY / max) * (trackHeight - thumbHeight);
    this.scrollbar
      .roundRect(trackX, thumbY, 5, thumbHeight, 3)
      .fill({ color: 0xa5ac9f });
  }

  private peerPoint(point: DocPresencePoint): { owner: string; offset: number } | null {
    const resolved = resolveDocPoint(this.doc, point);
    if (!resolved) return null;
    const owner = this.textContainerOwners.get(resolved.containerId);
    if (!owner) return null;
    return { owner, offset: resolved.offset };
  }

  private peerAnchor(owner: string): { layout: RichTextLayout; x: number; y: number } | null {
    if (owner === TITLE_TEXT_OWNER) {
      if (!this.titleLayout) return null;
      return {
        layout: this.titleLayout,
        x: this.paperX + this.padding,
        y: TITLE_TOP - this.scrollY,
      };
    }
    const block = this.findBlock(owner);
    const placedY = this.index.getY(owner);
    if (!block?.layout || placedY === undefined) return null;
    return {
      layout: block.layout,
      x: block.textX,
      y: this.contentTop + placedY - this.scrollY + block.textY,
    };
  }

  private drawPeerRange(owner: string, start: number, end: number, color: number): void {
    const anchor = this.peerAnchor(owner);
    if (!anchor || start === end) return;
    for (const rect of anchor.layout.selectionRects(start, end)) {
      this.peerGraphics
        .rect(anchor.x + rect.x, anchor.y + rect.y, rect.width, rect.height)
        .fill({ color, alpha: 0.18 });
    }
  }

  private drawPeerSelection(
    from: { owner: string; offset: number },
    to: { owner: string; offset: number },
    color: number,
  ): void {
    if (from.owner !== to.owner) return;
    this.drawPeerRange(from.owner, Math.min(from.offset, to.offset), Math.max(from.offset, to.offset), color);
  }

  private renderPeerCursors(): void {
    this.peerGraphics.clear();
    for (const label of this.peerLabelViews.values()) label.visible = false;
    if (!this.snapshot) return;
    const localOwner = this.active?.kind === "title"
      ? TITLE_TEXT_OWNER
      : this.active?.kind === "flow"
        ? this.active.blockId
        : null;
    const visible = new Set<string>();
    for (const peer of this.peers) {
      const selection = peer.target?.doc;
      if (!selection) continue;
      const anchor = this.peerPoint(selection.anchor);
      const focus = this.peerPoint(selection.focus);
      if (!anchor || !focus) continue;
      const color = Number.parseInt(peer.color.slice(1), 16);
      this.drawPeerSelection(anchor, focus, color);
      // The local caret wins when both clients sit on the exact same offset;
      // otherwise the peer label paints over the caret being typed into.
      if (localOwner === focus.owner && this.active?.focus === focus.offset) continue;

      const focusAnchor = this.peerAnchor(focus.owner);
      if (!focusAnchor) continue;
      const caret = focusAnchor.layout.caretRect(focus.offset);
      const x = focusAnchor.x + caret.x;
      const y = focusAnchor.y + caret.y;
      this.peerGraphics.rect(x, y, 2, caret.height).fill({ color });
      let label = this.peerLabelViews.get(peer.peerId);
      if (!label) {
        label = createText({
          text: "",
          style: {
            fontFamily: "Inter",
            fontSize: 9.5,
            fontWeight: 600,
            fill: 0xffffff,
          },
        });
        this.peerLabels.addChild(label);
        this.peerLabelViews.set(peer.peerId, label);
      }
      label.text = peer.name || "Guest";
      label.visible = true;
      label.x = x + 4;
      label.y = y - 15;
      const labelY = Math.max(2, label.y - 2);
      this.peerGraphics
        .roundRect(x + 2, labelY, label.width + 8, 14, 4)
        .fill({ color, alpha: 0.92 });
      label.y = labelY + 1;
      visible.add(peer.peerId);
    }
    for (const [id, label] of this.peerLabelViews) {
      if (!visible.has(id)) label.visible = false;
    }
  }

  setPeers(peers: PeerPresence[]): void {
    if (this.destroyed) return;
    const live = new Set(peers.map((peer) => peer.peerId));
    for (const [id, label] of this.peerLabelViews) {
      if (live.has(id)) continue;
      this.peerLabels.removeChild(label);
      label.destroy();
      this.peerLabelViews.delete(id);
    }
    this.peers = peers;
    this.renderOverlay();
    this.stage.render();
  }

  private renderOverlay(): void {
    this.overlay.clear();
    if (!this.snapshot) return;
    this.renderPeerCursors();
    for (const comment of this.comments) {
      if (comment.resolved) continue;
      const range = this.commentRanges.get(comment.id);
      if (!range) continue;
      if (comment.blockId === null) {
        if (!this.titleLayout) continue;
        for (const rect of this.titleLayout.selectionRects(range.start, range.end)) {
          this.overlay
            .rect(this.paperX + this.padding + rect.x, TITLE_TOP - this.scrollY + rect.y, rect.width, rect.height)
            .fill({ color: 0x80581c, alpha: 0.14 });
        }
        continue;
      }
      const block = this.findBlock(comment.blockId);
      if (!block?.layout) continue;
      const blockY = this.index.getY(block.block.id);
      if (blockY === undefined) continue;
      for (const rect of block.layout.selectionRects(range.start, range.end)) {
        this.overlay
          .rect(
            block.textX + rect.x,
            this.contentTop + blockY - this.scrollY + block.textY + rect.y,
            rect.width,
            rect.height,
          )
          .fill({ color: 0x80581c, alpha: 0.14 });
      }
    }
    if (this.marquee) {
      const x = Math.min(this.marquee.startX, this.marquee.x);
      const y = Math.min(this.marquee.startY, this.marquee.y);
      const width = Math.abs(this.marquee.x - this.marquee.startX);
      const height = Math.abs(this.marquee.y - this.marquee.startY);
      if (width > 1 && height > 1) {
        this.overlay
          .rect(x, y, width, height)
          .fill({ color: 0x2b6b5e, alpha: 0.06 })
          .stroke({ color: 0x2b6b5e, width: 1, alpha: 0.45 });
      }
    }
    if (this.docRange) {
      for (const { flat, start, end } of this.rangeSegments()) {
        const blockY = this.index.getY(flat.block.id);
        if (blockY === undefined || !flat.layout) continue;
        for (const rect of flat.layout.selectionRects(start, end)) {
          this.overlay
            .rect(
              flat.textX + rect.x,
              this.contentTop + blockY - this.scrollY + flat.textY + rect.y,
              rect.width,
              rect.height,
            )
            .fill({ color: 0xc9d5c5, alpha: 0.55 });
        }
      }
      return;
    }
    const active = this.active;
    if (!active) {
      const box = this.selectedIds.length > 0 ? this.blockSelectionBox() : null;
      if (box) {
        this.overlay
          .roundRect(box.x - 1, box.y - 1, box.width + 2, box.height + 2, 6)
          .stroke({ color: 0x4a6d47, width: 1, alpha: 0.5 });
      }
      return;
    }
    if (active.kind === "title") {
      if (!this.titleLayout) return;
      const titleY = TITLE_TOP - this.scrollY;
      const start = Math.min(active.anchor, active.focus);
      const end = Math.max(active.anchor, active.focus);
      if (start !== end) {
        for (const rect of this.titleLayout.selectionRects(start, end)) {
          this.overlay
            .rect(this.paperX + this.padding + rect.x, titleY + rect.y, rect.width, rect.height)
            .fill({ color: 0xc9d5c5, alpha: 0.55 });
        }
      }
      if (active.anchor === active.focus && this.editing && this.caretVisible) {
        const caret = this.titleLayout.caretRect(active.focus);
        this.overlay
          .rect(this.paperX + this.padding + caret.x, titleY + caret.y, 1.5, caret.height)
          .fill({ color: 0x0a1d08 });
      }
      return;
    }
    const block = this.findBlock(active.blockId);
    if (!block || !block.layout) return;
    const placedY = this.index.getY(block.block.id);
    if (placedY === undefined) return;
    const blockY = this.contentTop + placedY - this.scrollY + block.textY;
    const start = Math.min(active.anchor, active.focus);
    const end = Math.max(active.anchor, active.focus);
    if (start !== end) {
      for (const rect of block.layout.selectionRects(start, end)) {
        this.overlay
          .rect(block.textX + rect.x, blockY + rect.y, rect.width, rect.height)
          .fill({ color: 0xc9d5c5, alpha: 0.55 });
      }
    }
    if (active.anchor === active.focus && this.editing && this.caretVisible) {
      const caret = block.layout.caretRect(active.focus);
      this.overlay
        .rect(block.textX + caret.x, blockY + caret.y, 1.5, caret.height)
        .fill({ color: 0x0a1d08 });
    }
  }

  private updateSlashMenu(): void {
    const active = this.active;
    if (!this.editing || !active || active.kind !== "flow") {
      this.closeSlash();
      return;
    }
    const block = this.findBlock(active.blockId);
    const layout = block?.layout;
    if (!block || !layout) {
      this.closeSlash();
      return;
    }
    const text = textOf(block.block);
    let query: string;
    if (this.manualSlashStart !== null && this.slash?.blockId === block.block.id) {
      if (active.focus < this.manualSlashStart) {
        this.closeSlash();
        return;
      }
      query = text.slice(this.manualSlashStart, active.focus).trim().toLocaleLowerCase();
      if (query.includes("\n")) {
        this.closeSlash();
        return;
      }
    } else {
      const line = layout.lines.find((item) => active.focus >= item.start && active.focus <= item.end);
      if (!line) {
        this.closeSlash();
        return;
      }
      const before = text.slice(line.start, active.focus);
      const match = /^\/([^/]*)$/.exec(before);
      if (!match) {
        this.closeSlash();
        return;
      }
      query = match[1].trim().toLocaleLowerCase();
    }
    const options = SLASH_OPTIONS.filter((option) => {
      if (!query) return true;
      return `${option.label} ${option.description} ${option.shortcut}`.toLocaleLowerCase().includes(query);
    });
    if (options.length === 0) {
      this.closeSlash();
      return;
    }
    const previous = this.slash?.blockId === block.block.id ? this.slash.selectedIndex : 0;
    const caret = layout.caretRect(active.focus);
    const y = this.index.getY(block.block.id);
    if (y === undefined) {
      this.closeSlash();
      return;
    }
    this.slash = {
      blockId: block.block.id,
      query,
      selectedIndex: Math.min(previous, options.length - 1),
      x: block.textX + caret.x,
      y: this.contentTop + y - this.scrollY + block.textY + caret.y + caret.height + 8,
      options,
    };
  }

  private openSlashForBlock(blockId: string): void {
    const block = this.findBlock(blockId);
    if (!block) return;
    const hasText = "text" in block.block;
    const blockChildren = "children" in block.block ? block.block.children : [];
    if (hasText && textOf(block.block).length === 0 && blockChildren.length === 0) {
      this.docRange = null;
      this.active = { kind: "flow", blockId, anchor: 0, focus: 0 };
      this.selectedId = blockId;
      this.editing = true;
      this.render();
      this.refocus();
      this.openManualSlash(blockId);
      this.emitState();
      return;
    }
    const newId = this.insertBlock("paragraph", blockId);
    this.openManualSlash(newId);
  }

  private openManualSlash(blockId: string): void {
    const block = this.findBlock(blockId);
    const active = this.active;
    const layout = block?.layout;
    if (!block || !layout || active?.kind !== "flow" || active.blockId !== blockId) return;
    const caret = layout.caretRect(active.focus);
    const y = this.index.getY(blockId);
    if (y === undefined) return;
    this.manualSlashStart = 0;
    this.slash = {
      blockId,
      query: "",
      selectedIndex: 0,
      x: block.textX + caret.x,
      y: this.contentTop + y - this.scrollY + block.textY + caret.y + caret.height + 8,
      options: SLASH_OPTIONS,
    };
    this.emitState();
  }

  closeSlash(): void {
    this.manualSlashStart = null;
    if (!this.slash) return;
    this.slash = null;
    this.emitState();
  }

  closeBlockMenu(): void {
    if (!this.blockMenu) return;
    this.blockMenu = null;
    this.emitState();
  }

  duplicateBlock(id: string): void {
    this.blockMenu = null;
    try {
      const result = executeCommand(this.doc, { kind: "duplicateFlowBlock", blockId: id });
      const next = result.newBlockIds?.[0];
      if (next) {
        this.selectedId = next;
        const duplicate = this.findBlock(next);
        if (duplicate && "text" in duplicate.block) {
          this.active = { kind: "flow", blockId: next, anchor: 0, focus: 0 };
          this.editing = true;
        } else {
          this.active = null;
          this.editing = false;
        }
      }
    } catch (error) {
      if (!(error instanceof BlockCommandError)) throw error;
    }
    this.refresh();
    this.refocus();
    this.emitState();
  }

  deleteBlock(id: string): void {
    this.blockMenu = null;
    const block = this.findBlock(id);
    if (!block) return;
    const fallback =
      this.blocks[this.subtreeEndOrder(block) + 1] ?? this.blocks[block.order - 1] ?? null;
    executeCommand(this.doc, { kind: "deleteFlowBlock", blockId: id });
    if (this.selectedId === id) this.selectedId = null;
    if (this.active?.kind === "flow" && this.active.blockId === id) this.active = null;
    this.editing = false;
    this.input.blur();
    this.refresh();
    if (fallback && this.findBlock(fallback.block.id)) {
      this.selectedId = fallback.block.id;
    }
    this.render();
    this.emitState();
    this.focusSurface();
  }

  moveBlock(id: string, direction: -1 | 1): void {
    this.blockMenu = null;
    const block = this.findBlock(id);
    if (!block) return;
    const siblings = this.blocks.filter((item) => item.parentId === block.parentId);
    const index = siblings.findIndex((item) => item.block.id === id);
    const target = siblings[index + direction];
    if (!target) return;
    if (direction < 0) {
      const before = siblings[index - 2];
      executeCommand(this.doc, {
        kind: "moveFlowBlock",
        blockId: id,
        parentId: block.parentId,
        afterId: before?.block.id ?? null,
      });
    } else {
      executeCommand(this.doc, {
        kind: "moveFlowBlock",
        blockId: id,
        parentId: block.parentId,
        afterId: target.block.id,
      });
    }
    this.selectedId = id;
    this.active = null;
    this.editing = false;
    this.refresh();
    this.focusSurface();
  }

  setSlashIndex(index: number): void {
    if (!this.slash || this.slash.options.length === 0) return;
    this.slash = {
      ...this.slash,
      selectedIndex: Math.max(0, Math.min(index, this.slash.options.length - 1)),
    };
    this.emitState();
  }

  chooseSlash(index: number): void {
    const option = this.slash?.options[index];
    if (option) this.chooseSlashById(option.id);
  }

  chooseSlashById(id: SlashOptionId): boolean {
    const menu = this.slash;
    if (!menu) return false;
    const option = menu.options.find((item) => item.id === id);
    if (!option) return false;
    const block = this.findBlock(menu.blockId);
    if (!block) {
      this.closeSlash();
      return false;
    }
    const text = textOf(block.block);
    const active = this.active;
    const focus = active?.kind === "flow" && active.blockId === block.block.id ? active.focus : text.length;
    const manualStart = this.manualSlashStart;
    this.manualSlashStart = null;
    const removeStart = manualStart !== null ? Math.min(manualStart, focus) : text.slice(0, focus).lastIndexOf("/");
    const removeEnd = focus;
    this.slash = null;
    if (removeEnd > removeStart) {
      executeCommand(this.doc, {
        kind: "replaceText",
        target: { kind: "flow", blockId: block.block.id },
        start: removeStart,
        end: removeEnd,
        insert: "",
      });
    }
    if (option.id === "divider" || option.id === "database") {
      const oldId = block.block.id;
      const remaining = removeStart >= 0
        ? `${text.slice(0, removeStart)}${text.slice(removeEnd)}`
        : text;
      this.insertBlock(option.id, oldId);
      const sourceChildren = "children" in block.block ? block.block.children : [];
      if (remaining.trim().length === 0 && sourceChildren.length === 0) {
        try {
          executeCommand(this.doc, { kind: "deleteFlowBlock", blockId: oldId });
        } catch (error) {
          if (!(error instanceof BlockCommandError)) throw error;
        }
        this.refresh();
      }
      return true;
    }
    executeCommand(this.doc, {
      kind: "updateFlowBlock",
      blockId: block.block.id,
      blockType: option.id,
      ...(option.id === "todo" ? { checked: false } : {}),
    });
    const caret = Math.max(0, removeStart);
    this.active = { kind: "flow", blockId: block.block.id, anchor: caret, focus: caret };
    this.selectedId = block.block.id;
    this.editing = true;
    this.render();
    this.refocus();
    this.updateSlashMenu();
    this.emitState();
    return true;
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
      const y = this.index.getY(active.blockId);
      if (block?.layout && y !== undefined) {
        const caretRect = block.layout.caretRect(active.focus);
        caret = {
          x: canvasRect.left + block.textX + caretRect.x,
          y: canvasRect.top + this.contentTop + y - this.scrollY + block.textY + caretRect.y,
          height: caretRect.height,
        };
        selection = { start: active.anchor, end: active.focus };
      }
    }
    if (caret) this.input.focus(caret, selection);
  }

  private emitState(): void {
    const active = this.active;
    const rangeFocus = this.docRange ? this.findBlock(this.docRange.focusBlockId) : null;
    const block =
      this.activeBlock() ??
      rangeFocus?.block ??
      (this.selectedId ? this.findBlock(this.selectedId)?.block ?? null : null);
    const marks: TextMarks = {};
    if (this.docRange) {
      for (const mark of ["bold", "italic", "underline", "strike", "code"] as const) {
        if (this.rangeHasMark(mark)) marks[mark] = true;
      }
      const link = this.rangeMarkValue("link");
      const color = this.rangeMarkValue("color");
      if (link) marks.link = link;
      if (color) marks.color = color;
    } else if (block && active?.kind === "flow") {
      const start = Math.min(active.anchor, active.focus);
      const end = Math.max(active.anchor, active.focus);
      if (start !== end) {
        const flat = this.findBlock(block.id);
        if (!flat) return;
        for (const mark of ["bold", "italic", "underline", "strike", "code"] as const) {
          if (this.selectionHasMark(flat, start, end, mark)) marks[mark] = true;
        }
        const link = this.selectionMarkValue(flat, start, end, "link");
        const color = this.selectionMarkValue(flat, start, end, "color");
        if (link) marks.link = link;
        if (color) marks.color = color;
      }
    }

    if (this.statsDirty) {
      this.words = this.totalWordCount;
      this.characters = this.totalCharacterCount;
      this.statsDirty = false;
    }

    let selectionKind: DocumentSelectionKind = "none";
    let selectedCharacters = 0;
    let selectedWords = 0;
    let selectedLines = 0;
    let selectionAnchor: DocumentUiState["selectionAnchor"] = null;
    let selectionFocus: DocumentUiState["selectionFocus"] = null;
    let selection: TextSelectionBox | null = null;
    let caretBlock = active?.kind === "flow" ? active.blockId : null;
    let caretOffset = active?.kind === "flow" ? active.focus : active?.kind === "title" ? active.focus : null;
    let caretLine: number | null = null;
    let caretColumn: number | null = null;

    if (this.docRange) {
      const focus = this.findBlock(this.docRange.focusBlockId);
      if (focus) {
        caretBlock = focus.block.id;
        caretOffset = Math.min(this.docRange.focusOffset, textOf(focus.block).length);
        if (focus.layout) {
          const line = this.lineAt(focus.layout, caretOffset);
          caretLine = line.index + 1;
          caretColumn = caretOffset - line.start + 1;
        }
      }
    } else if (active) {
      if (active.kind === "title" && this.titleLayout) {
        const line = this.lineAt(this.titleLayout, active.focus);
        caretLine = line.index + 1;
        caretColumn = active.focus - line.start + 1;
      } else if (active.kind === "flow") {
        const flat = this.findBlock(active.blockId);
        if (flat?.layout) {
          const line = this.lineAt(flat.layout, active.focus);
          caretLine = line.index + 1;
          caretColumn = active.focus - line.start + 1;
        }
      }
    }

    const range = active && active.anchor !== active.focus;
    if (this.docRange) {
      selectionKind = "text";
      selection = this.rangeBox();
      const text = this.rangeText();
      selectedCharacters = countCharacters(text);
      selectedWords = countWords(text);
      selectedLines = this.rangeLineCount();
      const anchorBlock = this.findBlock(this.docRange.anchorBlockId);
      const focusBlock = this.findBlock(this.docRange.focusBlockId);
      selectionAnchor = {
        blockId: this.docRange.anchorBlockId,
        offset: this.docRange.anchorOffset,
        order: anchorBlock ? anchorBlock.order + 1 : null,
      };
      selectionFocus = {
        blockId: this.docRange.focusBlockId,
        offset: this.docRange.focusOffset,
        order: focusBlock ? focusBlock.order + 1 : null,
      };
    } else if (range && active) {
      selectionKind = active.kind === "title" ? "title" : "text";
      const start = Math.min(active.anchor, active.focus);
      const end = Math.max(active.anchor, active.focus);
      const text = this.selectionText();
      selectedCharacters = countCharacters(text);
      selectedWords = countWords(text);
      if (active.kind === "title") {
        selectedLines =
          this.titleLayout?.lines.filter((line) => line.end > start && line.start < end).length ?? 0;
        selectionAnchor = { blockId: null, offset: active.anchor, order: null };
        selectionFocus = { blockId: null, offset: active.focus, order: null };
        if (this.titleLayout) {
          const rects = this.titleLayout.selectionRects(start, end);
          if (rects.length > 0) {
            const minX = Math.min(...rects.map((rect) => rect.x));
            const minY = Math.min(...rects.map((rect) => rect.y));
            const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
            const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
            selection = {
              x: this.paperX + this.padding + minX,
              y: TITLE_TOP - this.scrollY + minY,
              width: maxX - minX,
              height: maxY - minY,
            };
          }
        }
      } else {
        const flat = this.findBlock(active.blockId);
        selectedLines =
          flat?.layout?.lines.filter((line) => line.end > start && line.start < end).length ?? 0;
        selectionAnchor = {
          blockId: active.blockId,
          offset: active.anchor,
          order: flat ? flat.order + 1 : null,
        };
        selectionFocus = {
          blockId: active.blockId,
          offset: active.focus,
          order: flat ? flat.order + 1 : null,
        };
        const blockY = this.index.getY(active.blockId);
        if (flat?.layout && blockY !== undefined) {
          const rects = flat.layout.selectionRects(start, end);
          if (rects.length > 0) {
            const minX = Math.min(...rects.map((rect) => rect.x));
            const minY = Math.min(...rects.map((rect) => rect.y));
            const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
            const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
            selection = {
              x: flat.textX + minX,
              y: this.contentTop + blockY - this.scrollY + flat.textY + minY,
              width: maxX - minX,
              height: maxY - minY,
            };
          }
        }
      }
    } else if (!active && this.selectedIds.length > 0) {
      selectionKind = "blocks";
      selection = this.blockSelectionBox();
      const text = this.blockSelectionText();
      selectedCharacters = countCharacters(text);
      selectedWords = countWords(text);
      const selected = this.topLevelSelectedBlocks();
      selectedLines = selected.reduce((total, item) => total + (item.layout?.lines.length ?? 0), 0);
      const first = selected[0];
      const last = selected[selected.length - 1];
      selectionAnchor = first
        ? { blockId: first.block.id, offset: 0, order: first.order + 1 }
        : null;
      selectionFocus = last
        ? {
            blockId: last.block.id,
            offset: textOf(last.block).length,
            order: last.order + 1,
          }
        : null;
    }

    const selectedBlocks = this.selectedIds.length > 0
      ? this.orderedSelectedBlocks()
      : block && this.active?.kind !== "flow"
        ? []
        : block
          ? [this.findBlock(block.id)].filter((item): item is FlatBlock => Boolean(item))
          : [];
    const alignmentBlock =
      selectedBlocks.at(-1) ??
      rangeFocus ??
      (active?.kind === "flow" ? this.findBlock(active.blockId) : null);
    const align =
      alignmentBlock &&
      "props" in alignmentBlock.block &&
      "align" in alignmentBlock.block.props &&
      (alignmentBlock.block.props.align === "center" || alignmentBlock.block.props.align === "right")
        ? alignmentBlock.block.props.align
        : "left";

    const blockSelection = this.selectedIds.length > 0 && !active;
    const rangeBlocks = this.docRange
      ? this.orderedRangeBlocks()
      : blockSelection
        ? this.topLevelSelectedBlocks()
        : [];
    const blockRange =
      rangeBlocks.length > 0
        ? {
            start: Math.min(...rangeBlocks.map((item) => item.order)) + 1,
            end: Math.max(...rangeBlocks.map((item) => item.order)) + 1,
          }
        : null;
    const activeOrder =
      this.docRange && rangeFocus
        ? rangeFocus.order + 1
        : active?.kind === "flow"
          ? (this.findBlock(active.blockId)?.order ?? -1) + 1
          : this.selectedId
            ? (this.findBlock(this.selectedId)?.order ?? -1) + 1
            : null;
    const selectionDirection = this.docRange
      ? (() => {
          const anchor = this.findBlock(this.docRange!.anchorBlockId);
          const focus = this.findBlock(this.docRange!.focusBlockId);
          if (!anchor || !focus) return "none";
          if (anchor.order === focus.order) {
            return this.docRange!.focusOffset < this.docRange!.anchorOffset ? "backward" : "forward";
          }
          return focus.order < anchor.order ? "backward" : "forward";
        })()
      : active
        ? active.anchor === active.focus
          ? "none"
          : active.focus < active.anchor
            ? "backward"
            : "forward"
        : blockSelection && this.blockSelectionAnchor
          ? (() => {
              const anchorOrder = this.findBlock(this.blockSelectionAnchor)?.order ?? 0;
              const minOrder = Math.min(...rangeBlocks.map((item) => item.order), anchorOrder);
              return anchorOrder <= minOrder ? "forward" : "backward";
            })()
          : "none";
    const scrollPercent =
      this.maxScroll() > 0 ? Math.min(100, Math.round((this.scrollY / this.maxScroll()) * 100)) : 0;
    const selectionPercent =
      this.characters > 0 ? Math.min(100, Math.round((selectedCharacters / this.characters) * 100)) : 0;

    const state: DocumentUiState = {
      title: this.snapshot?.manifest.title ?? "",
      blockType: block?.type ?? (active?.kind === "title" ? "title" : "none"),
      comments: this.comments.map((comment) => ({
        id: comment.id,
        authorName: comment.authorName,
        body: comment.body,
        quote: comment.quote,
        resolved: comment.resolved,
        orphaned: !this.commentRanges.has(comment.id),
        createdAt: comment.createdAt,
      })),
      marks,
      canUndo: this.undoManager.canUndo(),
      canRedo: this.undoManager.canRedo(),
      activeBlockId: active?.kind === "flow"
        ? active.blockId
        : this.docRange
          ? this.docRange.focusBlockId
          : this.selectedId,
      blockCount: this.blocks.length,
      slash: this.slash,
      selection,
      blockMenu: this.blockMenu,
      contextMenu: this.contextMenu,
      selectionKind,
      selectedBlockIds: [...this.selectedIds],
      selectedCharacters,
      selectedWords,
      selectedLines,
      selectionPercent,
      selectionAnchor,
      selectionFocus,
      wordCount: this.words,
      characterCount: this.characters,
      caret:
        caretOffset === null
          ? null
          : {
              blockId: caretBlock,
              offset: caretOffset,
              line: caretLine ?? 0,
              column: caretColumn ?? 0,
            },
      align,
      indent: alignmentBlock?.depth ?? 0,
      composing: this.composing,
      editing: this.editing,
      activeBlockOrder: activeOrder,
      blockRange,
      selectionDirection,
      scrollPercent,
    };
    this.publishPresence();
    const key = JSON.stringify(state);
    if (key === this.lastStateKey) return;
    this.lastStateKey = key;
    this.onState(state);
  }
}

