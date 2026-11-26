<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import type { DocumentKind } from "@visionary/core";
import { createDocument, listDocuments, type DocumentSummary } from "@/api/documents";

const router = useRouter();
const documents = ref<DocumentSummary[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);
const creating = ref<DocumentKind | null>(null);
const filter = ref<"all" | DocumentKind>("all");

const kinds: {
  kind: DocumentKind;
  label: string;
  eyebrow: string;
  description: string;
  glyph: string;
  accent: string;
}[] = [
  {
    kind: "document",
    label: "Document",
    eyebrow: "Flow writing",
    description: "A block-based canvas for long-form thinking, rich text and embedded tables.",
    glyph: "¶",
    accent: "#0f766e",
  },
  {
    kind: "database",
    label: "Database",
    eyebrow: "Structured records",
    description: "Rows, typed fields and seven projections over one shared source of truth.",
    glyph: "▦",
    accent: "#b45309",
  },
  {
    kind: "presentation",
    label: "Presentation",
    eyebrow: "Free canvas",
    description: "A 16:9 stage for text, shapes, images and grouped composition.",
    glyph: "▣",
    accent: "#4338ca",
  },
];

const filtered = computed(() =>
  filter.value === "all"
    ? documents.value
    : documents.value.filter((document) => document.kind === filter.value),
);

const counts = computed(() => ({
  document: documents.value.filter((document) => document.kind === "document").length,
  database: documents.value.filter((document) => document.kind === "database").length,
  presentation: documents.value.filter((document) => document.kind === "presentation").length,
}));

onMounted(refresh);

async function refresh() {
  loading.value = true;
  error.value = null;
  try {
    documents.value = await listDocuments();
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    loading.value = false;
  }
}

async function create(kind: DocumentKind) {
  if (creating.value) return;
  creating.value = kind;
  error.value = null;
  try {
    const document = await createDocument({ kind });
    await router.push({ name: "document", params: { id: document.id } });
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    creating.value = null;
  }
}

function open(document: DocumentSummary) {
  void router.push({ name: "document", params: { id: document.id } });
}

function kindLabel(kind: DocumentKind) {
  return kind === "database" ? "Database" : kind === "presentation" ? "Presentation" : "Document";
}

function kindGlyph(kind: DocumentKind) {
  return kind === "database" ? "▦" : kind === "presentation" ? "▣" : "¶";
}

function kindAccent(kind: DocumentKind) {
  return kind === "database" ? "#b45309" : kind === "presentation" ? "#4338ca" : "#0f766e";
}

