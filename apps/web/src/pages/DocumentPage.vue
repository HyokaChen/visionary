<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import { useRouter } from "vue-router";
import {
  ArrowLeft,
  Blocks,
  ChevronDown,
  Command as CommandIcon,
  Copy,
  Database,
  Download,
  FileJson,
  FileText,
  Keyboard,
  MoreHorizontal,
  MousePointer2,
  Package,
  Presentation,
  RefreshCw,
  WholeWord,
  Wifi,
} from "@lucide/vue";
import type { DocumentKind } from "@visionary/core";
import {
  encodeDocument,
  encodePagePack,
  executeCommand,
  materializeSnapshot,
  rootMeta,
} from "@visionary/core";
import type { DocumentUiState } from "@/editor/DocumentEditor";
import { getDocument, type DocumentSummary } from "@/api/documents";
import { CollabSession, type ConnectionState, type PeerPresence } from "@/collab/session";
import BrandMark from "@/components/BrandMark.vue";
import EditorHost from "@/components/EditorHost.vue";
import CommandPalette from "@/components/CommandPalette.vue";
import ShortcutsDialog from "@/components/ShortcutsDialog.vue";
import type { EditorCommand } from "@/interaction/commands";
import { COMMAND_PALETTE_EVENT, restoreFocus, shouldUseGlobalShortcut } from "@/interaction/keyboard";
import { AnimatePresence, motion } from "motion-v";
import { springSnappy } from "@/motion";

const props = defineProps<{ id: string }>();
const router = useRouter();
const metadata = ref<DocumentSummary | null>(null);
const session = shallowRef<CollabSession | null>(null);
const connection = ref<ConnectionState>("connecting");
const peers = ref<PeerPresence[]>([]);
const error = ref<string | null>(null);
const loading = ref(true);
const exportOpen = ref(false);
const exporting = ref(false);
const presenting = ref(false);
const documentState = shallowRef<DocumentUiState | null>(null);
const paletteOpen = ref(false);
const shortcutsOpen = ref(false);
const moreOpen = ref(false);
const moreTrigger = ref<HTMLButtonElement | null>(null);
const commandTrigger = ref<HTMLButtonElement | null>(null);
const headerNotice = ref("");
const titleEditing = ref(false);
const titleDraft = ref("");
const titleInput = useTemplateRef<HTMLInputElement>("titleInput");
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let shortcutsReturnFocus: Element | null = null;

const kindLabel = computed(() => {
  if (metadata.value?.kind === "database") return "Database";
  if (metadata.value?.kind === "presentation") return "Presentation";
  return "Document";
});

const kindIcon = computed(() => {
  if (metadata.value?.kind === "database") return Database;
  if (metadata.value?.kind === "presentation") return Presentation;
  return FileText;
});

const statusVisible = computed(
  () => !presenting.value && metadata.value?.kind === "document" && documentState.value !== null,
);
function plural(count: number, singular: string) {
  return count === 1 ? singular : `${singular}s`;
}
const selectionSummary = computed(() => {
  const state = documentState.value;
  if (!state || state.selectionKind === "none") return "";
  if (state.selectionKind === "blocks") {
    return `${state.selectedBlockIds.length} ${plural(state.selectedBlockIds.length, "block")}`;
  }
  if (state.selectionKind === "title") {
    return `title · ${state.selectedCharacters} ${plural(state.selectedCharacters, "char")}`;
  }
  return `${state.selectedWords} ${plural(state.selectedWords, "word")} · ${state.selectedCharacters} ${plural(state.selectedCharacters, "char")}`;
});
const blockRangeSummary = computed(() => {
  const range = documentState.value?.blockRange;
  if (!range || range.start === range.end) return "";
  return `B${range.start}–B${range.end}`;
});
const statusMode = computed(() => {
  const state = documentState.value;
  if (!state) return "Ready";
  if (state.composing) return "IME composing";
  if (state.selectionKind === "blocks") return "Block select";
  if (state.editing) return "Editing";
  if (state.selectionKind === "text" || state.selectionKind === "title") return "Text select";
  return "Ready";
});

