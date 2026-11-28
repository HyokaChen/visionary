<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref, useTemplateRef, watch } from "vue";
import { AnimatePresence, motion } from "motion-v";
import {
  ArrowRight,
  BringToFront,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  Group,
  Image as ImageIcon,
  Minus,
  MousePointer2,
  PaintBucket,
  Play,
  Plus,
  Redo2,
  SendToBack,
  Shapes,
  Square,
  Trash2,
  Triangle,
  Type,
  Undo2,
  Ungroup,
  X,
} from "@lucide/vue";
import type { LoroDoc } from "loro-crdt";
import { springSnappy } from "@/motion";
import type { CanvasTextBlock } from "@visionary/core";
import type { CollabSession } from "@/collab/session";
import { createPixiStage, type PixiStage } from "@/editor/pixi";
import {
  PresentationEditor,
  type PresentationUiState,
} from "@/editor/PresentationEditor";

const props = defineProps<{
  doc: LoroDoc;
  documentId: string;
  session: CollabSession;
}>();
const emit = defineEmits<{ "presenting-change": [boolean] }>();

const host = useTemplateRef<HTMLDivElement>("host");
const state = reactive<PresentationUiState>({
  slides: [],
  activeSlideId: "",
  activeSlideIndex: 0,
  activeBackground: "#fdfefb",
  selectedIds: [],
  selectedKind: null,
  selectedVariant: null,
  selectedFontSize: 0,
  selectedFill: "#0a1d08",
  selectedShapeKind: null,
  canGroup: false,
  canUngroup: false,
  canDeleteSlide: false,
  presenting: false,
});
watch(
  () => state.presenting,
  (presenting) => {
    if (!presenting) {
      laser.value = false;
      laserPoint.value = { ...laserPoint.value, visible: false };
    }
    emit("presenting-change", presenting);
  },
);
let stage: PixiStage | null = null;
let editor: PresentationEditor | null = null;
const shapeMenuOpen = ref(false);
const backgroundOpen = ref(false);
const laser = ref(false);
const laserPoint = ref({ x: 0, y: 0, visible: false });
const shapeOptions = [
  { kind: "rect" as const, label: "Rectangle", icon: Square },
  { kind: "ellipse" as const, label: "Ellipse", icon: Circle },
  { kind: "triangle" as const, label: "Triangle", icon: Triangle },
  { kind: "line" as const, label: "Line", icon: Minus },
  { kind: "arrow" as const, label: "Arrow", icon: ArrowRight },
];
const backgroundColors = ["#fdfefb", "#f8f9f5", "#eff2e8", "#c9d5c5", "#e3c9d0", "#2a332a", "#0a1d08"];

function closeFloatingMenus(event: PointerEvent) {
  const target = event.target;
  if (target instanceof Element && target.closest(".menu-control")) return;
  shapeMenuOpen.value = false;
  backgroundOpen.value = false;
}

onMounted(async () => {
  if (!host.value) return;
  stage = await createPixiStage(host.value);
  editor = new PresentationEditor(
    stage,
    props.doc,
    props.documentId,
    (next) => Object.assign(state, next),
    (slideId, blockId) => {
      props.session.updatePresence({ kind: "canvas", slideId, blockId: blockId ?? undefined });
    },
  );
  document.addEventListener("pointerdown", closeFloatingMenus);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", closeFloatingMenus);
  editor?.destroy();
  stage?.destroy();
  editor = null;
  stage = null;
});

function addText() {
  editor?.addText();
}

function addShape(kind: "rect" | "ellipse" | "triangle" | "line" | "arrow") {
  shapeMenuOpen.value = false;
  editor?.addShape(kind);
}

function addImage() {
  const url = window.prompt("Image URL (https://...)");
  if (url) editor?.addImage(url);
}

function setSlideBackground(color: string) {
  editor?.setSlideBackground(color);
  backgroundOpen.value = false;
}

function toggleLaser() {
  laser.value = !laser.value;
  laserPoint.value = { ...laserPoint.value, visible: false };
}

function trackLaser(event: PointerEvent) {
  if (!laser.value) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  laserPoint.value = {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
    visible: true,
  };
}

function setVariant(event: Event) {
  const value = (event.target as HTMLSelectElement).value as CanvasTextBlock["props"]["variant"];
  editor?.setVariant(value);
}

