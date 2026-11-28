<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { useRouter } from "vue-router";
import {
  Blocks,
  ChevronDown,
  Database,
  Download,
  FileJson,
  FileText,
  MousePointer2,
  Package,
  Presentation,
  WholeWord,
  Wifi,
} from "@lucide/vue";
import type { DocumentKind } from "@visionary/core";
import {
  encodeDocument,
  encodePagePack,
  materializeSnapshot,
  rootMeta,
} from "@visionary/core";
import type { DocumentUiState } from "@/editor/DocumentEditor";
import { getDocument, type DocumentSummary } from "@/api/documents";
import { CollabSession, type ConnectionState, type PeerPresence } from "@/collab/session";
import BrandMark from "@/components/BrandMark.vue";
import EditorHost from "@/components/EditorHost.vue";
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
const documentState = ref<DocumentUiState | null>(null);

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
  if (state.selectionKind === "text" || state.selectionKind === "title") return "Text select";
  if (state.caret) return "Editing";
  return "Ready";
});

const connectionLabel = computed(() => {
  if (connection.value === "connected") return "Live";
  if (connection.value === "connecting") return "Connecting";
  return "Offline";
});

let visibilityHandler: (() => void) | null = null;
let titleUnsubscribe: (() => void) | null = null;

onMounted(async () => {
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
        <span class="title">{{ metadata?.title }}</span>
        <span class="id">{{ id.slice(0, 8) }}</span>
      </div>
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
          <button type="button" @click="goHome">Back to library</button>
          <button type="button" class="primary" @click="retry">Retry</button>
        </div>
      </div>
      <EditorHost
        v-else-if="session && metadata"
        :key="metadata.kind"
        :doc="session.doc"
        :document-id="id"
        :kind="metadata.kind"
        :session="session"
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
  </div>
</template>

<style scoped>
.document-page {
  height: 100%;
  display: flex;
  flex-direction: column;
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
}

.crumb {
  display: flex;
  align-items: center;
  gap: 8px;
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
</style>
