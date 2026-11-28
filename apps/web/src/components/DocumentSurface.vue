<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useTemplateRef, watch } from "vue";
import { AnimatePresence, motion } from "motion-v";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  Check,
  ClipboardPaste,
  Code,
  Copy,
  CopyPlus,
  Heading1,
  Heading2,
  Heading3,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  MousePointer2,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  Quote,
  Redo2,
  Scissors,
  Strikethrough,
  Table2,
  Trash2,
  Type,
  Underline,
  Undo2,
  X,
} from "@lucide/vue";
import { springSnappy } from "@/motion";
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
const emit = defineEmits<{ "document-state": [DocumentUiState] }>();

const host = useTemplateRef<HTMLDivElement>("host");
const contextMenuRef = useTemplateRef<HTMLDivElement>("contextMenuRef");
let contextReturnFocus: HTMLElement | null = null;
const state = reactive<DocumentUiState>({
  title: "Untitled",
  blockType: "none",
  marks: {},
  canUndo: false,
  canRedo: false,
  activeBlockId: null,
  blockCount: 0,
  slash: null,
  selection: null,
  blockMenu: null,
  contextMenu: null,
  selectionKind: "none",
  selectedBlockIds: [],
  selectedCharacters: 0,
  selectedWords: 0,
  selectedLines: 0,
  selectionPercent: 0,
  selectionAnchor: null,
  selectionFocus: null,
  wordCount: 0,
  characterCount: 0,
  caret: null,
  align: "left",
  indent: 0,
  composing: false,
  activeBlockOrder: null,
  blockRange: null,
  selectionDirection: "none",
  scrollPercent: 0,
});
watch(
  () => state.selectionKind,
  (kind) => {
    if (kind === "blocks") paletteOpen.value = false;
  },
);
let stage: PixiStage | null = null;
let editor: DocumentEditor | null = null;

onMounted(async () => {
  if (!host.value) return;
  stage = await createPixiStage(host.value);
  editor = new DocumentEditor(
    stage,
    props.doc,
    props.documentId,
    (next) => {
      Object.assign(state, next);
      emit("document-state", { ...next });
    },
    (blockId) => {
      props.session.updatePresence(
        blockId ? { kind: "flow", blockId } : { kind: "title" },
      );
    },
  );
  window.addEventListener("keydown", closeContextOnEscape);
});

function closeContextOnEscape(event: KeyboardEvent) {
  if (event.key !== "Escape") return;
  if (state.contextMenu) {
    event.preventDefault();
    closeContextMenu();
    return;
  }
  if (toolbarMenu.value || paletteOpen.value) {
    event.preventDefault();
    toolbarMenu.value = null;
    paletteOpen.value = false;
  }
}

onBeforeUnmount(() => {
  window.removeEventListener("keydown", closeContextOnEscape);
  if (noticeTimer) window.clearTimeout(noticeTimer);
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

function chooseSlash(index: number) {
  editor?.chooseSlash(index);
}

function hoverSlash(index: number) {
  editor?.setSlashIndex(index);
}

const paletteOpen = ref(false);
const toolbarMenu = ref<"insert" | "idle" | "text" | "block" | null>(null);
const contextConvertOpen = ref(false);
const textColors = [
  { value: "#0a1d08", label: "Forest ink" },
  { value: "#6b7860", label: "Sage gray" },
  { value: "#2b6b5e", label: "Deep teal" },
  { value: "#4a6d47", label: "Sage leaf" },
  { value: "#991e4b", label: "Crimson" },
  { value: "#80581c", label: "Amber" },
  { value: "#c27c93", label: "Rose clay" },
];

function applyTextColor(color: string) {
  editor?.setTextColor(color);
  paletteOpen.value = false;
}

function toggleToolbarMenu(menu: "insert" | "idle" | "text" | "block") {
  paletteOpen.value = false;
  toolbarMenu.value = toolbarMenu.value === menu ? null : menu;
}

function toolbarAction(action: () => void) {
  toolbarMenu.value = null;
  paletteOpen.value = false;
  action();
}

function addLink() {
  const url = window.prompt("Link URL (leave empty to remove)", "https://");
  if (url === null) return;
  editor?.setLink(url.trim() || null);
}

const notice = ref<string | null>(null);
let noticeTimer: number | null = null;

function plural(count: number, singular: string) {
  return count === 1 ? singular : `${singular}s`;
}

function notify(message: string) {
  notice.value = message;
  if (noticeTimer) window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    notice.value = null;
    noticeTimer = null;
  }, 1700);
}

async function copySelectionAction() {
  const text = await editor?.copySelection();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    notify("Copied selection");
  } catch {
    notify("Clipboard unavailable");
  }
}

async function cutSelectionAction() {
  const text = await editor?.copySelection();
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    notify("Clipboard unavailable");
    return;
  }
  await editor?.cutSelection();
  notify("Cut selection");
}

