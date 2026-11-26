<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, useTemplateRef } from "vue";
import type { LoroDoc } from "loro-crdt";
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

const host = useTemplateRef<HTMLDivElement>("host");
const state = reactive<PresentationUiState>({
  slides: [],
  activeSlideId: "",
  activeSlideIndex: 0,
  selectedIds: [],
  selectedKind: null,
  selectedVariant: null,
  selectedFontSize: 0,
  selectedFill: "#111827",
  selectedShapeKind: null,
  canGroup: false,
  canUngroup: false,
  canDeleteSlide: false,
  presenting: false,
});
let stage: PixiStage | null = null;
let editor: PresentationEditor | null = null;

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
});

onBeforeUnmount(() => {
  editor?.destroy();
  stage?.destroy();
  editor = null;
  stage = null;
});

function addText() {
  editor?.addText();
}

function addShape() {
  editor?.addShape();
}

function addImage() {
  const url = window.prompt("Image URL (https://…)");
  if (url) editor?.addImage(url);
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
  <div class="presentation-surface">
    <div ref="host" class="pixi-host" />

    <div v-if="!state.presenting" class="presentation-bar">
      <div class="group">
        <button type="button" title="Add slide" @click="editor?.addSlide()">+ Slide</button>
        <button type="button" title="Duplicate slide" @click="editor?.duplicateSlide()">Duplicate</button>
        <button type="button" title="Delete slide" :disabled="!state.canDeleteSlide" @click="editor?.deleteSlide()">Delete slide</button>
      </div>
      <span class="divider" />
      <div class="group">
        <button type="button" @click="addText">+ Text</button>
        <button type="button" @click="addShape">+ Shape</button>
        <button type="button" @click="addImage">+ Image</button>
      </div>
      <span class="divider" />
      <div class="group">
        <button type="button" :disabled="!state.canGroup" @click="editor?.groupSelected()">Group</button>
        <button type="button" :disabled="!state.canUngroup" @click="editor?.ungroupSelected()">Ungroup</button>
        <button type="button" :disabled="!state.selectedIds.length" @click="editor?.moveLayer(-1)">Send back</button>
        <button type="button" :disabled="!state.selectedIds.length" @click="editor?.moveLayer(1)">Bring front</button>
        <button type="button" :disabled="!state.selectedIds.length" @click="editor?.deleteSelected()">Delete</button>
      </div>
      <span class="divider" />
      <div class="group">
        <button type="button" @click="editor?.undo()">Undo</button>
        <button type="button" @click="editor?.redo()">Redo</button>
      </div>
      <button type="button" class="present" @click="editor?.startPresentation()">Present ▸</button>
    </div>

    <div v-if="!state.presenting && state.selectedKind === 'text'" class="inspector">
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
    </div>

    <div v-if="!state.presenting && state.selectedKind === 'shape'" class="inspector">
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
    </div>

    <div v-if="!state.presenting" class="slide-status">
      {{ state.activeSlideIndex + 1 }} / {{ state.slides.length }} · {{ state.selectedIds.length }} selected · drag to move · double-click text to edit
    </div>

    <div v-if="state.presenting" class="presenting-hint" @click="editor?.stopPresentation()">
      ← → to navigate · F fullscreen · Esc exit
    </div>
  </div>
</template>

<style scoped>
.presentation-surface {
  position: absolute;
  inset: 0;
  overflow: hidden;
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
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid rgba(28, 25, 23, 0.09);
  border-radius: 12px;
  background: rgba(255, 253, 248, 0.94);
  backdrop-filter: blur(12px);
  box-shadow: 0 10px 28px rgba(41, 37, 36, 0.1);
  z-index: 4;
  overflow-x: auto;
}
.group {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
button {
  border: 0;
  background: transparent;
  color: #57534e;
  font: inherit;
  font-size: 11px;
  height: 28px;
  border-radius: 6px;
  padding: 0 8px;
  cursor: pointer;
  white-space: nowrap;
}
button:hover {
  background: #f1ede4;
  color: #1c1917;
}
button:disabled {
  opacity: 0.35;
  cursor: default;
}
button.present {
  margin-left: auto;
  background: #0f766e;
  color: #fff;
  padding: 0 14px;
}
button.present:hover {
  background: #115e59;
}
.divider {
  width: 1px;
  height: 20px;
  background: #e7e1d6;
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
  background: rgba(255, 253, 248, 0.95);
  border: 1px solid rgba(28, 25, 23, 0.09);
  border-radius: 10px;
  z-index: 4;
  font-size: 11px;
  color: #78716c;
}
.inspector label {
  display: flex;
  align-items: center;
  gap: 5px;
}
.inspector select,
.inspector input[type="number"] {
  height: 26px;
  border: 1px solid #e7e1d6;
  background: #fffdf8;
  border-radius: 5px;
  font: inherit;
  color: #292524;
  padding: 0 5px;
}
.inspector input[type="number"] {
  width: 56px;
}
.inspector input[type="color"] {
  width: 26px;
  height: 24px;
  padding: 0;
  border: 0;
  background: transparent;
}
.slide-status {
  position: absolute;
  bottom: 10px;
  left: 190px;
  font-size: 10px;
  color: #a8a29e;
  letter-spacing: 0.02em;
  pointer-events: none;
}
.presenting-hint {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 10px;
  color: rgba(255, 255, 255, 0.6);
  z-index: 4;
  cursor: pointer;
}
</style>
