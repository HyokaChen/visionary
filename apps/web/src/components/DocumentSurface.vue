<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, useTemplateRef, watch, type Component } from "vue";
import { AnimatePresence, motion } from "motion-v";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  Check,
  ChevronDown,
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
  MessageSquare,
  Minus,
  MousePointer2,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  Quote,
  Redo2,
  RemoveFormatting,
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
import type { CollabSession, PeerPresence } from "@/collab/session";
import type { DocumentPresence } from "@/collab/docPresence";
import { createPixiStage, loadRenderFonts, type PixiStage } from "@/editor/pixi";
import {
  DocumentEditor,
  type DocumentUiState,
  type SlashOptionId,
} from "@/editor/DocumentEditor";
import PromptDialog from "./PromptDialog.vue";
import {
  BLOCK_HANDLE_COMMANDS,
  BLOCK_MORE_COMMANDS,
  BLOCK_TOOLBAR_COMMANDS,
  SLASH_COMMAND_IDS,
  TEXT_COLOR_OPTIONS,
  TEXT_MORE_COMMANDS,
  TEXT_ALIGN_COMMANDS,
  TEXT_TOOLBAR_COMMANDS,
  TURN_INTO_OPTIONS,
  canTurnIntoSelection,
  createDocumentRegistry,
  documentCommand,
  type DocumentCommandContext,
  type TurnIntoOption,
} from "@/interaction/documentCommands";
import { normalizeLinkUrl } from "@/interaction/documentLink";

const props = defineProps<{
  doc: LoroDoc;
  documentId: string;
  session: CollabSession;
  peers: PeerPresence[];
}>();
const emit = defineEmits<{ "document-state": [DocumentUiState] }>();

const host = useTemplateRef<HTMLDivElement>("host");
const typeMenuRef = useTemplateRef<HTMLDivElement>("typeMenuRef");
const toolbarPopoverRef = useTemplateRef<HTMLDivElement>("toolbarPopoverRef");
const blockMenuRef = useTemplateRef<HTMLDivElement>("blockMenuRef");
const colorControl = useTemplateRef<HTMLDivElement>("colorControl");
const colorPaletteRef = useTemplateRef<HTMLDivElement>("colorPaletteRef");
const contextMenuRef = useTemplateRef<HTMLDivElement>("contextMenuRef");
const colorPaletteStyle = ref<Record<string, string>>({});

const state = shallowReactive<DocumentUiState>({
  title: "Untitled",
  blockType: "none",
  comments: [],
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
  editing: false,
  activeBlockOrder: null,
  blockRange: null,
  selectionDirection: "none",
  scrollPercent: 0,
});

let stage: PixiStage | null = null;
let editor: DocumentEditor | null = null;
const registry = createDocumentRegistry();

const paletteOpen = ref(false);
const commentOpen = ref(false);
const commentBody = ref("");
const commentsPanelOpen = ref(false);
const commentList = computed(() => state.comments);
const typeMenuOpen = ref(false);
const toolbarMenu = ref<"text" | "block" | "insert" | "document" | null>(null);
const contextConvertOpen = ref(false);
const linkOpen = ref(false);
const linkValue = ref("");
const linkAnchor = ref<{ x: number; y: number } | undefined>(undefined);
let focusGeneration = 0;
let noticeTimer: number | null = null;
const notice = ref<string | null>(null);

onMounted(async () => {
  if (!host.value) return;
  await loadRenderFonts();
  stage = await createPixiStage(host.value);
  editor = new DocumentEditor(
    stage,
    props.doc,
    props.documentId,
    (next) => {
      Object.assign(state, next);
      emit("document-state", { ...next });
    },
    (presence: DocumentPresence) => {
      props.session.updatePresence(
        presence.blockId
          ? { kind: "flow", blockId: presence.blockId, doc: presence.selection }
          : { kind: "title", doc: presence.selection },
      );
    },
    () => openLinkDialog(),
  );
  editor.setPeers(props.peers);
  window.addEventListener("keydown", handleGlobalKeydown);
  window.addEventListener("pointerdown", handleGlobalPointerDown, true);
});

watch(
  () => props.peers,
  (peers) => editor?.setPeers(peers),
);

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleGlobalKeydown);
  window.removeEventListener("pointerdown", handleGlobalPointerDown, true);
  if (noticeTimer) window.clearTimeout(noticeTimer);
  editor?.destroy();
  stage?.destroy();
  editor = null;
  stage = null;
});

watch(
  () => state.selectionKind,
  (kind) => {
    if (kind === "none") {
      typeMenuOpen.value = false;
      toolbarMenu.value = null;
      paletteOpen.value = false;
    }
    if (kind === "blocks" && toolbarMenu.value === "text") toolbarMenu.value = null;
    if (kind === "text" && toolbarMenu.value === "block") toolbarMenu.value = null;
    if (kind !== "text") paletteOpen.value = false;
  },
);

watch(typeMenuOpen, async (open) => {
  if (!open) return;
  await nextTick();
  if (state.contextMenu || state.blockMenu || state.slash) return;
  focusFirst(typeMenuRef.value);
});

watch(toolbarMenu, async (menu) => {
  if (!menu) return;
  await nextTick();
  focusFirst(toolbarPopoverRef.value);
});

watch(paletteOpen, async (open) => {
  if (!open) return;
  await nextTick();
  focusFirst(colorPaletteRef.value);
});

watch(
  () => state.contextMenu,
  async (menu) => {
    if (!menu) return;
    cancelScheduledFocus();
    typeMenuOpen.value = false;
    toolbarMenu.value = null;
    paletteOpen.value = false;
    contextConvertOpen.value = false;
    await nextTick();
    if (state.contextMenu) focusContextMenuItem(0);
  },
);

watch(
  () => state.blockMenu,
  async (menu) => {
    if (!menu) return;
    cancelScheduledFocus();
    typeMenuOpen.value = false;
    toolbarMenu.value = null;
    paletteOpen.value = false;
    contextConvertOpen.value = false;
    await nextTick();
    if (state.blockMenu) focusFirst(blockMenuRef.value);
  },
);

watch(
  () => state.slash,
  (menu) => {
    if (!menu) return;
    typeMenuOpen.value = false;
    toolbarMenu.value = null;
    paletteOpen.value = false;
  },
);