function setFontSize(event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (Number.isFinite(value)) editor?.setFontSize(value);
}

function setFill(event: Event) {
  editor?.setFill((event.target as HTMLInputElement).value);
}

function setShape(event: Event) {
  editor?.setShapeKind((event.target as HTMLSelectElement).value);
}

const variants: { value: CanvasTextBlock["props"]["variant"]; label: string }[] = [
  { value: "title", label: "Title" },
  { value: "subtitle", label: "Subtitle" },
  { value: "body", label: "Body" },
  { value: "bullet", label: "Bullet" },
  { value: "quote", label: "Quote" },
  { value: "code", label: "Code" },
];
const shapes = ["rect", "ellipse", "triangle", "line", "arrow"];
</script>

<template>
  <div
    class="presentation-surface"
    :class="{ presenting: state.presenting, laser: state.presenting && laser }"
    @pointermove="trackLaser"
    @pointerleave="laserPoint.visible = false"
  >
    <div ref="host" class="pixi-host" />

    <div v-if="!state.presenting" class="presentation-bar">
      <div class="group">
        <button type="button" class="tool-button" title="Add slide" @click="editor?.addSlide()">
          <Plus :size="15" :stroke-width="1.8" />
          Slide
        </button>
        <button type="button" class="tool-button" title="Duplicate slide" @click="editor?.duplicateSlide()">
          <Copy :size="15" :stroke-width="1.8" />
          Duplicate
        </button>
        <button type="button" class="tool-button" title="Delete slide" :disabled="!state.canDeleteSlide" @click="editor?.deleteSlide()">
          <Trash2 :size="15" :stroke-width="1.8" />
          Delete slide
        </button>
      </div>
      <span class="divider" />
      <div class="group">
        <button type="button" class="tool-button" title="Add text" @click="addText">
          <Type :size="15" :stroke-width="1.8" />
          Text
        </button>
        <div class="menu-control">
          <button type="button" class="tool-button" title="Add shape" @click.stop="shapeMenuOpen = !shapeMenuOpen; backgroundOpen = false">
            <Shapes :size="15" :stroke-width="1.8" />
            Shape
            <ChevronDown :size="12" :stroke-width="1.8" />
          </button>
          <div v-if="shapeMenuOpen" class="inline-menu shape-menu">
            <button v-for="shape in shapeOptions" :key="shape.kind" type="button" @click="addShape(shape.kind)">
              <component :is="shape.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
              {{ shape.label }}
            </button>
          </div>
        </div>
        <button type="button" class="tool-button" title="Add image" @click="addImage">
          <ImageIcon :size="15" :stroke-width="1.8" />
          Image
        </button>
        <div class="menu-control">
          <button type="button" class="tool-button" title="Slide background" @click.stop="backgroundOpen = !backgroundOpen; shapeMenuOpen = false">
            <PaintBucket :size="15" :stroke-width="1.8" />
            Background
            <ChevronDown :size="12" :stroke-width="1.8" />
          </button>
          <div v-if="backgroundOpen" class="inline-menu background-menu">
            <p class="inline-title">SLIDE BACKGROUND</p>
            <button
              v-for="color in backgroundColors"
              :key="color"
              type="button"
              class="background-swatch"
              :style="{ background: color }"
              :aria-label="`Background ${color}`"
              :title="color"
              @click="setSlideBackground(color)"
            >
              <Check v-if="state.activeBackground.toLowerCase() === color.toLowerCase()" :size="12" :stroke-width="2.2" />
            </button>
          </div>
        </div>
      </div>
      <span class="divider" />
      <div class="group">
        <button type="button" class="icon-tool" aria-label="Group" title="Group" :disabled="!state.canGroup" @click="editor?.groupSelected()">
          <Group :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-tool" aria-label="Ungroup" title="Ungroup" :disabled="!state.canUngroup" @click="editor?.ungroupSelected()">
          <Ungroup :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-tool" aria-label="Send to back" title="Send to back" :disabled="!state.selectedIds.length" @click="editor?.moveLayer(-1)">
          <SendToBack :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-tool" aria-label="Bring to front" title="Bring to front" :disabled="!state.selectedIds.length" @click="editor?.moveLayer(1)">
          <BringToFront :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-tool" aria-label="Delete selection" title="Delete selection" :disabled="!state.selectedIds.length" @click="editor?.deleteSelected()">
          <Trash2 :size="15" :stroke-width="1.8" />
        </button>
      </div>
      <span class="divider" />
      <div class="group">
        <button type="button" class="icon-tool" aria-label="Undo" title="Undo" @click="editor?.undo()">
          <Undo2 :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-tool" aria-label="Redo" title="Redo" @click="editor?.redo()">
          <Redo2 :size="15" :stroke-width="1.8" />
        </button>
      </div>
      <button type="button" class="present" @click="editor?.startPresentation()">
        <Play :size="14" :stroke-width="2" />
        Present
      </button>
    </div>

    <AnimatePresence>
      <motion.div
        v-if="!state.presenting && state.selectedKind === 'text'"
        key="text-inspector"
        class="inspector"
        :initial="{ opacity: 0, y: -6, scale: 0.98 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: -4, scale: 0.98 }"
        :transition="springSnappy"
      >
      <label>
        Style
        <select :value="state.selectedVariant ?? 'body'" @change="setVariant">
          <option v-for="variant in variants" :key="variant.value" :value="variant.value">{{ variant.label }}</option>
        </select>
      </label>
      <label>
        Size
        <input :value="state.selectedFontSize" type="number" min="8" max="256" @change="setFontSize" />
      </label>
      <label class="color">
        Color
        <input :value="state.selectedFill" type="color" @input="setFill" />
      </label>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="!state.presenting && state.selectedKind === 'shape'"
        key="shape-inspector"
        class="inspector"
        :initial="{ opacity: 0, y: -6, scale: 0.98 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: -4, scale: 0.98 }"
        :transition="springSnappy"
      >
      <label>
        Shape
        <select :value="state.selectedShapeKind ?? 'rect'" @change="setShape">
          <option v-for="shape in shapes" :key="shape" :value="shape">{{ shape }}</option>
        </select>
      </label>
      <label class="color">
        Color
        <input :value="state.selectedFill" type="color" @input="setFill" />
      </label>
      </motion.div>
    </AnimatePresence>

    <div v-if="!state.presenting" class="slide-status">
      {{ state.activeSlideIndex + 1 }} / {{ state.slides.length }} · {{ state.selectedIds.length }} selected · drag to move · double-click text to edit
    </div>

    <div v-if="state.presenting" class="presenting-hint" @click="editor?.stopPresentation()">
      ← → to navigate · F fullscreen · Esc exit
    </div>

    <div v-if="state.presenting" class="presenting-controls" role="toolbar" aria-label="Presentation controls">
      <button type="button" aria-label="Previous slide" title="Previous slide" @click="editor?.previousSlide()">
        <ChevronLeft :size="17" :stroke-width="1.8" />
      </button>
      <span class="presenting-count">{{ state.activeSlideIndex + 1 }} / {{ state.slides.length }}</span>
      <button type="button" aria-label="Next slide" title="Next slide" @click="editor?.nextSlide()">
        <ChevronRight :size="17" :stroke-width="1.8" />
      </button>
      <button type="button" :class="{ active: laser }" :aria-pressed="laser" aria-label="Laser pointer" title="Laser pointer" @click="toggleLaser">
        <MousePointer2 :size="16" :stroke-width="1.8" />
      </button>
      <button type="button" aria-label="Exit presentation" title="Exit presentation" @click="editor?.stopPresentation()">
        <X :size="17" :stroke-width="1.8" />
      </button>
    </div>

    <div
      v-if="state.presenting && laser && laserPoint.visible"
      class="laser-dot"
      :style="{ left: `${laserPoint.x}px`, top: `${laserPoint.y}px` }"
    />
  </div>
