<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, useTemplateRef } from "vue";
import type { LoroDoc } from "loro-crdt";
import type { CollabSession } from "@/collab/session";
import { createPixiStage, type PixiStage } from "@/editor/pixi";
import {
  DocumentEditor,
  type DocumentUiState,
} from "@/editor/DocumentEditor";

const props = defineProps<{
  doc: LoroDoc;
  documentId: string;
  session: CollabSession;
}>();

const host = useTemplateRef<HTMLDivElement>("host");
const state = reactive<DocumentUiState>({
  title: "Untitled",
  blockType: "none",
  marks: {},
  canUndo: false,
  canRedo: false,
  activeBlockId: null,
  blockCount: 0,
});
let stage: PixiStage | null = null;
let editor: DocumentEditor | null = null;

onMounted(async () => {
  if (!host.value) return;
  stage = await createPixiStage(host.value);
  editor = new DocumentEditor(
    stage,
    props.doc,
    props.documentId,
    (next) => Object.assign(state, next),
    (blockId) => {
      props.session.updatePresence(
        blockId ? { kind: "flow", blockId } : { kind: "title" },
      );
    },
  );
});

onBeforeUnmount(() => {
  editor?.destroy();
  stage?.destroy();
  editor = null;
  stage = null;
});

function applyType(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  editor?.convertActiveTo(value);
  editor?.refocus();
}

function command(action: () => void) {
  action();
  editor?.refocus();
}

const blockOptions = [
  ["paragraph", "Paragraph"],
  ["heading1", "Heading 1"],
  ["heading2", "Heading 2"],
  ["heading3", "Heading 3"],
  ["bulleted", "Bulleted list"],
  ["numbered", "Numbered list"],
  ["todo", "To-do"],
  ["quote", "Quote"],
  ["code", "Code"],
] as const;
</script>

<template>
  <div class="document-surface">
    <div ref="host" class="pixi-host" />
    <div class="floating-toolbar" role="toolbar" aria-label="Document formatting">
      <div class="toolbar-group">
        <select
          :value="state.blockType"
          aria-label="Block type"
          @change="applyType"
          @mousedown.prevent
        >
          <option
            v-for="[value, label] in blockOptions"
            :key="value"
            :value="value"
          >
            {{ label }}
          </option>
          <option v-if="state.blockType === 'none'" value="none" disabled>Select a block</option>
        </select>
      </div>
      <span class="divider" />
      <div class="toolbar-group">
        <button
          type="button"
          class="glyph strong"
          :class="{ active: state.marks.bold }"
          title="Bold (⌘B)"
          @mousedown.prevent
          @click="command(() => editor?.toggleMark('bold'))"
        >
          B
        </button>
        <button
          type="button"
          class="glyph italic"
          :class="{ active: state.marks.italic }"
          title="Italic (⌘I)"
          @mousedown.prevent
          @click="command(() => editor?.toggleMark('italic'))"
        >
          I
        </button>
        <button
          type="button"
          class="glyph underline"
          :class="{ active: state.marks.underline }"
          title="Underline (⌘U)"
          @mousedown.prevent
          @click="command(() => editor?.toggleMark('underline'))"
        >
          U
        </button>
        <button
          type="button"
          class="glyph"
          :class="{ active: state.marks.strike }"
          title="Strikethrough"
          @mousedown.prevent
          @click="command(() => editor?.toggleMark('strike'))"
        >
          S
        </button>
        <button
          type="button"
          class="mono"
          :class="{ active: state.marks.code }"
          title="Inline code"
          @mousedown.prevent
          @click="command(() => editor?.toggleMark('code'))"
        >
          &lt;/&gt;
        </button>
      </div>
      <span class="divider" />
      <div class="toolbar-group">
        <button type="button" title="Bulleted list" @mousedown.prevent @click="command(() => editor?.setBlockType('bulleted'))">• List</button>
        <button type="button" title="To-do" @mousedown.prevent @click="command(() => editor?.toggleTodoActive())">☑ To-do</button>
        <button type="button" title="Quote" @mousedown.prevent @click="command(() => editor?.setBlockType('quote'))">❝ Quote</button>
        <button type="button" title="Code block" @mousedown.prevent @click="command(() => editor?.setBlockType('code'))">Code block</button>
      </div>
      <span class="divider" />
      <div class="toolbar-group">
        <button type="button" title="Insert divider" @mousedown.prevent @click="command(() => editor?.insertBlock('divider'))">―</button>
        <button type="button" title="Insert database" @mousedown.prevent @click="command(() => editor?.insertDatabase())">Table</button>
        <button type="button" title="Delete block" @mousedown.prevent @click="command(() => editor?.deleteActiveBlock())">⌫</button>
      </div>
      <span class="divider" />
      <div class="toolbar-group">
        <button type="button" title="Undo (⌘Z)" :disabled="!state.canUndo" @mousedown.prevent @click="command(() => editor?.undo())">↶</button>
        <button type="button" title="Redo (⌘⇧Z)" :disabled="!state.canRedo" @mousedown.prevent @click="command(() => editor?.redo())">↷</button>
      </div>
    </div>
    <div class="surface-hint">
      {{ state.blockCount }} blocks · click any text to edit · ⌘B / ⌘I / ⌘U
    </div>
  </div>
</template>

<style scoped>
.document-surface {
  position: absolute;
  inset: 0;
  overflow: hidden;
}
.pixi-host {
  position: absolute;
  inset: 0;
}
.floating-toolbar {
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid rgba(28, 25, 23, 0.09);
  border-radius: 14px;
  background: rgba(255, 253, 248, 0.92);
  backdrop-filter: blur(14px);
  box-shadow: 0 12px 35px rgba(41, 37, 36, 0.12);
  z-index: 3;
}
.toolbar-group {
  display: flex;
  align-items: center;
  gap: 2px;
}
.divider {
  width: 1px;
  height: 22px;
  background: rgba(28, 25, 23, 0.1);
}
button,
select {
  border: 0;
  background: transparent;
  color: #44403c;
  font: inherit;
  font-size: 12px;
  line-height: 1;
  height: 28px;
  border-radius: 7px;
  cursor: pointer;
  white-space: nowrap;
}
button {
  padding: 0 8px;
}
button:hover,
select:hover {
  background: #f1ede4;
}
button.active {
  background: #0f766e;
  color: #fff;
}
button:disabled {
  opacity: 0.35;
  cursor: default;
}
.glyph {
  width: 28px;
  padding: 0;
  font-family: Georgia, serif;
  font-size: 14px;
}
.glyph.strong {
  font-weight: 700;
}
.glyph.italic {
  font-style: italic;
}
.glyph.underline {
  text-decoration: underline;
}
.mono {
  font-family: "JetBrains Mono", monospace;
  font-size: 11px;
}
select {
  padding: 0 22px 0 8px;
  appearance: none;
  background-image: linear-gradient(45deg, transparent 50%, #78716c 50%),
    linear-gradient(135deg, #78716c 50%, transparent 50%);
  background-position:
    calc(100% - 12px) 12px,
    calc(100% - 8px) 12px;
  background-size: 4px 4px, 4px 4px;
  background-repeat: no-repeat;
}
.surface-hint {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2;
  color: #a8a29e;
  font-size: 11px;
  letter-spacing: 0.02em;
  pointer-events: none;
}
</style>
