<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { LoroDoc } from "loro-crdt";
import type { DocumentKind } from "@visionary/core";
import { rootMeta } from "@visionary/core";
import type { CollabSession, PeerPresence } from "@/collab/session";
import DocumentSurface from "./DocumentSurface.vue";
import type { DocumentUiState } from "@/editor/DocumentEditor";

const DatabaseSurface = defineAsyncComponent(() => import("./DatabaseSurface.vue"));
const PresentationSurface = defineAsyncComponent(() => import("./PresentationSurface.vue"));

const props = defineProps<{
  doc: LoroDoc;
  documentId: string;
  kind: DocumentKind;
  session: CollabSession;
  peers: PeerPresence[];
}>();
const emit = defineEmits<{
  "presenting-change": [boolean];
  "document-state": [DocumentUiState];
}>();

const ready = ref(rootMeta(props.doc).schemaVersion === 1);
let unsubscribe: (() => void) | null = null;

onMounted(() => {
  unsubscribe = props.doc.subscribe(() => {
    ready.value = rootMeta(props.doc).schemaVersion === 1;
  });
  ready.value = rootMeta(props.doc).schemaVersion === 1;
});

onBeforeUnmount(() => {
  unsubscribe?.();
});

watch(
  () => props.kind,
  () => {
    ready.value = rootMeta(props.doc).schemaVersion === 1;
  },
);
</script>

<template>
  <div class="editor-host">
    <template v-if="ready">
      <DocumentSurface
        v-if="kind === 'document'"
        :doc="doc"
        :document-id="documentId"
        :session="session"
        :peers="peers"
        @document-state="emit('document-state', $event)"
      />
      <DatabaseSurface
        v-else-if="kind === 'database'"
        :doc="doc"
        :document-id="documentId"
        :session="session"
        :peers="peers"
      />
      <PresentationSurface
        v-else
        :doc="doc"
        :document-id="documentId"
        :session="session"
        :peers="peers"
        @presenting-change="emit('presenting-change', $event)"
      />
    </template>
    <div v-else class="syncing">
      <span class="spinner" />
      <p>Syncing the shared document…</p>
      <small>Server snapshots are authoritative. Local edits resume automatically.</small>
    </div>
  </div>
</template>

<style scoped>
.editor-host {
  position: absolute;
  inset: 0;
}
.syncing {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 10px;
  color: #6b7860;
  text-align: center;
}
.syncing p {
  margin: 0;
  font-size: 14px;
  color: #2b390a;
}
.syncing small {
  font-size: 11px;
  color: #a5ac9f;
}
.spinner {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid #e1e6df;
  border-top-color: #2b6b5e;
  animation: spin 0.8s linear infinite;
}
@keyframes spin {
  to { transform: rotate(360deg); }
}
</style>