async function pasteSelectionAction() {
  try {
    const text = await navigator.clipboard.readText();
    if (text) editor?.pasteText(text);
  } catch {
    notify("Clipboard read unavailable");
  }
}

function duplicateSelectionAction() {
  editor?.duplicateBlockSelection();
  notify("Duplicated selection");
}

function deleteSelectionAction() {
  if (state.selectionKind === "blocks") editor?.deleteBlockSelection();
  else editor?.deleteTextSelection();
  notify("Deleted selection");
}

function editBlockSelectionAction() {
  editor?.editBlockSelection();
}

function clearBlockSelectionAction() {
  editor?.clearBlockSelection();
}

function alignSelection(align: "left" | "center" | "right") {
  editor?.setSelectionAlign(align);
}


function slashIcon(id: string) {
  const icons: Record<string, typeof Type> = {
    paragraph: Type,
    heading1: Heading1,
    heading2: Heading2,
    heading3: Heading3,
    bulleted: List,
    numbered: ListOrdered,
    todo: ListChecks,
    quote: Quote,
    code: Code,
    divider: Minus,
    database: Table2,
  };
  return icons[id] ?? Type;
}

const turnInto = [
  { type: "paragraph", label: "Text", icon: Type },
  { type: "heading1", label: "Heading 1", icon: Heading1 },
  { type: "heading2", label: "Heading 2", icon: Heading2 },
  { type: "heading3", label: "Heading 3", icon: Heading3 },
  { type: "bulleted", label: "Bulleted list", icon: List },
  { type: "numbered", label: "Numbered list", icon: ListOrdered },
  { type: "todo", label: "To-do", icon: ListChecks },
  { type: "quote", label: "Quote", icon: Quote },
  { type: "code", label: "Code", icon: Code },
] as const;

const slashStyle = computed(() => {
  const menu = state.slash;
  if (!menu) return {};
  return {
    left: `${Math.max(12, Math.min(menu.x, window.innerWidth - 340))}px`,
    top: `${Math.min(menu.y, window.innerHeight - 380)}px`,
  };
});

const blockMenuStyle = computed(() => {
  const menu = state.blockMenu;
  if (!menu) return {};
  return {
    left: `${Math.max(12, Math.min(menu.x, window.innerWidth - 220))}px`,
    top: `${Math.max(12, Math.min(menu.y, window.innerHeight - 180))}px`,
  };
});

const contextMenuStyle = computed(() => {
  const menu = state.contextMenu;
  if (!menu) return {};
  const width = 244;
  const height = state.selectionKind === "blocks" ? 430 : 330;
  return {
    left: `${Math.max(12, Math.min(menu.x, window.innerWidth - width - 12))}px`,
    top: `${Math.max(12, Math.min(menu.y, window.innerHeight - height - 12))}px`,
  };
});

const contextBlockId = computed(
  () => state.activeBlockId ?? state.selectedBlockIds[state.selectedBlockIds.length - 1] ?? null,
);

function closeContextMenu() {
  const previous = contextReturnFocus;
  contextReturnFocus = null;
  contextConvertOpen.value = false;
  editor?.closeContextMenu();
  if (previous && previous !== document.body && document.contains(previous)) {
    void nextTick(() => previous.focus({ preventScroll: true }));
  }
}

function contextMenuItems(root = contextMenuRef.value): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")).filter(
    (item) => item.offsetParent !== null,
  );
}

function focusContextMenuItem(index: number): void {
  const items = contextMenuItems();
  if (items.length === 0) return;
  const clamped = Math.max(0, Math.min(index, items.length - 1));
  items[clamped]?.focus({ preventScroll: true });
}

async function handleContextMenuKeydown(event: KeyboardEvent): Promise<void> {
  const root = contextMenuRef.value;
  if (!root) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu();
    return;
  }
  const items = contextMenuItems(root);
  const active = document.activeElement;
  const submenu = root.querySelector<HTMLElement>(".context-convert");
  if (
    event.key === "ArrowRight" &&
    active instanceof HTMLElement &&
    active.hasAttribute("data-context-turn-into") &&
    !contextConvertOpen.value
  ) {
    event.preventDefault();
    contextConvertOpen.value = true;
    await nextTick();
    root.querySelector<HTMLButtonElement>(".context-convert button")?.focus({ preventScroll: true });
    return;
  }
  if (
    event.key === "ArrowLeft" &&
    contextConvertOpen.value &&
    active instanceof HTMLElement &&
    (active.hasAttribute("data-context-turn-into") || (submenu?.contains(active) ?? false))
  ) {
    event.preventDefault();
    contextConvertOpen.value = false;
    await nextTick();
    root.querySelector<HTMLElement>("[data-context-turn-into]")?.focus({ preventScroll: true });
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const current = active instanceof HTMLElement ? items.indexOf(active as HTMLButtonElement) : -1;
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const next = current < 0 ? (delta > 0 ? 0 : items.length - 1) : (current + delta + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
    return;
  }
  if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    const index = event.key === "Home" ? 0 : items.length - 1;
    items[index]?.focus({ preventScroll: true });
  }
}