const connectionLabel = computed(() => {
  if (connection.value === "connected") return "Live";
  if (connection.value === "connecting") return "Connecting";
  return "Offline";
});

function showNotice(message: string): void {
  headerNotice.value = message;
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { headerNotice.value = ""; }, 2400);
}
function beginTitleEdit(): void {
  const title = metadata.value?.title ?? "";
  titleDraft.value = title;
  titleEditing.value = true;
  void nextTick(() => {
    titleInput.value?.focus();
    titleInput.value?.select();
  });
}

function commitTitle(): void {
  if (!titleEditing.value) return;
  titleEditing.value = false;
  const doc = session.value?.doc;
  const current = doc?.getText("title").toString() ?? metadata.value?.title ?? "";
  const next = titleDraft.value.trim() || "Untitled";
  if (!doc || next === current) return;
  executeCommand(doc, { kind: "replaceTitle", start: 0, end: current.length, insert: next });
  metadata.value = metadata.value ? { ...metadata.value, title: next } : metadata.value;
}

function cancelTitle(): void {
  titleEditing.value = false;
}

function openCommandPalette(): void {
  exportOpen.value = false;
  moreOpen.value = false;
  paletteOpen.value = true;
}
function openShortcuts(): void {
  const active = document.activeElement;
  shortcutsReturnFocus = active?.closest("dialog") ? commandTrigger.value : active;
  moreOpen.value = false;
  paletteOpen.value = false;
  shortcutsOpen.value = true;
}
watch(shortcutsOpen, (visible) => {
  if (visible) return;
  const target = shortcutsReturnFocus ?? commandTrigger.value;
  shortcutsReturnFocus = null;
  void nextTick(() => {
    if (!document.querySelector("dialog[open]")) restoreFocus(target);
  });
});
function toggleMoreMenu(event: MouseEvent): void {
  const keyboard = event.detail === 0;
  moreOpen.value = !moreOpen.value;
  exportOpen.value = false;
  if (moreOpen.value && keyboard) {
    void nextTick(() => document.querySelector<HTMLButtonElement>(".more-menu button")?.focus());
  }
}
async function copyDocumentLink(): Promise<void> {
  try {
    await navigator.clipboard.writeText(window.location.href);
    showNotice("Document link copied");
  } catch {
    showNotice("Could not copy the document link");
  }
}
const globalCommands = computed<EditorCommand<unknown>[]>(() => [
  { id: "library", title: "Go to workspace library", keywords: ["home", "back"], run: () => goHome() },
  { id: "copy-link", title: "Copy document link", keywords: ["share", "url"], run: () => copyDocumentLink() },
  { id: "export-jsonl", title: "Export JSONL snapshot", keywords: ["download", "json"], run: () => download("json") },
  { id: "export-pagepack", title: "Export PagePack .vspk", keywords: ["download", "pack"], run: () => download("pack") },
  { id: "shortcuts", title: "Keyboard shortcuts", keywords: ["help", "keys"], shortcut: "?", run: () => openShortcuts() },
]);

let visibilityHandler: (() => void) | null = null;
let titleUnsubscribe: (() => void) | null = null;

function onGlobalKeydown(event: KeyboardEvent): void {
  if (event.isComposing || document.querySelector("dialog[open]")) return;
  if (event.key === "Escape") {
    if (moreOpen.value) {
      event.preventDefault();
      moreOpen.value = false;
      restoreFocus(moreTrigger.value);
    } else if (exportOpen.value) {
      event.preventDefault();
      exportOpen.value = false;
    }
    return;
  }
  if (!shouldUseGlobalShortcut(event)) return;
  const key = event.key.toLowerCase();
  if ((event.metaKey || event.ctrlKey) && key === "k") {
    if (documentState.value?.selectionKind === "text" && documentState.value.selectedCharacters > 0) return;
    event.preventDefault();
    openCommandPalette();
  } else if (event.key === "?" || (event.key === "/" && event.shiftKey)) {
    event.preventDefault();
    openShortcuts();
  }
}

