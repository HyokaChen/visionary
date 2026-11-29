import { Assets, Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import { createText } from "./pixiText.js";
import { LoroDoc, UndoManager } from "loro-crdt";
import type {
  CanvasBlock,
  CanvasMediaBlock,
  CanvasShapeBlock,
  CanvasTextBlock,
  DocumentCommand,
  DocumentSnapshot,
  Page,
  TextMarks,
  Transform,
} from "@visionary/core";
import {
  defaultCanvasImageBlock,
  defaultCanvasMediaBlock,
  defaultCanvasShapeBlock,
  defaultCanvasTextBlock,
  executeCommand,
  materializeSnapshot,
  newBlockId,
} from "@visionary/core";
import {
  TextInputController,
  applyMatrix,
  canvasVariantStyle,
  createCanvasMeasure,
  invert,
  layoutRichText,
  localMatrix,
  multiply,
  type Matrix2D,
  type RichTextLayout,
  type TextInputHost,
} from "@visionary/pixi-editor";
import { createRichTextDisplay } from "./textRender.js";
import { screenToLocal, type PixiStage } from "./pixi.js";
import {
  DRAG_THRESHOLD,
  clamp,
  computeFitViewport,
  insertionTransform,
  panViewport,
  zoomViewportAt,
  type Point,
  type ViewportRect,
} from "./presentation/viewport.js";

export type PresentationTool =
  | { kind: "select" }
  | { kind: "hand" }
  | { kind: "text" }
  | { kind: "shape"; shapeKind: CanvasShapeBlock["props"]["shapeKind"] };

export interface PresentationContextMenu {
  x: number;
  y: number;
  kind: "object" | "slide";
}

export interface PresentationSelectionBar {
  x: number;
  y: number;
}

export interface PresentationUiState {
  slides: { id: string; index: number }[];
  activeSlideId: string;
  activeSlideIndex: number;
  activeBackground: string;
  selectedIds: string[];
  selectedKind: CanvasBlock["type"] | null;
  selectedVariant: CanvasTextBlock["props"]["variant"] | null;
  selectedFontSize: number;
  selectedFontFamily: CanvasTextBlock["props"]["fontFamily"] | null;
  selectedHorizontalAlign: CanvasTextBlock["props"]["horizontalAlign"] | null;
  selectedVerticalAlign: CanvasTextBlock["props"]["verticalAlign"] | null;
  selectedBulletLevel: number;
  selectedFill: string;
  selectedStroke: string;
  selectedStrokeWidth: number;
  selectedShapeKind: string | null;
  selectedImageFit: "contain" | "cover" | null;
  selectedTransform: Transform | null;
  selectedOpacity: number;
  selectedTopLevel: boolean;
  selectedMediaKind: "video" | "audio" | null;
  selectedMediaSrc: string | null;
  selectedMediaFit: "contain" | "cover" | null;
  selectedMediaLoop: boolean;
  selectedMediaAutoplay: boolean;
  selectedMediaMuted: boolean;
  selectedMediaControls: boolean;
  selectedMediaPoster: string | null;
  selectedMediaPlaying: boolean;
  activeNotes: string;
  canGroup: boolean;
  canUngroup: boolean;
  canDeleteSlide: boolean;
  activeTool: PresentationTool;
  zoomPercent: number;
  cursor: string;
  contextMenu: PresentationContextMenu | null;
  selectionBar: PresentationSelectionBar | null;
  selectedBold: boolean;
  selectedItalic: boolean;
  selectedUnderline: boolean;
  presenting: boolean;
}

interface FlatCanvas {
  block: CanvasBlock;
  parentId: string | null;
  topLevelId: string;
  depth: number;
  world: Matrix2D;
  width: number;
  height: number;
}

type Handle =
  | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "rotate";

interface Gesture {
  kind: "move" | "resize" | "rotate" | "pan";
  startX: number;
  startY: number;
  handle: Handle | null;
  startTransforms: Map<string, Transform>;
  centerX: number;
  centerY: number;
  startAngle: number;
  startView?: ViewportRect;
}

interface PendingInsert {
  tool: Extract<PresentationTool, { kind: "text" } | { kind: "shape" }>;
  startScreen: Point;
  startSlide: Point;
  currentSlide: Point;
  dragged: boolean;
}

const RAIL_WIDTH = 172;
const SLIDE_WIDTH = 1280;
const SLIDE_HEIGHT = 720;
const TEXT_PADDING_X = 12;
const TEXT_PADDING_Y = 8;

export class PresentationEditor implements TextInputHost {
  private readonly stage: PixiStage;
  private readonly doc: LoroDoc;
  private readonly documentId: string;
  private readonly onState: (state: PresentationUiState) => void;
  private readonly onPresence: (slideId: string, blockId: string | null) => void;
  private readonly onPresenterAction: ((action: "toggle-notes" | "toggle-laser") => void) | undefined;
  private readonly input = new TextInputController();
  private readonly measure = createCanvasMeasure();
  private readonly undoManager: UndoManager;
  private readonly root = new Container();
  private readonly background = new Graphics();
  private readonly slideLayer = new Container();
  private readonly rail = new Container();
  private readonly overlay = new Graphics();
  private readonly textures = new Map<string, Texture>();
  private readonly pendingImages = new Set<string>();
  private readonly pendingMedia = new Set<string>();
  private readonly audioElements = new Map<string, HTMLAudioElement>();
  private readonly mediaPlaying = new Set<string>();
  private snapshot: DocumentSnapshot | null = null;
  private slides: Page[] = [];
  private activeSlideId: string | null = null;
  private selectedIds: string[] = [];
  private activeText: { blockId: string; anchor: number; focus: number } | null = null;
  private editing = false;
  private caretVisible = true;
  private presenting = false;
  private scale = 1;
  private originX = 0;
  private originY = 0;
  private userView: ViewportRect | null = null;
  private editView: ViewportRect | null = null;
  private railCollapsed = false;
  private inspectorWidth = 0;
  private bottomHeight = 0;
  private activeTool: PresentationTool = { kind: "select" };
  private pendingInsert: PendingInsert | null = null;
  private cursor = "default";
  private spaceDown = false;
  private gestureMoved = false;
  private contextMenu: PresentationContextMenu | null = null;
  private selectionBar: PresentationSelectionBar | null = null;
  private previews = new Map<string, Transform>();
  private hoveredId: string | null = null;
  private flat: FlatCanvas[] = [];
  private blockLayouts = new Map<string, RichTextLayout>();
  private gesture: Gesture | null = null;
  private unsubscribe: (() => void) | null = null;
  private unsubscribeResize: (() => void) | null = null;
  private cleanups: (() => void)[] = [];
  private blinkTimer: number | null = null;
  private lastStateKey = "";
  private lastHit: { time: number; x: number; y: number; id: string } | null = null;
  private destroyed = false;

  constructor(
    stage: PixiStage,
    doc: LoroDoc,
    documentId: string,
    onState: (state: PresentationUiState) => void,
    onPresence: (slideId: string, blockId: string | null) => void,
    onPresenterAction?: (action: "toggle-notes" | "toggle-laser") => void,
  ) {
    this.stage = stage;
    this.doc = doc;
    this.documentId = documentId;
    this.onState = onState;
    this.onPresence = onPresence;
    this.onPresenterAction = onPresenterAction;
    this.undoManager = new UndoManager(doc, { mergeInterval: 600, maxUndoSteps: 200 });
    this.input.attach(this);
    this.stage.app.stage.addChild(this.root);
    this.root.addChild(this.background, this.slideLayer, this.rail, this.overlay);
    this.stage.app.canvas.tabIndex = 0;
    this.stage.app.canvas.setAttribute("aria-label", "Presentation canvas");
    this.computeViewport(true);
    this.bindPointer();
    this.bindKeyboard();
    this.unsubscribeResize = this.stage.onResize(() => {
      if (this.destroyed) return;
      this.computeViewport(false);
      this.render();
      this.emitState();
    });
    this.unsubscribe = doc.subscribe(() => this.refresh());
    this.refresh();
    this.blinkTimer = window.setInterval(() => {
      if (!this.editing) return;
      this.caretVisible = !this.caretVisible;
      this.render();
    }, 530);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.blinkTimer) window.clearInterval(this.blinkTimer);
    this.pauseAllMedia();
    this.unsubscribe?.();
    this.unsubscribeResize?.();
    for (const cleanup of this.cleanups) cleanup();
    this.input.destroy();
    this.stage.app.stage.removeChild(this.root);
    this.root.destroy({ children: true });
  }

  setActiveSlide(id: string): void {
    if (!this.slides.some((slide) => slide.id === id)) return;
    this.pauseAllMedia();
    this.activeSlideId = id;
    this.selectedIds = [];
    this.activeText = null;
    this.editing = false;
    this.pendingInsert = null;
    this.activeTool = { kind: "select" };
    this.contextMenu = null;
    this.input.blur();
    this.updateCursor(null);
    this.refresh();
  }

  setTool(tool: PresentationTool): void {
    if (this.presenting) return;
    if (this.activeText) this.blurText();
    this.pendingInsert = null;
    this.gesture = null;
    this.gestureMoved = false;
    this.previews.clear();
    this.activeTool = tool;
    if (tool.kind === "text" || tool.kind === "shape") {
      this.selectedIds = [];
      this.selectionBar = null;
    }
    this.contextMenu = null;
    this.updateCursor(null);
    this.render();
    this.emitState();
  }

  cancelTool(): void {
    this.pendingInsert = null;
    this.gesture = null;
    this.previews.clear();
    this.activeTool = { kind: "select" };
    this.updateCursor(null);
    this.render();
    this.emitState();
  }

  focusCanvas(): void {
    if (this.presenting) return;
    this.stage.app.canvas.focus({ preventScroll: true });
  }

  closeContextMenu(): void {
    if (!this.contextMenu) return;
    this.contextMenu = null;
    this.emitState();
  }

  addSlide(): void {
    const page: Page = {
      id: newBlockId(),
      type: "page",
      v: 1,
      props: { background: "#fdfefb" },
      children: [],
    };
    executeCommand(this.doc, { kind: "insertSlide", page });
    this.activeSlideId = page.id;
    this.selectedIds = [];
    this.activeTool = { kind: "select" };
    this.contextMenu = null;
    this.refresh();
  }

  duplicateSlide(): void {
    if (!this.activeSlideId) return;
    const result = executeCommand(this.doc, {
      kind: "duplicateSlide",
      slideId: this.activeSlideId,
    });
    if (result.activeSlideId) this.activeSlideId = result.activeSlideId;
    this.selectedIds = [];
    this.contextMenu = null;
    this.refresh();
  }

  deleteSlide(): void {
    if (!this.activeSlideId) return;
    this.pauseAllMedia();
    const result = executeCommand(this.doc, {
      kind: "deleteSlide",
      slideId: this.activeSlideId,
    });
    if (result.activeSlideId) this.activeSlideId = result.activeSlideId;
    this.selectedIds = [];
    this.contextMenu = null;
    this.refresh();
  }

  setSlideBackground(color: string): void {
    if (!/^#[0-9a-f]{6}$/i.test(color) || !this.activeSlideId) return;
    executeCommand(this.doc, {
      kind: "updateSlide",
      slideId: this.activeSlideId,
      background: color,
    });
    this.refresh();
  }

  setSlideNotes(notes: string): void {
    if (!this.activeSlideId) return;
    this.setSlideNotesForSlide(this.activeSlideId, notes);
  }

  setSlideNotesForSlide(slideId: string, notes: string): void {
    if (!this.slides.some((slide) => slide.id === slideId)) return;
    executeCommand(this.doc, {
      kind: "updateSlide",
      slideId,
      notes,
    });
    this.refresh();
  }

  addImage(src: string): void {
    if (!/^https?:\/\//i.test(src)) return;
    const block = defaultCanvasImageBlock();
    block.props = { ...block.props, src };
    this.placeBlockAtSlideCenter(block);
  }

  addMedia(mediaKind: "video" | "audio", src: string): void {
    if (!/^https?:\/\//i.test(src)) return;
    const block = defaultCanvasMediaBlock(mediaKind, src);
    this.placeBlockAtSlideCenter(block);
    if (mediaKind === "video") void this.loadVideo(block);
    else this.ensureAudio(block);
  }

  setMediaFit(fit: "contain" | "cover"): void {
    this.patchSelectedMedia({ fit });
  }

  setMediaLoop(loop: boolean): void {
    this.patchSelectedMedia({ loop });
  }

  setMediaAutoplay(autoplay: boolean): void {
    this.patchSelectedMedia({ autoplay });
  }

  setMediaMuted(muted: boolean): void {
    this.patchSelectedMedia({ muted });
  }

  setMediaControls(controls: boolean): void {
    this.patchSelectedMedia({ controls });
  }

  setMediaPoster(poster: string): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "media") return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { props: { poster } },
    });
    if (poster) void this.loadImage(poster);
    this.refresh();
  }

  playSelectedMedia(): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "media") return;
    this.mediaPlaying.add(block.id);
    try {
      if (block.props.mediaKind === "audio") {
        const audio = this.ensureAudio(block);
        void audio.play().catch(() => this.mediaPlaying.delete(block.id));
      } else {
        const video = this.videoElement(block.props.src);
        if (video) {
          video.loop = block.props.loop;
          video.muted = block.props.muted;
          void video.play().catch(() => this.mediaPlaying.delete(block.id));
        } else {
          void this.loadVideo(block, true);
        }
      }
    } catch {
      this.mediaPlaying.delete(block.id);
    }
    this.refresh();
  }

  pauseSelectedMedia(): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "media") return;
    this.mediaPlaying.delete(block.id);
    if (block.props.mediaKind === "audio") {
      this.audioElements.get(block.id)?.pause();
    } else {
      this.videoElement(block.props.src)?.pause();
    }
    this.refresh();
  }

  deleteSelected(): void {
    if (this.activeText) return;
    const slideId = this.requireSlideId();
    const commands: DocumentCommand[] = [];
    for (const id of this.selectedIds) {
      const entry = this.flat.find((item) => item.block.id === id);
      if (entry?.block.type === "media") {
        this.audioElements.get(id)?.pause();
        this.videoElement(entry.block.props.src)?.pause();
        this.mediaPlaying.delete(id);
      }
      commands.push({ kind: "deleteCanvasBlock", slideId, blockId: id });
    }
    if (commands.length === 0) return;
    executeCommand(this.doc, commands.length === 1 ? commands[0] : { kind: "batch", commands });
    this.selectedIds = [];
    this.contextMenu = null;
    this.refresh();
  }

  duplicateSelected(): void {
    if (this.selectedIds.length === 0) return;
    const slideId = this.requireSlideId();
    const commands: DocumentCommand[] = this.selectedIds.map((blockId) => ({
      kind: "duplicateCanvasBlock" as const,
      slideId,
      blockId,
    }));
    const result = executeCommand(
      this.doc,
      commands.length === 1 ? commands[0] : { kind: "batch", commands },
    );
    if (result.newBlockIds) this.selectedIds = [...result.newBlockIds];
    this.contextMenu = null;
    this.refresh();
  }

  groupSelected(): void {
    if (this.selectedIds.length < 2) return;
    const result = executeCommand(this.doc, {
      kind: "groupCanvasBlocks",
      slideId: this.requireSlideId(),
      blockIds: this.selectedIds,
    });
    if (result.newBlockIds) this.selectedIds = [...result.newBlockIds];
    this.contextMenu = null;
    this.refresh();
  }

  ungroupSelected(): void {
    if (this.selectedIds.length !== 1) return;
    const result = executeCommand(this.doc, {
      kind: "ungroupCanvasBlocks",
      slideId: this.requireSlideId(),
      blockId: this.selectedIds[0],
    });
    if (result.newBlockIds) this.selectedIds = [...result.newBlockIds];
    this.contextMenu = null;
    this.refresh();
  }

  moveLayer(direction: 1 | -1): void {
    this.arrangeSelection(direction === 1 ? "forward" : "backward");
  }

  arrangeSelection(action: "front" | "back" | "forward" | "backward"): void {
    const slide = this.activeSlide();
    if (!slide || this.selectedIds.length === 0) return;
    const entries = this.selectedIds
      .map((id) => this.flat.find((item) => item.block.id === id))
      .filter((entry): entry is FlatCanvas => Boolean(entry));
    if (entries.length === 0) return;
    const ordered = [...entries].sort((left, right) => {
      const leftIndex = this.siblingIndex(left);
      const rightIndex = this.siblingIndex(right);
      return action === "back" || action === "backward" || action === "front"
        ? leftIndex - rightIndex
        : rightIndex - leftIndex;
    });
    const commands: DocumentCommand[] = [];
    for (const entry of ordered) {
      const index = this.siblingIndex(entry);
      const siblingCount = this.siblingCount(entry);
      if (index < 0 || siblingCount === 0) continue;
      let target = index;
      if (action === "front") target = siblingCount - 1;
      else if (action === "back") target = 0;
      else if (action === "forward") target = Math.min(siblingCount - 1, index + 1);
      else target = Math.max(0, index - 1);
      if (target === index) continue;
      commands.push({
        kind: "moveCanvasBlock",
        slideId: slide.id,
        blockId: entry.block.id,
        toIndex: target,
      });
    }
    if (commands.length === 0) return;
    executeCommand(this.doc, commands.length === 1 ? commands[0] : { kind: "batch", commands });
    this.refresh();
  }

  setVariant(variant: CanvasTextBlock["props"]["variant"]): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    const defaults = {
      title: { fontSize: 48, fontFamily: "sans" as const },
      subtitle: { fontSize: 32, fontFamily: "sans" as const },
      body: { fontSize: 24, fontFamily: "sans" as const },
      bullet: { fontSize: 24, fontFamily: "sans" as const },
      quote: { fontSize: 24, fontFamily: "sans" as const },
      code: { fontSize: 18, fontFamily: "mono" as const },
    }[variant];
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { props: { variant, ...defaults } },
    });
    this.refresh();
  }

  setFontSize(size: number): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { props: { fontSize: Math.max(8, Math.min(256, size)) } },
    });
    this.refresh();
  }

  setFill(color: string): void {
    const block = this.selectedBlock();
    if (!block) return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { style: { ...block.style, fill: color } },
    });
    this.refresh();
  }

  setShapeKind(kind: string): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "shape") return;
    if (!["rect", "ellipse", "triangle", "line", "arrow"].includes(kind)) return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { props: { shapeKind: kind } },
    });
    this.refresh();
  }

  setFontFamily(fontFamily: CanvasTextBlock["props"]["fontFamily"]): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { props: { fontFamily } },
    });
    this.refresh();
  }

  setHorizontalAlign(horizontalAlign: CanvasTextBlock["props"]["horizontalAlign"]): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { props: { horizontalAlign } },
    });
    this.refresh();
  }

  setVerticalAlign(verticalAlign: CanvasTextBlock["props"]["verticalAlign"]): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { props: { verticalAlign } },
    });
    this.refresh();
  }

  setBulletLevel(bulletLevel: number): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { props: { bulletLevel: Math.max(0, Math.min(8, Math.round(bulletLevel))) } },
    });
    this.refresh();
  }

  setStroke(color: string): void {
    const block = this.selectedBlock();
    if (!block) return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { style: { ...block.style, stroke: color } },
    });
    this.refresh();
  }

  setStrokeWidth(strokeWidth: number): void {
    const block = this.selectedBlock();
    if (!block) return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { style: { ...block.style, strokeWidth: Math.max(0, Math.min(100, strokeWidth)) } },
    });
    this.refresh();
  }

  setImageFit(fit: "contain" | "cover"): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "image") return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { props: { fit } },
    });
    this.refresh();
  }

  alignSelected(edge: "left" | "center" | "right" | "top" | "middle" | "bottom"): void {
    const entries = this.selectedEntries();
    if (entries.length === 0) return;
    const useSlide = entries.length === 1;
    const bounds = useSlide
      ? { minX: 0, minY: 0, maxX: SLIDE_WIDTH, maxY: SLIDE_HEIGHT }
      : this.selectionBounds(entries);
    const commands: DocumentCommand[] = [];
    for (const entry of entries) {
      const transform = entry.block.transform;
      let x = transform.x;
      let y = transform.y;
      if (edge === "left") x = bounds.minX;
      if (edge === "center") x = (bounds.minX + bounds.maxX - transform.width) / 2;
      if (edge === "right") x = bounds.maxX - transform.width;
      if (edge === "top") y = bounds.minY;
      if (edge === "middle") y = (bounds.minY + bounds.maxY - transform.height) / 2;
      if (edge === "bottom") y = bounds.maxY - transform.height;
      if (x === transform.x && y === transform.y) continue;
      commands.push({
        kind: "updateCanvasBlock",
        slideId: this.requireSlideId(),
        blockId: entry.block.id,
        patch: { transform: { ...transform, x, y } },
      });
    }
    if (commands.length === 0) return;
    executeCommand(this.doc, commands.length === 1 ? commands[0] : { kind: "batch", commands });
    this.refresh();
  }

  distributeSelected(axis: "horizontal" | "vertical"): void {
    const entries = this.selectedEntries();
    if (entries.length < 3) return;
    const sorted = [...entries].sort((left, right) =>
      axis === "horizontal"
        ? left.block.transform.x + left.block.transform.width / 2 - (right.block.transform.x + right.block.transform.width / 2)
        : left.block.transform.y + left.block.transform.height / 2 - (right.block.transform.y + right.block.transform.height / 2),
    );
    const first = sorted[0].block.transform;
    const last = sorted[sorted.length - 1].block.transform;
    const startCenter = axis === "horizontal" ? first.x + first.width / 2 : first.y + first.height / 2;
    const endCenter = axis === "horizontal" ? last.x + last.width / 2 : last.y + last.height / 2;
    const step = (endCenter - startCenter) / (sorted.length - 1);
    const commands: DocumentCommand[] = [];
    sorted.forEach((entry, index) => {
      if (index === 0 || index === sorted.length - 1) return;
      const transform = entry.block.transform;
      const center = startCenter + step * index;
      const x = axis === "horizontal" ? center - transform.width / 2 : transform.x;
      const y = axis === "vertical" ? center - transform.height / 2 : transform.y;
      if (x === transform.x && y === transform.y) return;
      commands.push({
        kind: "updateCanvasBlock",
        slideId: this.requireSlideId(),
        blockId: entry.block.id,
        patch: { transform: { ...transform, x, y } },
      });
    });
    if (commands.length === 0) return;
    executeCommand(this.doc, { kind: "batch", commands });
    this.refresh();
  }

  toggleSelectedMark(mark: "bold" | "italic" | "underline"): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "text" || this.selectedIds.length !== 1) return;
    const length = this.textLength(block);
    if (length === 0) return;
    const marks: TextMarks =
      mark === "bold" ? { bold: true } : mark === "italic" ? { italic: true } : { underline: true };
    executeCommand(this.doc, this.blockHasMark(block, mark)
      ? {
          kind: "unmarkText",
          target: { kind: "canvasText", slideId: this.requireSlideId(), blockId: block.id },
          start: 0,
          end: length,
          marks: [mark],
        }
      : {
          kind: "markText",
          target: { kind: "canvasText", slideId: this.requireSlideId(), blockId: block.id },
          start: 0,
          end: length,
          marks,
        });
    this.refresh();
  }

  adjustSelectedFontSize(delta: number): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    this.setFontSize(block.props.fontSize + delta);
  }

  setChrome(railCollapsed: boolean, inspectorWidth: number, bottomHeight = 0): void {
    if (
      this.railCollapsed === railCollapsed &&
      this.inspectorWidth === inspectorWidth &&
      this.bottomHeight === bottomHeight
    ) {
      return;
    }
    this.railCollapsed = railCollapsed;
    this.inspectorWidth = inspectorWidth;
    this.bottomHeight = bottomHeight;
    this.computeViewport(false);
    this.render();
    this.emitState();
  }

  setTransform(patch: Partial<Transform>): void {
    const block = this.selectedBlock();
    if (!block) return;
    const current = this.transformOf(block);
    const next = { ...current, ...patch };
    if (block.type === "group") {
      const ratio = block.props.naturalWidth / Math.max(0.001, block.props.naturalHeight);
      if (patch.width !== undefined && patch.height === undefined) next.height = next.width / ratio;
      if (patch.height !== undefined && patch.width === undefined) next.width = next.height * ratio;
    }
    next.width = Math.max(0.1, next.width);
    next.height = Math.max(0.1, next.height);
    next.rotation = ((next.rotation % 360) + 360) % 360;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { transform: next },
    });
    this.refresh();
  }

  setOpacity(value: number): void {
    const block = this.selectedBlock();
    if (!block) return;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { style: { ...block.style, opacity: Math.max(0, Math.min(1, value)) } },
    });
    this.refresh();
  }

  startPresentation(): void {
    if (!this.activeSlideId || this.presenting) return;
    this.editView = this.userView;
    this.presenting = true;
    this.activeText = null;
    this.editing = false;
    this.input.blur();
    this.selectedIds = [];
    this.activeTool = { kind: "select" };
    this.pendingInsert = null;
    this.gesture = null;
    this.previews.clear();
    this.contextMenu = null;
    this.computeViewport(true);
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
    this.refresh();
  }

  stopPresentation(): void {
    if (!this.presenting) return;
    this.presenting = false;
    this.pauseAllMedia();
    this.userView = this.editView;
    this.editView = null;
    this.computeViewport(false);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    this.refresh();
  }

  toggleFullscreen(): void {
    if (this.presenting) {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      else void document.documentElement.requestFullscreen?.().catch(() => undefined);
    }
  }

  nextSlide(): void {
    if (!this.presenting) return;
    this.pauseAllMedia();
    const index = this.slides.findIndex((slide) => slide.id === this.activeSlideId);
    const next = this.slides[Math.min(this.slides.length - 1, index + 1)];
    if (next) {
      this.activeSlideId = next.id;
      this.refresh();
    }
  }

  previousSlide(): void {
    if (!this.presenting) return;
    this.pauseAllMedia();
    const index = this.slides.findIndex((slide) => slide.id === this.activeSlideId);
    const previous = this.slides[Math.max(0, index - 1)];
    if (previous) {
      this.activeSlideId = previous.id;
      this.refresh();
    }
  }

  goToSlide(index: number): void {
    if (!this.presenting || this.slides.length === 0) return;
    this.pauseAllMedia();
    const slide = this.slides[Math.max(0, Math.min(this.slides.length - 1, index))];
    if (!slide || slide.id === this.activeSlideId) return;
    this.activeSlideId = slide.id;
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
    return this.activeText ? { start: this.activeText.anchor, end: this.activeText.focus } : null;
  }

  replaceRange(start: number, end: number, text: string): void {
    if (!this.activeText || !this.activeSlideId) return;
    executeCommand(this.doc, {
      kind: "replaceText",
      target: { kind: "canvasText", slideId: this.activeSlideId, blockId: this.activeText.blockId },
      start,
      end,
      insert: text,
    });
    this.activeText = {
      blockId: this.activeText.blockId,
      anchor: start + text.length,
      focus: start + text.length,
    };
    this.refresh();
    this.focusTextInput();
  }

  deleteBackward(): void {
    if (!this.activeText) return;
    if (this.activeText.anchor !== this.activeText.focus) {
      this.replaceRange(
        Math.min(this.activeText.anchor, this.activeText.focus),
        Math.max(this.activeText.anchor, this.activeText.focus),
        "",
      );
      return;
    }
    if (this.activeText.focus > 0) {
      this.replaceRange(this.activeText.focus - 1, this.activeText.focus, "");
    }
  }

  deleteForward(): void {
    if (!this.activeText) return;
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    const text = block.text.map((op) => op.insert).join("");
    if (this.activeText.anchor !== this.activeText.focus) {
      this.replaceRange(
        Math.min(this.activeText.anchor, this.activeText.focus),
        Math.max(this.activeText.anchor, this.activeText.focus),
        "",
      );
    } else if (this.activeText.focus < text.length) {
      this.replaceRange(this.activeText.focus, this.activeText.focus + 1, "");
    }
  }

  handleKey(event: KeyboardEvent): boolean {
    if (!this.activeText) return false;
    if (event.key === "Escape") {
      this.editing = false;
      this.input.blur();
      this.activeText = null;
      this.refresh();
      return true;
    }
    if (event.key === "Enter") {
      this.replaceRange(this.activeText.focus, this.activeText.focus, "\n");
      return true;
    }
    if (event.key === "ArrowLeft") {
      this.activeText = {
        ...this.activeText,
        focus: Math.max(0, this.activeText.focus - 1),
      };
      this.refresh();
      return true;
    }
    if (event.key === "ArrowRight") {
      const block = this.selectedBlock();
      const length = block && block.type === "text" ? block.text.map((op) => op.insert).join("").length : 0;
      this.activeText = {
        ...this.activeText,
        focus: Math.min(length, this.activeText.focus + 1),
      };
      this.refresh();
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
    return false;
  }

  focusChanged(focused: boolean): void {
    if (!focused) {
      this.editing = false;
      this.activeText = null;
      this.render();
    }
  }

  compositionPreview(): void {
    // Composition is committed once at the end.
  }

  copySelection(): Promise<string> {
    if (!this.activeText) return Promise.resolve("");
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return Promise.resolve("");
    const text = block.text.map((op) => op.insert).join("");
    return Promise.resolve(
      text.slice(
        Math.min(this.activeText.anchor, this.activeText.focus),
        Math.max(this.activeText.anchor, this.activeText.focus),
      ),
    );
  }

  cutSelection(): Promise<string> {
    const text = this.copySelection();
    if (this.activeText && this.activeText.anchor !== this.activeText.focus) {
      this.replaceRange(
        Math.min(this.activeText.anchor, this.activeText.focus),
        Math.max(this.activeText.anchor, this.activeText.focus),
        "",
      );
    }
    return text;
  }

  pasteText(text: string): void {
    if (!this.activeText) return;
    this.replaceRange(
      Math.min(this.activeText.anchor, this.activeText.focus),
      Math.max(this.activeText.anchor, this.activeText.focus),
      text,
    );
  }

  private requireSlideId(): string {
    return this.activeSlideId ?? this.slides[0]?.id ?? "";
  }

  private activeSlide(): Page | null {
    return this.slides.find((slide) => slide.id === this.activeSlideId) ?? this.slides[0] ?? null;
  }

  private selectedBlock(): CanvasBlock | null {
    if (this.selectedIds.length !== 1 || !this.activeSlide()) return null;
    const id = this.selectedIds[0];
    const slide = this.activeSlide();
    if (!slide) return null;
    const find = (blocks: CanvasBlock[]): CanvasBlock | null => {
      for (const block of blocks) {
        if (block.id === id) return block;
        if (block.type === "group") {
          const nested = find(block.children);
          if (nested) return nested;
        }
      }
      return null;
    };
    return find(slide.children);
  }

  private selectedEntries(): FlatCanvas[] {
    return this.selectedIds
      .map((id) => this.flat.find((entry) => entry.block.id === id))
      .filter((entry): entry is FlatCanvas => Boolean(entry));
  }

  private siblingList(entry: FlatCanvas): CanvasBlock[] {
    const slide = this.activeSlide();
    if (!slide) return [];
    if (entry.parentId === null) return slide.children;
    const parent = this.flat.find((item) => item.block.id === entry.parentId);
    return parent?.block.type === "group" ? parent.block.children : [];
  }

  private siblingIndex(entry: FlatCanvas): number {
    return this.siblingList(entry).findIndex((block) => block.id === entry.block.id);
  }

  private siblingCount(entry: FlatCanvas): number {
    return this.siblingList(entry).length;
  }

  private selectionBounds(entries: FlatCanvas[]): {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  } {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const entry of entries) {
      const transform = entry.block.transform;
      minX = Math.min(minX, transform.x);
      minY = Math.min(minY, transform.y);
      maxX = Math.max(maxX, transform.x + transform.width);
      maxY = Math.max(maxY, transform.y + transform.height);
    }
    return { minX, minY, maxX, maxY };
  }

  private textLength(block: CanvasTextBlock): number {
    return block.text.reduce((length, op) => length + op.insert.length, 0);
  }

  private blockHasMark(block: CanvasTextBlock, mark: keyof TextMarks): boolean {
    const content = block.text.filter((op) => op.insert.replace(/\n/g, "").length > 0);
    return content.length > 0 && content.every((op) => Boolean(op.attributes?.[mark]));
  }

  private placeBlockAtSlideCenter(block: CanvasBlock): void {
    const transform = block.transform;
    block.transform = {
      ...transform,
      x: Math.round((SLIDE_WIDTH - transform.width) / 2),
      y: Math.round((SLIDE_HEIGHT - transform.height) / 2),
    };
    executeCommand(this.doc, {
      kind: "insertCanvasBlock",
      slideId: this.requireSlideId(),
      block,
    });
    this.selectedIds = [block.id];
    this.activeTool = { kind: "select" };
    this.refresh();
  }

  private beginTextEditing(blockId: string, offset: number): void {
    this.activeText = { blockId, anchor: offset, focus: offset };
    this.editing = true;
    this.caretVisible = true;
    this.focusTextInput();
    this.refresh();
  }

  private refresh(): void {
    if (this.destroyed) return;
    this.snapshot = materializeSnapshot(this.doc, this.documentId, "presentation");
    this.slides = this.snapshot.blocks.filter((block): block is Page => block.type === "page");
    if (!this.activeSlideId || !this.slides.some((slide) => slide.id === this.activeSlideId)) {
      this.activeSlideId = this.slides[0]?.id ?? null;
    }
    if (this.activeText && !this.selectedBlock()) {
      this.activeText = null;
      this.editing = false;
    }
    if (this.selectedIds.length > 0) {
      this.selectedIds = this.selectedIds.filter((id) => this.flatBlockExistsBeforeRender(id));
    }
    if (this.contextMenu?.kind === "object" && this.selectedIds.length === 0) {
      this.contextMenu = null;
    }
    this.render();
    this.emitState();
    if (this.editing) this.focusTextInput();
  }

  private flatBlockExistsBeforeRender(id: string): boolean {
    const slide = this.activeSlide();
    if (!slide) return false;
    const find = (blocks: CanvasBlock[]): boolean =>
      blocks.some((block) => block.id === id || (block.type === "group" && find(block.children)));
    return find(slide.children);
  }

  private computeViewport(resetUserView: boolean): void {
    if (resetUserView) this.userView = null;
    const fit = computeFitViewport({
      width: this.stage.width,
      height: this.stage.height,
      railWidth: this.railCollapsed ? 0 : RAIL_WIDTH,
      inspectorWidth: this.inspectorWidth,
      bottomHeight: this.bottomHeight,
      presenting: this.presenting,
    });
    const effective = this.presenting ? fit : (this.userView ?? fit);
    this.scale = effective.scale;
    this.originX = effective.x;
    this.originY = effective.y;
  }

  private applyView(view: ViewportRect): void {
    this.userView = view;
    this.scale = view.scale;
    this.originX = view.x;
    this.originY = view.y;
    this.render();
    this.emitState();
    if (this.editing) this.focusTextInput();
  }

  zoomBy(factor: number, point?: Point): void {
    if (this.presenting) return;
    const center = point ?? { x: this.stage.width / 2, y: this.stage.height / 2 };
    this.applyView(
      zoomViewportAt({ scale: this.scale, x: this.originX, y: this.originY }, center, factor),
    );
  }

  zoomTo(scale: number): void {
    if (this.presenting || !Number.isFinite(scale) || scale <= 0) return;
    this.zoomBy(scale / this.scale);
  }

  fitView(): void {
    if (this.presenting) return;
    this.userView = null;
    this.computeViewport(true);
    this.render();
    this.emitState();
    if (this.editing) this.focusTextInput();
  }

  private render(): void {
    this.background.clear();
    if (this.presenting) {
      this.background.rect(0, 0, this.stage.width, this.stage.height).fill({ color: 0x2a332a });
    } else {
      this.background.rect(0, 0, this.stage.width, this.stage.height).fill({ color: 0xf8f9f5 });
      const railWidth = this.railCollapsed ? 0 : RAIL_WIDTH;
      if (railWidth > 0) this.background.rect(railWidth, 0, 1, this.stage.height).fill({ color: 0xe1e6df });
    }
    this.slideLayer.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.rail.removeChildren().forEach((child) => child.destroy({ children: true }));
    this.overlay.clear();
    this.flat = [];
    this.blockLayouts.clear();
    const slide = this.activeSlide();
    if (!slide) return;

    if (!this.presenting && !this.railCollapsed) this.renderRail();

    const slideContainer = new Container();
    slideContainer.x = this.originX;
    slideContainer.y = this.originY;
    slideContainer.scale.set(this.scale);
    this.slideLayer.addChild(slideContainer);
    slideContainer.addChild(
      new Graphics()
        .rect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
        .fill({ color: parseInt(slide.props.background.slice(1), 16) })
        .stroke({ color: 0xe1e6df, width: 1 / this.scale }),
    );

    for (const block of slide.children) {
      this.drawBlock(slideContainer, block, null, slide.id, 0, undefined);
    }

    if (!this.presenting && slide.children.length === 0) {
      const emptyKicker = createText({
        text: "EMPTY STAGE",
        style: { fontFamily: "Fragment Mono, monospace", fontSize: 11, fill: 0xa5ac9f, letterSpacing: 1.4 },
      });
      emptyKicker.x = SLIDE_WIDTH / 2 - emptyKicker.width / 2;
      emptyKicker.y = SLIDE_HEIGHT / 2 - 28;
      slideContainer.addChild(emptyKicker);
      const emptyTitle = createText({
        text: "Make the first mark.",
        style: {
          fontFamily: '"Newsreader", "Songti SC", Georgia, serif',
          fontSize: 38,
          fontWeight: 300,
          fill: 0x0a1d08,
        },
      });
      emptyTitle.x = SLIDE_WIDTH / 2 - emptyTitle.width / 2;
      emptyTitle.y = SLIDE_HEIGHT / 2 - 2;
      slideContainer.addChild(emptyTitle);
      const emptyHint = createText({
        text: "Add text, a shape or an image from the toolbar above.",
        style: { fontFamily: "Inter, sans-serif", fontSize: 14, fill: 0x6b7860 },
      });
      emptyHint.x = SLIDE_WIDTH / 2 - emptyHint.width / 2;
      emptyHint.y = SLIDE_HEIGHT / 2 + 52;
      slideContainer.addChild(emptyHint);
    }

    this.buildFlat(slide);
    if (!this.presenting) this.renderSelection();
    this.renderEditingOverlay();
    this.renderDragGhost();
    this.stage.render();
  }

  private drawBlock(
    parent: Container,
    block: CanvasBlock,
    parentId: string | null,
    topLevelId: string,
    depth: number,
    _parentWorld: Matrix2D | undefined,
  ): void {
    const transform = this.transformOf(block);
    const naturalWidth = block.type === "group" ? block.props.naturalWidth : block.transform.width;
    const naturalHeight = block.type === "group" ? block.props.naturalHeight : block.transform.height;
    const container = new Container();
    container.pivot.set(naturalWidth / 2, naturalHeight / 2);
    container.position.set(transform.x + transform.width / 2, transform.y + transform.height / 2);
    container.rotation = (transform.rotation * Math.PI) / 180;
    container.scale.set(
      (transform.flipX ? -1 : 1) * (transform.width / Math.max(1, naturalWidth)),
      (transform.flipY ? -1 : 1) * (transform.height / Math.max(1, naturalHeight)),
    );
    parent.addChild(container);
    const top = parentId === null ? block.id : topLevelId;
    if (block.type === "group") {
      for (const child of block.children) {
        this.drawBlock(container, child, block.id, top, depth + 1, undefined);
      }
      return;
    }
    if (block.type === "text") {
      const style = canvasVariantStyle(
        block.props.variant,
        block.props.fontSize,
        block.props.fontFamily,
        block.props.horizontalAlign,
        Math.max(20, block.transform.width - TEXT_PADDING_X * 2),
      );
      if (block.style.fill) style.textColor = block.style.fill;
      const layout = layoutRichText(
        block.text,
        style,
        Math.max(20, block.transform.width - TEXT_PADDING_X * 2),
        this.measure,
      );
      this.blockLayouts.set(block.id, layout);
      const contentHeight = Math.max(1, block.transform.height - TEXT_PADDING_Y * 2);
      const offsetY =
        block.props.verticalAlign === "middle"
          ? Math.max(0, (contentHeight - layout.height) / 2)
          : block.props.verticalAlign === "bottom"
            ? Math.max(0, contentHeight - layout.height)
            : 0;
      const display = createRichTextDisplay(layout);
      display.x = TEXT_PADDING_X;
      display.y = TEXT_PADDING_Y + offsetY;
      container.addChild(display);
      if (layout.text.length === 0) {
        const placeholder = createText({
          text: "Type something",
          style: {
            fontFamily: block.props.fontFamily === "mono" ? "JetBrains Mono" : "Inter",
            fontSize: block.props.fontSize,
            fill: 0xa5ac9f,
          },
        });
        placeholder.x = TEXT_PADDING_X;
        placeholder.y = TEXT_PADDING_Y + offsetY;
        container.addChild(placeholder);
      }
      if (block.props.variant === "bullet") {
        const marker = new Graphics()
          .circle(TEXT_PADDING_X + block.props.bulletLevel * 20 - 10, TEXT_PADDING_Y + 14, 2.5)
          .fill({ color: 0x2b390a });
        container.addChild(marker);
      }
    } else if (block.type === "shape") {
      const shape = new Graphics();
      const width = block.transform.width;
      const height = block.transform.height;
      const fill = block.style.fill ? parseInt(block.style.fill.slice(1), 16) : 0xeff2e8;
      const stroke = block.style.stroke ? parseInt(block.style.stroke.slice(1), 16) : 0x2b390a;
      const strokeWidth = block.style.strokeWidth ?? 2;
      if (block.props.shapeKind === "ellipse") {
        shape.ellipse(width / 2, height / 2, width / 2, height / 2);
      } else if (block.props.shapeKind === "triangle") {
        shape.poly([width / 2, 0, width, height, 0, height]);
      } else if (block.props.shapeKind === "line" || block.props.shapeKind === "arrow") {
        shape.moveTo(0, height / 2).lineTo(width, height / 2);
      } else {
        shape.rect(0, 0, width, height);
      }
      if (block.props.shapeKind !== "line" && block.props.shapeKind !== "arrow") {
        shape.fill({ color: fill, alpha: block.style.opacity });
      }
      shape.stroke({ color: stroke, width: strokeWidth, alpha: block.style.opacity });
      container.addChild(shape);
    } else if (block.type === "image") {
      const texture = this.textures.get(block.props.src);
      if (texture) {
        const sprite = new Sprite(texture);
        const width = block.transform.width;
        const height = block.transform.height;
        const scale = block.props.fit === "cover"
          ? Math.max(width / texture.width, height / texture.height)
          : Math.min(width / texture.width, height / texture.height);
        sprite.width = texture.width * scale;
        sprite.height = texture.height * scale;
        sprite.x = (width - sprite.width) / 2;
        sprite.y = (height - sprite.height) / 2;
        container.addChild(sprite);
      } else {
        container.addChild(
          new Graphics()
            .rect(0, 0, block.transform.width, block.transform.height)
            .fill({ color: 0xeff2e8 })
            .stroke({ color: 0xc5ccb6, width: 1 }),
        );
        const placeholder = createText({
          text: "Image",
          style: { fontFamily: "Inter", fontSize: 18, fill: 0xa5ac9f },
        });
        placeholder.x = 16;
        placeholder.y = 16;
        container.addChild(placeholder);
        void this.loadImage(block.props.src);
      }
    } else if (block.type === "media") {
      const width = block.transform.width;
      const height = block.transform.height;
      if (block.props.mediaKind === "audio") {
        const audio = this.ensureAudio(block);
        audio.loop = block.props.loop;
        audio.muted = block.props.muted;
        const playing = this.mediaPlaying.has(block.id);
        container.addChild(
          new Graphics()
            .roundRect(0, 0, width, height, 12)
            .fill({ color: 0xeff2e8 })
            .stroke({ color: 0xc5ccb6, width: 1 }),
        );
        container.addChild(
          new Graphics()
            .roundRect(16, 18, 52, 52, 26)
            .fill({ color: 0x0a1d08 }),
        );
        if (playing) {
          container.addChild(
            new Graphics()
              .rect(33, 31, 6, 26)
              .rect(45, 31, 6, 26)
              .fill({ color: 0xfdfefb }),
          );
        } else {
          container.addChild(
            new Graphics()
              .poly([35, 30, 35, 58, 57, 44])
              .fill({ color: 0xfdfefb }),
          );
        }
        const title = createText({
          text: "AUDIO",
          style: { fontFamily: "Fragment Mono, monospace", fontSize: 10, fill: 0x6b7860, letterSpacing: 1.2 },
        });
        title.x = 82;
        title.y = 24;
        container.addChild(title);
        const label = createText({
          text: this.mediaLabel(block.props.src),
          style: { fontFamily: "Inter, sans-serif", fontSize: 16, fill: 0x2b390a },
        });
        label.x = 82;
        label.y = 44;
        container.addChild(label);
        container.addChild(
          new Graphics()
            .rect(82, 50, Math.max(20, width - 100), 2)
            .fill({ color: 0xc5ccb6 }),
        );
      } else {
        const playing = this.mediaPlaying.has(block.id);
        const posterUrl = block.props.poster ?? "";
        const posterTexture = posterUrl ? this.textures.get(posterUrl) : undefined;
        const videoTexture = this.textures.get(block.props.src);
        const texture = !playing && posterTexture ? posterTexture : videoTexture;
        if (texture) {
          const sprite = new Sprite(texture);
          const scale = block.props.fit === "cover"
            ? Math.max(width / texture.width, height / texture.height)
            : Math.min(width / texture.width, height / texture.height);
          sprite.width = texture.width * scale;
          sprite.height = texture.height * scale;
          sprite.x = (width - sprite.width) / 2;
          sprite.y = (height - sprite.height) / 2;
          container.addChild(sprite);
        } else {
          container.addChild(
            new Graphics()
              .rect(0, 0, width, height)
              .fill({ color: 0x2a332a })
              .stroke({ color: 0x6b7860, width: 1 }),
          );
          const placeholder = createText({
            text: "VIDEO",
            style: { fontFamily: "Fragment Mono, monospace", fontSize: 11, fill: 0xc5ccb6, letterSpacing: 1.2 },
          });
          placeholder.x = 18;
          placeholder.y = 18;
          container.addChild(placeholder);
        }
        void this.loadVideo(block);
        if (posterUrl && !posterTexture) void this.loadImage(posterUrl);
      }
      if (this.presenting && block.props.autoplay && !this.mediaPlaying.has(block.id)) {
        if (block.props.mediaKind === "audio") {
          this.mediaPlaying.add(block.id);
          const audio = this.audioElements.get(block.id);
          void audio?.play().catch(() => this.mediaPlaying.delete(block.id));
        } else {
          this.playVideoSource(block);
        }
      }
    }
  }

  private mediaLabel(src: string): string {
    try {
      const url = new URL(src);
      const segment = url.pathname.split("/").filter(Boolean).at(-1);
      return decodeURIComponent(segment ?? "Audio track");
    } catch {
      return "Audio track";
    }
  }

  private buildFlat(slide: Page): void {
    const walk = (blocks: CanvasBlock[], parentWorld: Matrix2D, parentId: string | null, topLevelId: string, depth: number) => {
      for (const block of blocks) {
        const transform = this.transformOf(block);
        const naturalWidth = block.type === "group" ? block.props.naturalWidth : block.transform.width;
        const naturalHeight = block.type === "group" ? block.props.naturalHeight : block.transform.height;
        const local = localMatrix(transform, naturalWidth, naturalHeight);
        const world = multiply(parentWorld, local);
        const top = parentId === null ? block.id : topLevelId;
        this.flat.push({
          block,
          parentId,
          topLevelId: top,
          depth,
          world,
          width: naturalWidth,
          height: naturalHeight,
        });
        if (block.type === "group") {
          walk(block.children, world, block.id, top, depth + 1);
        }
      }
    };
    walk(slide.children, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, null, "", 0);
  }

  private transformOf(block: CanvasBlock): Transform {
    return this.previews.get(block.id) ?? block.transform;
  }

  private renderRail(): void {
    const slideHeight = 72;
    const slideWidth = 128;
    const label = createText({
      text: "SLIDES",
      style: {
        fontFamily: '"JetBrains Mono", "SFMono-Regular", monospace',
        fontSize: 9,
        fill: 0xa5ac9f,
        letterSpacing: 0.8,
      },
    });
    label.x = 20;
    label.y = 18;
    this.rail.addChild(label);
    this.slides.forEach((slide, index) => {
      const y = 46 + index * (slideHeight + 14);
      const selected = slide.id === this.activeSlideId;
      const x = 20;
      this.rail.addChild(
        new Graphics()
          .roundRect(x - 8, y - 6, slideWidth + 16, slideHeight + 12, 8)
          .fill({ color: selected ? 0xfdfefb : 0xeff2e8, alpha: selected ? 1 : 0.7 }),
      );
      this.rail.addChild(
        new Graphics()
          .rect(x, y, slideWidth, slideHeight)
          .fill({ color: 0xfdfefb })
          .stroke({ color: selected ? 0x2b6b5e : 0xc5ccb6, width: selected ? 2 : 1 }),
      );
      const scale = slideWidth / SLIDE_WIDTH;
      slide.children.slice(0, 10).forEach((block) => {
        if (block.type === "group") return;
        const transform = block.transform;
        const color =
          block.type === "shape"
            ? parseInt((block.style.fill ?? "#eff2e8").slice(1), 16)
            : block.type === "text"
              ? 0xc5ccb6
              : 0xeff2e8;
        this.rail.addChild(
          new Graphics()
            .rect(
              x + Math.max(0, transform.x * scale),
              y + Math.max(0, transform.y * scale),
              Math.max(2, transform.width * scale),
              Math.max(2, transform.height * scale),
            )
            .fill({ color, alpha: block.type === "text" ? 0.6 : 0.9 }),
        );
      });
      const number = createText({
        text: String(index + 1),
        style: { fontFamily: "Inter", fontSize: 10, fill: selected ? 0x2b6b5e : 0xa5ac9f },
      });
      number.x = x + 5;
      number.y = y + slideHeight + 1;
      this.rail.addChild(number);
    });
  }

  private renderSelection(): void {
    if (this.hoveredId && !this.selectedIds.includes(this.hoveredId)) {
      const hovered = this.flat.find((entry) => entry.block.id === this.hoveredId);
      if (hovered) {
        const corners = this.screenCorners(hovered);
        this.overlay
          .poly(corners.flatMap((point) => [point.x, point.y]))
          .stroke({ color: 0xc5ccb6, width: 1 });
      }
    }
    if (this.selectedIds.length === 0) return;
    if (this.selectedIds.length === 1) {
      const selected = this.flat.find((entry) => entry.block.id === this.selectedIds[0]);
      if (!selected) return;
      this.drawSelectionBox(selected);
      this.drawHandles(selected);
    } else {
      for (const id of this.selectedIds) {
        const entry = this.flat.find((item) => item.block.id === id);
        if (entry) this.drawSelectionBox(entry);
      }
    }
  }

  private drawSelectionBox(entry: FlatCanvas): void {
    const corners = this.screenCorners(entry);
    this.overlay
      .poly(corners.flatMap((point) => [point.x, point.y]))
      .stroke({ color: 0x2b6b5e, width: 1.5 });
  }

  private drawHandles(entry: FlatCanvas): void {
    const bounds = this.screenBounds(entry);
    const handles: [Handle, number, number][] = [
      ["nw", bounds.minX, bounds.minY],
      ["n", (bounds.minX + bounds.maxX) / 2, bounds.minY],
      ["ne", bounds.maxX, bounds.minY],
      ["e", bounds.maxX, (bounds.minY + bounds.maxY) / 2],
      ["se", bounds.maxX, bounds.maxY],
      ["s", (bounds.minX + bounds.maxX) / 2, bounds.maxY],
      ["sw", bounds.minX, bounds.maxY],
      ["w", bounds.minX, (bounds.minY + bounds.maxY) / 2],
    ];
    const isGroup = entry.block.type === "group";
    for (const [handle, x, y] of handles) {
      if (isGroup && ["n", "e", "s", "w"].includes(handle)) continue;
      this.overlay
        .rect(x - 4, y - 4, 8, 8)
        .fill({ color: 0xfdfefb })
        .stroke({ color: 0x2b6b5e, width: 1.5 });
    }
    const rotateY = bounds.minY - 24;
    const rotateX = (bounds.minX + bounds.maxX) / 2;
    this.overlay
      .moveTo(rotateX, bounds.minY)
      .lineTo(rotateX, rotateY + 7)
      .stroke({ color: 0x2b6b5e, width: 1 });
    this.overlay.circle(rotateX, rotateY, 4).fill({ color: 0xfdfefb }).stroke({ color: 0x2b6b5e, width: 1.5 });
  }

  private screenBounds(entry: FlatCanvas): { minX: number; minY: number; maxX: number; maxY: number } {
    const points = this.screenCorners(entry);
    return {
      minX: Math.min(...points.map((point) => point.x)),
      minY: Math.min(...points.map((point) => point.y)),
      maxX: Math.max(...points.map((point) => point.x)),
      maxY: Math.max(...points.map((point) => point.y)),
    };
  }

  private screenCorners(entry: FlatCanvas): { x: number; y: number }[] {
    const points = [
      { x: 0, y: 0 },
      { x: entry.width, y: 0 },
      { x: entry.width, y: entry.height },
      { x: 0, y: entry.height },
    ];
    return points.map((point) => this.slideToScreen(applyMatrix(entry.world, point)));
  }

  private slideToScreen(point: { x: number; y: number }): { x: number; y: number } {
    return {
      x: this.originX + point.x * this.scale,
      y: this.originY + point.y * this.scale,
    };
  }

  private screenToSlide(point: { x: number; y: number }): { x: number; y: number } {
    return {
      x: (point.x - this.originX) / this.scale,
      y: (point.y - this.originY) / this.scale,
    };
  }

  private renderEditingOverlay(): void {
    if (!this.activeText) return;
    const entry = this.flat.find((item) => item.block.id === this.activeText?.blockId);
    if (!entry || entry.block.type !== "text") return;
    const layout = this.blockLayouts.get(entry.block.id);
    if (!layout) return;
    const start = Math.min(this.activeText.anchor, this.activeText.focus);
    const end = Math.max(this.activeText.anchor, this.activeText.focus);
    const block = entry.block;
    const contentTop = TEXT_PADDING_Y + (block.props.verticalAlign === "middle"
      ? Math.max(0, (block.transform.height - TEXT_PADDING_Y * 2 - layout.height) / 2)
      : block.props.verticalAlign === "bottom"
        ? Math.max(0, block.transform.height - TEXT_PADDING_Y * 2 - layout.height)
        : 0);
    if (start !== end) {
      for (const rect of layout.selectionRects(start, end)) {
        const from = this.slideToScreen(
          applyMatrix(entry.world, {
            x: TEXT_PADDING_X + rect.x,
            y: contentTop + rect.y,
          }),
        );
        const to = this.slideToScreen(
          applyMatrix(entry.world, {
            x: TEXT_PADDING_X + rect.x + rect.width,
            y: contentTop + rect.y + rect.height,
          }),
        );
        this.overlay
          .rect(from.x, from.y, Math.max(1, to.x - from.x), Math.max(1, to.y - from.y))
          .fill({ color: 0xc9d5c5, alpha: 0.5 });
      }
    }
    if (start === end && this.caretVisible) {
      const caret = layout.caretRect(this.activeText.focus);
      const point = this.slideToScreen(
        applyMatrix(entry.world, {
          x: TEXT_PADDING_X + caret.x,
          y: contentTop + caret.y,
        }),
      );
      const worldScale = Math.hypot(entry.world.a, entry.world.b);
      this.overlay
        .rect(point.x, point.y, 1.5, Math.max(8, caret.height * worldScale * this.scale))
        .fill({ color: 0x0a1d08 });
    }
  }

  private renderDragGhost(): void {
    const pending = this.pendingInsert;
    if (!pending) return;
    if (!pending.dragged) return;
    const from = this.slideToScreen(pending.startSlide);
    const to = this.slideToScreen(pending.currentSlide);
    const x = Math.min(from.x, to.x);
    const y = Math.min(from.y, to.y);
    const width = Math.abs(to.x - from.x);
    const height = Math.abs(to.y - from.y);
    this.overlay
      .rect(x, y, Math.max(1, width), Math.max(1, height))
      .fill({ color: 0x2b6b5e, alpha: 0.08 })
      .stroke({ color: 0x2b6b5e, width: 1.5 });
  }

  private emitState(): void {
    const slide = this.activeSlide();
    const selected = this.selectedBlock();
    this.selectionBar = this.computeSelectionBar();
    const state: PresentationUiState = {
      slides: this.slides.map((item, index) => ({ id: item.id, index })),
      activeSlideId: slide?.id ?? "",
      activeSlideIndex: this.slides.findIndex((item) => item.id === slide?.id),
      activeBackground: slide?.props.background ?? "#fdfefb",
      selectedIds: [...this.selectedIds],
      selectedKind: selected?.type ?? null,
      selectedVariant: selected?.type === "text" ? selected.props.variant : null,
      selectedFontSize: selected?.type === "text" ? selected.props.fontSize : 0,
      selectedFontFamily: selected?.type === "text" ? selected.props.fontFamily : null,
      selectedHorizontalAlign: selected?.type === "text" ? selected.props.horizontalAlign : null,
      selectedVerticalAlign: selected?.type === "text" ? selected.props.verticalAlign : null,
      selectedBulletLevel: selected?.type === "text" ? selected.props.bulletLevel : 0,
      selectedFill: selected?.style.fill ?? "#0a1d08",
      selectedStroke: selected?.style.stroke ?? "#374151",
      selectedStrokeWidth: selected?.style.strokeWidth ?? 2,
      selectedShapeKind: selected?.type === "shape" ? selected.props.shapeKind : null,
      selectedImageFit: selected?.type === "image" ? selected.props.fit : null,
      selectedTransform: selected ? this.transformOf(selected) : null,
      selectedOpacity: selected?.style.opacity ?? 1,
      selectedTopLevel: selected ? slide?.children.some((child) => child.id === selected.id) ?? false : false,
      selectedMediaKind: selected?.type === "media" ? selected.props.mediaKind : null,
      selectedMediaSrc: selected?.type === "media" ? selected.props.src : null,
      selectedMediaFit: selected?.type === "media" ? selected.props.fit : null,
      selectedMediaLoop: selected?.type === "media" ? selected.props.loop : false,
      selectedMediaAutoplay: selected?.type === "media" ? selected.props.autoplay : false,
      selectedMediaMuted: selected?.type === "media" ? selected.props.muted : true,
      selectedMediaControls: selected?.type === "media" ? selected.props.controls : true,
      selectedMediaPoster: selected?.type === "media" ? (selected.props.poster ?? "") : null,
      selectedMediaPlaying: selected?.type === "media" ? this.mediaPlaying.has(selected.id) : false,
      activeNotes: slide?.props.notes ?? "",
      canGroup: this.selectedIds.length >= 2,
      canUngroup: selected?.type === "group",
      canDeleteSlide: this.slides.length > 1,
      activeTool: { ...this.activeTool },
      zoomPercent: Math.round(this.scale * 100),
      cursor: this.cursor,
      contextMenu: this.contextMenu ? { ...this.contextMenu } : null,
      selectionBar: this.selectionBar ? { ...this.selectionBar } : null,
      selectedBold: selected?.type === "text" ? this.blockHasMark(selected, "bold") : false,
      selectedItalic: selected?.type === "text" ? this.blockHasMark(selected, "italic") : false,
      selectedUnderline: selected?.type === "text" ? this.blockHasMark(selected, "underline") : false,
      presenting: this.presenting,
    };
    const key = JSON.stringify(state);
    if (key === this.lastStateKey) return;
    this.lastStateKey = key;
    this.onState(state);
  }

  private computeSelectionBar(): PresentationSelectionBar | null {
    if (this.presenting || this.selectedIds.length === 0) return null;
    const entries = this.selectedEntries();
    if (entries.length === 0) return null;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const entry of entries) {
      const bounds = this.screenBounds(entry);
      minX = Math.min(minX, bounds.minX);
      minY = Math.min(minY, bounds.minY);
      maxX = Math.max(maxX, bounds.maxX);
      maxY = Math.max(maxY, bounds.maxY);
    }
    const barWidth = 560;
    const barHeight = 40;
    const x = clamp((minX + maxX) / 2 - barWidth / 2, 8, Math.max(8, this.stage.width - barWidth - 8));
    let y = minY - barHeight - 10;
    if (y < 64) y = maxY + 12;
    const maxToolbarY = this.bottomHeight > 0
      ? this.stage.height - this.bottomHeight - barHeight - 4
      : this.stage.height - barHeight - 44;
    y = clamp(y, 64, Math.max(64, maxToolbarY));
    return { x: Math.round(x), y: Math.round(y) };
  }

  private bindPointer(): void {
    const canvas = this.stage.app.canvas;
    const down = (event: PointerEvent) => this.pointerDown(event);
    const move = (event: PointerEvent) => this.pointerMove(event);
    const up = () => this.pointerUp();
    const cancel = () => this.cancelInteraction();
    const context = (event: MouseEvent) => this.openContextMenu(event);
    const wheel = (event: WheelEvent) => this.onWheel(event);
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("contextmenu", context);
    canvas.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    this.cleanups.push(() => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("contextmenu", context);
      canvas.removeEventListener("wheel", wheel);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    });
  }

  private bindKeyboard(): void {
    const handler = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return;
      const target = event.target;
      const editableTarget =
        target instanceof Element &&
        Boolean(target.closest("input, textarea, select, [contenteditable='true'], dialog"));
      const compositeTarget =
        editableTarget ||
        (target instanceof Element &&
          Boolean(target.closest("button, a, [role='button'], [role='menuitem']")));
      if (this.presenting) {
        if (event.key === "F5") {
          event.preventDefault();
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          this.stopPresentation();
          return;
        }
        if (compositeTarget && event.key === " ") return;
        if (["ArrowRight", "ArrowDown", "PageDown", " "].includes(event.key)) {
          event.preventDefault();
          this.nextSlide();
        } else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(event.key)) {
          event.preventDefault();
          this.previousSlide();
        } else if (event.key === "Home") {
          event.preventDefault();
          this.goToSlide(0);
        } else if (event.key === "End") {
          event.preventDefault();
          this.goToSlide(this.slides.length - 1);
        } else if (event.key.toLowerCase() === "f") {
          event.preventDefault();
          this.toggleFullscreen();
        } else if (event.key.toLowerCase() === "s") {
          event.preventDefault();
          this.onPresenterAction?.("toggle-notes");
        } else if (event.key.toLowerCase() === "l") {
          event.preventDefault();
          this.onPresenterAction?.("toggle-laser");
        }
        return;
      }
      if (event.key === "F5") {
        event.preventDefault();
        if (editableTarget || this.editing) return;
        this.startPresentation();
        return;
      }
      if (event.key === " " && !event.repeat && !this.editing && !compositeTarget) {
        event.preventDefault();
        this.spaceDown = true;
        this.updateCursor();
        return;
      }
      if (this.editing || this.activeText || document.activeElement === this.input.element) return;
      const isMod = event.metaKey || event.ctrlKey;
      if (isMod && (event.key === "0" || event.key === "1") && !editableTarget) {
        event.preventDefault();
        if (event.key === "0") this.fitView();
        else this.zoomTo(1);
        return;
      }
      if (editableTarget) return;
      if (isMod && event.key.toLowerCase() === "z" && !this.editing) {
        event.preventDefault();
        if (event.shiftKey) this.redo();
        else this.undo();
        return;
      }
      if (event.key === "Escape") {
        if (compositeTarget) return;
        if (this.cancelInteraction()) event.preventDefault();
        return;
      }
      if (compositeTarget) return;
      if (document.activeElement === this.stage.app.canvas && !isMod && !event.shiftKey) {
        const key = event.key.toLowerCase();
        if (key === "v") {
          event.preventDefault();
          this.setTool({ kind: "select" });
          return;
        }
        if (key === "h") {
          event.preventDefault();
          this.setTool({ kind: "hand" });
          return;
        }
        if (key === "t") {
          event.preventDefault();
          this.setTool({ kind: "text" });
          return;
        }
        if (key === "r" || key === "o" || key === "l") {
          event.preventDefault();
          this.setTool({
            kind: "shape",
            shapeKind: key === "r" ? "rect" : key === "o" ? "ellipse" : "line",
          });
          return;
        }
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (this.selectedIds.length === 0) return;
        event.preventDefault();
        this.deleteSelected();
      } else if (event.key.startsWith("Arrow") && this.selectedIds.length > 0) {
        if (this.gesture) return;
        event.preventDefault();
        const delta = event.shiftKey ? 10 : 1;
        this.nudgeSelected(event.key, delta);
      } else if (isMod && event.key.toLowerCase() === "d") {
        event.preventDefault();
        this.duplicateSelected();
      } else if (isMod && event.key.toLowerCase() === "g") {
        event.preventDefault();
        if (event.shiftKey) this.ungroupSelected();
        else this.groupSelected();
      } else if (isMod && (event.key === "]" || event.key === "[")) {
        event.preventDefault();
        this.moveLayer(event.key === "]" ? 1 : -1);
      }
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.key !== " " || !this.spaceDown) return;
      this.spaceDown = false;
      if (this.gesture?.kind !== "pan") this.updateCursor();
    };
    window.addEventListener("keydown", handler);
    window.addEventListener("keyup", keyup);
    this.cleanups.push(() => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener("keyup", keyup);
    });
  }

  private cancelInteraction(): boolean {
    if (this.gesture) {
      const gesture = this.gesture;
      if (gesture.kind === "pan" && gesture.startView) {
        this.userView = gesture.startView;
        this.scale = gesture.startView.scale;
        this.originX = gesture.startView.x;
        this.originY = gesture.startView.y;
      }
      this.gesture = null;
      this.gestureMoved = false;
      this.previews.clear();
      this.updateCursor();
      this.render();
      this.emitState();
      return true;
    }
    if (this.contextMenu) {
      this.closeContextMenu();
      return true;
    }
    if (this.pendingInsert || this.activeTool.kind !== "select") {
      this.cancelTool();
      return true;
    }
    if (this.activeText) {
      this.blurText();
      return true;
    }
    if (this.selectedIds.length > 0) {
      this.selectedIds = [];
      this.refresh();
      return true;
    }
    return false;
  }

  private nudgeSelected(key: string, delta: number): void {
    const entries = this.selectedEntries();
    if (entries.length === 0) return;
    const dx = key === "ArrowLeft" ? -delta : key === "ArrowRight" ? delta : 0;
    const dy = key === "ArrowUp" ? -delta : key === "ArrowDown" ? delta : 0;
    const commands: DocumentCommand[] = [];
    for (const entry of entries) {
      const current = entry.block.transform;
      commands.push({
        kind: "updateCanvasBlock",
        slideId: this.requireSlideId(),
        blockId: entry.block.id,
        patch: { transform: { ...current, x: current.x + dx, y: current.y + dy } },
      });
    }
    executeCommand(this.doc, commands.length === 1 ? commands[0] : { kind: "batch", commands });
    this.refresh();
  }

  private pointerDown(event: PointerEvent): void {
    if (!this.slides.length) return;
    if (this.presenting) {
      if (event.button === 0) {
        event.preventDefault();
        this.nextSlide();
      }
      return;
    }
    if (event.button !== 0 && event.button !== 1) return;
    const screen = screenToLocal(this.stage.app.canvas, event);
    if (this.contextMenu) this.closeContextMenu();
    this.stage.app.canvas.focus({ preventScroll: true });
    if (!this.railCollapsed && screen.x < RAIL_WIDTH) {
      if (event.button !== 0) return;
      event.preventDefault();
      const index = clamp(Math.floor((screen.y - 46) / 86), 0, this.slides.length - 1);
      const slide = this.slides[index];
      if (slide) this.setActiveSlide(slide.id);
      return;
    }
    if (event.button === 1 || this.spaceDown || this.activeTool.kind === "hand") {
      event.preventDefault();
      this.startPan(screen);
      return;
    }
    event.preventDefault();
    if (this.activeText) this.blurText();
    if (this.activeTool.kind === "text" || this.activeTool.kind === "shape") {
      this.beginInsertion(screen);
      return;
    }
    const handle = this.hitHandle(screen);
    if (handle) {
      this.startGesture(handle, screen);
      return;
    }
    const hit = this.hitTest(screen);
    if (!hit) {
      if (this.selectedIds.length > 0) {
        this.selectedIds = [];
        this.refresh();
      }
      return;
    }
    const topEntry = this.topLevelEntry(hit);
    if (!topEntry) return;
    if (event.shiftKey) {
      this.selectedIds = this.selectedIds.includes(topEntry.block.id)
        ? this.selectedIds.filter((id) => id !== topEntry.block.id)
        : [...this.selectedIds, topEntry.block.id];
      this.refresh();
      return;
    }
    if (!this.selectedIds.includes(topEntry.block.id)) {
      this.selectedIds = [topEntry.block.id];
    }
    this.onPresence(this.requireSlideId(), topEntry.block.id);
    const now = performance.now();
    const isDoubleClick =
      this.lastHit !== null &&
      this.lastHit.id === topEntry.block.id &&
      now - this.lastHit.time < 380 &&
      Math.hypot(screen.x - this.lastHit.x, screen.y - this.lastHit.y) < 8;
    this.lastHit = { time: now, x: screen.x, y: screen.y, id: topEntry.block.id };
    if (isDoubleClick && topEntry.block.type === "text") {
      this.lastHit = null;
      this.beginTextEditing(topEntry.block.id, this.textOffsetAt(topEntry, screen));
      return;
    }
    if (isDoubleClick && topEntry.block.type === "media") {
      this.lastHit = null;
      this.selectedIds = [topEntry.block.id];
      if (this.mediaPlaying.has(topEntry.block.id)) this.pauseSelectedMedia();
      else this.playSelectedMedia();
      return;
    }
    this.startGesture(null, screen);
    this.refresh();
    this.updateCursor();
  }

  private beginInsertion(screen: Point): void {
    if (this.activeTool.kind !== "text" && this.activeTool.kind !== "shape") return;
    const startSlide = this.screenToSlide(screen);
    if (
      startSlide.x < 0 ||
      startSlide.y < 0 ||
      startSlide.x > SLIDE_WIDTH ||
      startSlide.y > SLIDE_HEIGHT
    ) {
      return;
    }
    this.pendingInsert = {
      tool: this.activeTool,
      startScreen: { ...screen },
      startSlide,
      currentSlide: { ...startSlide },
      dragged: false,
    };
    this.updateCursor();
  }

  private finishInsertion(): void {
    const pending = this.pendingInsert;
    if (!pending) return;
    this.pendingInsert = null;
    let block: CanvasBlock;
    if (pending.tool.kind === "text") {
      block = defaultCanvasTextBlock();
      block.text = [];
    } else {
      block = defaultCanvasShapeBlock();
      block.props = { ...block.props, shapeKind: pending.tool.shapeKind };
    }
    block.transform = insertionTransform(
      pending.startSlide,
      pending.currentSlide,
      { width: block.transform.width, height: block.transform.height },
      pending.dragged,
      SLIDE_WIDTH,
      SLIDE_HEIGHT,
    );
    executeCommand(this.doc, {
      kind: "insertCanvasBlock",
      slideId: this.requireSlideId(),
      block,
    });
    this.selectedIds = [block.id];
    this.activeTool = { kind: "select" };
    this.updateCursor();
    this.refresh();
    if (block.type === "text") this.beginTextEditing(block.id, 0);
  }

  private startPan(screen: Point): void {
    const startView = { scale: this.scale, x: this.originX, y: this.originY };
    this.gesture = {
      kind: "pan",
      startX: screen.x,
      startY: screen.y,
      handle: null,
      startTransforms: new Map(),
      centerX: 0,
      centerY: 0,
      startAngle: 0,
      startView,
    };
    this.gestureMoved = false;
    this.hoveredId = null;
    this.updateCursor();
  }

  private pointerMove(event: PointerEvent): void {
    const screen = screenToLocal(this.stage.app.canvas, event);
    if (this.presenting) return;
    if (this.pendingInsert) {
      const point = this.screenToSlide(screen);
      this.pendingInsert.currentSlide = {
        x: clamp(point.x, 0, SLIDE_WIDTH),
        y: clamp(point.y, 0, SLIDE_HEIGHT),
      };
      this.pendingInsert.dragged =
        Math.hypot(
          screen.x - this.pendingInsert.startScreen.x,
          screen.y - this.pendingInsert.startScreen.y,
        ) >= DRAG_THRESHOLD;
      this.render();
      return;
    }
    if (!this.gesture) {
      if (this.spaceDown || this.activeTool.kind === "hand" || this.activeTool.kind === "text" || this.activeTool.kind === "shape") {
        if (this.hoveredId) {
          this.hoveredId = null;
          this.overlay.clear();
          this.renderSelection();
          this.stage.render();
        }
        this.updateCursor();
        return;
      }
      const entry = this.hitTest(screen);
      const next = entry ? this.topLevelEntry(entry)?.block.id ?? null : null;
      if (next !== this.hoveredId) {
        this.hoveredId = next;
        this.updateCursor();
        this.overlay.clear();
        this.renderSelection();
        this.renderEditingOverlay();
        this.renderDragGhost();
        this.stage.render();
      }
      return;
    }
    if (this.gesture.kind === "pan") {
      const startView = this.gesture.startView;
      if (!startView) return;
      const view = panViewport(
        startView,
        screen.x - this.gesture.startX,
        screen.y - this.gesture.startY,
      );
      this.userView = view;
      this.scale = view.scale;
      this.originX = view.x;
      this.originY = view.y;
      this.render();
      this.emitState();
      return;
    }
    if (!this.gestureMoved) {
      if (Math.hypot(screen.x - this.gesture.startX, screen.y - this.gesture.startY) < DRAG_THRESHOLD) {
        return;
      }
      this.gestureMoved = true;
      this.updateCursor();
    }
    const point = this.screenToSlide(screen);
    const start = this.screenToSlide({ x: this.gesture.startX, y: this.gesture.startY });
    const dx = point.x - start.x;
    const dy = point.y - start.y;
    if (this.gesture.kind === "move") {
      for (const [id, transform] of this.gesture.startTransforms) {
        this.previews.set(id, { ...transform, x: transform.x + dx, y: transform.y + dy });
      }
    } else if (this.gesture.kind === "resize" && this.gesture.handle) {
      for (const [id, transform] of this.gesture.startTransforms) {
        const entry = this.flat.find((item) => item.block.id === id);
        const next = entry?.block.type === "group"
          ? this.resizeGroupTransform(transform, entry.block.props.naturalWidth, entry.block.props.naturalHeight, this.gesture.handle, dx, dy)
          : this.resizeTransform(transform, this.gesture.handle, dx, dy);
        this.previews.set(id, next);
      }
    } else if (this.gesture.kind === "rotate") {
      const angle = (Math.atan2(point.y - this.gesture.centerY, point.x - this.gesture.centerX) * 180) / Math.PI;
      const selected = this.gesture.startTransforms.get(this.selectedIds[0]);
      if (selected) {
        this.previews.set(this.selectedIds[0], {
          ...selected,
          rotation: ((selected.rotation + angle - this.gesture.startAngle) % 360 + 360) % 360,
        });
      }
    }
    this.render();
  }

  private pointerUp(): void {
    if (this.pendingInsert) {
      this.finishInsertion();
      return;
    }
    if (!this.gesture) return;
    const gesture = this.gesture;
    this.gesture = null;
    if (gesture.kind === "pan") {
      this.gestureMoved = false;
      this.updateCursor();
      this.render();
      this.emitState();
      return;
    }
    this.gestureMoved = false;
    if (this.previews.size === 0) {
      this.updateCursor();
      this.render();
      return;
    }
    const commands: DocumentCommand[] = [];
    for (const [id, transform] of this.previews) {
      commands.push({
        kind: "updateCanvasBlock",
        slideId: this.requireSlideId(),
        blockId: id,
        patch: { transform },
      });
    }
    this.previews.clear();
    executeCommand(this.doc, commands.length === 1 ? commands[0] : { kind: "batch", commands });
    this.refresh();
    this.updateCursor();
  }

  private startGesture(handle: Handle | null, screen: Point): void {
    if (this.selectedIds.length === 0) return;
    const transforms = new Map<string, Transform>();
    for (const id of this.selectedIds) {
      const entry = this.flat.find((item) => item.block.id === id);
      if (!entry) continue;
      transforms.set(id, { ...entry.block.transform });
    }
    if (transforms.size === 0) return;
    const firstEntry = this.flat.find((item) => item.block.id === this.selectedIds[0]);
    if (!firstEntry) return;
    const center = applyMatrix(firstEntry.world, {
      x: firstEntry.width / 2,
      y: firstEntry.height / 2,
    });
    const slidePoint = this.screenToSlide(screen);
    this.gesture = {
      kind: handle === "rotate" ? "rotate" : handle ? "resize" : "move",
      startX: screen.x,
      startY: screen.y,
      handle,
      startTransforms: transforms,
      centerX: center.x,
      centerY: center.y,
      startAngle: (Math.atan2(slidePoint.y - center.y, slidePoint.x - center.x) * 180) / Math.PI,
    };
    this.gestureMoved = false;
    this.updateCursor();
  }

  private updateCursor(hoverId?: string | null): void {
    if (hoverId !== undefined) this.hoveredId = hoverId;
    const previous = this.cursor;
    let next = "default";
    if (this.presenting) next = "default";
    else if (this.gesture?.kind === "pan") next = "grabbing";
    else if (this.spaceDown || this.activeTool.kind === "hand") next = "grab";
    else if (this.pendingInsert || this.activeTool.kind === "text" || this.activeTool.kind === "shape") next = "crosshair";
    else if (this.gesture) next = "move";
    else if (this.hoveredId) next = "move";
    this.cursor = next;
    this.stage.app.canvas.style.cursor = next;
    if (previous !== next) this.emitState();
  }

  private onWheel(event: WheelEvent): void {
    if (this.presenting) return;
    event.preventDefault();
    const screen = screenToLocal(this.stage.app.canvas, event);
    if (event.ctrlKey || event.metaKey) {
      const factor = clamp(Math.exp(-event.deltaY * 0.0015), 0.2, 5);
      this.applyView(
        zoomViewportAt({ scale: this.scale, x: this.originX, y: this.originY }, screen, factor),
      );
      return;
    }
    const horizontal = event.shiftKey;
    const dx = horizontal ? (event.deltaX !== 0 ? event.deltaX : event.deltaY) : event.deltaX;
    const dy = horizontal ? 0 : event.deltaY;
    this.applyView(panViewport({ scale: this.scale, x: this.originX, y: this.originY }, -dx, -dy));
  }

  private openContextMenu(event: MouseEvent): void {
    if (this.presenting) return;
    event.preventDefault();
    const screen = screenToLocal(this.stage.app.canvas, event);
    if (!this.railCollapsed && screen.x < RAIL_WIDTH) {
      const index = clamp(Math.floor((screen.y - 46) / 86), 0, this.slides.length - 1);
      const slide = this.slides[index];
      if (slide) this.setActiveSlide(slide.id);
      this.contextMenu = { x: screen.x, y: screen.y, kind: "slide" };
      this.emitState();
      return;
    }
    if (this.activeText) this.blurText();
    const hit = this.hitTest(screen);
    const topEntry = hit ? this.topLevelEntry(hit) : null;
    if (topEntry) {
      if (!this.selectedIds.includes(topEntry.block.id)) {
        this.selectedIds = [topEntry.block.id];
      }
      this.onPresence(this.requireSlideId(), topEntry.block.id);
      this.contextMenu = { x: screen.x, y: screen.y, kind: "object" };
    } else {
      this.selectedIds = [];
      this.contextMenu = { x: screen.x, y: screen.y, kind: "slide" };
    }
    this.hoveredId = null;
    this.refresh();
    this.stage.app.canvas.focus({ preventScroll: true });
  }

  private resizeTransform(transform: Transform, handle: Handle, dx: number, dy: number): Transform {
    let { x, y, width, height } = transform;
    if (handle.includes("e")) width += dx;
    if (handle.includes("s")) height += dy;
    if (handle.includes("w")) {
      x += dx;
      width -= dx;
    }
    if (handle.includes("n")) {
      y += dy;
      height -= dy;
    }
    if (width < 1) {
      width = 1;
    }
    if (height < 1) {
      height = 1;
    }
    return { ...transform, x, y, width, height };
  }

  private resizeGroupTransform(
    transform: Transform,
    naturalWidth: number,
    naturalHeight: number,
    handle: Handle,
    dx: number,
    dy: number,
  ): Transform {
    const unit = Math.max(transform.width / naturalWidth, 0.01);
    const widthDelta = handle.includes("e") ? dx : handle.includes("w") ? -dx : 0;
    const heightDelta = handle.includes("s") ? dy : handle.includes("n") ? -dy : 0;
    let scale = unit;
    if (widthDelta !== 0) scale = (transform.width + widthDelta) / naturalWidth;
    else if (heightDelta !== 0) scale = (transform.height + heightDelta) / naturalHeight;
    scale = Math.max(0.01, Math.min(100, scale));
    const width = naturalWidth * scale;
    const height = naturalHeight * scale;
    return {
      ...transform,
      x: handle.includes("w") ? transform.x + transform.width - width : transform.x,
      y: handle.includes("n") ? transform.y + transform.height - height : transform.y,
      width,
      height,
    };
  }

  private hitHandle(screen: { x: number; y: number }): Handle | null {
    if (this.selectedIds.length !== 1) return null;
    const entry = this.flat.find((item) => item.block.id === this.selectedIds[0]);
    if (!entry) return null;
    const bounds = this.screenBounds(entry);
    const handles: [Handle, number, number][] = [
      ["nw", bounds.minX, bounds.minY],
      ["ne", bounds.maxX, bounds.minY],
      ["se", bounds.maxX, bounds.maxY],
      ["sw", bounds.minX, bounds.maxY],
      ["n", (bounds.minX + bounds.maxX) / 2, bounds.minY],
      ["e", bounds.maxX, (bounds.minY + bounds.maxY) / 2],
      ["s", (bounds.minX + bounds.maxX) / 2, bounds.maxY],
      ["w", bounds.minX, (bounds.minY + bounds.maxY) / 2],
    ];
    for (const [handle, x, y] of handles) {
      if (entry.block.type === "group" && ["n", "e", "s", "w"].includes(handle)) continue;
      if (Math.abs(screen.x - x) <= 6 && Math.abs(screen.y - y) <= 6) return handle;
    }
    const rotateX = (bounds.minX + bounds.maxX) / 2;
    const rotateY = bounds.minY - 24;
    if (Math.hypot(screen.x - rotateX, screen.y - rotateY) <= 7) return "rotate";
    return null;
  }

  private hitTest(screen: { x: number; y: number }): FlatCanvas | null {
    const point = this.screenToSlide(screen);
    for (let index = this.flat.length - 1; index >= 0; index -= 1) {
      const entry = this.flat[index];
      const local = applyMatrix(invert(entry.world), point);
      if (local.x >= 0 && local.y >= 0 && local.x <= entry.width && local.y <= entry.height) {
        return entry;
      }
    }
    return null;
  }

  private topLevelEntry(entry: FlatCanvas): FlatCanvas | null {
    if (entry.parentId === null) return entry;
    return this.flat.find((item) => item.block.id === entry.topLevelId) ?? entry;
  }

  private textOffsetAt(entry: FlatCanvas, screen: { x: number; y: number }): number {
    const layout = this.blockLayouts.get(entry.block.id);
    if (!layout) return 0;
    const point = this.screenToSlide(screen);
    const local = applyMatrix(invert(entry.world), point);
    return layout.hitTest({
      x: local.x - TEXT_PADDING_X,
      y: local.y - TEXT_PADDING_Y,
    });
  }

  private blurText(): void {
    this.editing = false;
    this.activeText = null;
    this.input.blur();
    this.render();
  }

  private focusTextInput(): void {
    if (!this.activeText) return;
    const entry = this.flat.find((item) => item.block.id === this.activeText?.blockId);
    const layout = entry ? this.blockLayouts.get(entry.block.id) : null;
    if (!entry || !layout) return;
    const caret = layout.caretRect(this.activeText.focus);
    const point = this.slideToScreen(
      applyMatrix(entry.world, {
        x: TEXT_PADDING_X + caret.x,
        y: TEXT_PADDING_Y + caret.y,
      }),
    );
    const canvasRect = this.stage.app.canvas.getBoundingClientRect();
    this.input.focus(
      {
        x: canvasRect.left + point.x,
        y: canvasRect.top + point.y,
        height: caret.height * this.scale * (entry.block.transform.width / Math.max(1, entry.block.transform.width)),
      },
      { start: this.activeText.anchor, end: this.activeText.focus },
    );
  }

  private patchSelectedMedia(patch: Partial<CanvasMediaBlock["props"]>): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "media") return;
    const props = { ...block.props, ...patch };
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { props },
    });
    if (props.mediaKind === "audio") {
      const audio = this.audioElements.get(block.id);
      if (audio) {
        audio.loop = props.loop;
        audio.muted = props.muted;
      }
    } else {
      const video = this.videoElement(props.src);
      if (video) {
        video.loop = props.loop;
        video.muted = props.muted;
      }
    }
    this.refresh();
  }

  private ensureAudio(block: CanvasMediaBlock): HTMLAudioElement {
    let audio = this.audioElements.get(block.id);
    if (!audio) {
      audio = new Audio(block.props.src);
      audio.preload = "auto";
      audio.loop = block.props.loop;
      audio.muted = block.props.muted;
      audio.addEventListener("ended", () => {
        this.mediaPlaying.delete(block.id);
        this.refresh();
      });
      this.audioElements.set(block.id, audio);
    }
    return audio;
  }

  private videoElement(src: string): HTMLVideoElement | null {
    const texture = this.textures.get(src);
    const source = texture?.source as { resource?: unknown } | undefined;
    return source?.resource instanceof HTMLVideoElement ? source.resource : null;
  }

  private async loadVideo(block: CanvasMediaBlock, autoplay = false): Promise<void> {
    const url = block.props.src;
    if (!url || this.textures.has(url) || this.pendingMedia.has(url)) {
      if (autoplay) this.playVideoSource(block);
      return;
    }
    this.pendingMedia.add(url);
    try {
      const texture = await Assets.load<Texture>({
        src: url,
        data: {
          autoPlay: false,
          loop: block.props.loop,
          muted: block.props.muted,
          playsinline: true,
          preload: true,
          updateFPS: 30,
        },
      });
      this.textures.set(url, texture);
      if (!this.destroyed) {
        if (autoplay || (this.presenting && block.props.autoplay)) this.playVideoSource(block);
        this.refresh();
      }
    } catch {
      // Keep the media placeholder for failed or CORS-blocked videos.
    } finally {
      this.pendingMedia.delete(url);
    }
  }

  private playVideoSource(block: CanvasMediaBlock): void {
    const video = this.videoElement(block.props.src);
    if (!video) return;
    video.loop = block.props.loop;
    video.muted = block.props.muted;
    this.mediaPlaying.add(block.id);
    void video.play().catch(() => this.mediaPlaying.delete(block.id));
  }

  private pauseAllMedia(): void {
    for (const audio of this.audioElements.values()) audio.pause();
    for (const texture of this.textures.values()) {
      const source = texture.source as { resource?: unknown } | undefined;
      if (source?.resource instanceof HTMLVideoElement) source.resource.pause();
    }
    this.mediaPlaying.clear();
  }

  private async loadImage(url: string): Promise<void> {
    if (!url || this.textures.has(url) || this.pendingImages.has(url)) return;
    this.pendingImages.add(url);
    try {
      const texture = await Assets.load<Texture>(url);
      this.textures.set(url, texture);
      if (!this.destroyed) this.render();
    } catch {
      // Keep the placeholder for failed/CORS-blocked images.
    } finally {
      this.pendingImages.delete(url);
    }
  }
}