watch(
  () => state.contextMenu,
  async (menu) => {
    if (!menu) return;
    contextReturnFocus =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : null;
    contextConvertOpen.value = false;
    await nextTick();
    if (state.contextMenu) focusContextMenuItem(0);
  },
);

function contextCommand(action: () => void) {
  closeContextMenu();
  action();
}

async function copyContextBlockLink() {
  if (!contextBlockId.value) return;
  const url = new URL(window.location.href);
  url.hash = contextBlockId.value;
  try {
    await navigator.clipboard.writeText(url.toString());
    notify("Block link copied");
  } catch {
    notify("Clipboard unavailable");
  }
}

const selectionStyle = computed(() => ({
  left: "50%",
  top: "16px",
}));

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
    <div
      v-if="!state.selection || state.contextMenu"
      class="floating-toolbar"
      role="toolbar"
      aria-label="Document formatting"
    >
      <div class="toolbar-group">
        <label class="select-shell">
          <Type :size="14" :stroke-width="1.8" aria-hidden="true" />
          <select
            :value="state.blockType === 'none' || state.blockType === 'title' ? 'paragraph' : state.blockType"
            aria-label="Block type"
            @change="applyType"
            @mousedown.stop
          >
            <option v-for="[value, label] in blockOptions" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <button type="button" class="icon-button" aria-label="Insert block" title="Insert block" @mousedown.prevent @click.stop="toggleToolbarMenu('insert')">
          <Plus :size="16" :stroke-width="1.8" />
        </button>
      </div>
      <span class="divider" />
      <div class="toolbar-group">
        <button type="button" class="icon-button" aria-label="Undo" title="Undo (⌘Z)" :disabled="!state.canUndo" @mousedown.prevent @click="command(() => editor?.undo())">
          <Undo2 :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" aria-label="Redo" title="Redo (⌘⇧Z)" :disabled="!state.canRedo" @mousedown.prevent @click="command(() => editor?.redo())">
          <Redo2 :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" aria-label="More document actions" title="More" @mousedown.prevent @click.stop="toggleToolbarMenu('idle')">
          <MoreHorizontal :size="16" :stroke-width="1.8" />
        </button>
      </div>
    </div>
    <AnimatePresence>
      <motion.div
        v-if="state.selection && state.selectionKind !== 'blocks' && !state.contextMenu"
        key="selection-toolbar"
        class="selection-toolbar"
        role="toolbar"
        aria-label="Text selection formatting"
        :style="selectionStyle"
        :initial="{ opacity: 0, y: 6, scale: 0.96 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: 4, scale: 0.97 }"
        :transition="springSnappy"
        @mousedown.prevent
      >
        <button type="button" class="icon-button" :class="{ active: state.marks.bold }" aria-label="Bold" title="Bold" @click="command(() => editor?.toggleMark('bold'))">
          <Bold :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" :class="{ active: state.marks.italic }" aria-label="Italic" title="Italic" @click="command(() => editor?.toggleMark('italic'))">
          <Italic :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" :class="{ active: state.marks.underline }" aria-label="Underline" title="Underline" @click="command(() => editor?.toggleMark('underline'))">
          <Underline :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" :class="{ active: state.marks.strike }" aria-label="Strikethrough" title="Strikethrough" @click="command(() => editor?.toggleMark('strike'))">
          <Strikethrough :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" :class="{ active: state.marks.code }" aria-label="Inline code" title="Inline code" @click="command(() => editor?.toggleMark('code'))">
          <Code :size="15" :stroke-width="1.8" />
        </button>
        <span class="mini-divider" />
        <button type="button" class="icon-button" :class="{ active: state.marks.link }" aria-label="Add link" title="Add link" @click="addLink">
          <Link2 :size="15" :stroke-width="1.8" />
        </button>
        <div class="color-control">
          <button type="button" class="icon-button" :class="{ active: paletteOpen || state.marks.color }" aria-label="Text color" title="Text color" @click="paletteOpen = !paletteOpen">
            <Palette :size="15" :stroke-width="1.8" />
          </button>
          <div v-if="paletteOpen" class="color-palette" role="group" aria-label="Text colors">
            <button
              v-for="color in textColors"
              :key="color.value"
              type="button"
              class="swatch"
              :style="{ background: color.value }"
              :aria-label="color.label"
              :title="color.label"
              @click="applyTextColor(color.value)"
            >
              <Check v-if="state.marks.color === color.value" :size="11" :stroke-width="2.4" />
            </button>
          </div>
        </div>
        <span class="mini-divider" />
        <button type="button" class="icon-button" aria-label="Undo" title="Undo (⌘Z)" :disabled="!state.canUndo" @click="command(() => editor?.undo())">
          <Undo2 :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" aria-label="Redo" title="Redo (⌘⇧Z)" :disabled="!state.canRedo" @click="command(() => editor?.redo())">
          <Redo2 :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" aria-label="More selection actions" title="More" @click.stop="toggleToolbarMenu('text')">
          <MoreHorizontal :size="16" :stroke-width="1.8" />
        </button>
      </motion.div>
    </AnimatePresence>
    <AnimatePresence>
      <motion.div
        v-if="state.selection && state.selectionKind === 'blocks' && !state.contextMenu"
        key="block-selection-toolbar"
        class="selection-toolbar block-toolbar"
        role="toolbar"
        aria-label="Block selection actions"
        :style="selectionStyle"
        :initial="{ opacity: 0, y: 6, scale: 0.96 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: 4, scale: 0.97 }"
        :transition="springSnappy"
        @mousedown.prevent
      >
        <span class="selection-count">
          <MousePointer2 :size="13" :stroke-width="1.8" />
          {{ state.selectedBlockIds.length }} {{ plural(state.selectedBlockIds.length, "block") }}
        </span>
        <span class="mini-divider" />
        <label class="select-shell">
          <select :value="state.blockType === 'none' ? 'paragraph' : state.blockType" aria-label="Turn selected blocks into" @change="applyType" @mousedown.stop>
            <option v-for="[value, label] in blockOptions" :key="value" :value="value">{{ label }}</option>
          </select>
        </label>
        <button type="button" class="icon-button" aria-label="Indent blocks" title="Indent blocks (Tab)" @click="editor?.changeBlockSelectionIndent(false)">
          <IndentIncrease :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" aria-label="Outdent blocks" title="Outdent blocks (⇧Tab)" @click="editor?.changeBlockSelectionIndent(true)">
          <IndentDecrease :size="15" :stroke-width="1.8" />
        </button>
        <span class="mini-divider" />
        <button type="button" class="icon-button" aria-label="Duplicate blocks" title="Duplicate blocks" @click="duplicateSelectionAction">
          <CopyPlus :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" aria-label="Delete blocks" title="Delete blocks" @click="deleteSelectionAction">
          <Trash2 :size="15" :stroke-width="1.8" />
        </button>
        <span class="mini-divider" />
        <button type="button" class="icon-button" aria-label="Undo" title="Undo (⌘Z)" :disabled="!state.canUndo" @click="command(() => editor?.undo())">
          <Undo2 :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" aria-label="Redo" title="Redo (⌘⇧Z)" :disabled="!state.canRedo" @click="command(() => editor?.redo())">
          <Redo2 :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" aria-label="More block actions" title="More" @click.stop="toggleToolbarMenu('block')">
          <MoreHorizontal :size="16" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-button" aria-label="Clear block selection" title="Clear selection" @click="clearBlockSelectionAction">
          <X :size="15" :stroke-width="1.8" />
        </button>
      </motion.div>
    </AnimatePresence>

    <div v-if="toolbarMenu" class="toolbar-menu-backdrop" @click="toolbarMenu = null" />
    <AnimatePresence>
      <motion.div
        v-if="toolbarMenu"
        :key="toolbarMenu"
        class="toolbar-popover"
        :initial="{ opacity: 0, y: -5, scale: 0.98 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: -3, scale: 0.98 }"
        :transition="springSnappy"
        role="menu"
      >
        <template v-if="toolbarMenu === 'insert'">
          <p class="popover-label">INSERT BELOW</p>
          <button v-for="option in turnInto" :key="option.type" type="button" @click="toolbarAction(() => editor?.insertBlock(option.type))">
            <component :is="option.icon" :size="14" :stroke-width="1.8" />
            {{ option.label }}
          </button>
          <button type="button" @click="toolbarAction(() => editor?.insertBlock('divider'))"><Minus :size="14" :stroke-width="1.8" /> Divider</button>
          <button type="button" @click="toolbarAction(() => editor?.insertBlock('database'))"><Table2 :size="14" :stroke-width="1.8" /> Database</button>
        </template>
        <template v-else-if="toolbarMenu === 'idle'">
          <p class="popover-label">DOCUMENT</p>
          <button type="button" @click="toolbarAction(() => editor?.selectAllBlocks())"><MousePointer2 :size="14" :stroke-width="1.8" /> Select all blocks</button>
          <button type="button" @click="toolbarAction(copyContextBlockLink)"><Link2 :size="14" :stroke-width="1.8" /> Copy link to block</button>
        </template>
        <template v-else-if="toolbarMenu === 'text'">
          <p class="popover-label">SELECTION</p>
          <div class="popover-icon-row">
            <button type="button" aria-label="Align left" title="Align left" @click="toolbarAction(() => alignSelection('left'))"><AlignLeft :size="15" :stroke-width="1.8" /></button>
            <button type="button" aria-label="Align center" title="Align center" @click="toolbarAction(() => alignSelection('center'))"><AlignCenter :size="15" :stroke-width="1.8" /></button>
            <button type="button" aria-label="Align right" title="Align right" @click="toolbarAction(() => alignSelection('right'))"><AlignRight :size="15" :stroke-width="1.8" /></button>
          </div>
          <button type="button" @click="toolbarAction(copySelectionAction)"><Copy :size="14" :stroke-width="1.8" /> Copy</button>
          <button type="button" @click="toolbarAction(cutSelectionAction)"><Scissors :size="14" :stroke-width="1.8" /> Cut</button>
          <button type="button" @click="toolbarAction(() => editor?.selectAllBlocks())"><MousePointer2 :size="14" :stroke-width="1.8" /> Select all blocks</button>
          <button type="button" class="danger" @click="toolbarAction(deleteSelectionAction)"><Trash2 :size="14" :stroke-width="1.8" /> Delete selection</button>
        </template>
        <template v-else>
          <p class="popover-label">BLOCKS</p>
          <button type="button" @click="toolbarAction(editBlockSelectionAction)"><Pencil :size="14" :stroke-width="1.8" /> Edit block</button>
          <button type="button" @click="toolbarAction(copySelectionAction)"><Copy :size="14" :stroke-width="1.8" /> Copy</button>
          <button type="button" @click="toolbarAction(cutSelectionAction)"><Scissors :size="14" :stroke-width="1.8" /> Cut</button>
          <button type="button" @click="toolbarAction(copyContextBlockLink)"><Link2 :size="14" :stroke-width="1.8" /> Copy link to block</button>
          <div class="popover-icon-row">
            <button type="button" aria-label="Align left" title="Align left" @click="toolbarAction(() => alignSelection('left'))"><AlignLeft :size="15" :stroke-width="1.8" /></button>
            <button type="button" aria-label="Align center" title="Align center" @click="toolbarAction(() => alignSelection('center'))"><AlignCenter :size="15" :stroke-width="1.8" /></button>
            <button type="button" aria-label="Align right" title="Align right" @click="toolbarAction(() => alignSelection('right'))"><AlignRight :size="15" :stroke-width="1.8" /></button>
          </div>
          <button type="button" @click="toolbarAction(() => editor?.selectAllBlocks())"><MousePointer2 :size="14" :stroke-width="1.8" /> Select all blocks</button>
        </template>
      </motion.div>
    </AnimatePresence>
    <AnimatePresence>
      <motion.div
        v-if="state.blockMenu"
        key="block-menu"
        class="block-menu"
        :style="blockMenuStyle"
        :initial="{ opacity: 0, y: -4, scale: 0.98 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: -3, scale: 0.99 }"
        :transition="springSnappy"
        @mousedown.prevent
      >
        <p class="block-menu-title">TURN INTO</p>
        <button
          v-for="option in turnInto"
          :key="option.type"
          type="button"
          @click="editor?.convertBlock(state.blockMenu.blockId, option.type)"
        >
          <component :is="option.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
          {{ option.label }}
        </button>
        <hr />
        <p class="block-menu-title">ACTIONS</p>
        <button type="button" @click="editor?.duplicateBlock(state.blockMenu.blockId)">
          <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
          Duplicate
        </button>
        <button type="button" @click="editor?.moveBlock(state.blockMenu.blockId, -1)">
          <ArrowUp :size="14" :stroke-width="1.8" aria-hidden="true" />
          Move up
        </button>
        <button type="button" @click="editor?.moveBlock(state.blockMenu.blockId, 1)">
          <ArrowDown :size="14" :stroke-width="1.8" aria-hidden="true" />
          Move down
        </button>
        <button type="button" class="danger" @click="editor?.deleteBlock(state.blockMenu.blockId)">
          <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
          Delete
        </button>
      </motion.div>
    </AnimatePresence>
    <AnimatePresence>
      <motion.div
        v-if="state.contextMenu"
        key="context-menu"
        class="context-menu"
        :style="contextMenuStyle"
        :initial="{ opacity: 0, y: 4, scale: 0.98 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: 3, scale: 0.99 }"
        :transition="springSnappy"
      >
        <div
          ref="contextMenuRef"
          class="context-menu-inner"
          role="menu"
          tabindex="-1"
          @keydown="handleContextMenuKeydown"
        >
        <p class="context-title">
          {{ state.contextMenu.kind === "blocks" ? "BLOCK" : state.contextMenu.kind === "title" ? "PAGE TITLE" : "TEXT" }}
        </p>
        <template v-if="state.contextMenu.kind === 'blocks'">
          <button type="button" @click="contextCommand(editBlockSelectionAction)">
            <Pencil :size="14" :stroke-width="1.8" />
            Edit block
          </button>
          <button type="button" @click="contextCommand(duplicateSelectionAction)">
            <CopyPlus :size="14" :stroke-width="1.8" />
            Duplicate
          </button>
          <button type="button" @click="contextCommand(copySelectionAction)">
            <Copy :size="14" :stroke-width="1.8" />
            Copy
          </button>
          <button type="button" @click="contextCommand(cutSelectionAction)">
            <Scissors :size="14" :stroke-width="1.8" />
            Cut
          </button>
          <button type="button" class="danger" @click="contextCommand(deleteSelectionAction)">
            <Trash2 :size="14" :stroke-width="1.8" />
            Delete
          </button>
          <template v-if="contextBlockId && state.selectedBlockIds.length <= 1">
            <button type="button" @click="contextCommand(() => contextBlockId && editor?.moveBlock(contextBlockId, -1))">
              <ArrowUp :size="14" :stroke-width="1.8" />
              Move up
            </button>
            <button type="button" @click="contextCommand(() => contextBlockId && editor?.moveBlock(contextBlockId, 1))">
              <ArrowDown :size="14" :stroke-width="1.8" />
              Move down
            </button>
            <button type="button" @click="contextCommand(copyContextBlockLink)">
              <Link2 :size="14" :stroke-width="1.8" />
              Copy link
            </button>
          </template>
          <hr />
          <div class="context-align">
            <button type="button" aria-label="Align left" title="Align left" @click="contextCommand(() => alignSelection('left'))">
              <AlignLeft :size="14" :stroke-width="1.8" />
            </button>
            <button type="button" aria-label="Align center" title="Align center" @click="contextCommand(() => alignSelection('center'))">
              <AlignCenter :size="14" :stroke-width="1.8" />
            </button>
            <button type="button" aria-label="Align right" title="Align right" @click="contextCommand(() => alignSelection('right'))">
              <AlignRight :size="14" :stroke-width="1.8" />
            </button>
            <button type="button" class="context-select-all" @click="contextCommand(() => editor?.selectAllBlocks())">
              Select all
            </button>
          </div>
          <hr />
          <button v-if="contextBlockId" type="button" data-context-turn-into @click.stop="contextConvertOpen = !contextConvertOpen">
            <Type :size="14" :stroke-width="1.8" />
            Turn into
            <span class="context-hint">{{ contextConvertOpen ? "−" : "+" }}</span>
          </button>
          <div v-if="contextConvertOpen" class="context-convert">
            <button
              v-for="option in turnInto"
              :key="option.type"
              type="button"
              @click="contextCommand(() => editor?.setBlockType(option.type))"
            >
              <component :is="option.icon" :size="13" :stroke-width="1.8" aria-hidden="true" />
              {{ option.label }}
            </button>
          </div>
        </template>
        <template v-else>
          <button type="button" @click="contextCommand(copySelectionAction)">
            <Copy :size="14" :stroke-width="1.8" />
            Copy
          </button>
          <button type="button" @click="contextCommand(cutSelectionAction)">
            <Scissors :size="14" :stroke-width="1.8" />
            Cut
          </button>
          <button type="button" @click="contextCommand(pasteSelectionAction)">
            <ClipboardPaste :size="14" :stroke-width="1.8" />
            Paste
          </button>
          <button type="button" class="danger" @click="contextCommand(deleteSelectionAction)">
            <Trash2 :size="14" :stroke-width="1.8" />
            Delete
          </button>
          <template v-if="state.contextMenu.kind === 'text'">
            <hr />
            <div class="context-format">
              <button type="button" :class="{ active: state.marks.bold }" aria-label="Bold" title="Bold" @click="contextCommand(() => editor?.toggleMark('bold'))">
                <Bold :size="14" :stroke-width="1.8" />
              </button>
              <button type="button" :class="{ active: state.marks.italic }" aria-label="Italic" title="Italic" @click="contextCommand(() => editor?.toggleMark('italic'))">
                <Italic :size="14" :stroke-width="1.8" />
              </button>
              <button type="button" :class="{ active: state.marks.underline }" aria-label="Underline" title="Underline" @click="contextCommand(() => editor?.toggleMark('underline'))">
                <Underline :size="14" :stroke-width="1.8" />
              </button>
              <button type="button" :class="{ active: state.marks.strike }" aria-label="Strikethrough" title="Strikethrough" @click="contextCommand(() => editor?.toggleMark('strike'))">
                <Strikethrough :size="14" :stroke-width="1.8" />
              </button>
              <button type="button" :class="{ active: state.marks.code }" aria-label="Inline code" title="Inline code" @click="contextCommand(() => editor?.toggleMark('code'))">
                <Code :size="14" :stroke-width="1.8" />
              </button>
              <button type="button" aria-label="Add link" title="Add link" @click="contextCommand(addLink)">
                <Link2 :size="14" :stroke-width="1.8" />
              </button>
            </div>
            <div class="context-colors" role="group" aria-label="Text colors">
              <button
                v-for="color in textColors"
                :key="color.value"
                type="button"
                class="context-swatch"
                :style="{ background: color.value }"
                :aria-label="color.label"
                :title="color.label"
                @click="contextCommand(() => editor?.setTextColor(color.value))"
              />
            </div>
          </template>
          <button v-if="state.contextMenu.kind === 'title'" type="button" @click="contextCommand(() => editor?.selectTitleAll())">
            <Type :size="14" :stroke-width="1.8" />
            Select title
          </button>
          <button type="button" @click="contextCommand(() => editor?.selectAllBlocks())">
            <MousePointer2 :size="14" :stroke-width="1.8" />
            Select all blocks
          </button>
        </template>
        </div>
      </motion.div>
    </AnimatePresence>
    <div v-if="state.contextMenu" class="context-backdrop" @click="closeContextMenu" />
    <AnimatePresence>
      <motion.div
        v-if="state.slash"
        key="slash-menu"
        class="slash-menu"
        :style="slashStyle"
        :initial="{ opacity: 0, y: 6, scale: 0.97 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: 4, scale: 0.98 }"
        :transition="springSnappy"
        @mousedown.prevent
      >
        <div class="slash-head">
          <span>Basic blocks</span>
          <span class="slash-hint">↑↓ navigate · ↵ insert</span>
        </div>
        <button
          v-for="(option, index) in state.slash.options"
          :key="option.id"
          type="button"
          class="slash-option"
          :class="{ active: state.slash.selectedIndex === index }"
          @mouseenter="hoverSlash(index)"
          @click="chooseSlash(index)"
        >
          <span class="slash-icon"><component :is="slashIcon(option.id)" :size="14" :stroke-width="1.8" aria-hidden="true" /></span>
          <span class="slash-copy">
            <span class="slash-label">{{ option.label }}</span>
            <span class="slash-description">{{ option.description }}</span>
          </span>
          <kbd>{{ option.shortcut }}</kbd>
        </button>
      </motion.div>
    </AnimatePresence>
    <div v-if="notice" class="surface-notice" role="status">{{ notice }}</div>
  </div>