const turnIntoIcons: Record<string, Component> = {
  paragraph: Type,
  heading1: Heading1,
  heading2: Heading2,
  heading3: Heading3,
  bulleted: List,
  numbered: ListOrdered,
  todo: ListChecks,
  quote: Quote,
  code: Code,
};

const commandIcons: Record<string, Component> = {
  "document.text.mark.bold": Bold,
  "document.text.mark.italic": Italic,
  "document.text.mark.underline": Underline,
  "document.text.mark.strike": Strikethrough,
  "document.text.mark.code": Code,
  "document.text.link": Link2,
  "document.text.clearFormatting": RemoveFormatting,
  "document.text.align.left": AlignLeft,
  "document.text.align.center": AlignCenter,
  "document.text.align.right": AlignRight,
  "document.clipboard.copy": Copy,
  "document.clipboard.cut": Scissors,
  "document.clipboard.paste": ClipboardPaste,
  "document.selection.delete": Trash2,
  "document.block.duplicate": CopyPlus,
  "document.block.edit": Pencil,
  "document.block.indent": IndentIncrease,
  "document.block.outdent": IndentDecrease,
  "document.block.moveUp": ArrowUp,
  "document.block.moveDown": ArrowDown,
  "document.block.copyLink": Link2,
  "document.block.clearSelection": X,
  "document.selection.selectAll": MousePointer2,
  "document.selection.selectTitle": Type,
};

function commandIcon(id: string): Component {
  return commandIcons[id] ?? Type;
}

function turnIntoIcon(type: TurnIntoOption["type"]): Component {
  return turnIntoIcons[type] ?? Type;
}

function slashIcon(id: SlashOptionId): Component {
  const icons: Record<string, Component> = {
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

const currentBlockOption = computed(
  () => TURN_INTO_OPTIONS.find((option) => option.type === state.blockType) ?? null,
);
const ALIGN_OPTIONS = ["left", "center", "right"] as const;
const blockTypeLabel = computed(() => currentBlockOption.value?.label ?? "Mixed");
const canTurnInto = computed(() => canTurnIntoSelection(state));

const contextBlockId = computed(
  () => state.activeBlockId ?? state.selectedBlockIds[state.selectedBlockIds.length - 1] ?? null,
);

interface MenuItem {
  id: string;
  title: string;
  icon: Component;
  disabled: boolean;
  reason: string | null;
}

function resolveTarget(mode: "selection" | "single-block", explicit: string | null): string | null {
  if (explicit !== null) return explicit;
  if (mode === "single-block") return state.blockMenu?.blockId ?? state.activeBlockId ?? null;
  return contextBlockId.value ?? state.activeBlockId ?? state.selectedBlockIds[state.selectedBlockIds.length - 1] ?? null;
}

function buildCommandContext(
  mode: "selection" | "single-block",
  blockId: string | null,
): DocumentCommandContext | null {
  if (!editor) return null;
  return {
    editor,
    state,
    targetBlockId: resolveTarget(mode, blockId),
    targetMode: mode,
    notify,
    openLinkDialog,
    copyBlockLink,
  };
}

function commandEnabled(
  id: string,
  mode: "selection" | "single-block" = "selection",
  blockId: string | null = null,
): boolean {
  const definition = documentCommand(id);
  const context = buildCommandContext(mode, blockId);
  if (!definition || !context) return false;
  if (definition.when && !definition.when(context)) return false;
  return !definition.enabledReason?.(context);
}

function commandReason(
  id: string,
  mode: "selection" | "single-block" = "selection",
  blockId: string | null = null,
): string | null {
  const definition = documentCommand(id);
  const context = buildCommandContext(mode, blockId);
  if (!definition || !context) return "Unavailable";
  const reason = definition.enabledReason?.(context);
  if (reason) return reason;
  if (definition.when && !definition.when(context)) return "Unavailable for this selection";
  return null;
}

function commandTitle(id: string): string {
  return documentCommand(id)?.title ?? id;
}

function commandHint(id: string): string {
  const command = documentCommand(id);
  if (!command) return id;
  return command.shortcut ? `${command.title} (${command.shortcut})` : command.title;
}

function menuItems(
  ids: readonly string[],
  mode: "selection" | "single-block" = "selection",
  blockId: string | null = null,
): MenuItem[] {
  const items: MenuItem[] = [];
  for (const id of ids) {
    const definition = documentCommand(id);
    if (!definition) continue;
    items.push({
      id,
      title: definition.title,
      icon: commandIcon(id),
      disabled: !commandEnabled(id, mode, blockId),
      reason: commandReason(id, mode, blockId),
    });
  }
  return items;
}

const textMoreItems = computed(() => menuItems(TEXT_MORE_COMMANDS));
const blockMoreItems = computed(() => menuItems(BLOCK_MORE_COMMANDS));
const blockHandleItems = computed(() =>
  menuItems(BLOCK_HANDLE_COMMANDS, "single-block", state.blockMenu?.blockId ?? null),
);

const documentMoreItems = computed(() => menuItems([
  "document.selection.selectAll",
  "document.selection.selectTitle",
]));

const QUICK_BLOCK_TYPES = ["bulleted", "numbered", "todo"] as const;
const QUICK_BLOCK_LABELS: Record<(typeof QUICK_BLOCK_TYPES)[number], string> = {
  bulleted: "Bulleted list",
  numbered: "Numbered list",
  todo: "To-do list",
};
const richMoreMenu = computed(() => state.selectionKind === "text" ? "text" : "document");
const richMoreItems = computed(() => state.selectionKind === "text" ? textMoreItems.value : documentMoreItems.value);

function isCommandActive(id: string): boolean {
  if (id === "document.text.mark.bold") return Boolean(state.marks.bold);
  if (id === "document.text.mark.italic") return Boolean(state.marks.italic);
  if (id === "document.text.mark.underline") return Boolean(state.marks.underline);
  if (id === "document.text.mark.strike") return Boolean(state.marks.strike);
  if (id === "document.text.mark.code") return Boolean(state.marks.code);
  if (id === "document.text.link") return Boolean(state.marks.link);
  if (id.startsWith("document.text.align.")) return state.align === id.slice("document.text.align.".length);
  return false;
}

function isToggleCommand(id: string): boolean {
  return id.startsWith("document.text.mark.") || id === "document.text.link" || id.startsWith("document.text.align.");
}

function plural(count: number, singular: string): string {
  return count === 1 ? singular : `${singular}s`;
}

function notify(message: string): void {
  notice.value = message;
  if (noticeTimer) window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    notice.value = null;
    noticeTimer = null;
  }, 1700);
}