onMounted(async () => {
  window.addEventListener("keydown", onGlobalKeydown);
  window.addEventListener(COMMAND_PALETTE_EVENT, openCommandPalette);
  try {
    metadata.value = await getDocument(props.id);
    const opened = await CollabSession.open({
      documentId: props.id,
      onConnection: (next) => {
        connection.value = next;
      },
      onPeers: (next) => {
        peers.value = next;
      },
    });
    session.value = opened;
    const syncTitle = () => {
      const title = opened.doc.getText("title").toString();
      if (metadata.value && title.length > 0) {
        metadata.value = { ...metadata.value, title };
      }
    };
    titleUnsubscribe = opened.doc.subscribe(syncTitle);
    syncTitle();
    visibilityHandler = () => {
      if (document.visibilityState === "hidden") void opened.flush();
    };
    document.addEventListener("visibilitychange", visibilityHandler);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
  }
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onGlobalKeydown);
  window.removeEventListener(COMMAND_PALETTE_EVENT, openCommandPalette);
  if (noticeTimer) clearTimeout(noticeTimer);
  titleUnsubscribe?.();
  if (visibilityHandler) document.removeEventListener("visibilitychange", visibilityHandler);
  void session.value?.flush();
  session.value?.destroy();
  session.value = null;
});

function retry() {
  window.location.reload();
}

function goHome() {
  void router.push("/");
}