</template>

<style scoped>
.document-surface {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: var(--color-linen);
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
  gap: 7px;
  padding: 7px 10px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-bone);
  z-index: 3;
  max-width: calc(100% - 48px);
  overflow-x: auto;
  scrollbar-width: none;
}
.toolbar-group {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.toolbar-menu-backdrop {
  position: absolute;
  inset: 0;
  z-index: 10;
}
.toolbar-popover {
  position: absolute;
  top: 62px;
  left: 50%;
  z-index: 15;
  width: 244px;
  max-height: min(420px, calc(100vh - 88px));
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
  transform: translateX(-50%);
}
.toolbar-popover button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border-radius: var(--radius-md);
  text-align: left;
}
.toolbar-popover button:hover {
  background: var(--color-bone);
}
.toolbar-popover button.danger {
  color: var(--color-crimson-specimen);
}
.popover-label {
  margin: 4px 8px 6px;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
}
.popover-icon-row {
  display: flex;
  gap: 2px;
  padding: 4px 6px;
}
.popover-icon-row button {
  width: 30px;
  justify-content: center;
}
.select-shell {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-left: 7px;
  color: var(--color-sage-gray);
}
.icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  padding: 0;
}
.divider {
  width: 1px;
  height: 20px;
  background: var(--color-mist);
  flex: none;
}
button,
select {
  border: 0;
  background: transparent;
  color: var(--color-olive-press);
  font: inherit;
  font-size: 11px;
  line-height: 1;
  height: 28px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
}
button {
  padding: 0 9px;
}
button:hover,
select:hover {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
button.active {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
button:disabled {
  opacity: 0.35;
  cursor: default;
}
.select-shell select {
  height: 28px;
  padding: 0 24px 0 4px;
  appearance: none;
  border: 1px solid transparent;
  border-radius: 999px;
  background-color: transparent;
  background-image: linear-gradient(45deg, transparent 50%, var(--color-sage-gray) 50%),
    linear-gradient(135deg, var(--color-sage-gray) 50%, transparent 50%);
  background-position:
    calc(100% - 13px) 12px,
    calc(100% - 9px) 12px;
  background-size: 4px 4px, 4px 4px;
  background-repeat: no-repeat;
}
.select-shell select:hover {
  background-color: var(--color-eucalyptus);
}
.selection-toolbar {
  position: absolute;
  z-index: 5;
  translate: -50% 0;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 5px;
  border: 1px solid var(--color-mist);
  border-radius: 999px;
  background: var(--color-surface-glow);
  box-shadow: 0 8px 24px rgb(10 29 8 / 8%);
}
.selection-toolbar .icon-button {
  width: 28px;
  padding: 0;
}
.block-toolbar {
  gap: 1px;
}
.selection-count {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 7px 0 5px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-gray);
  white-space: nowrap;
}
.mini-divider {
  width: 1px;
  height: 16px;
  margin: 0 3px;
  background: var(--color-mist);
}
.color-control {
  position: relative;
}
.color-palette {
  position: absolute;
  top: 34px;
  right: 0;
  display: grid;
  grid-template-columns: repeat(4, 20px);
  gap: 6px;
  padding: 9px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
  box-shadow: 0 8px 24px rgb(10 29 8 / 10%);
}
.color-palette .swatch {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid rgb(10 29 8 / 12%);
  border-radius: 50%;
  color: var(--color-linen);
}
.color-palette .swatch:hover {
  transform: scale(1.08);
}
.block-menu {
  position: absolute;
  z-index: 6;
  width: 210px;
  max-height: 380px;
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
}
.block-menu-title {
  margin: 0;
  padding: 5px 8px 7px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  color: var(--color-sage-mist);
}
.block-menu hr {
  margin: 5px 4px;
  border: 0;
  border-top: 1px solid var(--color-mist);
}
.block-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-forest-ink);
  font-family: var(--font-sans);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.block-menu button:hover {
  background: var(--color-bone);
}
.block-menu button.danger {
  color: var(--color-crimson-specimen);
}
.context-menu {
  position: absolute;
  z-index: 12;
  width: 244px;
  max-height: min(480px, calc(100vh - 24px));
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
  box-shadow: 0 14px 40px rgb(10 29 8 / 16%);
}
.context-title {
  margin: 0;
  padding: 5px 8px 7px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
  color: var(--color-sage-mist);
}
.context-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 29px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 12px;
  text-align: left;
  white-space: nowrap;
}
.context-menu button:hover,
.context-menu button.active {
  background: var(--color-bone);
}
.context-menu button:focus-visible {
  outline: 1px solid var(--color-forest-ink);
  outline-offset: -2px;
  background: var(--color-bone);
}
.context-menu button.danger {
  color: var(--color-crimson-specimen);
}
.context-menu hr {
  margin: 5px 4px;
  border: 0;
  border-top: 1px solid var(--color-mist);
}
.context-hint {
  margin-left: auto;
  color: var(--color-sage-mist);
}
.context-align,
.context-format {
  display: flex;
  align-items: center;
  gap: 2px;
}
.context-align button,
.context-format button {
  width: 28px;
  padding: 0;
  justify-content: center;
}
.context-colors {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px 2px;
}
.context-colors .context-swatch {
  width: 17px;
  height: 17px;
  padding: 0;
  border: 1px solid rgb(10 29 8 / 15%);
  border-radius: 50%;
}
.context-colors .context-swatch:hover {
  transform: scale(1.1);
}
.context-select-all {
  margin-left: auto;
  width: auto !important;
  padding: 0 7px !important;
  font-family: var(--font-mono);
  font-size: 9px !important;
  text-transform: uppercase;
}
.context-convert {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 2px;
  padding: 3px 0 2px 16px;
}
.context-convert button {
  height: 27px;
  font-size: 11px;
}
.context-backdrop {
  position: absolute;
  inset: 0;
  z-index: 11;
}
.slash-menu {
  position: absolute;
  z-index: 6;
  width: min(320px, calc(100% - 24px));
  max-height: 360px;
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
}
.slash-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 8px 8px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-mist);
}
.slash-hint {
  font-size: 8px;
  letter-spacing: 0.01em;
  text-transform: none;
}
.slash-option {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-forest-ink);
  text-align: left;
  cursor: pointer;
}
.slash-option:hover,
.slash-option.active {
  background: var(--color-bone);
}
.slash-icon {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  flex: none;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
  font-family: var(--font-display);
  font-size: 13px;
  color: var(--color-sage-leaf);
}
.slash-copy {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}
.slash-label {
  font-family: var(--font-sans);
  font-size: 13px;
  letter-spacing: -0.01em;
}
.slash-description {
  overflow: hidden;
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.slash-option kbd {
  flex: none;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 8px;
}
.surface-notice {
  position: absolute;
  bottom: 34px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 7;
  padding: 7px 12px;
  border: 1px solid var(--color-mist);
  border-radius: 999px;
  background: var(--color-surface-glow);
  color: var(--color-forest-ink);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  box-shadow: 0 6px 18px rgb(10 29 8 / 10%);
}
</style>
