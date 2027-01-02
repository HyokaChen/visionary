import { Assets, Container, Graphics, Rectangle, Sprite, Text, Texture } from "pixi.js";
import { createText, fitText } from "./pixiText.js";
import { LoroDoc, UndoManager, type LoroEventBatch, type LoroMap, type LoroMovableList, type LoroText } from "loro-crdt";
import type {
  CanvasBlock,
  CanvasImageBlock,
  CanvasMediaBlock,
  CanvasShapeBlock,
  CanvasTextBlock,
  DocumentCommand,
  DocumentSnapshot,
  Page,
  SlideTransition,
  TextMarks,
  Transform,
} from "@visionary/core";
import {
  applyTextDeltaDiff,
  cloneCanvasBlock,
  defaultCanvasImageBlock,
  defaultCanvasMediaBlock,
  defaultCanvasShapeBlock,
  defaultCanvasTextBlock,
  deltaFromLoroText,
  executeCommand,
  materializeSnapshot,
  newBlockId,
  readCanvasMap,
  readSlideMap,
} from "@visionary/core";
import {
  CanvasSceneIndex,
  TextInputController,
  applyMatrix,
  canvasVariantStyle,
  containRect,
  coverCrop,
  createCanvasMeasure,
  invert,
  layoutRichTextIncremental,
  localMatrix,
  localPoint,
  moveCrop,
  multiply,
  nextBoundary,
  pointInRect,
  previousBoundary,
  resizeBounds,
  resizeCrop,
  resizeTransform,
  slideTransitionFrame,
  snapRotation,
  transformedAabb,
  wordRangeAt,
  type CropRect,
  type Matrix2D,
  type ResizeHandle as Handle,
  type ResizeOptions,
  type RichTextLayout,
  type TextInputHost,
} from "@visionary/pixi-editor";
import type { PeerPresence } from "@/collab/session";
import { createRichTextDisplay, updateRichTextDisplay } from "./textRender.js";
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
import { textDeltaKey } from "./presentation/textDeltaKey.js";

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
  activeTransition: SlideTransition;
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
  selectedTextOverflow: boolean;
  selectedImageCrop: CropRect | null;
  imageCropping: boolean;
  imageCropAvailable: boolean;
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
  z: number;
  world: Matrix2D;
  width: number;
  height: number;
}