function resolveElement(value: unknown): HTMLElement | null {
  if (value instanceof HTMLElement) return value;
  if (value && typeof value === "object" && "$el" in value) {
    const element = (value as { $el?: unknown }).$el;
    return element instanceof HTMLElement ? element : null;
  }
  return null;
}

function focusFirst(root: unknown): void {
  resolveElement(root)
    ?.querySelector<HTMLElement>("button:not(:disabled)")
    ?.focus({ preventScroll: true });
}

function restoreEditorFocus(): void {
  if (linkOpen.value || !editor) return;
  if (editor.hasTextSelection() || editor.activeText) editor.refocus();
  else editor.focusSurface();
}

function cancelScheduledFocus(): void {
  focusGeneration += 1;
}

function scheduleEditorFocus(): void {
  const generation = ++focusGeneration;
  void nextTick(() => {
    if (generation === focusGeneration && !linkOpen.value) restoreEditorFocus();
  });
}

async function runCommand(
  id: string,
  mode: "selection" | "single-block" = "selection",
  blockId: string | null = null,
): Promise<boolean> {
  if (!editor) return false;
  const context = buildCommandContext(mode, blockId);
  if (!context) return false;
  let ok = false;
  try {
    ok = await registry.run(id, context);
  } catch {
    notify("Action failed");
    restoreEditorFocus();
    return false;
  }
  if (!ok) return false;
  if (id === "document.text.link") return true;
  await nextTick();
  restoreEditorFocus();
  return true;
}

function closeAllOverlays(restoreFocus = false): void {
  typeMenuOpen.value = false;
  toolbarMenu.value = null;
  paletteOpen.value = false;
  contextConvertOpen.value = false;
  if (editor) {
    editor.closeContextMenu();
    editor.closeBlockMenu();
    editor.closeSlash();
  }
  if (restoreFocus) scheduleEditorFocus();
}

function toggleTypeMenu(): void {
  if (!canTurnInto.value) return;
  if (typeMenuOpen.value) {
    closeTypeMenu();
    return;
  }
  closeAllOverlays(false);
  cancelScheduledFocus();
  typeMenuOpen.value = true;
}

function closeTypeMenu(restoreFocus = true): void {
  if (!typeMenuOpen.value) return;
  typeMenuOpen.value = false;
  if (restoreFocus) scheduleEditorFocus();
}

function chooseBlockType(type: TurnIntoOption["type"]): void {
  closeTypeMenu(false);
  void runCommand(`document.block.turnInto.${type}`);
}

function toggleToolbarMenu(menu: "text" | "block" | "insert" | "document"): void {
  if (toolbarMenu.value === menu) {
    closeToolbarMenu();
    return;
  }
  closeAllOverlays(false);
  cancelScheduledFocus();
  toolbarMenu.value = menu;
}

function closeToolbarMenu(restoreFocus = true): void {
  if (!toolbarMenu.value && !paletteOpen.value) return;
  toolbarMenu.value = null;
  paletteOpen.value = false;
  if (restoreFocus) scheduleEditorFocus();
}

function runToolbarCommand(id: string): void {
  toolbarMenu.value = null;
  paletteOpen.value = false;
  void runCommand(id);
}

function toolbarLabel(): string {
  if (toolbarMenu.value === "insert") return "Insert block";
  if (toolbarMenu.value === "document") return "Document actions";
  return toolbarMenu.value === "text" ? "Text actions" : "Block actions";
}

function insertBlock(type: TurnIntoOption["type"] | "divider" | "database"): void {
  toolbarMenu.value = null;
  editor?.insertBlock(type);
  void nextTick(() => restoreEditorFocus());
}

function togglePalette(): void {
  typeMenuOpen.value = false;
  toolbarMenu.value = null;
  cancelScheduledFocus();
  const next = !paletteOpen.value;
  if (next) {
    const rect = colorControl.value?.getBoundingClientRect();
    const width = 120;
    const left = rect
      ? Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
      : 8;
    const top = rect ? Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - 128)) : 16;
    colorPaletteStyle.value = { left: `${left}px`, top: `${top}px` };
  }
  paletteOpen.value = next;
}

function applyTextColor(commandId: string): void {
  paletteOpen.value = false;
  void runCommand(commandId);
}

function closeContextMenu(restoreFocus = true): void {
  contextConvertOpen.value = false;
  editor?.closeContextMenu();
  if (restoreFocus) scheduleEditorFocus();
}

function contextMenuItems(root = contextMenuRef.value): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
}

function focusContextMenuItem(index: number): void {
  const items = contextMenuItems();
  if (items.length === 0) return;
  const clamped = Math.max(0, Math.min(index, items.length - 1));
  items[clamped]?.focus({ preventScroll: true });
}

async function handleContextMenuKeydown(event: KeyboardEvent): Promise<void> {
  if (event.isComposing) return;
  const root = contextMenuRef.value;
  if (!root) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    if (contextConvertOpen.value) {
      contextConvertOpen.value = false;
      await nextTick();
      root.querySelector<HTMLElement>("[data-context-turn-into]")?.focus({ preventScroll: true });
      return;
    }
    closeContextMenu();
    return;
  }
  if (event.key === "Tab") {
    closeContextMenu(false);
    scheduleEditorFocus();
    return;
  }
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
    root.querySelector<HTMLButtonElement>(".context-convert button:not(:disabled)")?.focus({ preventScroll: true });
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
  }
}

function contextCommand(id: string): void {
  const target = contextBlockId.value;
  closeContextMenu(false);
  void runCommand(id, "selection", target);
}

function runBlockMenuCommand(id: string): void {
  const blockId = state.blockMenu?.blockId ?? null;
  editor?.closeBlockMenu();
  void runCommand(id, "single-block", blockId);
}

function closeBlockMenuAndRestore(): void {
  editor?.closeBlockMenu();
  scheduleEditorFocus();
}

async function copyBlockLink(blockId: string): Promise<void> {
  const url = new URL(window.location.href);
  url.hash = blockId;
  try {
    await navigator.clipboard.writeText(url.toString());
    notify("Block link copied");
  } catch {
    notify("Clipboard unavailable");
  }
}