function relativeTime(value: string) {
  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return "recently";
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 45) return "just now";
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} hr ago`;
  if (seconds < 604_800) return `${Math.round(seconds / 86_400)} days ago`;
  return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
</script>

<template>
  <div class="home">
    <header class="home-header">
      <div class="brand">
        <span class="brand-mark">V</span>
        <span>Visionary</span>
      </div>
      <nav>
        <span class="nav-muted">Canvas-native workspace</span>
        <span class="nav-status"><i /> Loro CRDT</span>
      </nav>
    </header>

    <main>
      <section class="hero">
        <div class="hero-copy">
          <p class="kicker">A quieter place for serious work</p>
          <h1>Documents that<br /><em>move like thought.</em></h1>
          <p class="lede">
            Rich text, structured records and free-form slides, drawn entirely on a Pixi canvas.
            Every keystroke merges through Loro, so the workspace stays live across people and devices.
          </p>
          <div class="hero-meta">
            <span>{{ documents.length }} workspaces</span>
            <span class="sep">/</span>
            <span>Canvas-rendered</span>
            <span class="sep">/</span>
            <span>Local-first</span>
          </div>
        </div>
        <div class="hero-art" aria-hidden="true">
          <div class="art-paper">
            <span class="art-kicker">FIELD NOTES · 07</span>
            <h2>The shape of<br />a working idea.</h2>
            <div class="art-rule" />
            <p>Text, data and space share one surface. The document is not a container; it is a place to think.</p>
            <div class="art-table">
              <span>Alpha</span><i class="todo" /><span>2026.11.01</span>
              <span>Beta</span><i class="done" /><span>2026.11.03</span>
              <span>alphabet</span><i class="empty" /><span>—</span>
            </div>
          </div>
          <div class="art-chip chip-one">7 views · one dataset</div>
          <div class="art-chip chip-two">live merge</div>
        </div>
      </section>

      <section class="create-section">
        <div class="section-head">
          <p class="kicker">Start with a surface</p>
          <h2>Choose how the page should behave.</h2>
        </div>
        <div class="create-grid">
          <button
            v-for="item in kinds"
            :key="item.kind"
            type="button"
            class="create-card"
            :style="{ '--accent': item.accent }"
            :disabled="creating !== null"
            @click="create(item.kind)"
          >
            <div class="card-top">
              <span class="card-glyph">{{ item.glyph }}</span>
              <span class="card-eyebrow">{{ item.eyebrow }}</span>
            </div>
            <h3>{{ item.label }}</h3>
            <p>{{ item.description }}</p>
            <span class="card-action">
              {{ creating === item.kind ? "Creating…" : "Create workspace" }}
              <span>↗</span>
            </span>
          </button>
        </div>
      </section>

      <section class="library">
        <div class="library-head">
          <div>
            <p class="kicker">Workspace library</p>
            <h2>Recent work</h2>
          </div>
          <div class="filters">
            <button type="button" :class="{ active: filter === 'all' }" @click="filter = 'all'">
              All <span>{{ documents.length }}</span>
            </button>
            <button type="button" :class="{ active: filter === 'document' }" @click="filter = 'document'">
              Documents <span>{{ counts.document }}</span>
            </button>
            <button type="button" :class="{ active: filter === 'database' }" @click="filter = 'database'">
              Databases <span>{{ counts.database }}</span>
            </button>
            <button type="button" :class="{ active: filter === 'presentation' }" @click="filter = 'presentation'">
              Presentations <span>{{ counts.presentation }}</span>
            </button>
          </div>
        </div>

        <div v-if="loading" class="loading-grid">
          <div v-for="index in 3" :key="index" class="skeleton" />
        </div>
        <div v-else-if="error" class="error-panel">
          <p>The workspace service is not reachable.</p>
          <code>{{ error }}</code>
          <button type="button" @click="refresh">Try again</button>
        </div>
        <div v-else-if="filtered.length === 0" class="empty-library">
          <div class="empty-mark">◌</div>
          <h3>Nothing here yet.</h3>
          <p>Create a document, database or presentation above to begin.</p>
        </div>
        <div v-else class="library-grid">
          <button
            v-for="document in filtered"
            :key="document.id"
            type="button"
            class="document-card"
            @click="open(document)"
          >
            <div class="document-top">
              <span class="document-glyph" :style="{ color: kindAccent(document.kind) }">
                {{ kindGlyph(document.kind) }}
              </span>
              <span class="document-kind">{{ kindLabel(document.kind) }}</span>
              <span class="document-time">{{ relativeTime(document.updatedAt) }}</span>
            </div>
            <h3>{{ document.title }}</h3>
            <div class="document-footer">
              <span class="document-id">{{ document.id.slice(0, 8) }}</span>
              <span class="document-open">Open →</span>
            </div>
          </button>
        </div>
      </section>
    </main>

    <footer>
      <span>Visionary · PixiJS + Vue + Loro</span>
      <span>Local-first, server-merged</span>
    </footer>
  </div>
</template>

<style scoped>
.home {
  min-height: 100%;
  background: #f7f4ed;
  color: #1c1917;
}
.home-header {
  max-width: 1160px;
  margin: 0 auto;
  height: 76px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 32px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.02em;
}
.brand-mark {
  width: 27px;
  height: 27px;
  border-radius: 8px;
  background: #1c1917;
  color: #f7f4ed;
  display: grid;
  place-items: center;
  font-family: Georgia, serif;
  font-size: 16px;
}
nav {
  display: flex;
  align-items: center;
  gap: 26px;
  font-size: 11px;
  color: #a8a29e;
  letter-spacing: 0.03em;
}
.nav-status {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #57534e;
}
.nav-status i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #0f766e;
}
main {
  max-width: 1160px;
  margin: 0 auto;
  padding: 0 32px 60px;
}
.hero {
  display: grid;
  grid-template-columns: 1.04fr 0.96fr;
  gap: 64px;
  padding: 58px 0 70px;
  align-items: center;
}
.kicker {
  margin: 0 0 14px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.17em;
  text-transform: uppercase;
  color: #0f766e;
}
.hero h1 {
  margin: 0;
  font-family: Georgia, "Noto Serif SC", serif;
  font-size: clamp(44px, 5.3vw, 72px);
  line-height: 1.04;
  letter-spacing: -0.035em;
  font-weight: 400;
}
.hero h1 em {
  font-style: italic;
  color: #0f766e;
}
.lede {
  max-width: 480px;
  margin: 24px 0 0;
  font-size: 14px;
  line-height: 1.75;
  color: #57534e;
}
.hero-meta {
  display: flex;
  gap: 11px;
  margin-top: 28px;
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #a8a29e;
}
.hero-meta .sep {
  color: #d6d3d1;
}
.hero-art {
  position: relative;
  height: 420px;
}
.art-paper {
  position: absolute;
  inset: 10px 30px 30px 0;
  background: #fffdf8;
  border: 1px solid #e7e1d6;
  border-radius: 4px;
  box-shadow: 0 30px 70px rgba(41, 37, 36, 0.12);
  padding: 38px 40px;
  transform: rotate(-1.4deg);
}
.art-kicker {
  font-family: "JetBrains Mono", monospace;
  font-size: 8px;
  letter-spacing: 0.14em;
  color: #a8a29e;
}
.art-paper h2 {
  margin: 18px 0 0;
  font-family: Georgia, serif;
  font-weight: 400;
  font-size: 32px;
  line-height: 1.12;
  letter-spacing: -0.03em;
}
.art-rule {
  width: 44px;
  height: 1px;
  background: #0f766e;
  margin: 22px 0 18px;
}
.art-paper p {
  margin: 0;
  max-width: 320px;
  font-size: 11px;
  line-height: 1.7;
  color: #78716c;
}
.art-table {
  margin-top: 28px;
  display: grid;
  grid-template-columns: 1.2fr 34px 1fr;
  gap: 0;
  font-size: 10px;
  color: #57534e;
}
.art-table span {
  padding: 7px 0;
  border-top: 1px solid #f0ece3;
}
.art-table i {
  width: 7px;
  height: 7px;
  border-radius: 2px;
  align-self: center;
  justify-self: center;
}
.art-table .todo { background: #f59e0b; }
.art-table .done { background: #10b981; }
.art-table .empty { background: #e7e5e4; }
.art-chip {
  position: absolute;
  background: #1c1917;
  color: #fffdf8;
  font-size: 9px;
  letter-spacing: 0.04em;
  padding: 7px 11px;
  border-radius: 4px;
  box-shadow: 0 8px 20px rgba(41, 37, 36, 0.18);
}
.chip-one {
  right: 4px;
  top: 52px;
  transform: rotate(2.2deg);
}
.chip-two {
  left: 16px;
  bottom: 8px;
  background: #0f766e;
  transform: rotate(-2deg);
}
.create-section {
  padding: 26px 0 64px;
  border-top: 1px solid #e7e1d6;
}
.section-head {
  margin-bottom: 24px;
}
.section-head h2,
.library-head h2 {
  margin: 0;
  font-family: Georgia, serif;
  font-weight: 400;
  font-size: 28px;
  letter-spacing: -0.025em;
}
.create-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}
.create-card {
  position: relative;
  text-align: left;
  background: #fffdf8;
  border: 1px solid #e7e1d6;
  border-radius: 4px;
  padding: 22px 22px 18px;
  font: inherit;
  color: #1c1917;
  cursor: pointer;
  transition: border-color 0.18s, box-shadow 0.18s, transform 0.18s;
  overflow: hidden;
}
.create-card::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 2px;
  background: var(--accent);
  opacity: 0.85;
}
.create-card:hover {
  border-color: var(--accent);
  box-shadow: 0 18px 40px rgba(41, 37, 36, 0.08);
  transform: translateY(-2px);
}
.create-card:disabled {
  opacity: 0.65;
  cursor: progress;
}
.card-top {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 24px;
}
.card-glyph {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--accent) 10%, #fffdf8);
  color: var(--accent);
  font-size: 17px;
}
.card-eyebrow {
  font-size: 9px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #a8a29e;
}
.create-card h3 {
  margin: 0;
  font-family: Georgia, serif;
  font-size: 24px;
  font-weight: 400;
  letter-spacing: -0.02em;
}
.create-card p {
  margin: 8px 0 22px;
  font-size: 12px;
  line-height: 1.65;
  color: #78716c;
  max-width: 280px;
}
.card-action {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--accent);
  border-top: 1px solid #f0ece3;
  padding-top: 12px;
}
.library {
  border-top: 1px solid #e7e1d6;
  padding-top: 28px;
}
.library-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 22px;
}
.filters {
  display: flex;
  gap: 3px;
}
.filters button {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 11px;
  color: #a8a29e;
  padding: 6px 10px;
  border-radius: 5px;
  cursor: pointer;
}
.filters button span {
  margin-left: 4px;
  color: #d6d3d1;
  font-family: "JetBrains Mono", monospace;
  font-size: 9px;
}
.filters button:hover {
  color: #44403c;
  background: #f1ede4;
}
.filters button.active {
  color: #1c1917;
  background: #fffdf8;
  box-shadow: inset 0 0 0 1px #e7e1d6;
}
.library-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}
.document-card {
  text-align: left;
  background: #fffdf8;
  border: 1px solid #e7e1d6;
  border-radius: 4px;
  padding: 16px 17px 14px;
  font: inherit;
  cursor: pointer;
  transition: border-color 0.18s, box-shadow 0.18s;
}
.document-card:hover {
  border-color: #cfc8bb;
  box-shadow: 0 14px 30px rgba(41, 37, 36, 0.07);
}
.document-top {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 9px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #a8a29e;
}
.document-glyph {
  font-size: 13px;
}
.document-time {
  margin-left: auto;
  letter-spacing: 0.02em;
  text-transform: none;
  font-size: 9px;
}
.document-card h3 {
  margin: 22px 0 26px;
  font-family: Georgia, serif;
  font-weight: 400;
  font-size: 20px;
  letter-spacing: -0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.document-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-top: 1px solid #f0ece3;
  padding-top: 10px;
  font-size: 9px;
  color: #b4aea3;
}
.document-id {
  font-family: "JetBrains Mono", monospace;
}
.document-open {
  color: #0f766e;
  opacity: 0;
  transition: opacity 0.16s;
}
.document-card:hover .document-open {
  opacity: 1;
}
.loading-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
}
.skeleton {
  height: 132px;
  border-radius: 4px;
  background: linear-gradient(90deg, #f1ede4 25%, #faf8f3 50%, #f1ede4 75%);
  background-size: 200% 100%;
  animation: shimmer 1.5s infinite;
}
.error-panel,
.empty-library {
  border: 1px dashed #ddd6ca;
  border-radius: 4px;
  padding: 36px;
  text-align: center;
  color: #78716c;
  background: #fffdf8;
}
.error-panel p,
.empty-library p {
  margin: 0 0 8px;
  font-size: 13px;
}
.error-panel code {
  display: block;
  font-family: "JetBrains Mono", monospace;
  font-size: 10px;
  color: #b91c1c;
  margin-bottom: 16px;
  white-space: pre-wrap;
}
.error-panel button {
  border: 1px solid #e0dbd0;
  background: #fffdf8;
  border-radius: 6px;
  height: 32px;
  padding: 0 14px;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.empty-mark {
  font-size: 26px;
  color: #d6d3d1;
  margin-bottom: 10px;
}
.empty-library h3 {
  margin: 0;
  font-family: Georgia, serif;
  font-weight: 400;
  font-size: 20px;
  color: #44403c;
}
footer {
  max-width: 1160px;
  margin: 0 auto;
  padding: 24px 32px 36px;
  border-top: 1px solid #e7e1d6;
  display: flex;
  justify-content: space-between;
  font-size: 9px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #b4aea3;
}
@keyframes shimmer {
  to { background-position: -200% 0; }
}
@media (max-width: 900px) {
  .hero {
    grid-template-columns: 1fr;
    padding-top: 40px;
  }
  .hero-art {
    height: 340px;
  }
  .create-grid,
  .library-grid {
    grid-template-columns: 1fr;
  }
  .library-head {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
