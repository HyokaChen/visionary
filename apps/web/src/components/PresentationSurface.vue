<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref, useTemplateRef, watch } from "vue";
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
import type { CanvasTextBlock, Transform } from "@visionary/core";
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
  selectedTransform: null,
  selectedOpacity: 1,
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
const leftCollapsed = ref(false);
const rightCollapsed = ref(false);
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
  editor.setChrome(leftCollapsed.value, rightCollapsed.value ? 0 : 292);
  document.addEventListener("pointerdown", closeFloatingMenus);
});

watch([leftCollapsed, rightCollapsed], () => {
  editor?.setChrome(leftCollapsed.value, rightCollapsed.value ? 0 : 292);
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
}

function setTransformField(field: "x" | "y" | "width" | "height" | "rotation", event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (Number.isFinite(value)) editor?.setTransform({ [field]: value });
}

function setOpacity(event: Event) {
  const value = Number((event.target as HTMLInputElement).value);
  if (Number.isFinite(value)) editor?.setOpacity(value / 100);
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
    :class="{
      presenting: state.presenting,
      laser: state.presenting && laser,
      'rail-collapsed': leftCollapsed,
      'inspector-collapsed': rightCollapsed,
    }"
    @pointermove="trackLaser"
    @pointerleave="laserPoint.visible = false"
  >
    <div ref="host" class="pixi-host" />

    <button
      v-if="!state.presenting"
      type="button"
      class="rail-toggle"
      :aria-label="leftCollapsed ? 'Open slide rail' : 'Collapse slide rail'"
      :title="leftCollapsed ? 'Open slide rail' : 'Collapse slide rail'"
      @click="leftCollapsed = !leftCollapsed"
    >
      <ChevronRight v-if="leftCollapsed" :size="15" :stroke-width="1.8" />
      <ChevronLeft v-else :size="15" :stroke-width="1.8" />
    </button>

    <button
      v-if="!state.presenting && !leftCollapsed"
      type="button"
      class="rail-add"
      aria-label="Add slide"
      title="Add slide"
      @click="editor?.addSlide()"
    >
      <Plus :size="14" :stroke-width="1.8" />
      Add slide
    </button>

    <div v-if="!state.presenting" class="presentation-bar">
      <div class="group">
        <button type="button" class="icon-tool" aria-label="Add slide" title="Add slide" @click="editor?.addSlide()">
          <Plus :size="16" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-tool" aria-label="Duplicate slide" title="Duplicate slide" @click="editor?.duplicateSlide()">
          <Copy :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-tool" aria-label="Delete slide" title="Delete slide" :disabled="!state.canDeleteSlide" @click="editor?.deleteSlide()">
          <Trash2 :size="15" :stroke-width="1.8" />
        </button>
      </div>
      <span class="divider" />
      <div class="group">
        <button type="button" class="icon-tool" aria-label="Add text" title="Add text" @click="addText">
          <Type :size="16" :stroke-width="1.8" />
        </button>
        <div class="menu-control">
          <button type="button" class="icon-tool" aria-label="Add shape" title="Add shape" @click.stop="shapeMenuOpen = !shapeMenuOpen">
            <Shapes :size="16" :stroke-width="1.8" />
            <ChevronDown :size="11" :stroke-width="1.8" />
          </button>
          <div v-if="shapeMenuOpen" class="inline-menu shape-menu">
            <button v-for="shape in shapeOptions" :key="shape.kind" type="button" @click="addShape(shape.kind)">
              <component :is="shape.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
              {{ shape.label }}
            </button>
          </div>
        </div>
        <button type="button" class="icon-tool" aria-label="Add image" title="Add image" @click="addImage">
          <ImageIcon :size="16" :stroke-width="1.8" />
        </button>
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

    <button
      v-if="!state.presenting && rightCollapsed"
      type="button"
      class="inspector-open"
      aria-label="Open inspector"
      title="Open inspector"
      @click="rightCollapsed = false"
    >
      <ChevronLeft :size="15" :stroke-width="1.8" />
    </button>

    <aside v-if="!state.presenting && !rightCollapsed" class="inspector-panel" aria-label="Selection inspector">
      <header class="inspector-head">
        <span>INSPECTOR</span>
        <button type="button" aria-label="Collapse inspector" title="Collapse inspector" @click="rightCollapsed = true">
          <ChevronRight :size="15" :stroke-width="1.8" />
        </button>
      </header>

      <template v-if="state.selectedIds.length === 0">
        <section class="inspector-section">
          <p class="inspector-kicker">SLIDE</p>
          <h3>Slide {{ state.activeSlideIndex + 1 }}</h3>
          <div class="inspector-field">
            <span>Background</span>
            <div class="swatch-grid">
              <button
                v-for="color in backgroundColors"
                :key="color"
                type="button"
                class="background-swatch"
                :class="{ active: state.activeBackground.toLowerCase() === color.toLowerCase() }"
                :style="{ background: color }"
                :aria-label="`Background ${color}`"
                :title="color"
                @click="setSlideBackground(color)"
              >
                <Check v-if="state.activeBackground.toLowerCase() === color.toLowerCase()" :size="12" :stroke-width="2.2" />
              </button>
            </div>
          </div>
          <div class="inspector-meta">1280 × 720 · 16:9</div>
        </section>
      </template>

      <template v-else-if="state.selectedKind === 'text' && state.selectedTransform">
        <section class="inspector-section">
          <p class="inspector-kicker">TEXT</p>
          <h3>{{ state.selectedIds.length === 1 ? "Text object" : `${state.selectedIds.length} objects` }}</h3>
          <label class="inspector-field">
            <span>Variant</span>
            <select :value="state.selectedVariant ?? 'body'" @change="setVariant">
              <option v-for="variant in variants" :key="variant.value" :value="variant.value">{{ variant.label }}</option>
            </select>
          </label>
          <label class="inspector-field">
            <span>Size</span>
            <input :value="state.selectedFontSize" type="number" min="8" max="256" @change="setFontSize" />
          </label>
          <label class="inspector-field">
            <span>Color</span>
            <input :value="state.selectedFill" type="color" @input="setFill" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">LAYOUT</p>
          <div class="inspector-pair">
            <label><span>X</span><input :value="state.selectedTransform.x" type="number" step="1" @change="setTransformField('x', $event)" /></label>
            <label><span>Y</span><input :value="state.selectedTransform.y" type="number" step="1" @change="setTransformField('y', $event)" /></label>
          </div>
          <div class="inspector-pair">
            <label><span>W</span><input :value="state.selectedTransform.width" type="number" min="1" step="1" @change="setTransformField('width', $event)" /></label>
            <label><span>H</span><input :value="state.selectedTransform.height" type="number" min="1" step="1" @change="setTransformField('height', $event)" /></label>
          </div>
          <label class="inspector-field">
            <span>Rotation</span>
            <input :value="state.selectedTransform.rotation" type="number" step="1" @change="setTransformField('rotation', $event)" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">APPEARANCE</p>
          <label class="inspector-field">
            <span>Opacity</span>
            <input :value="Math.round(state.selectedOpacity * 100)" type="number" min="0" max="100" step="1" @change="setOpacity" />
          </label>
        </section>
      </template>

      <template v-else-if="state.selectedKind === 'shape' && state.selectedTransform">
        <section class="inspector-section">
          <p class="inspector-kicker">SHAPE</p>
          <h3>{{ state.selectedIds.length === 1 ? "Shape" : `${state.selectedIds.length} objects` }}</h3>
          <label class="inspector-field">
            <span>Kind</span>
            <select :value="state.selectedShapeKind ?? 'rect'" @change="setShape">
              <option v-for="shape in shapes" :key="shape" :value="shape">{{ shape }}</option>
            </select>
          </label>
          <label class="inspector-field">
            <span>Fill</span>
            <input :value="state.selectedFill" type="color" @input="setFill" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">LAYOUT</p>
          <div class="inspector-pair">
            <label><span>X</span><input :value="state.selectedTransform.x" type="number" step="1" @change="setTransformField('x', $event)" /></label>
            <label><span>Y</span><input :value="state.selectedTransform.y" type="number" step="1" @change="setTransformField('y', $event)" /></label>
          </div>
          <div class="inspector-pair">
            <label><span>W</span><input :value="state.selectedTransform.width" type="number" min="1" step="1" @change="setTransformField('width', $event)" /></label>
            <label><span>H</span><input :value="state.selectedTransform.height" type="number" min="1" step="1" @change="setTransformField('height', $event)" /></label>
          </div>
          <label class="inspector-field">
            <span>Rotation</span>
            <input :value="state.selectedTransform.rotation" type="number" step="1" @change="setTransformField('rotation', $event)" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">APPEARANCE</p>
          <label class="inspector-field">
            <span>Opacity</span>
            <input :value="Math.round(state.selectedOpacity * 100)" type="number" min="0" max="100" step="1" @change="setOpacity" />
          </label>
        </section>
      </template>

      <template v-else-if="state.selectedKind === 'group' && state.selectedTransform">
        <section class="inspector-section">
          <p class="inspector-kicker">GROUP</p>
          <h3>{{ state.selectedIds.length === 1 ? "Group" : `${state.selectedIds.length} objects` }}</h3>
          <div class="inspector-meta">Uniform scale only</div>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">LAYOUT</p>
          <div class="inspector-pair">
            <label><span>X</span><input :value="state.selectedTransform.x" type="number" step="1" @change="setTransformField('x', $event)" /></label>
            <label><span>Y</span><input :value="state.selectedTransform.y" type="number" step="1" @change="setTransformField('y', $event)" /></label>
          </div>
          <div class="inspector-pair">
            <label><span>W</span><input :value="state.selectedTransform.width" type="number" min="1" step="1" @change="setTransformField('width', $event)" /></label>
            <label><span>H</span><input :value="state.selectedTransform.height" type="number" min="1" step="1" @change="setTransformField('height', $event)" /></label>
          </div>
          <label class="inspector-field">
            <span>Rotation</span>
            <input :value="state.selectedTransform.rotation" type="number" step="1" @change="setTransformField('rotation', $event)" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">APPEARANCE</p>
          <label class="inspector-field">
            <span>Opacity</span>
            <input :value="Math.round(state.selectedOpacity * 100)" type="number" min="0" max="100" step="1" @change="setOpacity" />
          </label>
          <button type="button" class="inspector-button" @click="editor?.ungroupSelected()">Ungroup</button>
        </section>
      </template>

      <template v-else-if="state.selectedKind === 'image' && state.selectedTransform">
        <section class="inspector-section">
          <p class="inspector-kicker">IMAGE</p>
          <h3>{{ state.selectedIds.length === 1 ? "Image" : `${state.selectedIds.length} objects` }}</h3>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">LAYOUT</p>
          <div class="inspector-pair">
            <label><span>X</span><input :value="state.selectedTransform.x" type="number" step="1" @change="setTransformField('x', $event)" /></label>
            <label><span>Y</span><input :value="state.selectedTransform.y" type="number" step="1" @change="setTransformField('y', $event)" /></label>
          </div>
          <div class="inspector-pair">
            <label><span>W</span><input :value="state.selectedTransform.width" type="number" min="1" step="1" @change="setTransformField('width', $event)" /></label>
            <label><span>H</span><input :value="state.selectedTransform.height" type="number" min="1" step="1" @change="setTransformField('height', $event)" /></label>
          </div>
          <label class="inspector-field">
            <span>Rotation</span>
            <input :value="state.selectedTransform.rotation" type="number" step="1" @change="setTransformField('rotation', $event)" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">APPEARANCE</p>
          <label class="inspector-field">
            <span>Opacity</span>
            <input :value="Math.round(state.selectedOpacity * 100)" type="number" min="0" max="100" step="1" @change="setOpacity" />
          </label>
        </section>
      </template>

      <template v-else>
        <section class="inspector-section">
          <p class="inspector-kicker">SELECTION</p>
          <h3>{{ state.selectedIds.length }} objects</h3>
          <div class="inspector-meta">Move, group or delete the selection.</div>
        </section>
      </template>

      <section v-if="state.selectedIds.length > 0" class="inspector-section inspector-actions">
        <button v-if="state.canGroup" type="button" class="inspector-button" @click="editor?.groupSelected()">Group selection</button>
        <button type="button" class="inspector-button danger" :disabled="!state.selectedIds.length" @click="editor?.deleteSelected()">Delete selection</button>
      </section>
    </aside>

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
  right: 304px;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 6px 10px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-bone);
  z-index: 4;
}
.presentation-surface.rail-collapsed .presentation-bar {
  left: 58px;
}
.presentation-surface.inspector-collapsed .presentation-bar {
  right: 58px;
}
.rail-toggle {
  position: absolute;
  top: 16px;
  left: 144px;
  z-index: 6;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--color-mist);
  background: var(--color-bone);
  color: var(--color-sage-gray);
}
.presentation-surface.rail-collapsed .rail-toggle {
  left: 20px;
}
.rail-add {
  position: absolute;
  left: 20px;
  bottom: 42px;
  z-index: 6;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--color-mist);
  background: var(--color-bone);
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.03em;
}
.rail-add:hover {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.group {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.icon-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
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
.background-swatch {
  width: 19px;
  height: 19px;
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
.background-swatch.active {
  outline: 2px solid var(--color-deep-teal);
  outline-offset: 1px;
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
.inspector-panel {
  position: absolute;
  top: 14px;
  right: 14px;
  bottom: 44px;
  width: 278px;
  z-index: 5;
  display: block;
  overflow-y: auto;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-bone);
}
.inspector-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border-bottom: 1px solid var(--color-mist);
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
}
.inspector-head button {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 50%;
  color: var(--color-sage-gray);
}
.inspector-head button:hover {
  background: var(--color-eucalyptus);
}
.inspector-section {
  display: grid;
  gap: 9px;
  padding: 14px;
  border-bottom: 1px solid var(--color-mist);
}
.inspector-kicker {
  margin: 0;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
}
.inspector-section h3 {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 18px;
  font-weight: 500;
  letter-spacing: -0.01em;
  color: var(--color-forest-ink);
}
.inspector-meta {
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.03em;
}
.inspector-field {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}
.inspector-field input,
.inspector-field select,
.inspector-pair input {
  width: 100%;
  height: 30px;
  padding: 0 7px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 11px;
  text-transform: none;
}
.inspector-field input[type="color"] {
  width: 40px;
  padding: 2px;
}
.inspector-pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.inspector-pair label {
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr);
  align-items: center;
  gap: 4px;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
}
.swatch-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.inspector-button {
  width: 100%;
  height: 30px;
  border: 1px solid var(--color-mist) !important;
  border-radius: var(--radius-md) !important;
  background: var(--color-linen) !important;
  color: var(--color-forest-ink);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.03em;
}
.inspector-button:hover {
  background: var(--color-eucalyptus) !important;
}
.inspector-button.danger {
  color: var(--color-crimson-specimen) !important;
}
.inspector-actions {
  border-bottom: 0;
}
.inspector-open {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 6;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid var(--color-mist);
  background: var(--color-bone);
  color: var(--color-sage-gray);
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
.presentation-surface.rail-collapsed .slide-status {
  left: 20px;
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