function chooseSlashOption(id: SlashOptionId): void {
  void runCommand(SLASH_COMMAND_IDS[id]);
}

function hoverSlash(index: number): void {
  editor?.setSlashIndex(index);
}

function openLinkDialog(): void {
  if (!editor || !editor.hasTextSelection()) {
    notify("Select text to add a link");
    return;
  }
  editor.commitCompositionAndInput();
  closeAllOverlays(false);
  const box = state.selection;
  const rect = host.value?.getBoundingClientRect();
  linkAnchor.value =
    box && rect
      ? { x: rect.left + box.x, y: rect.top + box.y + box.height + 8 }
      : undefined;
  linkValue.value = state.marks.link ?? "https://";
  focusGeneration += 1;
  linkOpen.value = true;
}

async function applyLink(raw: string): Promise<void> {
  const result = normalizeLinkUrl(raw);
  if (!result.valid) {
    notify(result.reason);
    await nextTick();
    linkValue.value = raw;
    linkOpen.value = true;
    return;
  }
  if (!editor?.hasTextSelection()) {
    notify("Selection changed");
    scheduleEditorFocus();
    return;
  }
  try {
    editor.setLink(result.url);
  } catch {
    notify("Link could not be applied");
  }
  scheduleEditorFocus();
}

function cancelLink(): void {
  linkValue.value = "";
  scheduleEditorFocus();
}

function openCommentDialog(): void {
  if (!editor) return;
  editor.commitCompositionAndInput();
  closeAllOverlays(false);
  commentBody.value = "";
  commentOpen.value = true;
}

function applyComment(value: string): void {
  if (!editor?.addComment(value)) notify("Select text or place the caret in a block");
  else commentsPanelOpen.value = true;
  scheduleEditorFocus();
}

function cancelComment(): void {
  commentBody.value = "";
  scheduleEditorFocus();
}

function handleGlobalKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape" || event.isComposing) return;
  if (linkOpen.value || document.querySelector("dialog[open]")) return;
  if (state.contextMenu) {
    event.preventDefault();
    if (contextConvertOpen.value) {
      contextConvertOpen.value = false;
      void nextTick(() =>
        contextMenuRef.value?.querySelector<HTMLElement>("[data-context-turn-into]")?.focus({ preventScroll: true }),
      );
      return;
    }
    closeContextMenu();
    return;
  }
  if (typeMenuOpen.value) {
    event.preventDefault();
    closeTypeMenu();
    return;
  }
  if (toolbarMenu.value) {
    event.preventDefault();
    closeToolbarMenu();
    return;
  }
  if (paletteOpen.value) {
    event.preventDefault();
    paletteOpen.value = false;
    scheduleEditorFocus();
    return;
  }
  if (state.blockMenu) {
    event.preventDefault();
    editor?.closeBlockMenu();
    scheduleEditorFocus();
    return;
  }
  if (state.slash) {
    event.preventDefault();
    editor?.closeSlash();
  }
}

function handleGlobalPointerDown(event: PointerEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (paletteOpen.value && !target.closest(".color-control, .color-palette")) {
    paletteOpen.value = false;
  }
  if (state.blockMenu && !target.closest(".block-menu")) editor?.closeBlockMenu();
}

