import { Assets, Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import { createText } from "./pixiText.js";
import { LoroDoc, UndoManager } from "loro-crdt";
import type {
  CanvasBlock,
  CanvasShapeBlock,
  CanvasTextBlock,
  DocumentSnapshot,
  Page,
  Transform,
} from "@visionary/core";
import {
  defaultCanvasImageBlock,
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

export interface PresentationUiState {
  slides: { id: string; index: number }[];
  activeSlideId: string;
  activeSlideIndex: number;
  activeBackground: string;
  selectedIds: string[];
  selectedKind: CanvasBlock["type"] | null;
  selectedVariant: CanvasTextBlock["props"]["variant"] | null;
  selectedFontSize: number;
  selectedFill: string;
  selectedShapeKind: string | null;
  selectedTransform: Transform | null;
  selectedOpacity: number;
  canGroup: boolean;
  canUngroup: boolean;
  canDeleteSlide: boolean;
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
  kind: "move" | "resize" | "rotate";
  startX: number;
  startY: number;
  handle: Handle | null;
  startTransforms: Map<string, Transform>;
  centerX: number;
  centerY: number;
  startAngle: number;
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
  private railCollapsed = false;
  private inspectorWidth = 0;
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
  ) {
    this.stage = stage;
    this.doc = doc;
    this.documentId = documentId;
    this.onState = onState;
    this.onPresence = onPresence;
    this.undoManager = new UndoManager(doc, { mergeInterval: 600, maxUndoSteps: 200 });
    this.input.attach(this);
    this.stage.app.stage.addChild(this.root);
    this.root.addChild(this.background, this.slideLayer, this.rail, this.overlay);
    this.bindPointer();
    this.bindKeyboard();
    this.unsubscribeResize = this.stage.onResize(() => {
      if (this.destroyed) return;
      this.computeViewport();
      this.render();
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
    this.unsubscribe?.();
    this.unsubscribeResize?.();
    for (const cleanup of this.cleanups) cleanup();
    this.input.destroy();
    this.stage.app.stage.removeChild(this.root);
    this.root.destroy({ children: true });
  }

  setActiveSlide(id: string): void {
    if (!this.slides.some((slide) => slide.id === id)) return;
    this.activeSlideId = id;
    this.selectedIds = [];
    this.activeText = null;
    this.editing = false;
    this.input.blur();
    this.refresh();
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
    this.refresh();
  }

  deleteSlide(): void {
    if (!this.activeSlideId) return;
    const result = executeCommand(this.doc, {
      kind: "deleteSlide",
      slideId: this.activeSlideId,
    });
    if (result.activeSlideId) this.activeSlideId = result.activeSlideId;
    this.selectedIds = [];
    this.refresh();
  }

  addText(): void {
    const block = defaultCanvasTextBlock();
    block.text = [];
    executeCommand(this.doc, {
      kind: "insertCanvasBlock",
      slideId: this.requireSlideId(),
      block,
    });
    this.selectedIds = [block.id];
    this.refresh();
    this.beginTextEditing(block.id, 0);
  }

  addShape(shapeKind: CanvasShapeBlock["props"]["shapeKind"] = "rect"): void {
    const block = defaultCanvasShapeBlock();
    block.props = { ...block.props, shapeKind };
    executeCommand(this.doc, {
      kind: "insertCanvasBlock",
      slideId: this.requireSlideId(),
      block,
    });
    this.selectedIds = [block.id];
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

  addImage(src: string): void {
    if (!/^https?:\/\//i.test(src)) return;
    const block = defaultCanvasImageBlock();
    block.props = { ...block.props, src };
    executeCommand(this.doc, {
      kind: "insertCanvasBlock",
      slideId: this.requireSlideId(),
      block,
    });
    this.selectedIds = [block.id];
    this.refresh();
  }

  deleteSelected(): void {
    if (this.activeText) return;
    const slideId = this.requireSlideId();
    for (const id of this.selectedIds) {
      executeCommand(this.doc, { kind: "deleteCanvasBlock", slideId, blockId: id });
    }
    this.selectedIds = [];
    this.refresh();
  }

  duplicateSelected(): void {
    if (this.selectedIds.length !== 1) return;
    const result = executeCommand(this.doc, {
      kind: "duplicateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: this.selectedIds[0],
    });
    if (result.newBlockIds) this.selectedIds = [...result.newBlockIds];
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
    this.refresh();
  }

  moveLayer(direction: 1 | -1): void {
    if (this.selectedIds.length !== 1 || !this.activeSlide()) return;
    const slide = this.activeSlide();
    if (!slide) return;
    const id = this.selectedIds[0];
    const index = slide.children.findIndex((block) => block.id === id);
    if (index < 0) return;
    const target = Math.max(0, Math.min(slide.children.length - 1, index + direction));
    if (target === index) return;
    executeCommand(this.doc, {
      kind: "moveCanvasBlock",
      slideId: slide.id,
      blockId: id,
      toIndex: target,
    });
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

  setChrome(railCollapsed: boolean, inspectorWidth: number): void {
    if (this.railCollapsed === railCollapsed && this.inspectorWidth === inspectorWidth) return;
    this.railCollapsed = railCollapsed;
    this.inspectorWidth = inspectorWidth;
    this.computeViewport();
    this.render();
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
    if (!this.activeSlideId) return;
    this.presenting = true;
    this.activeText = null;
    this.editing = false;
    this.input.blur();
    this.selectedIds = [];
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
    this.refresh();
  }

  stopPresentation(): void {
    this.presenting = false;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    this.refresh();
  }

  nextSlide(): void {
    if (!this.presenting) return;
    const index = this.slides.findIndex((slide) => slide.id === this.activeSlideId);
    const next = this.slides[Math.min(this.slides.length - 1, index + 1)];
    if (next) {
      this.activeSlideId = next.id;
      this.refresh();
    }
  }

  previousSlide(): void {
    if (!this.presenting) return;
    const index = this.slides.findIndex((slide) => slide.id === this.activeSlideId);
    const previous = this.slides[Math.max(0, index - 1)];
    if (previous) {
      this.activeSlideId = previous.id;
      this.refresh();
    }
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
    this.computeViewport();
    this.render();
    this.emitState();
    if (this.editing) this.focusTextInput();
  }

  private computeViewport(): void {
    const width = this.stage.width;
    const height = this.stage.height;
    if (this.presenting) {
      const maxWidth = Math.min(940, width * 0.9);
      const maxHeight = height * 0.72;
      this.scale = Math.min(maxWidth / SLIDE_WIDTH, maxHeight / SLIDE_HEIGHT);
      const slideHeight = SLIDE_HEIGHT * this.scale;
      this.originX = (width - SLIDE_WIDTH * this.scale) / 2;
      this.originY = Math.max(24, Math.min(height * 0.15, height - slideHeight - 90));
      return;
    }
    const railWidth = this.railCollapsed ? 0 : RAIL_WIDTH;
    const rightEdge = width - this.inspectorWidth;
    const availableWidth = Math.max(320, rightEdge - railWidth - 116);
    const availableHeight = height - 140;
    this.scale = Math.max(0.1, Math.min(availableWidth / SLIDE_WIDTH, availableHeight / SLIDE_HEIGHT));
    this.originX =
      railWidth +
      Math.max(20, (rightEdge - railWidth - SLIDE_WIDTH * this.scale) / 2);
    this.originY = 88;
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
    if (this.gesture?.kind !== "move" && !this.selectedIds.length) return;
  }

  private emitState(): void {
    const slide = this.activeSlide();
    const selected = this.selectedBlock();
    const state: PresentationUiState = {
      slides: this.slides.map((item, index) => ({ id: item.id, index })),
      activeSlideId: slide?.id ?? "",
      activeSlideIndex: this.slides.findIndex((item) => item.id === slide?.id),
      activeBackground: slide?.props.background ?? "#fdfefb",
      selectedIds: [...this.selectedIds],
      selectedKind: selected?.type ?? null,
      selectedVariant: selected?.type === "text" ? selected.props.variant : null,
      selectedFontSize: selected?.type === "text" ? selected.props.fontSize : 0,
      selectedFill: selected?.style.fill ?? "#0a1d08",
      selectedShapeKind: selected?.type === "shape" ? selected.props.shapeKind : null,
      selectedTransform: selected ? this.transformOf(selected) : null,
      selectedOpacity: selected?.style.opacity ?? 1,
      canGroup: this.selectedIds.length >= 2,
      canUngroup: selected?.type === "group",
      canDeleteSlide: this.slides.length > 1,
      presenting: this.presenting,
    };
    const key = JSON.stringify(state);
    if (key === this.lastStateKey) return;
    this.lastStateKey = key;
    this.onState(state);
  }

  private bindPointer(): void {
    const canvas = this.stage.app.canvas;
    const down = (event: PointerEvent) => this.pointerDown(event);
    const move = (event: PointerEvent) => this.pointerMove(event);
    const up = () => this.pointerUp();
    canvas.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    this.cleanups.push(() => {
      canvas.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    });
  }

  private bindKeyboard(): void {
    const handler = (event: KeyboardEvent) => {
      if (this.presenting) {
        if (["ArrowRight", "PageDown", " ", " "].includes(event.key)) {
          event.preventDefault();
          this.nextSlide();
        } else if (["ArrowLeft", "PageUp"].includes(event.key)) {
          event.preventDefault();
          this.previousSlide();
        } else if (event.key === "Escape") {
          this.stopPresentation();
        } else if (event.key.toLowerCase() === "f") {
          void document.documentElement.requestFullscreen?.().catch(() => undefined);
        }
        return;
      }
      if (this.editing || document.activeElement === this.input.element) return;
      const isMod = event.metaKey || event.ctrlKey;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        this.deleteSelected();
      } else if (event.key.startsWith("Arrow") && this.selectedIds.length === 1) {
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
      } else if (isMod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) this.redo();
        else this.undo();
      } else if (event.key === "Escape") {
        this.selectedIds = [];
        this.activeText = null;
        this.refresh();
      }
    };
    window.addEventListener("keydown", handler);
    this.cleanups.push(() => window.removeEventListener("keydown", handler));
    const fullscreenHandler = () => {
      if (this.presenting && !document.fullscreenElement) this.stopPresentation();
    };
    document.addEventListener("fullscreenchange", fullscreenHandler);
    this.cleanups.push(() => document.removeEventListener("fullscreenchange", fullscreenHandler));
  }

  private nudgeSelected(key: string, delta: number): void {
    const block = this.selectedBlock();
    if (!block) return;
    const current = this.transformOf(block);
    const next = {
      ...current,
      x: current.x + (key === "ArrowLeft" ? -delta : key === "ArrowRight" ? delta : 0),
      y: current.y + (key === "ArrowUp" ? -delta : key === "ArrowDown" ? delta : 0),
    };
    executeCommand(this.doc, {
      kind: "updateCanvasBlock",
      slideId: this.requireSlideId(),
      blockId: block.id,
      patch: { transform: next },
    });
    this.refresh();
  }

  private pointerDown(event: PointerEvent): void {
    if (!this.slides.length) return;
    const screen = screenToLocal(this.stage.app.canvas, event);
    event.preventDefault();
    if (this.presenting) {
      this.nextSlide();
      return;
    }
    if (!this.railCollapsed && screen.x < RAIL_WIDTH) {
      const index = Math.max(
        0,
        Math.min(this.slides.length - 1, Math.floor((screen.y - 24) / 86)),
      );
      const slide = this.slides[index];
      if (slide) this.setActiveSlide(slide.id);
      return;
    }
    if (this.activeText) {
      this.blurText();
    }
    const handle = this.hitHandle(screen);
    if (handle) {
      this.startGesture(handle, screen, event);
      return;
    }
    const hit = this.hitTest(screen);
    if (!hit) {
      this.selectedIds = [];
      this.refresh();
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
    this.startGesture(null, screen, event);
    this.refresh();
  }

  private pointerMove(event: PointerEvent): void {
    const screen = screenToLocal(this.stage.app.canvas, event);
    if (!this.gesture) {
      if (this.presenting) return;
      const entry = this.hitTest(screen);
      const next = entry ? this.topLevelEntry(entry)?.block.id ?? null : null;
      if (next !== this.hoveredId) {
        this.hoveredId = next;
        this.stage.app.canvas.style.cursor = next ? "move" : "default";
        this.overlay.clear();
        this.renderSelection();
        this.renderEditingOverlay();
        this.renderDragGhost();
        this.stage.render();
      }
      return;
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
    if (!this.gesture) return;
    const gesture = this.gesture;
    this.gesture = null;
    if (this.previews.size > 0) {
      for (const [id, transform] of this.previews) {
        executeCommand(this.doc, {
          kind: "updateCanvasBlock",
          slideId: this.requireSlideId(),
          blockId: id,
          patch: { transform },
        });
      }
      this.previews.clear();
    }
    this.refresh();
    void gesture;
  }

  private startGesture(handle: Handle | null, screen: { x: number; y: number }, event: PointerEvent): void {
    if (this.selectedIds.length === 0) return;
    const transforms = new Map<string, Transform>();
    for (const id of this.selectedIds) {
      const entry = this.flat.find((item) => item.block.id === id);
      if (!entry) continue;
      transforms.set(id, { ...entry.block.transform });
    }
    if (transforms.size === 0) return;
    const first = this.selectedBlock();
    if (!first) return;
    const entry = this.flat.find((item) => item.block.id === first.id);
    const center = entry
      ? applyMatrix(entry.world, { x: entry.width / 2, y: entry.height / 2 })
      : { x: first.transform.x, y: first.transform.y };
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
    void event;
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