interface Gesture {
  kind: "move" | "resize" | "rotate" | "pan";
  startX: number;
  startY: number;
  handle: Handle | null;
  startTransforms: Map<string, Transform>;
  startBounds?: { minX: number; minY: number; maxX: number; maxY: number };
  collapseToId?: string;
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

interface TextViewMeta {
  display: Container;
  layout: RichTextLayout;
  frameKey: string;
  placeholder: Text | null;
}

const RAIL_WIDTH = 172;
const RAIL_CARD_HEIGHT = 72;
const RAIL_CARD_WIDTH = 128;
const RAIL_CARD_PITCH = RAIL_CARD_HEIGHT + 14;
const RAIL_CARD_TOP = 46;
const RAIL_FOOTER = 56;
const UNDO_MERGE_INTERVAL_MS = 600;
const SLIDE_WIDTH = 1280;
const SLIDE_HEIGHT = 720;
const TEXT_PADDING_X = 12;
const TEXT_PADDING_Y = 8;

type SelectionMark = "bold" | "italic" | "underline";

const SELECTION_MARKS: Record<SelectionMark, TextMarks> = {
  bold: { bold: true },
  italic: { italic: true },
  underline: { underline: true },
};

/** Blocks copied from any presentation, kept for the lifetime of the tab. */
let canvasClipboard: CanvasBlock[] | null = null;

function plainTextOf(block: CanvasBlock): string {
  if (block.type === "text") return block.text.map((op) => op.insert).join("");
  if (block.type === "group") return block.children.map(plainTextOf).join("");
  return "";
}

function clipboardBounds(blocks: CanvasBlock[]): { maxX: number; maxY: number } {
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const block of blocks) {
    maxX = Math.max(maxX, block.transform.x + block.transform.width);
    maxY = Math.max(maxY, block.transform.y + block.transform.height);
  }
  return { maxX, maxY };
}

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
  private readonly marqueeLayer = new Graphics();
  private readonly peerLayer = new Container();
  private readonly peerLabels = new Map<string, Text>();
  private slideContainer: Container | null = null;
  private slideBackground: Graphics | null = null;
  private slideEmptyHint: Container | null = null;
  private slideTransitionMask: Graphics | null = null;
  private croppingImage = false;
  private cropBlockId: string | null = null;
  private cropDraft: CropRect | null = null;
  private cropOriginal: CropRect | null = null;
  private cropDirty = false;
  private cropGesture: {
    kind: "move" | "resize";
    corner: "nw" | "ne" | "se" | "sw" | null;
    startCrop: CropRect;
    startPoint: Point;
  } | null = null;
  // Block containers are keyed by block id and kept across frames; each entry
  // records the content signature it was last drawn with so an unchanged block
  // only needs its transform updated.
  private blockSignatures = new Map<string, string>();
  private blockViewIds = new Map<Container, string>();
  private activeRenderIds = new Set<string>();
  // The flat/scene index is derived geometry. It only needs rebuilding when
  // the slide's block tree or transforms change; previews are folded in
  // incrementally by applyPreviewTransform.
  private geometryRevision = 0;
  private renderedGeometryRevision = -1;
  private renderedFlatSlideId = "";
  // Rail cards only depend on each slide's simplified layout, so they are
  // cached by slide id and redrawn only when that layout changes.
  private railLabel: Text | null = null;
  private railSlides = new Map<string, { root: Container; key: string; baseY: number }>();
  private railNumbers = new Map<string, Text>();
  private railDirty = true;
  private railScrollY = 0;
  private railMaxScroll = 0;
  private railFrame: number | null = null;
  private railDropLine: Graphics | null = null;
  private railDrag: {
    slideId: string;
    fromIndex: number;
    toIndex: number;
    startY: number;
    active: boolean;
  } | null = null;
  private readonly blockViews = new Map<string, Container>();
  private readonly textViews = new WeakMap<Container, TextViewMeta>();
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
  private pendingSlideTransition = false;
  private pendingTransition: SlideTransition | null = null;
  private slideDirection: -1 | 0 | 1 = 0;
  private slideAnimationFrame: number | null = null;
  private entranceFrame: number | null = null;
  private entranceEntries: { container: Container; y: number }[] = [];
  private scale = 1;
  private originX = 0;
  private originY = 0;
  private userView: ViewportRect | null = null;
  private editView: ViewportRect | null = null;
  private railCollapsed = false;
  private inspectorWidth = 0;
  private compact = false;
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
  private hoverHandle: Handle | null = null;
  private readonly touchPoints = new Map<number, Point>();
  private pinch: {
    startView: ViewportRect;
    startDistance: number;
    startMid: Point;
  } | null = null;
  private longPressTimer: number | null = null;
  private longPressStart: Point | null = null;
  private peers: PeerPresence[] = [];
  private readonly flatById = new Map<string, FlatCanvas>();
  private readonly sceneIndex = new CanvasSceneIndex();
  private blockLayouts = new Map<string, RichTextLayout>();
  private readonly textLayoutCache = new Map<string, { key: string; layout: RichTextLayout }>();
  private gesture: Gesture | null = null;
  private unsubscribe: (() => void) | null = null;
  private unsubscribeResize: (() => void) | null = null;
  private cleanups: (() => void)[] = [];
  private blinkTimer: number | null = null;
  private lastStateKey = "";
  private presenceKey = "";
  private lastHit: { time: number; x: number; y: number; id: string } | null = null;
  private marquee: {
    startX: number;
    startY: number;
    x: number;
    y: number;
    active: boolean;
    base: string[];
  } | null = null;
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
    this.undoManager = new UndoManager(doc, {
      mergeInterval: UNDO_MERGE_INTERVAL_MS,
      maxUndoSteps: 200,
    });
    this.input.attach(this);
    this.stage.app.stage.addChild(this.root);
    this.root.addChild(
      this.background,
      this.slideLayer,
      this.rail,
      this.overlay,
      this.marqueeLayer,
      this.peerLayer,
    );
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
    this.unsubscribe = doc.subscribe((batch) => this.handleLoroBatch(batch));
    this.refresh();
    this.blinkTimer = window.setInterval(() => {
      if (!this.editing) return;
      this.caretVisible = !this.caretVisible;
      this.overlay.clear();
      this.renderSelection();
      this.renderEditingOverlay();
      this.stage.render();
    }, 530);
  }

  destroy(): void {
    this.destroyed = true;
    if (this.blinkTimer) window.clearInterval(this.blinkTimer);
    this.clearLongPress();
    this.touchPoints.clear();
    this.pinch = null;
    this.stopSlideTransition();
    if (this.railFrame !== null) cancelAnimationFrame(this.railFrame);
    this.stopEntrance();
    this.pauseAllMedia();
    this.unsubscribe?.();
    this.unsubscribeResize?.();
    for (const cleanup of this.cleanups) cleanup();
    this.input.destroy();
    this.stage.app.stage.removeChild(this.root);
    this.textLayoutCache.clear();
    this.flatById.clear();
    this.sceneIndex.clear();
    this.blockViews.clear();
    this.blockSignatures.clear();
    this.blockViewIds.clear();
    this.activeRenderIds.clear();
    this.peerLabels.clear();
    this.root.destroy({ children: true });
  }

  setPeers(peers: PeerPresence[]): void {
    this.peers = peers;
    this.overlay.clear();
    this.renderSelection();
    this.renderEditingOverlay();
    this.stage.render();
  }

  setActiveSlide(id: string): void {
    if (!this.slides.some((slide) => slide.id === id)) return;
    if (this.croppingImage) this.commitImageCrop();
    this.railDirty = true;
    this.pauseAllMedia();
    this.pendingTransition = this.activeSlide()?.props.transition ?? "fade";
    this.activeSlideId = id;
    const slideIndex = this.slides.findIndex((slide) => slide.id === id);
    if (slideIndex >= 0) this.ensureRailVisible(slideIndex);
    this.slideDirection = 0;
    this.pendingSlideTransition = true;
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
    if (this.croppingImage) this.commitImageCrop();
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
    this.executeSeparate({ kind: "insertSlide", page });
    this.activeSlideId = page.id;
    this.selectedIds = [];
    this.activeTool = { kind: "select" };
    this.contextMenu = null;
    this.refresh();
    this.revealActiveSlide();
  }

  duplicateSlide(): void {
    if (!this.activeSlideId) return;
    const result = this.executeSeparate({
      kind: "duplicateSlide",
      slideId: this.activeSlideId,
    });
    if (result.activeSlideId) this.activeSlideId = result.activeSlideId;
    this.selectedIds = [];
    this.contextMenu = null;
    this.refresh();
    this.revealActiveSlide();
  }

  deleteSlide(): void {
    if (!this.activeSlideId) return;
    this.pauseAllMedia();
    const result = this.executeSeparate({
      kind: "deleteSlide",
      slideId: this.activeSlideId,
    });
    if (result.activeSlideId) this.activeSlideId = result.activeSlideId;
    this.selectedIds = [];
    this.contextMenu = null;
    this.refresh();
    this.revealActiveSlide();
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

  setSlideTransition(transition: SlideTransition): void {
    if (!this.activeSlideId) return;
    executeCommand(this.doc, {
      kind: "updateSlide",
      slideId: this.activeSlideId,
      transition,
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

  copySelected(): boolean {
    const blocks = this.selectedTopLevelBlocks();
    if (blocks.length === 0) return false;
    canvasClipboard = blocks;
    const text = blocks.map(plainTextOf).join("\n").trim();
    if (text && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => undefined);
    }
    return true;
  }

  cutSelected(): void {
    if (!this.copySelected()) return;
    this.deleteSelected();
  }

  pasteBlocks(): void {
    if (!canvasClipboard || canvasClipboard.length === 0) return;
    if (this.activeText) this.blurText();
    const slideId = this.requireSlideId();
    const bounds = clipboardBounds(canvasClipboard);
    const offset =
      bounds.maxX + 16 <= SLIDE_WIDTH && bounds.maxY + 16 <= SLIDE_HEIGHT
        ? { x: 16, y: 16 }
        : { x: 16, y: -16 };
    const commands: DocumentCommand[] = [];
    const ids: string[] = [];
    for (const source of canvasClipboard) {
      const clone = cloneCanvasBlock(source, offset);
      ids.push(clone.id);
      commands.push({ kind: "insertCanvasBlock", slideId, block: clone });
    }
    // Cascade successive pastes from the same clipboard so they never stack.
    canvasClipboard = canvasClipboard.map((block) => ({
      ...block,
      transform: {
        ...block.transform,
        x: block.transform.x + offset.x,
        y: block.transform.y + offset.y,
      },
    }));
    executeCommand(this.doc, { kind: "batch", commands });
    this.selectedIds = ids;
    this.contextMenu = null;
    this.refresh();
  }

  /** Selected blocks reduced to their outermost ancestors, in paint order. */
  private selectedTopLevelBlocks(): CanvasBlock[] {
    const seen = new Set<string>();
    const blocks: CanvasBlock[] = [];
    for (const id of this.selectedIds) {
      const entry = this.flatById.get(id);
      if (!entry) continue;
      const top = this.topLevelEntry(entry);
      if (!top || seen.has(top.block.id)) continue;
      seen.add(top.block.id);
      blocks.push(structuredClone(top.block));
    }
    return blocks;
  }

  selectAll(): void {
    if (this.presenting || this.activeText) return;
    const slide = this.activeSlide();
    if (!slide) return;
    this.selectedIds = slide.children.map((block) => block.id);
    this.contextMenu = null;
    this.hoveredId = null;
    this.hoverHandle = null;
    this.updateCursor();
    this.refresh();
  }

  deleteSelected(): void {
    if (this.activeText) return;
    const slideId = this.requireSlideId();
    const commands: DocumentCommand[] = [];
    for (const id of this.selectedIds) {
      const entry = this.flatById.get(id);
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
      .map((id) => this.flatById.get(id))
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

  startImageCrop(): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "image") return;
    const texture = this.textures.get(block.props.src);
    if (!texture) return;
    this.croppingImage = true;
    this.cropBlockId = block.id;
    this.cropOriginal = block.props.crop ? { ...block.props.crop } : null;
    this.cropDraft = block.props.crop
      ? { ...block.props.crop }
      : coverCrop(texture.width, texture.height, block.transform.width, block.transform.height);
    this.cropDirty = false;
    this.cropGesture = null;
    this.gesture = null;
    this.previews.clear();
    this.refresh();
  }

  commitImageCrop(): void {
    if (!this.croppingImage) return;
    if (this.cropBlockId && this.cropDraft) {
      this.writeCrop(this.cropBlockId, this.cropDraft);
    }
    this.croppingImage = false;
    this.cropBlockId = null;
    this.cropDraft = null;
    this.cropOriginal = null;
    this.cropDirty = false;
    this.cropGesture = null;
    this.updateCursor();
    this.refresh();
  }

  cancelImageCrop(): void {
    if (!this.croppingImage) return;
    const blockId = this.cropBlockId;
    const original = this.cropOriginal;
    this.croppingImage = false;
    this.cropBlockId = null;
    this.cropDraft = null;
    this.cropOriginal = null;
    this.cropGesture = null;
    if (blockId && this.cropDirty) this.writeCrop(blockId, original);
    this.cropDirty = false;
    this.updateCursor();
    this.refresh();
  }

  resetImageCrop(): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "image" || !block.props.crop) return;
    this.writeCrop(block.id, null);
    this.refresh();
  }

  private writeCrop(blockId: string, crop: CropRect | null): void {
    const full =
      crop !== null &&
      crop.x <= 1e-6 &&
      crop.y <= 1e-6 &&
      crop.width >= 1 - 1e-6 &&
      crop.height >= 1 - 1e-6;
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId,
      patch: { props: { crop: crop && !full ? crop : undefined } },
    });
  }

  private cropTarget(): CanvasImageBlock | null {
    const block = this.cropBlockId ? this.flatById.get(this.cropBlockId)?.block : null;
    return block?.type === "image" ? block : null;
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

  toggleSelectedMark(mark: SelectionMark): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    const range = this.currentTextRange(block);
    if (range.start >= range.end) return;
    const target = { kind: "canvasText" as const, slideId: this.requireSlideId(), blockId: block.id };
    executeCommand(
      this.doc,
      this.rangeHasMark(block, mark, range.start, range.end)
        ? {
            kind: "unmarkText",
            target,
            start: range.start,
            end: range.end,
            marks: [mark],
          }
        : {
            kind: "markText",
            target,
            start: range.start,
            end: range.end,
            marks: SELECTION_MARKS[mark],
          },
    );
    this.refresh();
  }

  adjustSelectedFontSize(delta: number): void {
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    const active = this.activeText;
    if (active && active.blockId === block.id) {
      const start = Math.min(active.anchor, active.focus);
      const end = Math.max(active.anchor, active.focus);
      if (start < end) {
        const size = clamp(Math.round(this.fontSizeAt(block, start) + delta), 8, 256);
        executeCommand(this.doc, {
          kind: "markText",
          target: { kind: "canvasText", slideId: this.requireSlideId(), blockId: block.id },
          start,
          end,
          marks: { fontSize: size },
        });
        this.refresh();
        return;
      }
    }
    this.setFontSize(block.props.fontSize + delta);
  }

  setChrome(
    railCollapsed: boolean,
    inspectorWidth: number,
    bottomHeight = 0,
    compact = false,
  ): void {
    if (
      this.railCollapsed === railCollapsed &&
      this.inspectorWidth === inspectorWidth &&
      this.bottomHeight === bottomHeight &&
      this.compact === compact
    ) {
      return;
    }
    this.railCollapsed = railCollapsed;
    this.inspectorWidth = inspectorWidth;
    this.bottomHeight = bottomHeight;
    this.compact = compact;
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
      this.pendingTransition = this.activeSlide()?.props.transition ?? "fade";
      this.activeSlideId = next.id;
      this.slideDirection = 1;
      this.pendingSlideTransition = true;
      this.refresh();
    }
  }

  previousSlide(): void {
    if (!this.presenting) return;
    this.pauseAllMedia();
    const index = this.slides.findIndex((slide) => slide.id === this.activeSlideId);
    const previous = this.slides[Math.max(0, index - 1)];
    if (previous) {
      this.pendingTransition = this.activeSlide()?.props.transition ?? "fade";
      this.activeSlideId = previous.id;
      this.slideDirection = -1;
      this.pendingSlideTransition = true;
      this.refresh();
    }
  }

  goToSlide(index: number): void {
    if (!this.presenting || this.slides.length === 0) return;
    this.pauseAllMedia();
    const slide = this.slides[Math.max(0, Math.min(this.slides.length - 1, index))];
    if (!slide || slide.id === this.activeSlideId) return;
    this.slideDirection = index > this.slides.findIndex((item) => item.id === this.activeSlideId) ? 1 : -1;
    this.pendingSlideTransition = true;
    this.pendingTransition = this.activeSlide()?.props.transition ?? "fade";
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
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    const length = this.textLength(block);
    start = clamp(start, 0, length);
    end = clamp(end, start, length);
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
    this.overlay.clear();
    this.renderSelection();
    this.renderEditingOverlay();
    this.stage.render();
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
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return;
    const text = block.text.map((op) => op.insert).join("");
    if (this.activeText.focus > 0) {
      this.replaceRange(
        previousBoundary(text, this.activeText.focus),
        this.activeText.focus,
        "",
      );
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
      this.replaceRange(
        this.activeText.focus,
        nextBoundary(text, this.activeText.focus),
        "",
      );
    }
  }

  handleKey(event: KeyboardEvent): boolean {
    if (!this.activeText) return false;
    const mod = event.metaKey || event.ctrlKey;
    if (mod) {
      const key = event.key.toLowerCase();
      if (key === "z") {
        if (event.shiftKey) this.redo();
        else this.undo();
        return true;
      }
      if (key === "y") {
        this.redo();
        return true;
      }
      if (key === "b" || key === "i" || key === "u") {
        this.toggleSelectedMark(key === "b" ? "bold" : key === "i" ? "italic" : "underline");
        return true;
      }
      if (key === "a") {
        const block = this.selectedBlock();
        if (block?.type === "text") {
          this.activeText = { ...this.activeText, anchor: 0, focus: this.textLength(block) };
          this.refresh();
          return true;
        }
      }
    }
    if (event.key === "Escape") {
      this.editing = false;
      this.input.blur();
      this.activeText = null;
      this.refresh();
      return true;
    }
    if (event.key === "Enter") {
      const start = Math.min(this.activeText.anchor, this.activeText.focus);
      const end = Math.max(this.activeText.anchor, this.activeText.focus);
      // A paragraph break is a structural edit, not a continuation of typing:
      // undo restores the selected text instead of erasing the whole edit run.
      this.undoManager.setMergeInterval(0);
      try {
        this.replaceRange(start, end, "\n");
      } finally {
        this.undoManager.setMergeInterval(UNDO_MERGE_INTERVAL_MS);
      }
      return true;
    }
    if (
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowDown" ||
      event.key === "Home" ||
      event.key === "End"
    ) {
      const block = this.selectedBlock();
      if (!block || block.type !== "text") return true;
      const layout = this.blockLayouts.get(block.id);
      if (!layout) return true;
      const length = this.textLength(block);
      const start = Math.min(this.activeText.anchor, this.activeText.focus);
      const end = Math.max(this.activeText.anchor, this.activeText.focus);
      const lineAt = (offset: number) =>
        layout.lines.find((line) => offset <= line.end) ?? layout.lines[layout.lines.length - 1];
      let focus = this.activeText.focus;
      if (!event.shiftKey && start !== end) {
        focus = event.key === "ArrowLeft" || event.key === "ArrowUp" || event.key === "Home" ? start : end;
        if (event.key === "Home" || event.key === "End") {
          const line = lineAt(focus);
          focus = event.key === "Home" ? line.start : line.end;
        }
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        const text = block.text.map((op) => op.insert).join("");
        focus =
          event.key === "ArrowLeft"
            ? previousBoundary(text, focus)
            : nextBoundary(text, focus);
      } else if (event.key === "Home" || event.key === "End") {
        const line = lineAt(focus);
        focus = event.key === "Home" ? line.start : line.end;
      } else {
        const line = lineAt(focus);
        if (event.key === "ArrowUp" && line.index > 0) {
          const caret = layout.caretRect(focus);
          focus = layout.hitTest({ x: caret.x, y: line.y - 1 });
        } else if (event.key === "ArrowDown" && line.index < layout.lines.length - 1) {
          const caret = layout.caretRect(focus);
          focus = layout.hitTest({ x: caret.x, y: line.y + line.height + 1 });
        }
      }
      this.activeText = {
        ...this.activeText,
        focus,
        anchor: event.shiftKey ? this.activeText.anchor : focus,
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

  copySelectionText(): string {
    if (!this.activeText) return "";
    const block = this.selectedBlock();
    if (!block || block.type !== "text") return "";
    const text = block.text.map((op) => op.insert).join("");
    return text.slice(
      Math.min(this.activeText.anchor, this.activeText.focus),
      Math.max(this.activeText.anchor, this.activeText.focus),
    );
  }

  cutSelectionText(): string {
    const text = this.copySelectionText();
    if (this.activeText && this.activeText.anchor !== this.activeText.focus) {
      this.replaceRange(
        Math.min(this.activeText.anchor, this.activeText.focus),
        Math.max(this.activeText.anchor, this.activeText.focus),
        "",
      );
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
    if (this.selectedIds.length !== 1) return null;
    return this.flatById.get(this.selectedIds[0])?.block ?? null;
  }

  private selectedEntries(): FlatCanvas[] {
    return this.selectedIds
      .map((id) => this.flatById.get(id))
      .filter((entry): entry is FlatCanvas => Boolean(entry));
  }

  private siblingList(entry: FlatCanvas): CanvasBlock[] {
    const slide = this.activeSlide();
    if (!slide) return [];
    if (entry.parentId === null) return slide.children;
    const parent = this.flatById.get(entry.parentId);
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

  private blockHasMark(block: CanvasTextBlock, mark: SelectionMark): boolean {
    const range = this.currentTextRange(block);
    return range.start < range.end && this.rangeHasMark(block, mark, range.start, range.end);
  }

  /**
   * Marks and inline sizes target the active text selection; with no selection
   * (or a collapsed caret) the whole block is the unit, matching the toolbar's
   * block-level state.
   */
  private currentTextRange(block: CanvasTextBlock): { start: number; end: number } {
    const length = this.textLength(block);
    const active = this.activeText;
    if (!active || active.blockId !== block.id) return { start: 0, end: length };
    const start = Math.min(active.anchor, active.focus);
    const end = Math.max(active.anchor, active.focus);
    return start === end ? { start: 0, end: length } : { start, end };
  }

  private rangeHasMark(
    block: CanvasTextBlock,
    mark: SelectionMark,
    start: number,
    end: number,
  ): boolean {
    let offset = 0;
    let covered = false;
    for (const op of block.text) {
      const opStart = offset;
      const opEnd = offset + op.insert.length;
      offset = opEnd;
      if (opEnd <= start || opStart >= end) continue;
      if (opStart >= start && opEnd <= end) {
        // Whole op inside the range: its attributes decide in O(1) instead of
        // rescanning every character (selection state is emitted per keystroke).
        covered = true;
        if (!op.attributes?.[mark]) return false;
        continue;
      }
      const from = Math.max(start, opStart);
      const to = Math.min(end, opEnd);
      for (let index = from; index < to; index += 1) {
        if (op.insert[index - opStart] === "\n") continue;
        covered = true;
        if (!op.attributes?.[mark]) return false;
      }
    }
    return covered;
  }

  private fontSizeAt(block: CanvasTextBlock, offset: number): number {
    let cursor = 0;
    for (const op of block.text) {
      if (offset < cursor + op.insert.length) {
        return op.attributes?.fontSize ?? block.props.fontSize;
      }
      cursor += op.insert.length;
    }
    return block.props.fontSize;
  }

  /** Size shown by the toolbar: the selection's own size while editing, else the block default. */
  private selectionFontSize(block: CanvasTextBlock): number {
    const active = this.activeText;
    if (!active || active.blockId !== block.id) return block.props.fontSize;
    return this.fontSizeAt(block, Math.min(active.anchor, active.focus));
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

  private beginTextEditing(blockId: string, offset: number, end = offset): void {
    this.activeText = { blockId, anchor: offset, focus: end };
    this.editing = true;
    this.caretVisible = true;
    // Render first: focusTextInput() needs this block's caret geometry, which
    // only exists once render() has built flat/layout for it. Focusing before
    // the refresh silently bailed for freshly inserted blocks.
    this.refresh();
    this.focusTextInput();
  }

  private handleLoroBatch(batch: LoroEventBatch): void {
    if (!this.snapshot) {
      this.refresh();
      return;
    }
    let handled = batch.events.length > 0;
    for (const event of batch.events) {
      if (this.applyCanvasTextChange(event)) continue;
      if (this.applyCanvasBlockChange(event)) continue;
      if (this.applyCanvasSlideChange(event)) continue;
      handled = false;
      break;
    }
    if (handled) {
      this.render();
      this.emitState();
      if (this.editing) this.focusTextInput();
      return;
    }
    this.refresh();
  }

  private applyCanvasTextChange(event: LoroEventBatch["events"][number]): boolean {
    const path = event.path as (string | number)[];
    if (
      event.diff.type !== "text" ||
      path.length !== 6 ||
      path[0] !== "presentation" ||
      path[1] !== "slides" ||
      typeof path[2] !== "number" ||
      path[3] !== "blocks" ||
      typeof path[4] !== "number" ||
      path[5] !== "text"
    ) {
      return false;
    }
    const slide = this.slides[path[2]];
    const block = slide?.children[path[4]];
    if (!slide || !block || block.type !== "text") return false;
    const slides = this.doc.getMap("presentation").get("slides") as LoroMovableList | undefined;
    const slideMap = slides?.get(path[2]) as LoroMap | undefined;
    const blocks = slideMap?.get("blocks") as LoroMovableList | undefined;
    const blockMap = blocks?.get(path[4]) as LoroMap | undefined;
    if (!blockMap || String(blockMap.get("id")) !== block.id) return false;
    const text = blockMap.get("text") as LoroText | undefined;
    if (!text) return false;
    const applied = applyTextDeltaDiff(block.text, event.diff.diff);
    block.text = applied ?? deltaFromLoroText(text);
    return true;
  }

  private applyCanvasBlockChange(event: LoroEventBatch["events"][number]): boolean {
    const path = event.path as (string | number)[];
    if (
      path[0] !== "presentation" ||
      path[1] !== "slides" ||
      typeof path[2] !== "number" ||
      path[3] !== "blocks" ||
      typeof path[4] !== "number"
    ) {
      return false;
    }
    const slide = this.slides[path[2]];
    if (!slide || !slide.children[path[4]]) return false;
    const slides = this.doc.getMap("presentation").get("slides") as LoroMovableList | undefined;
    const slideMap = slides?.get(path[2]) as LoroMap | undefined;
    const blocks = slideMap?.get("blocks") as LoroMovableList | undefined;
    const blockMap = blocks?.get(path[4]) as LoroMap | undefined;
    if (!blockMap) return false;
    try {
      const next = readCanvasMap(blockMap);
      if (next.id !== slide.children[path[4]].id) return false;
      slide.children[path[4]] = next;
      this.geometryRevision += 1;
      this.railDirty = true;
      return true;
    } catch {
      return false;
    }
  }

  private applyCanvasSlideChange(event: LoroEventBatch["events"][number]): boolean {
    const path = event.path as (string | number)[];
    if (
      event.diff.type !== "map" ||
      path[0] !== "presentation" ||
      path[1] !== "slides" ||
      typeof path[2] !== "number" ||
      path.length !== 3
    ) {
      return false;
    }
    const slide = this.slides[path[2]];
    if (!slide) return false;
    const slides = this.doc.getMap("presentation").get("slides") as LoroMovableList | undefined;
    const slideMap = slides?.get(path[2]) as LoroMap | undefined;
    if (!slideMap) return false;
    try {
      const next = readSlideMap(slideMap);
      if (next.id !== slide.id) return false;
      this.slides[path[2]] = next;
      this.geometryRevision += 1;
      this.railDirty = true;
      return true;
    } catch {
      return false;
    }
  }

  private refresh(): void {
    if (this.destroyed) return;
    // A fresh snapshot replaces the block objects, so every derived geometry
    // entry must be rebuilt. The rail only depends on slide order and block
    // geometry, so it is invalidated here instead of on every text render.
    this.railDirty = true;
    this.geometryRevision += 1;
    this.snapshot = materializeSnapshot(this.doc, this.documentId, "presentation");
    this.slides = this.snapshot.blocks.filter((block): block is Page => block.type === "page");
    if (!this.activeSlideId || !this.slides.some((slide) => slide.id === this.activeSlideId)) {
      this.activeSlideId = this.slides[0]?.id ?? null;
    }
    // Validate against the freshly materialized slide, not the derived index:
    // flatById is only rebuilt inside render(), so a block inserted this frame
    // would otherwise look missing and cancel the edit we just started.
    if (this.activeText) {
      const block = this.findBlockBeforeRender(this.activeText.blockId);
      if (!block || block.type !== "text") {
        this.activeText = null;
        this.editing = false;
      } else {
        const length = this.textLength(block);
        const anchor = clamp(this.activeText.anchor, 0, length);
        const focus = clamp(this.activeText.focus, 0, length);
        if (anchor !== this.activeText.anchor || focus !== this.activeText.focus) {
          this.activeText = { ...this.activeText, anchor, focus };
        }
      }
    }
    if (this.selectedIds.length > 0) {
      this.selectedIds = this.selectedIds.filter((id) => this.flatBlockExistsBeforeRender(id));
    }
    if (
      this.croppingImage &&
      (!this.cropBlockId || !this.findBlockBeforeRender(this.cropBlockId))
    ) {
      this.croppingImage = false;
      this.cropBlockId = null;
      this.cropDraft = null;
      this.cropOriginal = null;
      this.cropGesture = null;
    }
    if (this.contextMenu?.kind === "object" && this.selectedIds.length === 0) {
      this.contextMenu = null;
    }
    this.render();
    this.emitState();
    this.playSlideTransition();
    if (this.editing) this.focusTextInput();
  }

  private stopSlideTransition(): void {
    if (this.slideAnimationFrame !== null) {
      cancelAnimationFrame(this.slideAnimationFrame);
      this.slideAnimationFrame = null;
    }
    if (this.slideTransitionMask) {
      if (this.slideContainer) this.slideContainer.mask = null;
      this.slideTransitionMask.destroy();
      this.slideTransitionMask = null;
    }
    const container = this.slideContainer;
    if (container) {
      container.x = this.originX;
      container.y = this.originY;
      container.scale.set(this.scale);
      container.alpha = 1;
    }
  }

  private playSlideTransition(): void {
    if (!this.pendingSlideTransition) return;
    this.pendingSlideTransition = false;
    this.stopEntrance();
    const container = this.slideContainer;
    if (!container || typeof window === "undefined") return;
    const transition = this.pendingTransition ?? this.activeSlide()?.props.transition ?? "fade";
    this.pendingTransition = null;
    if (transition === "none" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      this.stopSlideTransition();
      this.slideDirection = 0;
      return;
    }
    this.stopSlideTransition();
    const direction = this.slideDirection;
    this.slideDirection = 0;
    const targetX = this.originX;
    const targetY = this.originY;
    const targetScale = this.scale;
    const isWipe = transition === "wipe";
    const base = { x: targetX, y: targetY, scale: targetScale };
    if (isWipe) {
      const mask = new Graphics();
      this.slideLayer.addChild(mask);
      this.slideTransitionMask = mask;
      container.mask = mask;
      mask
        .rect(
          direction < 0 ? targetX + SLIDE_WIDTH * targetScale : targetX,
          targetY,
          0,
          SLIDE_HEIGHT * targetScale,
        )
        .fill({ color: 0xffffff });
    } else {
      const first = slideTransitionFrame(transition, direction, 0, base);
      container.x = first.x;
      container.y = first.y;
      container.scale.set(first.scale);
      container.alpha = first.alpha;
    }
    const duration = transition === "wipe" ? 260 : transition === "zoom" ? 240 : 210;
    const started = performance.now();
    const step = (now: number) => {
      if (this.destroyed) return;
      const progress = Math.min(1, (now - started) / duration);
      const frame = slideTransitionFrame(transition, direction, progress, base);
      if (isWipe) {
        if (this.slideTransitionMask) {
          const fullWidth = SLIDE_WIDTH * targetScale;
          const width = fullWidth * frame.wipe;
          const x = direction < 0 ? targetX + fullWidth - width : targetX;
          this.slideTransitionMask
            .clear()
            .rect(x, targetY, width, SLIDE_HEIGHT * targetScale)
            .fill({ color: 0xffffff });
        }
      } else {
        container.x = frame.x;
        container.y = frame.y;
        container.scale.set(frame.scale);
        container.alpha = frame.alpha;
      }
      this.stage.render();
      if (progress < 1) {
        this.slideAnimationFrame = requestAnimationFrame(step);
      } else {
        this.slideAnimationFrame = null;
        this.stopSlideTransition();
        this.stage.render();
        if (this.presenting) this.playEntrance();
      }
    };
    this.slideAnimationFrame = requestAnimationFrame(step);
  }

  private stopEntrance(): void {
    if (this.entranceFrame !== null) cancelAnimationFrame(this.entranceFrame);
    this.entranceFrame = null;
    for (const entry of this.entranceEntries) {
      entry.container.alpha = 1;
      entry.container.y = entry.y;
    }
    this.entranceEntries = [];
  }

  private playEntrance(): void {
    if (!this.presenting || this.destroyed) return;
    const slide = this.activeSlide();
    if (!slide || slide.children.length === 0) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    this.stopEntrance();
    const entries: { container: Container; y: number }[] = [];
    for (const block of slide.children) {
      const container = this.blockViews.get(block.id);
      if (!container) continue;
      entries.push({ container, y: container.y });
      container.alpha = 0;
      container.y += 14;
    }
    if (entries.length === 0) return;
    this.entranceEntries = entries;
    const started = performance.now();
    const duration = 280;
    const stagger = 26;
    const step = (now: number) => {
      if (this.destroyed) return;
      let active = false;
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        const progress = Math.min(1, Math.max(0, (now - started - index * stagger) / duration));
        if (progress >= 1) {
          entry.container.alpha = 1;
          entry.container.y = entry.y;
          continue;
        }
        active = true;
        const eased = 1 - (1 - progress) ** 3;
        entry.container.alpha = eased;
        entry.container.y = entry.y + 14 * (1 - eased);
      }
      this.stage.render();
      if (active) {
        this.entranceFrame = requestAnimationFrame(step);
      } else {
        this.entranceFrame = null;
        this.entranceEntries = [];
      }
    };
    this.entranceFrame = requestAnimationFrame(step);
  }

  private executeSeparate(command: DocumentCommand) {
    this.undoManager.setMergeInterval(0);
    try {
      return executeCommand(this.doc, command);
    } finally {
      this.undoManager.setMergeInterval(UNDO_MERGE_INTERVAL_MS);
    }
  }

  private flatBlockExistsBeforeRender(id: string): boolean {
    return this.findBlockBeforeRender(id) !== null;
  }

  private findBlockBeforeRender(id: string): CanvasBlock | null {
    const slide = this.activeSlide();
    if (!slide) return null;
    const search = (blocks: CanvasBlock[]): CanvasBlock | null => {
      for (const block of blocks) {
        if (block.id === id) return block;
        if (block.type === "group") {
          const nested = search(block.children);
          if (nested) return nested;
        }
      }
      return null;
    };
    return search(slide.children);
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
      compact: this.compact,
    });
    const effective = this.presenting ? fit : (this.userView ?? fit);
    this.scale = effective.scale;
    this.originX = effective.x;
    this.originY = effective.y;
    this.stopEntrance();
    this.stopSlideTransition();
  }

  private applyView(view: ViewportRect): void {
    this.userView = view;
    this.scale = view.scale;
    this.originX = view.x;
    this.originY = view.y;
    this.applyViewportRender();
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
    this.rail.visible = !this.presenting;
    this.background.clear();
    if (this.presenting) {
      this.background.rect(0, 0, this.stage.width, this.stage.height).fill({ color: 0x2a332a });
    } else {
      this.background.rect(0, 0, this.stage.width, this.stage.height).fill({ color: 0xf8f9f5 });
      const railWidth = this.railCollapsed ? 0 : RAIL_WIDTH;
      if (railWidth > 0) this.background.rect(railWidth, 0, 1, this.stage.height).fill({ color: 0xe1e6df });
    }
    const slide = this.activeSlide();
    // The slide layer is a persistent tree: block containers are cached by
    // block id and reused across frames, so an edit or a scroll updates a
    // handful of containers instead of destroying and rebuilding the slide.
    for (let index = this.slideLayer.children.length - 1; index >= 0; index -= 1) {
      const child = this.slideLayer.children[index];
      if (child === this.slideContainer || child === this.slideTransitionMask) continue;
      this.slideLayer.removeChild(child);
      child.destroy({ children: true });
    }
    if (!this.slideContainer) {
      this.slideContainer = new Container();
      this.slideBackground = new Graphics();
      this.slideContainer.addChild(this.slideBackground);
    }
    const slideContainer = this.slideContainer;
    if (slideContainer.parent !== this.slideLayer) this.slideLayer.addChild(slideContainer);
    if (this.slideAnimationFrame === null && !this.slideTransitionMask) {
      slideContainer.x = this.originX;
      slideContainer.y = this.originY;
      slideContainer.scale.set(this.scale);
      slideContainer.alpha = 1;
    }
    slideContainer.visible = true;
    this.overlay.clear();
    // flat/flatById/sceneIndex are a derived geometry index. Rebuilding them
    // costs a matrix multiply plus an RBush insert per block, so only do it
    // when the scene geometry can actually have changed. Viewport, chrome,
    // focus and asynchronous texture loads leave it untouched.
    const geometryDirty =
      this.renderedGeometryRevision !== this.geometryRevision ||
      this.renderedFlatSlideId !== (slide?.id ?? "");
    if (geometryDirty) {
      this.renderedGeometryRevision = this.geometryRevision;
      this.renderedFlatSlideId = slide?.id ?? "";
      this.flatById.clear();
      this.sceneIndex.clear();
    }
    this.blockLayouts.clear();
    this.activeRenderIds = new Set<string>();
    if (!slide) {
      this.slideBackground?.clear();
      return;
    }
    this.slideBackground
      ?.clear()
      .rect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
      .fill({ color: parseInt(slide.props.background.slice(1), 16) })
      .stroke({ color: 0xe1e6df, width: 1 / this.scale });

    if (!this.presenting && !this.railCollapsed && this.railDirty) {
      this.renderRail();
      this.railDirty = false;
    }

    if (!this.slideEmptyHint) {
      this.slideEmptyHint = new Container();
      const emptyKicker = createText({
        text: "EMPTY STAGE",
        style: { fontFamily: "Fragment Mono, monospace", fontSize: 11, fill: 0xa5ac9f, letterSpacing: 1.4 },
      });
      emptyKicker.x = SLIDE_WIDTH / 2 - emptyKicker.width / 2;
      emptyKicker.y = SLIDE_HEIGHT / 2 - 28;
      this.slideEmptyHint.addChild(emptyKicker);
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
      this.slideEmptyHint.addChild(emptyTitle);
      const emptyHint = createText({
        text: "Add text, a shape or an image from the toolbar above.",
        style: { fontFamily: "Inter, sans-serif", fontSize: 14, fill: 0x6b7860 },
      });
      emptyHint.x = SLIDE_WIDTH / 2 - emptyHint.width / 2;
      emptyHint.y = SLIDE_HEIGHT / 2 + 52;
      this.slideEmptyHint.addChild(emptyHint);
    }
    this.slideEmptyHint.visible = !this.presenting && slide.children.length === 0;
    if (this.slideEmptyHint.visible) slideContainer.addChild(this.slideEmptyHint);

    slide.children.forEach((block, index) => {
      this.drawBlock(slideContainer, block, null, slide.id, 0, undefined, index);
    });

    if (geometryDirty) this.buildFlat(slide);
    this.recycleInactiveBlockViews();
    if (!this.presenting) this.renderSelection();
    this.renderEditingOverlay();
    this.renderDragGhost();
    this.stage.render();
  }

  /**
   * Releases block containers that are not part of the slide being drawn.
   * Only the active slide's tree is retained; deleted or re-created blocks
   * are dropped here instead of leaking their containers.
   */
  private recycleInactiveBlockViews(): void {
    for (const [id, container] of this.blockViews) {
      if (this.activeRenderIds.has(id)) continue;
      if (container.parent) container.parent.removeChild(container);
      this.blockSignatures.delete(id);
      this.blockViewIds.delete(container);
      this.blockViews.delete(id);
      container.destroy({ children: true });
    }
  }

  private blockContentSignature(block: CanvasBlock): string {
    // Only fields that change what is drawn inside the container belong here.
    // Transform is excluded because applyBlockTransform updates it every frame;
    // including it would rebuild the subtree on every drag preview.
    const geometry = `${block.transform.width}\u0000${block.transform.height}`;
    switch (block.type) {
      case "text":
        return `text\u0000${block.props.variant}\u0000${block.props.fontSize}\u0000${block.props.fontFamily}\u0000${block.props.horizontalAlign}\u0000${block.props.verticalAlign}\u0000${block.props.bulletLevel}\u0000${block.style.fill ?? ""}\u0000${geometry}\u0000${textDeltaKey(block.text)}`;
      case "shape":
        return `shape\u0000${block.props.shapeKind}\u0000${block.style.fill ?? ""}\u0000${block.style.stroke ?? ""}\u0000${block.style.strokeWidth ?? 0}\u0000${block.style.opacity}\u0000${geometry}`;
      case "image": {
        const crop = block.props.crop
          ? `${block.props.crop.x}\u0000${block.props.crop.y}\u0000${block.props.crop.width}\u0000${block.props.crop.height}`
          : "";
        const cropEditing = this.croppingImage && block.id === this.cropBlockId ? 1 : 0;
        return `image\u0000${block.props.src}\u0000${block.props.fit}\u0000${crop}\u0000${cropEditing}\u0000${this.textures.has(block.props.src) ? 1 : 0}\u0000${geometry}`;
      }
      case "media": {
        const poster = block.props.poster ?? "";
        const posterReady = poster ? (this.textures.has(poster) ? 1 : 0) : "";
        return `media\u0000${block.props.mediaKind}\u0000${block.props.src}\u0000${block.props.fit}\u0000${block.props.loop}\u0000${block.props.muted}\u0000${block.props.autoplay}\u0000${this.mediaPlaying.has(block.id) ? 1 : 0}\u0000${this.textures.has(block.props.src) ? 1 : 0}\u0000${posterReady}\u0000${geometry}`;
      }
      case "group":
        return `group\u0000${block.children.length}\u0000${block.style.opacity}`;
    }
  }

  /**
   * Reuses the container cached for `block` when its drawn content is
   * unchanged: only the transform is refreshed and the cached subtree is
   * kept, so scrolling, viewport changes and drag previews on untouched
   * blocks cost one transform update instead of a full subtree rebuild.
   */
  private takeBlockView(
    parent: Container,
    block: CanvasBlock,
    slot: number,
  ): { container: Container; rebuilt: boolean } {
    const signature = this.blockContentSignature(block);
    // Index 0 of the slide container is the background layer.
    const childSlot = slot + 1;
    const cached = this.blockViews.get(block.id);
    if (cached && this.blockSignatures.get(block.id) === signature) {
      if (cached.parent !== parent) {
        cached.removeFromParent();
        parent.addChildAt(cached, childSlot);
      } else if (cached.parent.getChildIndex(cached) !== childSlot) {
        parent.setChildIndex(cached, childSlot);
      }
      this.activeRenderIds.add(block.id);
      return { container: cached, rebuilt: false };
    }
    if (cached && block.type === "text") {
      const meta = this.textViews.get(cached);
      if (meta && meta.frameKey === this.textFrameKey(block)) {
        if (cached.parent !== parent) {
          cached.removeFromParent();
          parent.addChildAt(cached, childSlot);
        } else if (cached.parent.getChildIndex(cached) !== childSlot) {
          parent.setChildIndex(cached, childSlot);
        }
        this.updateTextView(cached, block, meta);
        this.blockSignatures.set(block.id, signature);
        this.activeRenderIds.add(block.id);
        return { container: cached, rebuilt: false };
      }
    }
    const container = new Container();
    if (cached) {
      // The block's content changed: replace its view instead of leaving the
      // stale container in the display list (it would keep rendering, e.g. an
      // empty-state placeholder under real text, and leak one view per edit).
      this.blockViewIds.delete(cached);
      cached.removeFromParent();
      cached.destroy({ children: true });
    }
    this.blockViews.set(block.id, container);
    this.blockViewIds.set(container, block.id);
    this.blockSignatures.set(block.id, signature);
    parent.addChildAt(container, childSlot);
    this.activeRenderIds.add(block.id);
    return { container, rebuilt: true };
  }

  private drawBlock(
    parent: Container,
    block: CanvasBlock,
    parentId: string | null,
    _topLevelId: string,
    depth: number,
    _parentWorld: Matrix2D | undefined,
    slot = 0,
  ): void {
    const transform = this.transformOf(block);
    const { container, rebuilt } = this.takeBlockView(parent, block, slot);
    this.applyBlockTransform(container, block, transform);
    if (block.type === "group") {
      block.children.forEach((child, index) => {
        this.drawBlock(container, child, block.id, block.id, depth + 1, undefined, index);
      });
      this.pruneChildren(container, block.children.length);
      return;
    }
    if (rebuilt) this.buildBlockContent(container, block);
    else if (block.type === "text") {
      // blockLayouts is cleared every render, so a reused view must re-register
      // its layout: hit testing, caret and selection all read this map, and an
      // idle frame would otherwise report "no text geometry" for every block.
      const cached = this.textLayoutCache.get(block.id);
      if (cached) this.blockLayouts.set(block.id, cached.layout);
    }
  }

  /** Drops cached children that no longer belong to `parent`. */
  private pruneChildren(parent: Container, keep: number): void {
    for (let index = parent.children.length - 1; index >= keep; index -= 1) {
      const child = parent.children[index];
      const id = this.blockViewIds.get(child);
      if (id !== undefined) {
        this.blockViews.delete(id);
        this.blockSignatures.delete(id);
        this.blockViewIds.delete(child);
      }
      parent.removeChildAt(index);
      child.destroy({ children: true });
    }
  }

  private textFrameKey(block: CanvasTextBlock): string {
    return [
      block.props.variant,
      block.props.fontSize,
      block.props.fontFamily,
      block.props.horizontalAlign,
      block.props.verticalAlign,
      block.props.bulletLevel,
      block.style.fill ?? "",
      block.transform.width,
      block.transform.height,
    ].join("\u0000");
  }

  private layoutForTextBlock(block: CanvasTextBlock): RichTextLayout {
    const maxWidth = Math.max(20, block.transform.width - TEXT_PADDING_X * 2);
    const style = canvasVariantStyle(
      block.props.variant,
      block.props.fontSize,
      block.props.fontFamily,
      block.props.horizontalAlign,
      maxWidth,
    );
    if (block.style.fill) style.textColor = block.style.fill;
    const key = `${block.props.variant}\u0000${block.props.fontSize}\u0000${block.props.fontFamily}\u0000${block.props.horizontalAlign}\u0000${block.style.fill ?? ""}\u0000${maxWidth}\u0000${textDeltaKey(block.text)}`;
    const cached = this.textLayoutCache.get(block.id);
    const layout = layoutRichTextIncremental(
      block.text,
      style,
      maxWidth,
      this.measure,
      cached?.layout,
    );
    if (!cached || cached.key !== key) {
      this.textLayoutCache.set(block.id, { key, layout });
    }
    this.blockLayouts.set(block.id, layout);
    return layout;
  }

  private createTextPlaceholder(block: CanvasTextBlock, offsetY: number): Text {
    const placeholder = createText({
      text: "Type something",
      style: {
        fontFamily: block.props.fontFamily === "mono" ? "JetBrains Mono" : "Inter",
        fontSize: block.props.fontSize,
        fill: 0xa5ac9f,
      },
    });
    fitText(placeholder, Math.max(0, block.transform.width - TEXT_PADDING_X * 2));
    placeholder.x = TEXT_PADDING_X;
    placeholder.y = TEXT_PADDING_Y + offsetY;
    return placeholder;
  }

  private createTextView(container: Container, block: CanvasTextBlock): TextViewMeta {
    const layout = this.layoutForTextBlock(block);
    const offsetY = this.textOffsetY(block, layout.height);
    const window = this.textLineWindow(block, layout, offsetY);
    const display = createRichTextDisplay(layout, {
      resolution: this.stage.app.renderer.resolution,
      firstLine: window.first,
      lastLine: window.last,
    });
    display.x = TEXT_PADDING_X;
    display.y = TEXT_PADDING_Y + offsetY;
    container.addChild(display);
    const placeholder = layout.text.length === 0 ? this.createTextPlaceholder(block, offsetY) : null;
    if (placeholder) container.addChild(placeholder);
    const meta: TextViewMeta = {
      display,
      layout,
      frameKey: this.textFrameKey(block),
      placeholder,
    };
    this.textViews.set(container, meta);
    return meta;
  }

  private updateTextView(container: Container, block: CanvasTextBlock, meta: TextViewMeta): void {
    const layout = this.layoutForTextBlock(block);
    const offsetY = this.textOffsetY(block, layout.height);
    const window = this.textLineWindow(block, layout, offsetY);
    updateRichTextDisplay(meta.display, layout, {
      resolution: this.stage.app.renderer.resolution,
      firstLine: window.first,
      lastLine: window.last,
    });
    meta.display.x = TEXT_PADDING_X;
    meta.display.y = TEXT_PADDING_Y + offsetY;
    meta.layout = layout;
    if (layout.text.length === 0) {
      if (!meta.placeholder) {
        meta.placeholder = this.createTextPlaceholder(block, offsetY);
        container.addChild(meta.placeholder);
      }
      meta.placeholder.visible = true;
      meta.placeholder.x = TEXT_PADDING_X;
      meta.placeholder.y = TEXT_PADDING_Y + offsetY;
    } else if (meta.placeholder) {
      meta.placeholder.visible = false;
    }
  }

  private textOverflows(block: CanvasTextBlock, layout: RichTextLayout): boolean {
    return layout.height + TEXT_PADDING_Y * 2 > block.transform.height + 0.5;
  }

  private textLineWindow(
    block: CanvasTextBlock,
    layout: RichTextLayout,
    offsetY: number,
  ): { first: number; last: number } {
    // While editing, keep the full text visible so the caret and IME preview
    // never disappear behind the frame. On blur the overflow is clipped and
    // the inspector flags it.
    if (this.activeText?.blockId === block.id) {
      return { first: 0, last: layout.lines.length - 1 };
    }
    const top = -offsetY;
    const bottom = block.transform.height - TEXT_PADDING_Y - offsetY;
    let first = 0;
    while (first < layout.lines.length) {
      const line = layout.lines[first];
      if (!line || line.y >= top - 0.5) break;
      first += 1;
    }
    let last = layout.lines.length - 1;
    while (last >= first) {
      const line = layout.lines[last];
      if (!line || line.y + line.height <= bottom + 0.5) break;
      last -= 1;
    }
    return { first, last };
  }

  private buildBlockContent(container: Container, block: CanvasBlock): void {
    if (block.type === "group") return;
    if (block.type === "text") {
      this.createTextView(container, block);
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
        if (block.props.shapeKind === "arrow") {
          const head = Math.max(8, Math.min(22, height * 0.6, width * 0.25));
          shape
            .poly([
              width,
              height / 2,
              width - head,
              height / 2 - head * 0.55,
              width - head,
              height / 2 + head * 0.55,
            ])
            .fill({ color: stroke, alpha: block.style.opacity });
        }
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
        const width = block.transform.width;
        const height = block.transform.height;
        const editingCrop = this.croppingImage && block.id === this.cropBlockId;
        if (editingCrop) {
          const content = containRect(texture.width, texture.height, width, height);
          const sprite = new Sprite(texture);
          sprite.width = content.width;
          sprite.height = content.height;
          sprite.x = content.x;
          sprite.y = content.y;
          container.addChild(sprite);
        } else if (block.props.crop) {
          const crop = block.props.crop;
          const base = texture.frame;
          const frame = new Rectangle(
            base.x + crop.x * base.width,
            base.y + crop.y * base.height,
            Math.max(1, crop.width * base.width),
            Math.max(1, crop.height * base.height),
          );
          const sprite = new Sprite(new Texture({ source: texture.source, frame }));
          sprite.width = width;
          sprite.height = height;
          container.addChild(sprite);
        } else {
          const sprite = new Sprite(texture);
          const scale = block.props.fit === "cover"
            ? Math.max(width / texture.width, height / texture.height)
            : Math.min(width / texture.width, height / texture.height);
          sprite.width = texture.width * scale;
          sprite.height = texture.height * scale;
          sprite.x = (width - sprite.width) / 2;
          sprite.y = (height - sprite.height) / 2;
          container.addChild(sprite);
        }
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
        fitText(placeholder, Math.max(0, block.transform.width - 32));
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
        fitText(title, Math.max(0, width - 98));
        title.x = 82;
        title.y = 24;
        container.addChild(title);
        const label = createText({
          text: this.mediaLabel(block.props.src),
          style: { fontFamily: "Inter, sans-serif", fontSize: 16, fill: 0x2b390a },
        });
        fitText(label, Math.max(0, width - 100));
        label.x = 82;
        label.y = 44;
        container.addChild(label);
        const progressY = Math.max(72, label.y + label.height + 8);
        if (progressY <= height - 10) {
          container.addChild(
            new Graphics()
              .rect(82, progressY, Math.max(20, width - 100), 2)
              .fill({ color: 0xc5ccb6 }),
          );
        }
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
          fitText(placeholder, Math.max(0, width - 36));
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

  private applyBlockTransform(container: Container, block: CanvasBlock, transform: Transform): void {
    const naturalWidth = block.type === "group" ? block.props.naturalWidth : block.transform.width;
    const naturalHeight = block.type === "group" ? block.props.naturalHeight : block.transform.height;
    container.pivot.set(naturalWidth / 2, naturalHeight / 2);
    container.position.set(transform.x + transform.width / 2, transform.y + transform.height / 2);
    container.rotation = (transform.rotation * Math.PI) / 180;
    container.scale.set(
      (transform.flipX ? -1 : 1) * (transform.width / Math.max(1, naturalWidth)),
      (transform.flipY ? -1 : 1) * (transform.height / Math.max(1, naturalHeight)),
    );
  }

  private updateSceneEntry(entry: FlatCanvas): void {
    const bounds = transformedAabb(entry.world, entry.width, entry.height);
    this.sceneIndex.update({
      ...bounds,
      id: entry.block.id,
      z: entry.z,
      parentId: entry.parentId,
      world: entry.world,
      width: entry.width,
      height: entry.height,
    });
  }

  private applyPreviewTransform(id: string, transform: Transform): boolean {
    const entry = this.flatById.get(id);
    if (!entry) return false;
    const block = entry.block;
    const parent = entry.parentId ? this.flatById.get(entry.parentId) : null;
    const parentWorld = parent?.world ?? { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
    entry.world = multiply(parentWorld, localMatrix(transform, entry.width, entry.height));
    const container = this.blockViews.get(id);
    if (container) this.applyBlockTransform(container, block, transform);
    this.updateSceneEntry(entry);
    this.updatePreviewDescendants(block, entry.world);
    return true;
  }

  private updatePreviewDescendants(block: CanvasBlock, parentWorld: Matrix2D): void {
    if (block.type !== "group") return;
    for (const child of block.children) {
      const childEntry = this.flatById.get(child.id);
      if (!childEntry) continue;
      const childTransform = this.transformOf(child);
      childEntry.world = multiply(parentWorld, localMatrix(childTransform, childEntry.width, childEntry.height));
      const container = this.blockViews.get(child.id);
      if (container) this.applyBlockTransform(container, child, childTransform);
      this.updateSceneEntry(childEntry);
      this.updatePreviewDescendants(child, childEntry.world);
    }
  }

  private applyPreviewRender(): void {
    for (const [id, transform] of this.previews) {
      this.applyPreviewTransform(id, transform);
    }
    this.applyOverlayRender();
  }

  private applyViewportRender(): void {
    const container = this.slideContainer;
    if (!container) {
      this.render();
      return;
    }
    container.x = this.originX;
    container.y = this.originY;
    container.scale.set(this.scale);
    this.applyOverlayRender();
  }

  private applyOverlayRender(): void {
    this.overlay.clear();
    this.marqueeLayer.clear();
    this.renderSelection();
    this.renderEditingOverlay();
    this.renderDragGhost();
    this.stage.render();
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
    // `z` is just the depth-first paint order; a counter replaces the old
    // `flat` array, which existed only to hand out `flat.length`.
    let z = 0;
    const walk = (blocks: CanvasBlock[], parentWorld: Matrix2D, parentId: string | null, topLevelId: string, depth: number) => {
      for (const block of blocks) {
        const transform = this.transformOf(block);
        const naturalWidth = block.type === "group" ? block.props.naturalWidth : block.transform.width;
        const naturalHeight = block.type === "group" ? block.props.naturalHeight : block.transform.height;
        const local = localMatrix(transform, naturalWidth, naturalHeight);
        const world = multiply(parentWorld, local);
        const top = parentId === null ? block.id : topLevelId;
        const entry: FlatCanvas = {
          block,
          parentId,
          topLevelId: top,
          depth,
          z,
          world,
          width: naturalWidth,
          height: naturalHeight,
        };
        z += 1;
        this.flatById.set(block.id, entry);
        const bounds = transformedAabb(world, naturalWidth, naturalHeight);
        this.sceneIndex.insert({
          ...bounds,
          id: block.id,
          z: entry.z,
          parentId,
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

  private railViewportHeight(): number {
    return Math.max(0, this.stage.height - RAIL_CARD_TOP - 24 - RAIL_FOOTER);
  }

  private ensureRailVisible(index: number): void {
    const viewport = this.railViewportHeight();
    const top = index * RAIL_CARD_PITCH;
    const bottom = top + RAIL_CARD_HEIGHT;
    if (top < this.railScrollY) this.railScrollY = top;
    else if (bottom > this.railScrollY + viewport) this.railScrollY = bottom - viewport;
    const maxScroll = Math.max(0, this.slides.length * RAIL_CARD_PITCH - viewport);
    this.railScrollY = Math.max(0, Math.min(maxScroll, this.railScrollY));
  }

  private revealActiveSlide(): void {
    const index = this.slides.findIndex((slide) => slide.id === this.activeSlideId);
    if (index < 0) return;
    const previous = this.railScrollY;
    this.ensureRailVisible(index);
    if (previous === this.railScrollY) return;
    this.railDirty = true;
    this.render();
    this.emitState();
  }

  private scheduleRailRender(): void {
    if (this.railFrame !== null || this.destroyed) return;
    this.railFrame = requestAnimationFrame(() => {
      this.railFrame = null;
      if (this.destroyed) return;
      this.railDirty = true;
      this.render();
      this.emitState();
    });
  }

  private renderRail(): void {
    if (!this.railLabel) {
      this.railLabel = createText({
        text: "SLIDES",
        style: {
          fontFamily: '"JetBrains Mono", "SFMono-Regular", monospace',
          fontSize: 9,
          fill: 0xa5ac9f,
          letterSpacing: 0.8,
        },
      });
      this.railLabel.x = 20;
      this.railLabel.y = 18;
      this.rail.addChild(this.railLabel);
    }
    const viewportHeight = this.railViewportHeight();
    this.railMaxScroll = Math.max(0, this.slides.length * RAIL_CARD_PITCH - viewportHeight);
    this.railScrollY = Math.max(0, Math.min(this.railMaxScroll, this.railScrollY));
    const firstRailIndex = Math.max(0, Math.floor(this.railScrollY / RAIL_CARD_PITCH) - 1);
    const lastRailIndex = Math.min(
      this.slides.length - 1,
      Math.ceil((this.railScrollY + viewportHeight) / RAIL_CARD_PITCH) + 1,
    );
    const visibleRailIds = new Set<string>();
    const scale = RAIL_CARD_WIDTH / SLIDE_WIDTH;
    for (let index = firstRailIndex; index <= lastRailIndex; index += 1) {
      const slide = this.slides[index];
      if (!slide) continue;
      visibleRailIds.add(slide.id);
      const y = RAIL_CARD_TOP + index * RAIL_CARD_PITCH - this.railScrollY;
      const selected = slide.id === this.activeSlideId;
      const x = 20;
      const key = `${index}:${selected ? 1 : 0}:${slide.children
        .slice(0, 10)
        .filter((block) => block.type !== "group")
        .map((block) => {
          const t = block.transform;
          const kind = block.type === "shape" ? block.style.fill ?? "" : block.type;
          return `${kind}:${t.x},${t.y},${t.width},${t.height}`;
        })
        .join("|")}`;
      let entry = this.railSlides.get(slide.id);
      if (!entry || entry.key !== key) {
        if (entry) {
          this.rail.removeChild(entry.root);
          entry.root.cacheAsTexture(false);
          entry.root.destroy({ children: true });
          this.railNumbers.delete(slide.id);
        }
        const root = new Container();
        root.addChild(
          new Graphics()
            .roundRect(x - 8, y - 6, RAIL_CARD_WIDTH + 16, RAIL_CARD_HEIGHT + 12, 8)
            .fill({ color: selected ? 0xfdfefb : 0xeff2e8, alpha: selected ? 1 : 0.7 }),
        );
        root.addChild(
          new Graphics()
            .rect(x, y, RAIL_CARD_WIDTH, RAIL_CARD_HEIGHT)
            .fill({ color: 0xfdfefb })
            .stroke({ color: selected ? 0x2b6b5e : 0xc5ccb6, width: selected ? 2 : 1 }),
        );
        for (const block of slide.children.slice(0, 10)) {
          if (block.type === "group") continue;
          const transform = block.transform;
          const color =
            block.type === "shape"
              ? parseInt((block.style.fill ?? "#eff2e8").slice(1), 16)
              : block.type === "text"
                ? 0xc5ccb6
                : 0xeff2e8;
          root.addChild(
            new Graphics()
              .rect(
                x + Math.max(0, transform.x * scale),
                y + Math.max(0, transform.y * scale),
                Math.max(2, transform.width * scale),
                Math.max(2, transform.height * scale),
              )
              .fill({ color, alpha: block.type === "text" ? 0.6 : 0.9 }),
          );
        }
        root.addChild(this.railNumber(slide.id, index + 1, selected, x, y));
        entry = { root, key, baseY: y };
        this.railSlides.set(slide.id, entry);
        this.rail.addChild(root);
        root.cacheAsTexture(true);
      } else {
        entry.root.y = y - entry.baseY;
      }
      entry.root.alpha = 1;
      const number = this.railNumbers.get(slide.id);
      if (number) number.text = String(index + 1);
      entry.root.visible = true;
    }
    for (const [id, entry] of this.railSlides) {
      if (visibleRailIds.has(id)) continue;
      this.rail.removeChild(entry.root);
      entry.root.cacheAsTexture(false);
      entry.root.destroy({ children: true });
      this.railSlides.delete(id);
      this.railNumbers.delete(id);
    }
    if (!this.railDropLine) {
      this.railDropLine = new Graphics();
      this.rail.addChild(this.railDropLine);
    }
    const drop = this.railDropLine;
    drop.clear();
    if (this.railDrag?.active) {
      const dragged = this.railSlides.get(this.railDrag.slideId);
      if (dragged) dragged.root.alpha = 0.45;
      const y =
        RAIL_CARD_TOP +
        this.railDrag.toIndex * RAIL_CARD_PITCH -
        this.railScrollY -
        7;
      drop
        .roundRect(20, y - 1, RAIL_CARD_WIDTH, 3, 1.5)
        .fill({ color: 0x2b6b5e });
      this.rail.setChildIndex(drop, this.rail.children.length - 1);
    }
  }

  private railNumber(slideId: string, label: number, selected: boolean, x: number, y: number): Text {
    const number = createText({
      text: String(label),
      style: { fontFamily: "Inter", fontSize: 10, fill: selected ? 0x2b6b5e : 0xa5ac9f },
    });
    number.x = x + 5;
    number.y = y + RAIL_CARD_HEIGHT + 1;
    this.railNumbers.set(slideId, number);
    return number;
  }

  private renderPeerOverlay(): void {
    const slideId = this.activeSlideId ?? "";
    if (this.peers.length === 0 || !slideId) {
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
        target.kind !== "canvas" ||
        target.slideId !== slideId ||
        !target.blockId
      ) {
        continue;
      }
      const entry = this.flatById.get(target.blockId);
      if (!entry) continue;
      alive.add(peer.peerId);
      const color = /^#[0-9A-Fa-f]{6}$/.test(peer.color)
        ? Number.parseInt(peer.color.slice(1), 16)
        : 0x64748b;
      const corners = this.screenCorners(entry);
      this.overlay
        .poly(corners.flatMap((point) => [point.x, point.y]))
        .stroke({ color, width: 1.8 });
      let label = this.peerLabels.get(peer.peerId);
      if (!label) {
        label = createText({
          text: "",
          style: { fontFamily: "Inter", fontSize: 10, fontWeight: 600, fill: 0xffffff },
        });
        this.peerLabels.set(peer.peerId, label);
        this.peerLayer.addChild(label);
      }
      const name = peer.name.slice(0, 24);
      if (label.text !== name) label.text = name;
      const bounds = this.screenBounds(entry);
      const labelWidth = Math.min(160, Math.max(32, label.width + 10));
      const labelX = Math.min(Math.max(4, bounds.minX), this.stage.width - labelWidth - 4);
      const labelY = Math.max(4, bounds.minY - 17);
      this.overlay.roundRect(labelX, labelY, labelWidth, 15, 3).fill({ color, alpha: 0.92 });
      label.x = labelX + 5;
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

  private renderSelection(): void {
    if (this.croppingImage) {
      this.renderCropOverlay();
      this.renderPeerOverlay();
      return;
    }
    if (this.hoveredId && !this.selectedIds.includes(this.hoveredId)) {
      const hovered = this.flatById.get(this.hoveredId);
      if (hovered) {
        const corners = this.screenCorners(hovered);
        this.overlay
          .poly(corners.flatMap((point) => [point.x, point.y]))
          .stroke({ color: 0xc5ccb6, width: 1 });
      }
    }
    if (this.selectedIds.length === 0) {
      this.renderPeerOverlay();
      return;
    }
    if (this.selectedIds.length === 1) {
      const selected = this.flatById.get(this.selectedIds[0]);
      if (!selected) {
        this.renderPeerOverlay();
        return;
      }
      this.drawSelectionBox(selected);
      this.drawHandles(selected);
      this.drawTextOverflowBadge(selected);
    } else {
      for (const id of this.selectedIds) {
        const entry = this.flatById.get(id);
        if (entry) this.drawSelectionBox(entry);
      }
      const bounds = this.multiScreenBounds(this.selectedEntries());
      if (bounds) {
        this.overlay
          .rect(bounds.minX, bounds.minY, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY)
          .stroke({ color: 0x2b6b5e, width: 1, alpha: 0.55 });
        this.drawHandlesForBounds(bounds, false);
      }
    }
    this.renderPeerOverlay();
  }

  private drawTextOverflowBadge(entry: FlatCanvas): void {
    if (entry.block.type !== "text") return;
    const layout = this.blockLayouts.get(entry.block.id);
    if (!layout || !this.textOverflows(entry.block, layout)) return;
    const point = this.screenPoint(entry, entry.width - 18, entry.height - 2);
    this.overlay
      .poly([point.x - 11, point.y, point.x, point.y, point.x, point.y - 11])
      .fill({ color: 0xb23b2e })
      .stroke({ color: 0xfdfefb, width: 1 });
  }

  private drawSelectionBox(entry: FlatCanvas): void {
    const corners = this.screenCorners(entry);
    this.overlay
      .poly(corners.flatMap((point) => [point.x, point.y]))
      .stroke({ color: 0x2b6b5e, width: 1.5 });
  }

  private renderCropOverlay(): void {
    const block = this.cropTarget();
    if (!block || !this.cropDraft) return;
    const entry = this.flatById.get(block.id);
    const texture = this.textures.get(block.props.src);
    if (!entry || !texture) return;
    const width = block.transform.width;
    const height = block.transform.height;
    const content = containRect(texture.width, texture.height, width, height);
    const crop = this.cropDraft;
    const left = content.x + crop.x * content.width;
    const top = content.y + crop.y * content.height;
    const right = left + crop.width * content.width;
    const bottom = top + crop.height * content.height;
    const quad = (x1: number, y1: number, x2: number, y2: number) => {
      const points = [
        this.screenPoint(entry, x1, y1),
        this.screenPoint(entry, x2, y1),
        this.screenPoint(entry, x2, y2),
        this.screenPoint(entry, x1, y2),
      ];
      this.overlay.poly(points.flatMap((point) => [point.x, point.y])).fill({ color: 0x0a1d08, alpha: 0.42 });
    };
    quad(0, 0, width, top);
    quad(0, bottom, width, height);
    quad(0, top, left, bottom);
    quad(right, top, width, bottom);

    const corners = [
      this.screenPoint(entry, left, top),
      this.screenPoint(entry, right, top),
      this.screenPoint(entry, right, bottom),
      this.screenPoint(entry, left, bottom),
    ];
    this.overlay
      .poly(corners.flatMap((point) => [point.x, point.y]))
      .stroke({ color: 0xfdfefb, width: 3 })
      .poly(corners.flatMap((point) => [point.x, point.y]))
      .stroke({ color: 0x2b6b5e, width: 1.5 });
    for (let index = 1; index <= 2; index += 1) {
      const x = left + (crop.width * content.width * index) / 3;
      const y = top + (crop.height * content.height * index) / 3;
      const verticalStart = this.screenPoint(entry, x, top);
      const verticalEnd = this.screenPoint(entry, x, bottom);
      const horizontalStart = this.screenPoint(entry, left, y);
      const horizontalEnd = this.screenPoint(entry, right, y);
      this.overlay
        .moveTo(verticalStart.x, verticalStart.y)
        .lineTo(verticalEnd.x, verticalEnd.y)
        .moveTo(horizontalStart.x, horizontalStart.y)
        .lineTo(horizontalEnd.x, horizontalEnd.y)
        .stroke({ color: 0xfdfefb, width: 1, alpha: 0.55 });
    }
    const size = this.compact ? 7 : 5;
    for (const point of corners) {
      this.overlay
        .rect(point.x - size, point.y - size, size * 2, size * 2)
        .fill({ color: 0xfdfefb })
        .stroke({ color: 0x2b6b5e, width: 1.5 });
    }
  }

  private cropScreenPoints(block: CanvasImageBlock, texture: Texture, crop: CropRect): {
    nw: Point;
    ne: Point;
    se: Point;
    sw: Point;
  } | null {
    const entry = this.flatById.get(block.id);
    if (!entry) return null;
    const content = containRect(texture.width, texture.height, block.transform.width, block.transform.height);
    const left = content.x + crop.x * content.width;
    const top = content.y + crop.y * content.height;
    const right = left + crop.width * content.width;
    const bottom = top + crop.height * content.height;
    return {
      nw: this.screenPoint(entry, left, top),
      ne: this.screenPoint(entry, right, top),
      se: this.screenPoint(entry, right, bottom),
      sw: this.screenPoint(entry, left, bottom),
    };
  }

  private drawHandles(entry: FlatCanvas): void {
    const points = this.screenHandlePoints(entry);
    this.drawHandleRects(points, entry.block.type === "group");
    const top = this.screenPoint(entry, entry.width / 2, 0);
    const rotate = this.screenRotatePoint(entry);
    this.overlay
      .moveTo(top.x, top.y)
      .lineTo(rotate.x, rotate.y)
      .stroke({ color: 0x2b6b5e, width: 1 });
    this.overlay.circle(rotate.x, rotate.y, 4).fill({ color: 0xfdfefb }).stroke({ color: 0x2b6b5e, width: 1.5 });
  }

  private drawHandlesForBounds(bounds: { minX: number; minY: number; maxX: number; maxY: number }, isGroup: boolean): void {
    this.drawHandleRects(this.handlePointsForBounds(bounds), isGroup);
  }

  private drawHandleRects(
    points: { handle: Handle; x: number; y: number }[],
    isGroup: boolean,
  ): void {
    const size = this.compact ? 6 : 4;
    for (const { handle, x, y } of points) {
      if (isGroup && handle !== "nw" && handle !== "ne" && handle !== "se" && handle !== "sw") continue;
      this.overlay
        .rect(x - size, y - size, size * 2, size * 2)
        .fill({ color: 0xfdfefb })
        .stroke({ color: 0x2b6b5e, width: 1.5 });
    }
  }

  private screenHandlePoints(entry: FlatCanvas): { handle: Handle; x: number; y: number }[] {
    const width = entry.width;
    const height = entry.height;
    const points: [Handle, number, number][] = [
      ["nw", 0, 0],
      ["n", width / 2, 0],
      ["ne", width, 0],
      ["e", width, height / 2],
      ["se", width, height],
      ["s", width / 2, height],
      ["sw", 0, height],
      ["w", 0, height / 2],
    ];
    return points.map(([handle, x, y]) => ({ handle, ...this.screenPoint(entry, x, y) }));
  }

  private handlePointsForBounds(bounds: { minX: number; minY: number; maxX: number; maxY: number }): { handle: Handle; x: number; y: number }[] {
    return [
      { handle: "nw", x: bounds.minX, y: bounds.minY },
      { handle: "n", x: (bounds.minX + bounds.maxX) / 2, y: bounds.minY },
      { handle: "ne", x: bounds.maxX, y: bounds.minY },
      { handle: "e", x: bounds.maxX, y: (bounds.minY + bounds.maxY) / 2 },
      { handle: "se", x: bounds.maxX, y: bounds.maxY },
      { handle: "s", x: (bounds.minX + bounds.maxX) / 2, y: bounds.maxY },
      { handle: "sw", x: bounds.minX, y: bounds.maxY },
      { handle: "w", x: bounds.minX, y: (bounds.minY + bounds.maxY) / 2 },
    ];
  }

  private screenPoint(entry: FlatCanvas, x: number, y: number): { x: number; y: number } {
    return this.slideToScreen(applyMatrix(entry.world, { x, y }));
  }

  /**
   * Rotate grip sits outside the object's local top edge, above the floating
   * selection toolbar (bar height 40 + 10 gap) so the toolbar never swallows it.
   */
  private screenRotatePoint(entry: FlatCanvas): { x: number; y: number } {
    const topLeft = this.screenPoint(entry, 0, 0);
    const topRight = this.screenPoint(entry, entry.width, 0);
    const bottomRight = this.screenPoint(entry, entry.width, entry.height);
    const bottomLeft = this.screenPoint(entry, 0, entry.height);
    const topMid = {
      x: (topLeft.x + topRight.x) / 2,
      y: (topLeft.y + topRight.y) / 2,
    };
    const center = {
      x: (topLeft.x + topRight.x + bottomRight.x + bottomLeft.x) / 4,
      y: (topLeft.y + topRight.y + bottomRight.y + bottomLeft.y) / 4,
    };
    const dx = topMid.x - center.x;
    const dy = topMid.y - center.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.001) return { x: topMid.x, y: topMid.y - 62 };
    return { x: topMid.x + (dx / length) * 62, y: topMid.y + (dy / length) * 62 };
  }

  private multiScreenBounds(entries: FlatCanvas[]): { minX: number; minY: number; maxX: number; maxY: number } | null {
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
    return { minX, minY, maxX, maxY };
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

  /** Vertical inset of the text content inside a text block, shared by draw, hit test, caret and selection. */
  private textOffsetY(block: CanvasTextBlock, layoutHeight: number): number {
    const contentHeight = Math.max(1, block.transform.height - TEXT_PADDING_Y * 2);
    if (block.props.verticalAlign === "middle") return Math.max(0, (contentHeight - layoutHeight) / 2);
    if (block.props.verticalAlign === "bottom") return Math.max(0, contentHeight - layoutHeight);
    return 0;
  }

  private renderEditingOverlay(): void {
    if (!this.activeText) return;
    const entry = this.flatById.get(this.activeText.blockId);
    if (!entry || entry.block.type !== "text") return;
    const layout = this.blockLayouts.get(entry.block.id);
    if (!layout) return;
    const start = Math.min(this.activeText.anchor, this.activeText.focus);
    const end = Math.max(this.activeText.anchor, this.activeText.focus);
    const block = entry.block;
    const contentTop = TEXT_PADDING_Y + this.textOffsetY(block, layout.height);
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
    const targetId = selected?.id ?? this.selectedIds[0] ?? null;
    const selectionKey = `${slide?.id ?? ""}\u0000${targetId ?? ""}`;
    if (selectionKey !== this.presenceKey) {
      this.presenceKey = selectionKey;
      this.onPresence(slide?.id ?? this.requireSlideId(), targetId);
    }
    this.selectionBar = this.computeSelectionBar();
    const state: PresentationUiState = {
      slides: this.slides.map((item, index) => ({ id: item.id, index })),
      activeSlideId: slide?.id ?? "",
      activeSlideIndex: this.slides.findIndex((item) => item.id === slide?.id),
      activeBackground: slide?.props.background ?? "#fdfefb",
      activeTransition: slide?.props.transition ?? "fade",
      selectedIds: [...this.selectedIds],
      selectedKind: selected?.type ?? null,
      selectedVariant: selected?.type === "text" ? selected.props.variant : null,
      selectedFontSize: selected?.type === "text" ? this.selectionFontSize(selected) : 0,
      selectedFontFamily: selected?.type === "text" ? selected.props.fontFamily : null,
      selectedHorizontalAlign: selected?.type === "text" ? selected.props.horizontalAlign : null,
      selectedVerticalAlign: selected?.type === "text" ? selected.props.verticalAlign : null,
      selectedBulletLevel: selected?.type === "text" ? selected.props.bulletLevel : 0,
      selectedFill: selected?.style.fill ?? "#0a1d08",
      selectedStroke: selected?.style.stroke ?? "#374151",
      selectedStrokeWidth: selected?.style.strokeWidth ?? 2,
      selectedShapeKind: selected?.type === "shape" ? selected.props.shapeKind : null,
      selectedImageFit: selected?.type === "image" ? selected.props.fit : null,
      selectedTextOverflow:
        selected?.type === "text"
          ? this.textOverflows(selected, this.blockLayouts.get(selected.id) ?? this.layoutForTextBlock(selected))
          : false,
      selectedImageCrop: selected?.type === "image" ? (selected.props.crop ?? null) : null,
      imageCropping: this.croppingImage,
      imageCropAvailable:
        selected?.type === "image" ? this.textures.has(selected.props.src) : false,
      selectedTransform: selected ? this.inspectorTransform(this.transformOf(selected)) : null,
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

  private inspectorTransform(transform: Transform): Transform {
    const round = (value: number) => Math.round(value * 100) / 100;
    return {
      ...transform,
      x: round(transform.x),
      y: round(transform.y),
      width: round(transform.width),
      height: round(transform.height),
      rotation: round(transform.rotation),
    };
  }

  private computeSelectionBar(): PresentationSelectionBar | null {
    if (this.presenting || this.croppingImage || this.selectedIds.length === 0) return null;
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
    const up = (event: PointerEvent) => this.pointerUp(event);
    const cancel = () => this.pointerCancel();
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
      if (this.croppingImage) {
        if (event.key === "Escape") {
          event.preventDefault();
          this.cancelImageCrop();
        } else if (event.key === "Enter") {
          event.preventDefault();
          this.commitImageCrop();
        }
        return;
      }
      if (isMod && event.key.toLowerCase() === "z" && !this.editing) {
        event.preventDefault();
        if (event.shiftKey) this.redo();
        else this.undo();
        return;
      }
      if (event.key === "Escape") {
        if (compositeTarget) return;
        if (this.cancelInteraction()) {
          event.preventDefault();
          return;
        }
        if (this.selectedIds.length > 0 || this.contextMenu) {
          event.preventDefault();
          this.selectedIds = [];
          this.contextMenu = null;
          this.hoveredId = null;
          this.hoverHandle = null;
          this.updateCursor();
          this.refresh();
        }
        return;
      }
      if (compositeTarget) return;
      if (isMod && event.key.toLowerCase() === "a") {
        event.preventDefault();
        this.selectAll();
        return;
      }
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
      if (event.key === "Enter" && !isMod && !event.shiftKey && this.selectedIds.length === 1) {
        const selected = this.selectedBlock();
        if (selected?.type === "text") {
          event.preventDefault();
          this.beginTextEditing(selected.id, this.textLength(selected));
          return;
        }
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        if (this.selectedIds.length === 0) return;
        event.preventDefault();
        this.deleteSelected();
      } else if (isMod && (event.key.toLowerCase() === "c" || event.key.toLowerCase() === "x")) {
        if (this.selectedIds.length === 0) return;
        event.preventDefault();
        if (event.key.toLowerCase() === "c") this.copySelected();
        else this.cutSelected();
      } else if (isMod && event.key.toLowerCase() === "v") {
        event.preventDefault();
        this.pasteBlocks();
      } else if (
        isMod &&
        ["b", "i", "u"].includes(event.key.toLowerCase()) &&
        this.selectedBlock()?.type === "text"
      ) {
        event.preventDefault();
        const key = event.key.toLowerCase();
        this.toggleSelectedMark(key === "b" ? "bold" : key === "i" ? "italic" : "underline");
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
    if (this.railDrag) {
      this.railDrag = null;
      this.renderRail();
      this.stage.render();
      return true;
    }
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
      // Preview worlds were folded into the cached entries; dropping the
      // previews means the index must be rebuilt from the committed
      // transforms.
      this.geometryRevision += 1;
      this.updateCursor();
      this.render();
      this.emitState();
      return true;
    }
    if (this.marquee) {
      this.selectedIds = this.marquee.base;
      this.marquee = null;
      this.refresh();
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
    if (event.pointerType === "touch") {
      this.touchPoints.set(event.pointerId, { ...screen });
      if (this.touchPoints.size >= 2) {
        event.preventDefault();
        this.beginPinch();
        return;
      }
      this.startLongPress(screen);
    } else {
      this.clearLongPress();
    }
    if (!this.railCollapsed && screen.x < RAIL_WIDTH) {
      if (event.button !== 0) return;
      event.preventDefault();
      const index = clamp(
        Math.floor((screen.y - RAIL_CARD_TOP + this.railScrollY) / RAIL_CARD_PITCH),
        0,
        this.slides.length - 1,
      );
      const slide = this.slides[index];
      if (slide) {
        this.stage.app.canvas.focus({ preventScroll: true });
        this.setActiveSlide(slide.id);
        this.railDrag = {
          slideId: slide.id,
          fromIndex: index,
          toIndex: index,
          startY: screen.y,
          active: false,
        };
      }
      return;
    }
    if (event.button === 1 || this.spaceDown || this.activeTool.kind === "hand") {
      event.preventDefault();
      this.startPan(screen);
      return;
    }
    event.preventDefault();
    if (this.croppingImage) {
      const cropHit = this.hitCrop(screen);
      if (cropHit) {
        this.clearLongPress();
        this.stage.app.canvas.focus({ preventScroll: true });
        this.startCropGesture(cropHit, screen);
        return;
      }
      this.commitImageCrop();
    }
    if (this.activeTool.kind === "text" || this.activeTool.kind === "shape") {
      if (this.activeText) this.blurText();
      this.stage.app.canvas.focus({ preventScroll: true });
      this.beginInsertion(screen);
      return;
    }
    const handle = this.hitHandle(screen, event.pointerType === "touch" ? 14 : this.compact ? 10 : 7);
    if (handle) {
      this.clearLongPress();
      this.hoverHandle = handle;
      if (this.activeText) this.blurText();
      this.stage.app.canvas.focus({ preventScroll: true });
      this.startGesture(handle, screen);
      return;
    }
    const hit = this.hitTest(screen);
    const topEntry = hit ? this.topLevelEntry(hit) : null;
    if (this.activeText) {
      if (topEntry?.block.id === this.activeText.blockId) {
        const offset = this.textOffsetAt(topEntry, screen);
        const anchor = event.shiftKey ? this.activeText.anchor : offset;
        this.activeText = { blockId: topEntry.block.id, anchor, focus: offset };
        this.lastHit = null;
        this.refresh();
        this.focusTextInput();
        return;
      }
      this.blurText();
    }
    this.stage.app.canvas.focus({ preventScroll: true });
    if (!hit) {
      this.marquee = {
        startX: screen.x,
        startY: screen.y,
        x: screen.x,
        y: screen.y,
        active: false,
        base: event.shiftKey ? [...this.selectedIds] : [],
      };
      if (!event.shiftKey && this.selectedIds.length > 0) {
        this.selectedIds = [];
        this.refresh();
      }
      return;
    }
    if (!topEntry) return;
    if (event.shiftKey) {
      this.selectedIds = this.selectedIds.includes(topEntry.block.id)
        ? this.selectedIds.filter((id) => id !== topEntry.block.id)
        : [...this.selectedIds, topEntry.block.id];
      this.refresh();
      return;
    }
    const clickedInMultiSelection =
      this.selectedIds.length > 1 && this.selectedIds.includes(topEntry.block.id);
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
      this.clearLongPress();
      this.lastHit = null;
      const text = topEntry.block.text.map((op) => op.insert).join("");
      const range = wordRangeAt(text, this.textOffsetAt(topEntry, screen));
      this.beginTextEditing(topEntry.block.id, range.start, range.end);
      return;
    }
    if (isDoubleClick && topEntry.block.type === "media") {
      this.clearLongPress();
      this.lastHit = null;
      this.selectedIds = [topEntry.block.id];
      if (this.mediaPlaying.has(topEntry.block.id)) this.pauseSelectedMedia();
      else this.playSelectedMedia();
      return;
    }
    this.startGesture(null, screen);
    if (this.gesture && clickedInMultiSelection) {
      this.gesture.collapseToId = topEntry.block.id;
    }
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
    if (
      block.type === "shape" &&
      (block.props.shapeKind === "line" || block.props.shapeKind === "arrow")
    ) {
      const minimumHitSize = 24;
      if (block.transform.height < minimumHitSize) {
        const delta = (minimumHitSize - block.transform.height) / 2;
        block.transform.y -= delta;
        block.transform.height = minimumHitSize;
      }
      if (block.transform.width < minimumHitSize) {
        const delta = (minimumHitSize - block.transform.width) / 2;
        block.transform.x -= delta;
        block.transform.width = minimumHitSize;
      }
    }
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
    if (event.pointerType === "touch" && this.touchPoints.has(event.pointerId)) {
      this.touchPoints.set(event.pointerId, { ...screen });
    }
    if (this.pinch) {
      this.updatePinch();
      return;
    }
    if (this.cropGesture) {
      this.updateCropGesture(screen);
      return;
    }
    if (this.croppingImage) {
      const cropHit = this.hitCrop(screen);
      this.stage.app.canvas.style.cursor = cropHit
        ? cropHit.kind === "move"
          ? "move"
          : this.handleCursor(cropHit.corner)
        : "default";
      return;
    }
    if (
      this.longPressStart &&
      Math.hypot(screen.x - this.longPressStart.x, screen.y - this.longPressStart.y) > 8
    ) {
      this.clearLongPress();
    }
    if (this.railDrag) {
      if (!this.railDrag.active) {
        if (Math.abs(screen.y - this.railDrag.startY) < DRAG_THRESHOLD) return;
        this.railDrag.active = true;
      }
      const index = clamp(
        Math.round((screen.y - RAIL_CARD_TOP + this.railScrollY) / RAIL_CARD_PITCH),
        0,
        this.slides.length - 1,
      );
      if (index !== this.railDrag.toIndex) {
        this.railDrag.toIndex = index;
        this.renderRail();
        this.stage.render();
      }
      return;
    }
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
      this.applyOverlayRender();
      return;
    }
    if (this.marquee) {
      const marquee = this.marquee;
      marquee.x = screen.x;
      marquee.y = screen.y;
      if (
        !marquee.active &&
        Math.hypot(marquee.x - marquee.startX, marquee.y - marquee.startY) >= 4
      ) {
        marquee.active = true;
      }
      if (marquee.active) {
        const x = Math.min(marquee.startX, marquee.x);
        const y = Math.min(marquee.startY, marquee.y);
        const width = Math.abs(marquee.x - marquee.startX);
        const height = Math.abs(marquee.y - marquee.startY);
        this.marqueeLayer
          .clear()
          .rect(x, y, width, height)
          .fill({ color: 0x2b6b5e, alpha: 0.06 })
          .stroke({ color: 0x2b6b5e, width: 1, alpha: 0.7 });
        this.stage.render();
      }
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
      const handle = this.hitHandle(screen, event.pointerType === "touch" ? 14 : this.compact ? 10 : 7);
      if (next !== this.hoveredId || handle !== this.hoverHandle) {
        this.hoveredId = next;
        this.hoverHandle = handle;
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
      this.applyViewportRender();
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
      const options = { fromCenter: event.altKey, preserveAspect: event.shiftKey };
      if (this.gesture.startBounds && this.gesture.startTransforms.size > 1) {
        const start = this.gesture.startBounds;
        const bounds = resizeBounds(start, this.gesture.handle, dx, dy, options);
        const startWidth = Math.max(1, start.maxX - start.minX);
        const startHeight = Math.max(1, start.maxY - start.minY);
        const scaleX = (bounds.maxX - bounds.minX) / startWidth;
        const scaleY = (bounds.maxY - bounds.minY) / startHeight;
        for (const [id, transform] of this.gesture.startTransforms) {
          this.previews.set(id, {
            ...transform,
            x: bounds.minX + (transform.x - start.minX) * scaleX,
            y: bounds.minY + (transform.y - start.minY) * scaleY,
            width: transform.width * scaleX,
            height: transform.height * scaleY,
          });
        }
      } else {
        for (const [id, transform] of this.gesture.startTransforms) {
          const entry = this.flatById.get(id);
          const next = entry?.block.type === "group"
            ? this.resizeGroupTransform(
                transform,
                entry.block.props.naturalWidth,
                entry.block.props.naturalHeight,
                this.gesture.handle,
                dx,
                dy,
                options,
              )
            : resizeTransform(transform, this.gesture.handle, dx, dy, options);
          this.previews.set(id, next);
        }
      }
    } else if (this.gesture.kind === "rotate") {
      const angle = (Math.atan2(point.y - this.gesture.centerY, point.x - this.gesture.centerX) * 180) / Math.PI;
      const selected = this.gesture.startTransforms.get(this.selectedIds[0]);
      if (selected) {
        const rotation = ((selected.rotation + angle - this.gesture.startAngle) % 360 + 360) % 360;
        this.previews.set(this.selectedIds[0], {
          ...selected,
          rotation: snapRotation(rotation, 15, 4, event.shiftKey),
        });
      }
    }
    this.applyPreviewRender();
  }

  private pointerCancel(): void {
    this.touchPoints.clear();
    this.pinch = null;
    this.cropGesture = null;
    this.clearLongPress();
    this.cancelInteraction();
  }

  private pointerUp(event?: PointerEvent): void {
    if (this.cropGesture) {
      this.cropGesture = null;
      if (this.cropBlockId && this.cropDraft) this.writeCrop(this.cropBlockId, this.cropDraft);
      this.updateCursor();
      this.refresh();
      return;
    }
    if (event?.pointerType === "touch") {
      this.touchPoints.delete(event.pointerId);
      this.clearLongPress();
      if (this.pinch) {
        if (this.touchPoints.size < 2) {
          this.pinch = null;
          this.updateCursor();
        }
        return;
      }
    }
    if (this.railDrag) {
      const drag = this.railDrag;
      this.railDrag = null;
      if (drag.active && drag.toIndex !== drag.fromIndex) {
        this.executeSeparate({
          kind: "moveSlide",
          slideId: drag.slideId,
          toIndex: drag.toIndex,
        });
      }
      this.refresh();
      return;
    }
    if (this.pendingInsert) {
      this.finishInsertion();
      return;
    }
    if (this.marquee) {
      const marquee = this.marquee;
      this.marquee = null;
      if (marquee.active) {
        const start = this.screenToSlide({ x: marquee.startX, y: marquee.startY });
        const current = this.screenToSlide({ x: marquee.x, y: marquee.y });
        const entries = this.sceneIndex.search({
          minX: Math.min(start.x, current.x),
          minY: Math.min(start.y, current.y),
          maxX: Math.max(start.x, current.x),
          maxY: Math.max(start.y, current.y),
        });
        const ids = new Set(marquee.base);
        for (const entry of entries) {
          const flat = this.flatById.get(entry.id);
          if (!flat) continue;
          const top = this.topLevelEntry(flat);
          if (top) ids.add(top.block.id);
        }
        this.selectedIds = [...ids];
      }
      this.hoveredId = null;
      this.refresh();
      return;
    }
    if (!this.gesture) return;
    const gesture = this.gesture;
    this.gesture = null;
    if (gesture.kind === "pan") {
      this.gestureMoved = false;
      this.updateCursor();
      this.applyViewportRender();
      this.emitState();
      return;
    }
    this.gestureMoved = false;
    if (this.previews.size === 0) {
      if (gesture.collapseToId && this.selectedIds.includes(gesture.collapseToId)) {
        this.selectedIds = [gesture.collapseToId];
        this.refresh();
      } else {
        this.applyViewportRender();
      }
      this.updateCursor();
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

  private startLongPress(screen: Point): void {
    this.clearLongPress();
    if (this.presenting || this.activeText || this.activeTool.kind !== "select") return;
    this.longPressStart = { ...screen };
    this.longPressTimer = window.setTimeout(() => {
      this.longPressTimer = null;
      const start = this.longPressStart;
      this.longPressStart = null;
      if (!start || this.destroyed || this.presenting) return;
      if (this.gesture) this.gesture.collapseToId = undefined;
      this.openContextMenuAt(start);
    }, 480);
  }

  private clearLongPress(): void {
    if (this.longPressTimer !== null) {
      window.clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    this.longPressStart = null;
  }

  private beginPinch(): void {
    this.clearLongPress();
    const points = [...this.touchPoints.values()].slice(0, 2);
    const first = points[0];
    const second = points[1];
    if (!first || !second) return;
    this.gesture = null;
    this.marquee = null;
    this.pendingInsert = null;
    this.railDrag = null;
    this.previews.clear();
    this.gestureMoved = false;
    this.hoveredId = null;
    this.hoverHandle = null;
    this.pinch = {
      startView: { scale: this.scale, x: this.originX, y: this.originY },
      startDistance: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
      startMid: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    };
    this.updateCursor();
    this.refresh();
  }

  private updatePinch(): void {
    if (!this.pinch) return;
    const points = [...this.touchPoints.values()].slice(0, 2);
    const first = points[0];
    const second = points[1];
    if (!first || !second) return;
    const distance = Math.max(1, Math.hypot(second.x - first.x, second.y - first.y));
    const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    let view = zoomViewportAt(this.pinch.startView, this.pinch.startMid, distance / this.pinch.startDistance);
    view = panViewport(view, mid.x - this.pinch.startMid.x, mid.y - this.pinch.startMid.y);
    this.applyView(view);
  }

  private startGesture(handle: Handle | null, screen: Point): void {
    if (this.selectedIds.length === 0) return;
    const transforms = new Map<string, Transform>();
    for (const id of this.selectedIds) {
      const entry = this.flatById.get(id);
      if (!entry) continue;
      transforms.set(id, { ...entry.block.transform });
    }
    if (transforms.size === 0) return;
    const firstEntry = this.flatById.get(this.selectedIds[0]);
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
      startBounds:
        handle && transforms.size > 1
          ? this.selectionBounds(this.selectedEntries())
          : undefined,
      centerX: center.x,
      centerY: center.y,
      startAngle: (Math.atan2(slidePoint.y - center.y, slidePoint.x - center.x) * 180) / Math.PI,
    };
    this.gestureMoved = false;
    this.updateCursor();
  }

  private updateCursor(hoverId?: string | null, handle?: Handle | null): void {
    if (hoverId !== undefined) this.hoveredId = hoverId;
    if (handle !== undefined) this.hoverHandle = handle;
    const previous = this.cursor;
    let next = "default";
    if (this.presenting) next = "default";
    else if (this.cropGesture) {
      next =
        this.cropGesture.kind === "move"
          ? "move"
          : this.handleCursor(this.cropGesture.corner);
    } else if (this.gesture?.kind === "resize" || this.gesture?.kind === "rotate") {
      next = this.handleCursor(this.gesture.handle);
    } else if (this.gesture?.kind === "pan") next = "grabbing";
    else if (this.spaceDown || this.activeTool.kind === "hand") next = "grab";
    else if (this.pendingInsert || this.activeTool.kind === "text" || this.activeTool.kind === "shape") next = "crosshair";
    else if (this.hoverHandle) next = this.handleCursor(this.hoverHandle);
    else if (this.gesture) next = "move";
    else if (this.hoveredId) next = "move";
    this.cursor = next;
    this.stage.app.canvas.style.cursor = next;
    if (previous !== next) this.emitState();
  }

  private handleCursor(handle: Handle | null): string {
    if (handle === "rotate") return "grab";
    if (handle === "n" || handle === "s") return "ns-resize";
    if (handle === "e" || handle === "w") return "ew-resize";
    if (handle === "nw" || handle === "se") return "nwse-resize";
    if (handle === "ne" || handle === "sw") return "nesw-resize";
    return "move";
  }

  private onWheel(event: WheelEvent): void {
    if (this.presenting) return;
    event.preventDefault();
    const screen = screenToLocal(this.stage.app.canvas, event);
    if (!this.railCollapsed && screen.x < RAIL_WIDTH && !event.ctrlKey && !event.metaKey) {
      this.railScrollY = Math.max(
        0,
        Math.min(this.railMaxScroll, this.railScrollY + event.deltaY),
      );
      this.scheduleRailRender();
      return;
    }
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
    this.clearLongPress();
    this.openContextMenuAt(screenToLocal(this.stage.app.canvas, event));
  }

  private openContextMenuAt(screen: Point): void {
    if (this.presenting) return;
    if (!this.railCollapsed && screen.x < RAIL_WIDTH) {
      const index = clamp(
        Math.floor((screen.y - RAIL_CARD_TOP + this.railScrollY) / RAIL_CARD_PITCH),
        0,
        this.slides.length - 1,
      );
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
    this.hoverHandle = null;
    this.refresh();
    this.stage.app.canvas.focus({ preventScroll: true });
  }

  private resizeGroupTransform(
    transform: Transform,
    naturalWidth: number,
    naturalHeight: number,
    handle: Handle,
    dx: number,
    dy: number,
    options: ResizeOptions = {},
  ): Transform {
    const radians = (transform.rotation * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const localDx = dx * cos + dy * sin;
    const localDy = -dx * sin + dy * cos;
    const axis = (delta: number) => (options.fromCenter ? delta * 2 : delta);
    const widthDelta = handle.includes("e") ? axis(localDx) : handle.includes("w") ? -axis(localDx) : 0;
    const heightDelta = handle.includes("s") ? axis(localDy) : handle.includes("n") ? -axis(localDy) : 0;
    let scale = Math.max(transform.width / naturalWidth, 0.01);
    if (widthDelta !== 0) scale = (transform.width + widthDelta) / naturalWidth;
    else if (heightDelta !== 0) scale = (transform.height + heightDelta) / naturalHeight;
    scale = Math.max(0.01, Math.min(100, scale));
    const width = naturalWidth * scale;
    const height = naturalHeight * scale;
    const shiftLocalX = options.fromCenter
      ? (transform.width - width) / 2
      : handle.includes("w")
        ? transform.width - width
        : 0;
    const shiftLocalY = options.fromCenter
      ? (transform.height - height) / 2
      : handle.includes("n")
        ? transform.height - height
        : 0;
    return {
      ...transform,
      x: transform.x + shiftLocalX * cos - shiftLocalY * sin,
      y: transform.y + shiftLocalX * sin + shiftLocalY * cos,
      width,
      height,
    };
  }

  private hitCrop(
    screen: Point,
  ): { kind: "move" } | { kind: "resize"; corner: "nw" | "ne" | "se" | "sw" } | null {
    if (!this.croppingImage || !this.cropDraft) return null;
    const block = this.cropTarget();
    if (!block) return null;
    const texture = this.textures.get(block.props.src);
    if (!texture) return null;
    const points = this.cropScreenPoints(block, texture, this.cropDraft);
    if (!points) return null;
    const radius = this.compact ? 12 : 9;
    for (const corner of ["nw", "ne", "se", "sw"] as const) {
      const point = points[corner];
      if (Math.hypot(screen.x - point.x, screen.y - point.y) <= radius) {
        return { kind: "resize", corner };
      }
    }
    const entry = this.flatById.get(block.id);
    if (!entry) return null;
    const local = localPoint(entry.world, this.screenToSlide(screen));
    const content = containRect(texture.width, texture.height, block.transform.width, block.transform.height);
    const left = content.x + this.cropDraft.x * content.width;
    const top = content.y + this.cropDraft.y * content.height;
    const right = left + this.cropDraft.width * content.width;
    const bottom = top + this.cropDraft.height * content.height;
    if (local.x >= left && local.x <= right && local.y >= top && local.y <= bottom) {
      return { kind: "move" };
    }
    return null;
  }

  private startCropGesture(
    hit: { kind: "move" } | { kind: "resize"; corner: "nw" | "ne" | "se" | "sw" },
    screen: Point,
  ): void {
    const block = this.cropTarget();
    if (!block || !this.cropDraft) return;
    const texture = this.textures.get(block.props.src);
    const entry = this.flatById.get(block.id);
    if (!texture || !entry) return;
    const local = localPoint(entry.world, this.screenToSlide(screen));
    const content = containRect(texture.width, texture.height, block.transform.width, block.transform.height);
    this.cropGesture = {
      ...hit,
      corner: hit.kind === "resize" ? hit.corner : null,
      startCrop: { ...this.cropDraft },
      startPoint: {
        x: (local.x - content.x) / Math.max(1, content.width),
        y: (local.y - content.y) / Math.max(1, content.height),
      },
    };
    this.hoverHandle = null;
    this.updateCursor();
  }

  private updateCropGesture(screen: Point): void {
    const gesture = this.cropGesture;
    if (!gesture) return;
    const block = this.cropTarget();
    if (!block) return;
    const texture = this.textures.get(block.props.src);
    const entry = this.flatById.get(block.id);
    if (!texture || !entry) return;
    const local = localPoint(entry.world, this.screenToSlide(screen));
    const content = containRect(texture.width, texture.height, block.transform.width, block.transform.height);
    const point = {
      x: Math.min(1, Math.max(0, (local.x - content.x) / Math.max(1, content.width))),
      y: Math.min(1, Math.max(0, (local.y - content.y) / Math.max(1, content.height))),
    };
    this.cropDirty = true;
    this.cropDraft =
      gesture.kind === "move"
        ? moveCrop(
            gesture.startCrop,
            point.x - gesture.startPoint.x,
            point.y - gesture.startPoint.y,
          )
        : resizeCrop(
            gesture.startCrop,
            gesture.corner ?? "se",
            point,
            block.transform.width / Math.max(1, block.transform.height),
          );
    this.overlay.clear();
    this.renderSelection();
    this.stage.render();
  }

  private hitHandle(screen: { x: number; y: number }, radius = 7): Handle | null {
    if (this.selectedIds.length === 0) return null;
    const entries = this.selectedEntries();
    if (entries.length === 0) return null;
    if (entries.length === 1) {
      const entry = entries[0];
      for (const point of this.screenHandlePoints(entry)) {
        if (
          entry.block.type === "group" &&
          point.handle !== "nw" &&
          point.handle !== "ne" &&
          point.handle !== "se" &&
          point.handle !== "sw"
        ) {
          continue;
        }
        if (Math.hypot(screen.x - point.x, screen.y - point.y) <= radius) return point.handle;
      }
      const rotate = this.screenRotatePoint(entry);
      if (Math.hypot(screen.x - rotate.x, screen.y - rotate.y) <= radius) return "rotate";
      return null;
    }
    const bounds = this.multiScreenBounds(entries);
    if (!bounds) return null;
    for (const point of this.handlePointsForBounds(bounds)) {
      if (Math.hypot(screen.x - point.x, screen.y - point.y) <= radius) return point.handle;
    }
    return null;
  }

  private hitTest(screen: { x: number; y: number }): FlatCanvas | null {
    const point = this.screenToSlide(screen);
    for (const entry of this.sceneIndex.search({
      minX: point.x,
      minY: point.y,
      maxX: point.x,
      maxY: point.y,
    })) {
      const local = applyMatrix(invert(entry.world), point);
      if (pointInRect(local, entry.width, entry.height)) {
        return this.flatById.get(entry.id) ?? null;
      }
    }
    return null;
  }

  private topLevelEntry(entry: FlatCanvas): FlatCanvas | null {
    if (entry.parentId === null) return entry;
    return this.flatById.get(entry.topLevelId) ?? entry;
  }

  private textOffsetAt(entry: FlatCanvas, screen: { x: number; y: number }): number {
    const layout = this.blockLayouts.get(entry.block.id);
    if (!layout || entry.block.type !== "text") return 0;
    const point = this.screenToSlide(screen);
    const local = applyMatrix(invert(entry.world), point);
    return layout.hitTest({
      x: local.x - TEXT_PADDING_X,
      y: Math.max(0, local.y - TEXT_PADDING_Y - this.textOffsetY(entry.block, layout.height)),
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
    const entry = this.flatById.get(this.activeText.blockId);
    const layout = entry ? this.blockLayouts.get(entry.block.id) : null;
    const caret = entry && layout ? layout.caretRect(this.activeText.focus) : null;
    const point =
      entry && entry.block.type === "text" && caret && layout
        ? this.slideToScreen(
            applyMatrix(entry.world, {
              x: TEXT_PADDING_X + caret.x,
              y: TEXT_PADDING_Y + this.textOffsetY(entry.block, layout.height) + caret.y,
            }),
          )
        : { x: this.stage.width / 2, y: this.stage.height / 2 };
    const canvasRect = this.stage.app.canvas.getBoundingClientRect();
    // Always focus, even when this frame has no geometry for the block yet:
    // bailing here silently dropped every keystroke after inserting a text box.
    // The next refresh re-positions the caret once the layout exists.
    this.input.focus(
      {
        x: canvasRect.left + point.x,
        y: canvasRect.top + point.y,
        height: caret ? Math.max(16, caret.height * this.scale) : 20,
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
      if (!this.destroyed) {
        this.render();
        this.emitState();
      }
    } catch {
      // Keep the placeholder for failed/CORS-blocked images.
    } finally {
      this.pendingImages.delete(url);
    }
  }
}