const slashStyle = computed(() => {
  const menu = state.slash;
  if (!menu) return {};
  return {
    left: `${Math.max(12, Math.min(menu.x, window.innerWidth - 340))}px`,
    top: `${Math.max(12, Math.min(menu.y, window.innerHeight - 380))}px`,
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
  const height = state.selectionKind === "blocks" ? 470 : 360;
  const available = Math.max(220, window.innerHeight - 24);
  return {
    left: `${Math.max(12, Math.min(menu.x, window.innerWidth - width - 12))}px`,
    top: `${Math.max(12, Math.min(menu.y, window.innerHeight - Math.min(height, available)))}px`,
  };
});

const selectionStyle = computed(() => ({
  left: "50%",
  top: "16px",
}));
</script>

<template>
  <div class="document-surface">
    <div ref="host" class="pixi-host" />

    <AnimatePresence>
      <motion.div
        v-if="state.selectionKind !== 'blocks' && !state.contextMenu && !linkOpen"
        key="rich-toolbar"
        v-toolbar
        class="selection-toolbar rich-toolbar"
        role="toolbar"
        aria-label="Rich text actions"
        :initial="{ opacity: 0, y: 6, scale: 0.96 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: 4, scale: 0.97 }"
        :transition="springSnappy"
      >
        <button
          type="button"
          class="block-type-button"
          :data-block-type="state.blockType"
          :disabled="!canTurnInto"
          :aria-expanded="typeMenuOpen"
          aria-haspopup="menu"
          :aria-label="`Turn into ${blockTypeLabel}`"
          :title="canTurnInto ? 'Turn into' : 'Click a block to change its type'"
          @click.stop="toggleTypeMenu"
        >
          <component :is="currentBlockOption ? turnIntoIcons[currentBlockOption.type] : Type" :size="15" :stroke-width="1.8" aria-hidden="true" />
          <span>{{ state.blockType === "none" ? "Text" : blockTypeLabel }}</span>
          <ChevronDown :size="12" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="icon-button"
          aria-label="Insert block"
          title="Insert block"
          aria-haspopup="menu"
          :aria-expanded="toolbarMenu === 'insert'"
          @click.stop="toggleToolbarMenu('insert')"
        >
          <Plus :size="16" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <span class="mini-divider" role="separator" aria-orientation="vertical" />
        <div class="toolbar-group" role="group" aria-label="Text formatting">
          <button
            v-for="id in TEXT_TOOLBAR_COMMANDS"
            :key="`rich-${id}`"
            type="button"
            class="icon-button"
            :data-command-id="id"
            :class="{ active: isCommandActive(id) }"
            :disabled="!commandEnabled(id)"
            :aria-pressed="isToggleCommand(id) ? isCommandActive(id) : undefined"
            :aria-label="commandTitle(id)"
            :title="commandHint(id)"
            @click="runCommand(id)"
          >
            <component :is="commandIcon(id)" :size="15" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>

        <div ref="colorControl" class="color-control">
          <button
            type="button"
            class="icon-button"
            :class="{ active: paletteOpen || state.marks.color }"
            :disabled="state.selectionKind !== 'text' || state.selectedCharacters === 0"
            :aria-expanded="paletteOpen"
            aria-haspopup="menu"
            aria-label="Text color"
            title="Text color"
            @click.stop="togglePalette"
          >
            <Palette :size="15" :stroke-width="1.8" aria-hidden="true" />
          </button>
          <Teleport to="body">
            <div
              v-if="paletteOpen"
              ref="colorPaletteRef"
              v-menu
              class="color-palette"
              role="menu"
              aria-label="Text colors"
              :style="colorPaletteStyle"
            >
              <button
                v-for="color in TEXT_COLOR_OPTIONS"
                :key="color.commandId"
                type="button"
                class="swatch"
                :data-command-id="color.commandId"
                :style="{ background: color.value }"
                :aria-label="color.label"
                :title="color.label"
                @click="applyTextColor(color.commandId)"
              >
                <Check v-if="state.marks.color === color.value" :size="11" :stroke-width="2.4" />
              </button>
            </div>
          </Teleport>
        </div>
        <button
          type="button"
          class="icon-button"
          aria-label="Add comment"
          title="Add comment"
          @click.stop="openCommentDialog"
        >
          <MessageSquare :size="15" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          v-if="commentList.length"
          type="button"
          class="icon-button comment-toggle"
          aria-label="Comments"
          title="Comments"
          @click.stop="commentsPanelOpen = !commentsPanelOpen"
        >
          <MessageSquare :size="15" :stroke-width="1.8" aria-hidden="true" />
          <span class="comment-count">{{ commentList.length }}</span>
        </button>
        <button
          type="button"
          class="icon-button"
          aria-label="Clear formatting"
          title="Clear formatting"
          :disabled="!commandEnabled('document.text.clearFormatting')"
          @click="runCommand('document.text.clearFormatting')"
        >
          <RemoveFormatting :size="15" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <span class="mini-divider" role="separator" aria-orientation="vertical" />
        <div class="toolbar-group" role="group" aria-label="Alignment">
          <button
            v-for="id in TEXT_ALIGN_COMMANDS"
            :key="id"
            type="button"
            class="icon-button"
            :data-command-id="id"
            :class="{ active: isCommandActive(id) }"
            :disabled="!commandEnabled(id)"
            :aria-pressed="isCommandActive(id)"
            :aria-label="commandTitle(id)"
            :title="commandHint(id)"
            @click="runCommand(id)"
          >
            <component :is="commandIcon(id)" :size="15" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>
        <span class="mini-divider" role="separator" aria-orientation="vertical" />
        <div class="toolbar-group" role="group" aria-label="Block lists">
          <button
            v-for="type in QUICK_BLOCK_TYPES"
            :key="type"
            type="button"
            class="icon-button"
            :data-command-id="`document.block.turnInto.${type}`"
            :class="{ active: state.blockType === type }"
            :disabled="!commandEnabled(`document.block.turnInto.${type}`)"
            :aria-pressed="state.blockType === type"
            :aria-label="QUICK_BLOCK_LABELS[type]"
            :title="QUICK_BLOCK_LABELS[type]"
            @click="runCommand(`document.block.turnInto.${type}`)"
          >
            <component :is="turnIntoIcons[type]" :size="15" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>
        <span class="mini-divider" role="separator" aria-orientation="vertical" />
        <button type="button" class="icon-button" aria-label="Undo" title="Undo (⌘Z)" :disabled="!state.canUndo" @click="editor?.undo()">
          <Undo2 :size="15" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button type="button" class="icon-button" aria-label="Redo" title="Redo (⌘⇧Z)" :disabled="!state.canRedo" @click="editor?.redo()">
          <Redo2 :size="15" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="icon-button"
          aria-label="More rich text actions"
          aria-haspopup="menu"
          :aria-expanded="toolbarMenu === richMoreMenu"
          title="More"
          @click.stop="toggleToolbarMenu(richMoreMenu)"
        >
          <MoreHorizontal :size="16" :stroke-width="1.8" aria-hidden="true" />
        </button>
      </motion.div>
    </AnimatePresence>

    <div v-if="state.contextMenu" class="context-backdrop" @click="closeContextMenu()" />

    <div v-if="typeMenuOpen" class="toolbar-menu-backdrop" @click="closeTypeMenu()" />
    <AnimatePresence>
      <motion.div
        v-if="typeMenuOpen"
        ref="typeMenuRef"
        key="type-menu"
        v-menu
        class="type-menu"
        role="menu"
        aria-label="Turn into"
        :initial="{ opacity: 0, y: -5, scale: 0.98 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: -3, scale: 0.98 }"
        :transition="springSnappy"
        @keydown.tab="closeTypeMenu()"
      >
        <p class="popover-label">TURN INTO</p>
        <button
          v-for="option in TURN_INTO_OPTIONS"
          :key="option.type"
          type="button"
          class="type-menu-option"
          :data-command-id="`document.block.turnInto.${option.type}`"
          :disabled="!commandEnabled(`document.block.turnInto.${option.type}`)"
          :class="{ active: state.blockType === option.type }"
          @click="chooseBlockType(option.type)"
        >
          <component :is="turnIntoIcon(option.type)" :size="15" :stroke-width="1.8" aria-hidden="true" />
          <span>{{ option.label }}</span>
          <kbd>{{ option.shortcut }}</kbd>
        </button>
      </motion.div>
    </AnimatePresence>


    <AnimatePresence>
      <motion.div
        v-if="state.selectionKind === 'blocks' && !state.contextMenu && !linkOpen"
        key="block-selection-toolbar"
        v-toolbar
        class="selection-toolbar block-toolbar"
        role="toolbar"
        aria-label="Block selection actions"
        :style="selectionStyle"
        :initial="{ opacity: 0, y: 6, scale: 0.96 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: 4, scale: 0.97 }"
        :transition="springSnappy"
      >
        <span class="selection-count">
          <MousePointer2 :size="13" :stroke-width="1.8" />
          {{ state.selectedBlockIds.length }} {{ plural(state.selectedBlockIds.length, "block") }}
        </span>
        <span class="mini-divider" />
        <button
          type="button"
          class="block-type-button"
          :data-block-type="state.blockType"
          :disabled="!canTurnInto"
          :aria-expanded="typeMenuOpen"
          aria-haspopup="menu"
          :aria-label="`Turn selected blocks into ${blockTypeLabel}`"
          :title="canTurnInto ? 'Turn selected blocks into' : 'This selection cannot be converted'"
          @click.stop="toggleTypeMenu"
        >
          <component :is="currentBlockOption ? turnIntoIcons[currentBlockOption.type] : Type" :size="15" :stroke-width="1.8" aria-hidden="true" />
          <span>{{ blockTypeLabel }}</span>
          <ChevronDown :size="12" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          v-for="id in BLOCK_TOOLBAR_COMMANDS"
          :key="id"
          type="button"
          class="icon-button"
          :data-command-id="id"
          :disabled="!commandEnabled(id)"
          :aria-label="commandTitle(id)"
          :title="commandHint(id)"
          @click="runCommand(id)"
        >
          <component :is="commandIcon(id)" :size="15" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="icon-button"
          aria-label="Add comment"
          title="Add comment"
          @click.stop="openCommentDialog"
        >
          <MessageSquare :size="15" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="icon-button"
          aria-label="More block actions"
          aria-haspopup="menu"
          :aria-expanded="toolbarMenu === 'block'"
          title="More"
          @click.stop="toggleToolbarMenu('block')"
        >
          <MoreHorizontal :size="16" :stroke-width="1.8" />
        </button>
        <button
          type="button"
          class="icon-button"
          data-command-id="document.block.clearSelection"
          aria-label="Clear block selection"
          title="Clear selection"
          @click="runCommand('document.block.clearSelection')"
        >
          <X :size="15" :stroke-width="1.8" />
        </button>
      </motion.div>
    </AnimatePresence>

    <div v-if="toolbarMenu" class="toolbar-menu-backdrop" @click="closeToolbarMenu()" />
    <AnimatePresence>
      <motion.div
        v-if="toolbarMenu"
        ref="toolbarPopoverRef"
        :key="toolbarMenu"
        v-menu
        class="toolbar-popover"
        role="menu"
        :aria-label="toolbarLabel()"
        :initial="{ opacity: 0, y: -5, scale: 0.98 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: -3, scale: 0.98 }"
        :transition="springSnappy"
        @keydown.tab="closeToolbarMenu()"
      >
        <template v-if="toolbarMenu === 'insert'">
          <p class="popover-label">INSERT BLOCK</p>
          <button
            v-for="option in TURN_INTO_OPTIONS"
            :key="`insert-${option.type}`"
            type="button"
            @click="insertBlock(option.type)"
          >
            <component :is="turnIntoIcon(option.type)" :size="14" :stroke-width="1.8" aria-hidden="true" />
            {{ option.label }}
          </button>
          <hr />
          <button type="button" @click="insertBlock('divider')">
            <Minus :size="14" :stroke-width="1.8" aria-hidden="true" />
            Divider
          </button>
          <button type="button" @click="insertBlock('database')">
            <Table2 :size="14" :stroke-width="1.8" aria-hidden="true" />
            Database
          </button>
        </template>
        <template v-else-if="toolbarMenu === 'document'">
          <p class="popover-label">DOCUMENT</p>
          <button
            v-for="item in documentMoreItems"
            :key="item.id"
            type="button"
            :data-command-id="item.id"
            :disabled="item.disabled"
            :title="item.reason ?? item.title"
            @click="runToolbarCommand(item.id)"
          >
            <component :is="item.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
            {{ item.title }}
          </button>
        </template>
        <template v-else>
          <p class="popover-label">{{ toolbarMenu === "text" ? "SELECTION" : "BLOCKS" }}</p>
          <button
            v-for="item in toolbarMenu === 'text' ? textMoreItems : blockMoreItems"
            :key="item.id"
            type="button"
            :data-command-id="item.id"
            :class="{ danger: item.id === 'document.selection.delete' }"
            :disabled="item.disabled"
            :title="item.reason ?? item.title"
            @click="runToolbarCommand(item.id)"
          >
            <component :is="item.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
            {{ item.title }}
          </button>
        </template>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="state.blockMenu"
        ref="blockMenuRef"
        key="block-menu"
        v-menu
        class="block-menu"
        role="menu"
        aria-label="Block actions"
        :style="blockMenuStyle"
        :initial="{ opacity: 0, y: -4, scale: 0.98 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: -3, scale: 0.99 }"
        :transition="springSnappy"
        @keydown.tab="closeBlockMenuAndRestore()"
      >
        <p class="block-menu-title">TURN INTO</p>
        <button
          v-for="option in TURN_INTO_OPTIONS"
          :key="option.type"
          type="button"
          :data-command-id="`document.block.turnInto.${option.type}`"
          :disabled="!commandEnabled(`document.block.turnInto.${option.type}`, 'single-block', state.blockMenu?.blockId ?? null)"
          @click="runBlockMenuCommand(`document.block.turnInto.${option.type}`)"
        >
          <component :is="turnIntoIcon(option.type)" :size="14" :stroke-width="1.8" aria-hidden="true" />
          {{ option.label }}
        </button>
        <hr />
        <p class="block-menu-title">ACTIONS</p>
        <button
          v-for="item in blockHandleItems"
          :key="item.id"
          type="button"
          :data-command-id="item.id"
          :class="{ danger: item.id === 'document.selection.delete' }"
          :disabled="item.disabled"
          :title="item.reason ?? item.title"
          @click="runBlockMenuCommand(item.id)"
        >
          <component :is="item.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
          {{ item.title }}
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
          v-menu
          class="context-menu-inner"
          role="menu"
          aria-label="Context actions"
          tabindex="-1"
          @keydown="handleContextMenuKeydown"
        >
          <p class="context-title">
            {{ state.contextMenu.kind === "blocks" ? "BLOCK" : state.contextMenu.kind === "title" ? "PAGE TITLE" : "TEXT" }}
          </p>
          <template v-if="state.contextMenu.kind === 'blocks'">
            <button
              type="button"
              data-command-id="document.block.edit"
              :disabled="!commandEnabled('document.block.edit')"
              @click="contextCommand('document.block.edit')"
            >
              <Pencil :size="14" :stroke-width="1.8" />
              Edit block
            </button>
            <button
              type="button"
              data-command-id="document.block.duplicate"
              :disabled="!commandEnabled('document.block.duplicate')"
              @click="contextCommand('document.block.duplicate')"
            >
              <CopyPlus :size="14" :stroke-width="1.8" />
              Duplicate
            </button>
            <button
              type="button"
              data-command-id="document.clipboard.copy"
              :disabled="!commandEnabled('document.clipboard.copy')"
              @click="contextCommand('document.clipboard.copy')"
            >
              <Copy :size="14" :stroke-width="1.8" />
              Copy
            </button>
            <button
              type="button"
              data-command-id="document.clipboard.cut"
              :disabled="!commandEnabled('document.clipboard.cut')"
              @click="contextCommand('document.clipboard.cut')"
            >
              <Scissors :size="14" :stroke-width="1.8" />
              Cut
            </button>
            <button
              type="button"
              class="danger"
              data-command-id="document.selection.delete"
              :disabled="!commandEnabled('document.selection.delete')"
              @click="contextCommand('document.selection.delete')"
            >
              <Trash2 :size="14" :stroke-width="1.8" />
              Delete
            </button>
            <template v-if="contextBlockId && state.selectedBlockIds.length <= 1">
              <button
                type="button"
                data-command-id="document.block.moveUp"
                @click="contextCommand('document.block.moveUp')"
              >
                <ArrowUp :size="14" :stroke-width="1.8" />
                Move up
              </button>
              <button
                type="button"
                data-command-id="document.block.moveDown"
                @click="contextCommand('document.block.moveDown')"
              >
                <ArrowDown :size="14" :stroke-width="1.8" />
                Move down
              </button>
              <button
                type="button"
                data-command-id="document.block.copyLink"
                @click="contextCommand('document.block.copyLink')"
              >
                <Link2 :size="14" :stroke-width="1.8" />
                Copy link
              </button>
            </template>
            <hr />
            <div class="context-align">
              <button
                v-for="align in ALIGN_OPTIONS"
                :key="align"
                type="button"
                :data-command-id="`document.text.align.${align}`"
                :aria-label="`Align ${align}`"
                :title="`Align ${align}`"
                :disabled="!commandEnabled(`document.text.align.${align}`)"
                @click="contextCommand(`document.text.align.${align}`)"
              >
                <component
                  :is="align === 'left' ? AlignLeft : align === 'center' ? AlignCenter : AlignRight"
                  :size="14"
                  :stroke-width="1.8"
                />
              </button>
              <button
                type="button"
                class="context-select-all"
                data-command-id="document.selection.selectAll"
                :disabled="!commandEnabled('document.selection.selectAll')"
                @click="contextCommand('document.selection.selectAll')"
              >
                <MousePointer2 :size="14" :stroke-width="1.8" aria-hidden="true" />
                Select all
              </button>
            </div>
            <hr />
            <button
              v-if="contextBlockId"
              type="button"
              data-context-turn-into
              :disabled="!canTurnInto"
              @click.stop="contextConvertOpen = !contextConvertOpen"
            >
              <Type :size="14" :stroke-width="1.8" />
              Turn into
              <span class="context-hint">{{ contextConvertOpen ? "−" : "+" }}</span>
            </button>
            <div v-if="contextConvertOpen" class="context-convert">
              <button
                v-for="option in TURN_INTO_OPTIONS"
                :key="option.type"
                type="button"
                :data-command-id="`document.block.turnInto.${option.type}`"
                :disabled="!commandEnabled(`document.block.turnInto.${option.type}`)"
                @click="contextCommand(`document.block.turnInto.${option.type}`)"
              >
                <component :is="turnIntoIcon(option.type)" :size="13" :stroke-width="1.8" aria-hidden="true" />
                {{ option.label }}
              </button>
            </div>
          </template>
          <template v-else>
            <button
              type="button"
              data-command-id="document.clipboard.copy"
              :disabled="!commandEnabled('document.clipboard.copy')"
              @click="contextCommand('document.clipboard.copy')"
            >
              <Copy :size="14" :stroke-width="1.8" />
              Copy
            </button>
            <button
              type="button"
              data-command-id="document.clipboard.cut"
              :disabled="!commandEnabled('document.clipboard.cut')"
              @click="contextCommand('document.clipboard.cut')"
            >
              <Scissors :size="14" :stroke-width="1.8" />
              Cut
            </button>
            <button
              type="button"
              data-command-id="document.clipboard.paste"
              :disabled="!commandEnabled('document.clipboard.paste')"
              @click="contextCommand('document.clipboard.paste')"
            >
              <ClipboardPaste :size="14" :stroke-width="1.8" />
              Paste
            </button>
            <button
              type="button"
              class="danger"
              data-command-id="document.selection.delete"
              :disabled="!commandEnabled('document.selection.delete')"
              @click="contextCommand('document.selection.delete')"
            >
              <Trash2 :size="14" :stroke-width="1.8" />
              Delete
            </button>
            <template v-if="state.contextMenu.kind === 'text'">
              <hr />
              <div class="context-format">
                <button
                  v-for="id in TEXT_TOOLBAR_COMMANDS"
                  :key="id"
                  type="button"
                  :data-command-id="id"
                  :class="{ active: isCommandActive(id) }"
                  :disabled="!commandEnabled(id)"
                  :aria-label="commandTitle(id)"
                  :title="commandHint(id)"
                  @click="contextCommand(id)"
                >
                  <component :is="commandIcon(id)" :size="14" :stroke-width="1.8" />
                </button>
              </div>
              <div class="context-colors" role="group" aria-label="Text colors">
                <button
                  v-for="color in TEXT_COLOR_OPTIONS"
                  :key="color.commandId"
                  type="button"
                  class="context-swatch"
                  :data-command-id="color.commandId"
                  :style="{ background: color.value }"
                  :aria-label="color.label"
                  :title="color.label"
                  :disabled="!commandEnabled(color.commandId)"
                  @click="contextCommand(color.commandId)"
                />
              </div>
            </template>
            <button
              v-if="state.contextMenu.kind === 'title'"
              type="button"
              data-command-id="document.selection.selectTitle"
              @click="contextCommand('document.selection.selectTitle')"
            >
              <Type :size="14" :stroke-width="1.8" />
              Select title
            </button>
            <button
              type="button"
              data-command-id="document.selection.selectAll"
              :disabled="!commandEnabled('document.selection.selectAll')"
              @click="contextCommand('document.selection.selectAll')"
            >
              <MousePointer2 :size="14" :stroke-width="1.8" />
              Select all blocks
            </button>
          </template>
        </div>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="state.slash"
        key="slash-menu"
        class="slash-menu"
        role="menu"
        aria-label="Slash commands"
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
          :data-command-id="SLASH_COMMAND_IDS[option.id]"
          :class="{ active: state.slash.selectedIndex === index }"
          @mouseenter="hoverSlash(index)"
          @click="chooseSlashOption(option.id)"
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

    <PromptDialog
      v-model:open="linkOpen"
      v-model:value="linkValue"
      title="Edit link"
      label="Link URL"
      description="Leave empty to remove the link."
      placeholder="https://"
      confirm-label="Apply"
      :anchor="linkAnchor"
      @confirm="applyLink"
      @cancel="cancelLink"
    />

    <PromptDialog
      v-model:open="commentOpen"
      v-model:value="commentBody"
      title="Add comment"
      label="Comment"
      description="Anchored to the current selection or block."
      placeholder="Write a comment…"
      confirm-label="Comment"
      :requires-value="true"
      @confirm="applyComment"
      @cancel="cancelComment"
    />

    <aside v-if="commentsPanelOpen" class="comments-panel" aria-label="Comments">
      <header class="comments-head">
        <span>COMMENTS</span>
        <button type="button" aria-label="Close comments" @click="commentsPanelOpen = false">Close</button>
      </header>
      <p v-if="commentList.length === 0" class="comments-empty">No comments yet.</p>
      <article v-for="comment in commentList" :key="comment.id" class="comment-item">
        <div class="comment-meta">
          <span>{{ comment.authorName }}</span>
          <span>{{ comment.resolved ? "Resolved" : "Open" }}</span>
          <span v-if="comment.orphaned">Anchor lost</span>
        </div>
        <p v-if="comment.quote" class="comment-quote">“{{ comment.quote }}”</p>
        <p class="comment-body">{{ comment.body }}</p>
        <div class="comment-actions">
          <button type="button" :disabled="comment.orphaned" @click="editor?.focusComment(comment.id)">Jump</button>
          <button type="button" @click="editor?.resolveComment(comment.id, !comment.resolved)">
            {{ comment.resolved ? "Reopen" : "Resolve" }}
          </button>
          <button type="button" @click="editor?.removeComment(comment.id)">Delete</button>
        </div>
      </article>
    </aside>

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
.pixi-host :deep(canvas:focus-visible) {
  outline: 2px solid var(--color-sage-leaf);
  outline-offset: -2px;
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
.toolbar-popover button[disabled] {
  opacity: 0.35;
}
.toolbar-popover button.danger {
  color: var(--color-crimson-specimen);
}
.block-type-button {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  max-width: 132px;
  padding: 0 7px 0 8px;
  color: var(--color-sage-gray);
}
.block-type-button span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.block-type-button svg:last-child {
  color: var(--color-sage-mist);
}
.block-type-button[disabled] {
  opacity: 0.45;
}
.type-menu {
  position: absolute;
  top: 62px;
  left: 50%;
  z-index: 15;
  width: 264px;
  padding: 6px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
  transform: translateX(-50%);
  box-shadow: 0 16px 40px rgb(10 29 8 / 10%);
}
.type-menu-option {
  display: grid !important;
  grid-template-columns: 18px minmax(0, 1fr) auto;
  align-items: center;
  gap: 9px !important;
  width: 100%;
  height: 32px;
  padding: 0 8px !important;
  text-align: left;
}
.type-menu-option:hover {
  background: var(--color-bone);
}
.type-menu-option.active {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.type-menu-option kbd {
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 400;
}
.popover-label {
  margin: 4px 8px 6px;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
}
.icon-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  padding: 0;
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

.selection-toolbar button:disabled {
  opacity: 0.5;
}

.rich-toolbar {
  top: 16px;
  left: 50%;
  width: max-content;
  max-width: calc(100% - 24px);
  overflow-x: auto;
  scrollbar-width: none;
}
.rich-toolbar::-webkit-scrollbar {
  display: none;
}
.rich-toolbar > * {
  flex: none;
}
.rich-toolbar .toolbar-group {
  display: inline-flex;
  align-items: center;
  gap: 1px;
}
.rich-toolbar > .block-type-button {
  color: var(--color-olive-press);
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
  position: fixed;
  z-index: 60;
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
.context-menu-inner {
  outline: none;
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
.context-menu button[disabled] {
  opacity: 0.35;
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
  display: inline-flex;
  align-items: center;
  gap: 5px;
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
.comment-toggle {
  position: relative;
}
.comment-count {
  position: absolute;
  top: -4px;
  right: -4px;
  display: grid;
  place-items: center;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  border-radius: 999px;
  background: var(--color-forest-ink);
  color: var(--color-linen);
  font-family: var(--font-mono);
  font-size: 8px;
}
.comments-panel {
  position: absolute;
  top: 112px;
  right: 24px;
  z-index: 6;
  width: 300px;
  max-height: calc(100% - 160px);
  overflow-y: auto;
  padding: 12px;
  border: 1px solid var(--color-mist);
  border-radius: 10px;
  background: var(--color-surface-glow);
  box-shadow: 0 10px 28px rgb(10 29 8 / 12%);
}
.comments-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
  color: var(--color-sage-gray);
}
.comments-head button,
.comment-actions button {
  border: 0;
  background: transparent;
  color: var(--color-deep-teal);
  font-family: var(--font-sans);
  font-size: 11px;
  cursor: pointer;
}
.comments-empty {
  margin: 12px 0;
  color: var(--color-sage-gray);
  font-size: 12px;
}
.comment-item {
  padding: 10px 0;
  border-top: 1px solid var(--color-mist);
}
.comment-meta {
  display: flex;
  gap: 8px;
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
  text-transform: uppercase;
}
.comment-quote {
  margin: 6px 0 2px;
  color: var(--color-amber-pin);
  font-size: 12px;
}
.comment-body {
  margin: 4px 0 8px;
  color: var(--color-forest-ink);
  font-size: 13px;
  line-height: 1.45;
  white-space: pre-wrap;
}
.comment-actions {
  display: flex;
  gap: 12px;
}
.comment-actions button:disabled {
  opacity: 0.4;
  cursor: default;
}
</style>
