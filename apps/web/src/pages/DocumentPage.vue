<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { useRouter } from "vue-router";
import type { DocumentKind } from "@visionary/core";
import {
  encodeDocument,
  encodePagePack,
  materializeSnapshot,
  rootMeta,
} from "@visionary/core";
import { getDocument, type DocumentSummary } from "@/api/documents";
import { CollabSession, type ConnectionState, type PeerPresence } from "@/collab/session";
import EditorHost from "@/components/EditorHost.vue";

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

const kindLabel = computed(() => {
  if (metadata.value?.kind === "database") return "Database";
  if (metadata.value?.kind === "presentation") return "Presentation";
  return "Document";
});

const kindGlyph = computed(() => {
  if (metadata.value?.kind === "database") return "▦";
  if (metadata.value?.kind === "presentation") return "▣";
  return "¶";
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
  <div class="document-page">
    <header class="app-header">
      <button type="button" class="brand" @click="goHome">
        <span class="brand-mark">V</span>
        <span>Visionary</span>
      </button>
      <div class="crumb">
        <span class="glyph">{{ kindGlyph }}</span>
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
          <span class="dot" />
          {{ connectionLabel }}
        </span>
        <div class="export-wrap">
          <button type="button" class="export" :disabled="exporting" @click="exportOpen = !exportOpen">
            {{ exporting ? "Exporting…" : "Export" }}
          </button>
          <div v-if="exportOpen" class="export-menu">
            <button type="button" @click="download('json')">JSONL snapshot</button>
            <button type="button" @click="download('pack')">PagePack .vspk</button>
          </div>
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
      />
    </main>
  </div>
</template>

<style scoped>
.document-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  background: #f4f0e8;
}
.app-header {
  height: 56px;
  flex: none;
  display: flex;
  align-items: center;
  gap: 22px;
  padding: 0 20px;
  background: rgba(255, 253, 248, 0.94);
  border-bottom: 1px solid rgba(28, 25, 23, 0.08);
  backdrop-filter: blur(12px);
  position: relative;
  z-index: 20;
}
.brand {
  display: flex;
  align-items: center;
  gap: 9px;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: #1c1917;
  cursor: pointer;
  padding: 0;
}
.brand-mark {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: #1c1917;
  color: #fffdf8;
  display: grid;
  place-items: center;
  font-family: Georgia, serif;
  font-size: 14px;
}
.crumb {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #78716c;
  border-left: 1px solid #e7e1d6;
  padding-left: 20px;
}
.crumb .glyph {
  color: #0f766e;
}
.crumb .kind {
  color: #44403c;
  font-weight: 500;
}
.crumb .title {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #1c1917;
  font-weight: 500;
}
.crumb .id {
  font-family: "JetBrains Mono", monospace;
  font-size: 10px;
  color: #b4aea3;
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
  border: 2px solid #fffdf8;
  color: #fff;
  font-size: 10px;
  font-weight: 600;
  display: grid;
  place-items: center;
  margin-left: -6px;
}
.peer.more {
  background: #e7e5e4;
  color: #57534e;
}
.connection {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: #78716c;
}
.connection .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #a8a29e;
}
.connection[data-state="connected"] .dot {
  background: #10b981;
  box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.14);
}
.connection[data-state="connecting"] .dot {
  background: #f59e0b;
  animation: pulse 1.2s ease-in-out infinite;
}
.export-wrap {
  position: relative;
}
.export {
  border: 1px solid #e0dbd0;
  background: #fffdf8;
  border-radius: 8px;
  height: 30px;
  padding: 0 12px;
  font: inherit;
  font-size: 11px;
  color: #44403c;
  cursor: pointer;
}
.export:hover {
  border-color: #0f766e;
  color: #0f766e;
}
.export-menu {
  position: absolute;
  top: 36px;
  right: 0;
  width: 170px;
  background: #fffdf8;
  border: 1px solid #e7e1d6;
  border-radius: 9px;
  box-shadow: 0 16px 40px rgba(41, 37, 36, 0.16);
  padding: 5px;
  z-index: 30;
}
.export-menu button {
  display: block;
  width: 100%;
  text-align: left;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: #44403c;
  padding: 7px 8px;
  border-radius: 6px;
  cursor: pointer;
}
.export-menu button:hover {
  background: #f1ede4;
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
  color: #78716c;
}
.spinner {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid #e7e1d6;
  border-top-color: #0f766e;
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
  background: #fee2e2;
  color: #b91c1c;
  display: grid;
  place-items: center;
  font-weight: 700;
}
.failure h2 {
  margin: 4px 0 0;
  font-size: 20px;
  color: #1c1917;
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
  border: 1px solid #e0dbd0;
  background: #fffdf8;
  border-radius: 8px;
  height: 34px;
  padding: 0 14px;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.failure-actions button.primary {
  background: #0f766e;
  border-color: #0f766e;
  color: #fff;
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
@keyframes pulse {
  50% { opacity: 0.35; }
}
</style>