async function download(kind: "json" | "pack") {
  const current = session.value;
  if (!current || !metadata.value) return;
  exporting.value = true;
  try {
    if (kind === "json") {
      const jsonl = encodeDocument(current.doc, metadata.value.kind as DocumentKind, props.id);
      downloadBlob(new Blob([jsonl], { type: "application/jsonl" }), `${props.id}.jsonl`);
    } else {
      const snapshot = materializeSnapshot(current.doc, props.id, metadata.value.kind as DocumentKind);
      const pack = await encodePagePack(snapshot, props.id);
      downloadBlob(new Blob([pack.buffer.slice(pack.byteOffset, pack.byteOffset + pack.byteLength) as ArrayBuffer], { type: "application/octet-stream" }), `${props.id}.vspk`);
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    exporting.value = false;
    exportOpen.value = false;
  }
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function avatarLabel(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || "?";
}
</script>

<template>
  <div class="document-page" :class="{ presenting }">
    <header v-if="!presenting" class="app-header">
      <button type="button" class="brand" @click="goHome">
        <BrandMark />
        <span>Visionary</span>
      </button>
      <div class="crumb">
        <span class="glyph"><component :is="kindIcon" :size="15" :stroke-width="1.7" /></span>
        <span class="kind">{{ kindLabel }}</span>
        <input
          v-if="titleEditing"
          ref="titleInput"
          v-model="titleDraft"
          class="title title-input"
          type="text"
          maxlength="200"
          aria-label="Document title"
          @keydown.enter.prevent="commitTitle"
          @keydown.esc.prevent="cancelTitle"
          @blur="commitTitle"
        />
        <button v-else type="button" class="title title-button" title="Rename document" @click="beginTitleEdit">
          {{ metadata?.title || "Untitled" }}
        </button>
        <span class="id">{{ id.slice(0, 8) }}</span>
      </div>
      <button ref="commandTrigger" type="button" class="command-trigger" aria-label="Open command palette" title="Command palette (⌘K / Ctrl+K)" @click="paletteOpen = true; moreOpen = false; exportOpen = false">
        <CommandIcon :size="14" :stroke-width="1.8" />
        <span>Command</span>
        <kbd>⌘K</kbd>
      </button>
      <div class="header-right">
        <div class="presence">
          <span
            v-for="peer in peers.slice(0, 4)"
            :key="peer.peerId"
            class="peer"
            :style="{ background: peer.color }"
            :title="peer.name"
          >
            {{ avatarLabel(peer.name) }}
          </span>
          <span v-if="peers.length > 4" class="peer more">+{{ peers.length - 4 }}</span>
        </div>
        <span v-if="headerNotice" class="header-notice" role="status">{{ headerNotice }}</span>
        <span class="connection" :data-state="connection">
          <Wifi :size="12" :stroke-width="1.8" />
          {{ connectionLabel }}
        </span>
        <div class="export-wrap">
          <button type="button" class="export" :disabled="exporting" @click="exportOpen = !exportOpen">
            <Download :size="14" :stroke-width="1.8" />
            {{ exporting ? "Exporting..." : "Export" }}
            <ChevronDown :size="12" :stroke-width="1.8" />
          </button>
          <AnimatePresence>
            <motion.div
              v-if="exportOpen"
              key="export-menu"
              class="export-menu"
              :initial="{ opacity: 0, y: -6, scale: 0.97 }"
              :animate="{ opacity: 1, y: 0, scale: 1 }"
              :exit="{ opacity: 0, y: -4, scale: 0.98 }"
              :transition="springSnappy"
            >
              <button type="button" @click="download('json')">
                <FileJson :size="14" :stroke-width="1.8" />
                JSONL snapshot
              </button>
              <button type="button" @click="download('pack')">
                <Package :size="14" :stroke-width="1.8" />
                PagePack .vspk
              </button>
            </motion.div>
          </AnimatePresence>
        </div>
        <div v-if="moreOpen" class="more-backdrop" @click="moreOpen = false" />
        <div class="more-wrap">
          <button ref="moreTrigger" type="button" class="more-trigger" aria-label="More document actions" aria-haspopup="menu" :aria-expanded="moreOpen" @click="toggleMoreMenu">
            <MoreHorizontal :size="16" :stroke-width="1.8" />
          </button>
          <AnimatePresence>
            <motion.div v-if="moreOpen" v-menu class="more-menu" @keydown.tab="moreOpen = false" @keydown.esc.stop.prevent="moreOpen = false; restoreFocus(moreTrigger)">
              <button type="button" @click="moreOpen = false; openCommandPalette()">
                <CommandIcon :size="14" :stroke-width="1.8" /> Command palette
              </button>
              <button type="button" @click="moreOpen = false; void copyDocumentLink()">
                <Copy :size="14" :stroke-width="1.8" /> Copy document link
              </button>
              <button type="button" @click="openShortcuts">
                <Keyboard :size="14" :stroke-width="1.8" /> Keyboard shortcuts
              </button>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </header>

    <main class="stage">
      <div v-if="loading" class="loading">
        <span class="spinner" />
        <p>Opening workspace…</p>
      </div>
      <div v-else-if="error" class="failure">
        <span class="failure-glyph">!</span>
        <h2>This document could not be opened</h2>
        <p>{{ error }}</p>
        <div class="failure-actions">
          <button type="button" @click="goHome"><ArrowLeft :size="14" :stroke-width="1.8" /> Back to library</button>
          <button type="button" class="primary" @click="retry"><RefreshCw :size="14" :stroke-width="1.8" /> Retry</button>
        </div>
      </div>
      <EditorHost
        v-else-if="session && metadata"
        :key="metadata.kind"
        :doc="session.doc"
        :document-id="id"
        :kind="metadata.kind"
        :session="session"
        :peers="peers"
        @presenting-change="presenting = $event"
        @document-state="documentState = $event"
      />
    </main>

    <footer v-if="statusVisible && documentState" class="doc-status" role="status" aria-live="off">
      <div class="status-group">
        <span class="status-item"><Blocks :size="13" :stroke-width="1.8" />{{ documentState.blockCount }} {{ plural(documentState.blockCount, "block") }}</span>
        <span class="status-item"><WholeWord :size="13" :stroke-width="1.8" />{{ documentState.wordCount }} {{ plural(documentState.wordCount, "word") }}</span>
      </div>
      <span v-if="selectionSummary" class="status-selection active">
        <MousePointer2 :size="13" :stroke-width="1.8" />
        {{ selectionSummary }}<template v-if="blockRangeSummary"> · {{ blockRangeSummary }}</template>
      </span>
      <span class="status-spacer" />
      <span v-if="documentState.composing" class="status-ime">IME composing</span>
      <span class="status-mode">{{ statusMode }}</span>
    </footer>
    <CommandPalette v-model:open="paletteOpen" :commands="globalCommands" :context="null" />
    <ShortcutsDialog v-if="metadata" v-model:open="shortcutsOpen" :kind="metadata.kind" />
  </div>
</template>

<style scoped>
.document-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding-left: var(--safe-area-left);
  padding-right: var(--safe-area-right);
  background: #f8f9f5;
}
.document-page.presenting {
  background: #2a332a;
}
.app-header {
  height: 64px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 22px;
  padding: 0 20px;
  min-width: 0;
  background: var(--color-linen);
  border-bottom: 1px solid var(--color-mist);
  position: relative;
  z-index: 20;
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  letter-spacing: -0.01em;
  color: #0a1d08;
  cursor: pointer;
  padding: 0;
  flex: none;
}

.crumb {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
  font-size: 12px;
  color: #6b7860;
  border-left: 1px solid #e1e6df;
  padding-left: 20px;
}
.crumb .glyph {
  color: #2b6b5e;
  display: flex;
  align-items: center;
}
.crumb .kind {
  color: var(--color-olive-press);
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 400;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.crumb .title {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #0a1d08;
  font-weight: 500;
}
.title-button {
  min-width: 0;
  padding: 2px 4px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  font: inherit;
  font-weight: 500;
  text-align: left;
  cursor: text;
}
.title-button:hover,
.title-button:focus-visible {
  background: #edf1e8;
  outline: none;
}
.title-input {
  width: min(240px, 36vw);
  padding: 2px 4px;
  border: 1px solid #c9d5c5;
  border-radius: 4px;
  background: #fdfefb;
  font: inherit;
  outline: 2px solid #dfe8da;
}
.crumb .id {
  font-family: "JetBrains Mono", monospace;
  font-size: 10px;
  color: #a5ac9f;
}
.header-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 16px;
  flex: none;
}
.presence {
  display: flex;
  align-items: center;
}
.peer {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 2px solid #fdfefb;
  color: var(--color-linen);
  font-size: 10px;
  font-weight: 600;
  display: grid;
  place-items: center;
  margin-left: -6px;
}
.peer.more {
  background: #e1e6df;
  color: #6b7860;
}
.connection {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-gray);
}
.connection[data-state="connected"] {
  color: var(--color-deep-teal);
}
.connection[data-state="connecting"] {
  color: var(--color-amber-pin);
}
.connection[data-state="disconnected"] {
  color: var(--color-crimson-specimen);
}
.export-wrap {
  position: relative;
}
.export {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid #e1e6df;
  background: transparent;
  border-radius: 999px;
  height: 32px;
  padding: 0 12px;
  font: inherit;
  font-size: 12px;
  color: var(--color-forest-ink);
  cursor: pointer;
}
.export:hover {
  border-color: #2b6b5e;
  color: #2b6b5e;
}
.export-menu {
  position: absolute;
  top: 36px;
  right: 0;
  width: 170px;
  background: #fdfefb;
  border: 1px solid #e1e6df;
  border-radius: 10px;
  padding: 5px;
  z-index: 30;
}
.export-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  text-align: left;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: #2b390a;
  padding: 7px 8px;
  border-radius: var(--radius-md);
  cursor: pointer;
}
.export-menu button:hover {
  background: #eff2e8;
}
.doc-status {
  min-height: 30px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 20px;
  border-top: 1px solid var(--color-mist);
  background: var(--color-linen);
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
  white-space: nowrap;
}
.status-group,
.status-selection,
.status-mode {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.status-group {
  gap: 12px;
}
.status-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--color-olive-press);
}
.status-selection {
  max-width: min(52vw, 520px);
  padding: 3px 7px;
  border-radius: 999px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.status-selection.active {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.status-spacer {
  flex: 1;
}
.status-mode {
  padding: 3px 7px;
  border-radius: 999px;
  background: var(--color-bone);
  color: var(--color-forest-ink);
}
.status-ime {
  padding: 3px 6px;
  border-radius: 999px;
  background: var(--color-blush);
  color: var(--color-crimson-specimen);
}
.stage {
  position: relative;
  flex: 1;
  min-height: 0;
}
.loading,
.failure {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 10px;
  text-align: center;
  color: #6b7860;
}
.spinner {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid #e1e6df;
  border-top-color: #2b6b5e;
  animation: spin 0.8s linear infinite;
}
.loading p {
  margin: 0;
  font-size: 13px;
}
.failure-glyph {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: #e3c9d0;
  color: #991e4b;
  display: grid;
  place-items: center;
  font-weight: 700;
}
.failure h2 {
  margin: 4px 0 0;
  font-size: 20px;
  color: #0a1d08;
  font-weight: 600;
}
.failure p {
  margin: 0;
  max-width: 520px;
  font-size: 12px;
  line-height: 1.6;
}
.failure-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.failure-actions button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid #e1e6df;
  background: #fdfefb;
  border-radius: var(--radius-lg);
  height: 34px;
  padding: 0 14px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.failure-actions button.primary {
  background: var(--color-forest-ink);
  border-color: var(--color-forest-ink);
  color: var(--color-linen);
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
@keyframes pulse {
  50% { opacity: 0.35; }
}
.command-trigger {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-bone);
  color: var(--color-sage-gray);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.command-trigger kbd { font-family: var(--font-mono); font-size: 10px; color: var(--color-sage-mist); }
.header-notice { max-width: 220px; color: var(--color-deep-teal); font-size: 11px; white-space: nowrap; }
.more-wrap { position: relative; }
.more-trigger { display: grid; place-items: center; width: 32px; height: 32px; padding: 0; border: 1px solid var(--color-mist); border-radius: 50%; background: transparent; color: inherit; cursor: pointer; }
.more-backdrop { position: fixed; inset: 0; z-index: 24; }
.more-menu { position: absolute; top: 40px; right: 0; z-index: 25; display: grid; min-width: 210px; padding: 6px; border: 1px solid var(--color-mist); border-radius: var(--radius-lg); background: var(--color-surface-glow); box-shadow: 0 12px 30px rgb(10 29 8 / 10%); }
.more-menu button { display: flex; align-items: center; gap: 9px; min-height: 34px; padding: 7px 9px; border: 0; border-radius: var(--radius-md); background: transparent; color: inherit; font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.more-menu button:hover { background: var(--color-bone); }
@media (max-width: 900px) {
  .command-trigger span, .command-trigger kbd, .crumb .id, .presence { display: none; }
  .app-header {
    height: calc(64px + var(--safe-area-top));
    gap: 12px;
    padding: var(--safe-area-top) 12px 0;
  }
  .header-right { gap: 9px; }
}
@media (max-width: 640px) {
  .app-header {
    height: calc(64px + var(--safe-area-top));
    gap: 8px;
    padding: var(--safe-area-top) 10px 0;
  }
  .brand span { display: none; }
  .brand { width: 30px; height: 30px; justify-content: center; }
  .crumb { border-left: 0; padding-left: 0; gap: 6px; overflow: hidden; }
  .crumb .kind { display: none; }
  .crumb .title { max-width: none; flex: 1; min-width: 0; }
  .command-trigger { display: none; }
  .header-notice { display: none; }
  .connection { width: 14px; gap: 0; font-size: 0; justify-content: center; }
  .header-right { gap: 5px; }
  .export { width: 32px; padding: 0; gap: 0; font-size: 0; justify-content: center; }
  .export svg:last-child { display: none; }
  .export-menu { width: 168px; }
  .doc-status {
    min-height: calc(30px + var(--safe-area-bottom));
    gap: 8px;
    padding: 0 10px var(--safe-area-bottom);
    font-size: 9px;
  }
  .status-selection { max-width: 32vw; }
  .status-mode { display: none; }
}
@media (orientation: landscape) and (max-height: 500px) {
  .app-header {
    height: calc(52px + var(--safe-area-top));
    gap: 8px;
  }
  .doc-status {
    min-height: calc(26px + var(--safe-area-bottom));
  }
}
</style>