</template>

<style scoped>
.presentation-surface {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: var(--color-linen);
}
.presentation-surface.presenting {
  background: var(--color-slate-hollow);
}
.pixi-host {
  position: absolute;
  inset: 0;
}
.presentation-bar {
  position: absolute;
  top: 14px;
  left: 188px;
  right: 20px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 10px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-bone);
  z-index: 4;
}
.group {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.tool-button,
.icon-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.icon-tool {
  width: 28px;
  padding: 0;
}
.menu-control {
  position: relative;
  flex: none;
}
.inline-menu {
  position: absolute;
  top: 36px;
  left: 0;
  z-index: 8;
  min-width: 176px;
  padding: 6px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
  box-shadow: 0 10px 28px rgb(10 29 8 / 12%);
}
.inline-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  text-align: left;
  border-radius: var(--radius-md);
  padding: 0 8px;
}
.inline-menu button:hover {
  background: var(--color-bone);
}
.inline-title {
  margin: 4px 8px 7px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.05em;
  color: var(--color-sage-mist);
}
.background-menu {
  display: grid;
  grid-template-columns: repeat(4, 24px);
  gap: 7px;
  min-width: 0;
  padding: 8px;
}
.background-menu .inline-title {
  grid-column: 1 / -1;
  margin: 0 0 2px;
  white-space: nowrap;
}
.background-swatch {
  width: 24px;
  height: 24px;
  padding: 0 !important;
  display: grid;
  place-items: center;
  border: 1px solid rgb(10 29 8 / 18%) !important;
  border-radius: 50%;
  color: var(--color-linen);
}
.background-swatch:hover {
  transform: scale(1.08);
}
button.present {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  background: var(--color-forest-ink);
  color: var(--color-linen);
  padding: 0 16px;
}
button {
  border: 1px solid transparent;
  background: transparent;
  color: var(--color-olive-press);
  font: inherit;
  font-size: 11px;
  height: 28px;
  border-radius: 999px;
  padding: 0 9px;
  cursor: pointer;
  white-space: nowrap;
}
button:hover {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
button:disabled {
  opacity: 0.35;
  cursor: default;
}
button.present:hover {
  background: var(--color-olive-press);
}
.divider {
  width: 1px;
  height: 20px;
  background: var(--color-mist);
  flex: none;
}
.inspector {
  position: absolute;
  top: 60px;
  right: 22px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 7px 11px;
  background: var(--color-bone);
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  z-index: 4;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
  color: var(--color-sage-gray);
}
.inspector label {
  display: flex;
  align-items: center;
  gap: 5px;
}
.inspector select,
.inspector input[type="number"] {
  height: 26px;
  border: 1px solid var(--color-mist);
  background: var(--color-linen);
  border-radius: var(--radius-md);
  font: inherit;
  color: var(--color-forest-ink);
  padding: 0 5px;
}
.inspector input[type="number"] {
  width: 56px;
}
.inspector input[type="color"] {
  width: 26px;
  height: 24px;
  padding: 0;
  border: 1px solid var(--color-mist);
  background: transparent;
  border-radius: var(--radius-md);
}
.slide-status {
  position: absolute;
  bottom: 10px;
  left: 190px;
  font-family: var(--font-mono);
  font-size: 9px;
  color: var(--color-sage-mist);
  letter-spacing: 0.03em;
  text-transform: uppercase;
  pointer-events: none;
}
.presenting-hint {
  position: absolute;
  bottom: clamp(24px, 8vh, 88px);
  left: 50%;
  transform: translateX(-50%);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-sage-mist);
  z-index: 4;
  cursor: pointer;
  white-space: nowrap;
}
.presentation-surface.laser {
  cursor: crosshair;
}
.presenting-controls {
  position: absolute;
  right: 22px;
  bottom: clamp(18px, 4.5vh, 42px);
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 5px;
  border: 1px solid rgb(248 249 245 / 15%);
  border-radius: 999px;
  background: rgb(10 29 8 / 72%);
  z-index: 5;
  backdrop-filter: blur(12px);
}
.presenting-controls button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  color: var(--color-linen);
  border-radius: 50%;
}
.presenting-controls button:hover,
.presenting-controls button.active {
  background: rgb(201 213 197 / 24%);
  color: var(--color-surface-glow);
}
.presenting-count {
  padding: 0 7px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
  color: var(--color-sage-mist);
}
.laser-dot {
  position: absolute;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: #e11d48;
  box-shadow:
    0 0 0 3px rgb(225 29 72 / 18%),
    0 0 22px 6px rgb(225 29 72 / 55%);
  transform: translate(-50%, -50%);
  pointer-events: none;
  z-index: 6;
}
</style>
