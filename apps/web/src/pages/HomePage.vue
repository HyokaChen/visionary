<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import {
  ArrowUpRight,
  ChevronDown,
  FileText,
  LayoutGrid,
  Plus,
  Presentation,
  RefreshCw,
  Table2,
} from "@lucide/vue";
import BrandMark from "@/components/BrandMark.vue";
import { motion } from "motion-v";
import { springSoft } from "@/motion";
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
  surface: string;
  accent: string;
}[] = [
  {
    kind: "document",
    label: "Document",
    eyebrow: "Flow writing",
    description: "A block-based canvas for long-form thinking, rich text and embedded tables.",
    glyph: "01",
    surface: "var(--color-bone)",
    accent: "var(--color-sage-leaf)",
  },
  {
    kind: "database",
    label: "Database",
    eyebrow: "Structured records",
    description: "Rows, typed fields and seven projections over one shared source of truth.",
    glyph: "02",
    surface: "var(--color-eucalyptus)",
    accent: "var(--color-olive-press)",
  },
  {
    kind: "presentation",
    label: "Presentation",
    eyebrow: "Free canvas",
    description: "A 16:9 stage for text, shapes, images and grouped composition.",
    glyph: "03",
    surface: "var(--color-blush)",
    accent: "var(--color-crimson-specimen)",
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
  return kind === "database" ? "DB" : kind === "presentation" ? "PPT" : "DOC";
}

function scrollToLibrary() {
  document.getElementById("workspace-library")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function scrollToCreate() {
  document.getElementById("create-workspace")?.scrollIntoView({ behavior: "smooth", block: "start" });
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
        <BrandMark />
        <span class="brand-word">Visionary</span>
      </div>
      <nav>
        <span class="nav-tag">Canvas-native workspace</span>
        <button type="button" class="nav-jump" @click="scrollToLibrary">
          Workspaces <span>{{ documents.length }}</span>
          <ChevronDown :size="13" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <span class="nav-status"><i /> Loro CRDT</span>
        <button type="button" class="nav-cta" @click="scrollToCreate">
          <Plus :size="14" :stroke-width="2" />
          New workspace
        </button>
      </nav>
    </header>

    <main>
      <section class="hero">
        <motion.div
          class="hero-copy"
          :initial="{ opacity: 0, y: 14 }"
          :animate="{ opacity: 1, y: 0 }"
          :transition="springSoft"
        >
          <p class="kicker">Field note 001 / a working surface</p>
          <h1>Documents that<br /><em>move like thought.</em></h1>
          <p class="lede">
            Rich text, structured records and free-form slides, drawn entirely on a Pixi canvas.
            Every keystroke merges through Loro, so the workspace stays live across people and devices.
          </p>
          <div class="hero-meta">
            <button type="button" class="meta-link" @click="scrollToLibrary">
              {{ documents.length }} workspaces
              <ChevronDown :size="12" :stroke-width="1.8" aria-hidden="true" />
            </button>
            <span class="sep">/</span>
            <span>Canvas-rendered</span>
            <span class="sep">/</span>
            <span>Local-first</span>
          </div>
        </motion.div>
        <motion.div
          class="hero-art"
          aria-hidden="true"
          :initial="{ opacity: 0, y: 18, rotate: -1 }"
          :animate="{ opacity: 1, y: 0, rotate: 0 }"
          :transition="{ type: 'spring', stiffness: 220, damping: 28, mass: 1 }"
        >
          <div class="art-paper">
            <span class="art-kicker">SPECIMEN SHEET · 07</span>
            <h2>The shape of<br />a working idea.</h2>
            <div class="art-rule" />
            <p>Text, data and space share one surface. The document is not a container; it is a place to think.</p>
            <div class="art-table">
              <span>Alpha</span><i class="todo" /><span>2026.11.01</span>
              <span>Beta</span><i class="done" /><span>2026.11.03</span>
              <span>alphabet</span><i class="empty" /><span>—</span>
            </div>
            <span class="art-foot">FIELD NOTES / ONE DATASET / SEVEN VIEWS</span>
          </div>
          <div class="art-tag tag-one">7 views · one dataset</div>
          <div class="art-tag tag-two">live merge</div>
        </motion.div>
      </section>

      <section id="create-workspace" class="create-section">
        <div class="section-head">
          <div>
            <p class="kicker">Start with a surface</p>
            <h2>Choose how the page should behave.</h2>
          </div>
          <span class="section-note">Three document grammars, one collaboration substrate.</span>
        </div>
        <div class="create-grid">
          <button
            v-for="item in kinds"
            :key="item.kind"
            type="button"
            class="create-card"
            :style="{ '--card-surface': item.surface, '--card-accent': item.accent }"
            :disabled="creating !== null"
            @click="create(item.kind)"
          >
            <div class="card-top">
              <span class="card-index">{{ item.glyph }}</span>
              <span class="card-eyebrow">{{ item.eyebrow }}</span>
            </div>
            <h3>{{ item.label }}</h3>
            <p>{{ item.description }}</p>
            <span class="card-action">
              {{ creating === item.kind ? "Creating…" : "Create workspace" }}
              <ArrowUpRight :size="14" :stroke-width="1.9" class="card-arrow" />
            </span>
          </button>
        </div>
      </section>

      <section id="workspace-library" class="library">
        <div class="library-head">
          <div>
            <p class="kicker">Workspace library</p>
            <h2>Recent work</h2>
          </div>
          <div class="filters">
            <button type="button" :class="{ active: filter === 'all' }" @click="filter = 'all'">
              <LayoutGrid :size="13" :stroke-width="1.8" aria-hidden="true" />
              All <span>{{ documents.length }}</span>
            </button>
            <button type="button" :class="{ active: filter === 'document' }" @click="filter = 'document'">
              <FileText :size="13" :stroke-width="1.8" aria-hidden="true" />
              Documents <span>{{ counts.document }}</span>
            </button>
            <button type="button" :class="{ active: filter === 'database' }" @click="filter = 'database'">
              <Table2 :size="13" :stroke-width="1.8" aria-hidden="true" />
              Databases <span>{{ counts.database }}</span>
            </button>
            <button type="button" :class="{ active: filter === 'presentation' }" @click="filter = 'presentation'">
              <Presentation :size="13" :stroke-width="1.8" aria-hidden="true" />
              Presentations <span>{{ counts.presentation }}</span>
            </button>
          </div>
        </div>

        <div v-if="loading" class="loading-grid">
          <div v-for="index in 3" :key="index" class="skeleton" />
        </div>
        <div v-else-if="error" class="error-panel">
          <span class="panel-label">SERVICE NOTE</span>
          <p>The workspace service is not reachable.</p>
          <code>{{ error }}</code>
          <button type="button" @click="refresh"><RefreshCw :size="14" :stroke-width="1.8" aria-hidden="true" /> Try again</button>
        </div>
        <div v-else-if="filtered.length === 0" class="empty-library">
          <span class="panel-label">EMPTY SPECIMEN</span>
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
            <span class="document-glyph">{{ kindGlyph(document.kind) }}</span>
            <span class="document-title">{{ document.title }}</span>
            <span class="document-kind">{{ kindLabel(document.kind) }}</span>
            <span class="document-time">{{ relativeTime(document.updatedAt) }}</span>
            <span class="document-open">Open <ArrowUpRight :size="12" :stroke-width="1.8" aria-hidden="true" /></span>
          </button>
        </div>
      </section>
    </main>

    <footer>
      <div class="footer-inner">
        <div>
          <p class="footer-tag">VISIONARY / FIELD SYSTEM</p>
          <h2>One source of truth.<br />Three ways to see it.</h2>
        </div>
        <div class="footer-meta">
          <span>PixiJS 8 · Vue 3 · Loro</span>
          <span>ASP.NET Core 10 · SQLite</span>
          <span>Local-first, server-merged</span>
        </div>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.home {
  height: 100vh;
  height: 100dvh;
  padding-left: var(--safe-area-left);
  padding-right: var(--safe-area-right);
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
  background: var(--color-linen);
  color: var(--color-forest-ink);
}
.home-header {
  max-width: var(--page-max-width);
  margin: 0 auto;
  height: 64px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 48px;
  border-bottom: 1px solid var(--color-mist);
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  font-weight: 500;
  letter-spacing: -0.01em;
}

nav {
  display: flex;
  align-items: center;
  gap: 24px;
}
.nav-tag {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-mist);
}
.nav-jump {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid transparent;
  background: transparent;
  padding: 4px 0;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-forest-ink);
  border-bottom-color: var(--color-lichen);
  cursor: pointer;
}
.nav-jump span {
  color: var(--color-sage-mist);
}
.nav-jump:hover {
  color: var(--color-deep-teal);
  border-bottom-color: var(--color-deep-teal);
}
.nav-cta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 0;
  border-radius: var(--radius-buttons);
  background: var(--color-forest-ink);
  color: var(--color-linen);
  padding: 8px 16px;
  font-family: var(--font-sans);
  font-size: 13px;
  font-weight: 500;
  letter-spacing: -0.01em;
  cursor: pointer;
  transition: background-color 160ms ease, border-radius 160ms ease;
}
.nav-cta:hover {
  background: var(--color-olive-press);
}
.nav-status {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-gray);
}
.nav-status i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--color-deep-teal);
}
main {
  max-width: var(--page-max-width);
  margin: 0 auto;
  padding: 0 48px 96px;
}
.hero {
  display: grid;
  grid-template-columns: 1.04fr 0.96fr;
  gap: 64px;
  padding: 64px 0 96px;
  align-items: center;
}
.kicker {
  margin: 0 0 18px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-gray);
}
.hero h1 {
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(64px, 7.5vw, 108px);
  line-height: 0.98;
  letter-spacing: -0.032em;
  font-weight: 300;
  color: var(--color-forest-ink);
}
.hero h1 em {
  font-style: italic;
  font-weight: 300;
  color: var(--color-sage-leaf);
}
.lede {
  max-width: 54ch;
  margin: 28px 0 0;
  font-size: 18px;
  line-height: 1.44;
  color: var(--color-sage-gray);
}
.hero-meta {
  display: flex;
  gap: 10px;
  margin-top: 30px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-mist);
}
.hero-meta .sep {
  color: var(--color-lichen);
}
.meta-link {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: 0;
  padding: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  letter-spacing: inherit;
  text-transform: inherit;
  cursor: pointer;
  border-bottom: 1px solid transparent;
}
.meta-link:hover {
  color: var(--color-forest-ink);
  border-bottom-color: var(--color-lichen);
}
.hero-art {
  position: relative;
  height: 450px;
}
.art-paper {
  position: absolute;
  inset: 0 20px 20px 0;
  background: var(--color-surface-glow);
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  padding: 38px 40px 32px;
  transform: rotate(-1deg);
}
.art-kicker,
.art-foot {
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  color: var(--color-sage-mist);
}
.art-paper h2 {
  margin: 18px 0 0;
  font-family: var(--font-display);
  font-weight: 300;
  font-size: 44px;
  line-height: 1.02;
  letter-spacing: -0.032em;
  color: var(--color-olive-press);
}
.art-rule {
  width: 44px;
  height: 1px;
  background: var(--color-sage-leaf);
  margin: 24px 0 18px;
}
.art-paper p {
  margin: 0;
  max-width: 330px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--color-sage-gray);
}
.art-table {
  margin-top: 28px;
  display: grid;
  grid-template-columns: 1.2fr 34px 1fr;
  font-family: var(--font-mono);
  font-size: 10px;
  color: var(--color-forest-ink);
}
.art-table span {
  padding: 7px 0;
  border-top: 1px solid var(--color-mist);
}
.art-table i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  align-self: center;
  justify-self: center;
}
.art-table .todo { background: var(--color-amber-pin); }
.art-table .done { background: var(--color-deep-teal); }
.art-table .empty { background: var(--color-lichen); }
.art-foot {
  position: absolute;
  left: 40px;
  bottom: 26px;
  letter-spacing: 0.08em;
}
.art-tag {
  position: absolute;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
  padding: 7px 12px;
  border-radius: 999px;
  border: 1px solid var(--color-lichen);
  background: var(--color-bone);
  color: var(--color-olive-press);
}
.tag-one {
  right: 0;
  top: 34px;
}
.tag-two {
  left: 8px;
  bottom: 0;
  background: var(--color-deep-teal);
  border-color: var(--color-deep-teal);
  color: var(--color-linen);
}
.create-section {
  padding: 0 0 96px;
  border-top: 1px solid var(--color-mist);
  padding-top: 48px;
}
.section-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 32px;
  margin-bottom: 28px;
}
.section-head h2,
.library-head h2 {
  margin: 0;
  font-family: var(--font-sans);
  font-weight: 400;
  font-size: 30px;
  line-height: 1.16;
  letter-spacing: -0.02em;
  color: var(--color-forest-ink);
}
.section-note {
  max-width: 280px;
  font-size: 14px;
  line-height: 1.44;
  color: var(--color-sage-gray);
}
.create-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.create-card {
  position: relative;
  text-align: left;
  background: var(--card-surface);
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  padding: var(--card-padding);
  font: inherit;
  color: var(--color-forest-ink);
  cursor: pointer;
  min-height: 262px;
  display: flex;
  flex-direction: column;
  transition: border-color 180ms ease, background-color 180ms ease;
}
.create-card:hover {
  border-color: var(--color-sage-leaf);
}
.create-card:disabled {
  cursor: progress;
  opacity: 0.65;
}
.card-top {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 34px;
}
.card-index {
  font-family: var(--font-display);
  font-size: 34px;
  font-weight: 300;
  line-height: 1;
  color: var(--card-accent);
}
.card-eyebrow {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-gray);
}
.create-card h3 {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 26px;
  font-weight: 400;
  line-height: 1;
  letter-spacing: -0.02em;
  color: var(--color-olive-press);
}
.create-card p {
  margin: 10px 0 30px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--color-sage-gray);
  max-width: 34ch;
}
.card-action {
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 14px;
  border-top: 1px solid color-mix(in srgb, var(--color-mist) 80%, transparent);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--card-accent);
}
.card-arrow {
  font-family: var(--font-sans);
  font-size: 14px;
}
.library {
  padding-top: 48px;
  border-top: 1px solid var(--color-mist);
}
.library-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  margin-bottom: 24px;
}
.filters {
  display: flex;
  gap: 4px;
}
.filters button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid transparent;
  background: transparent;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
  text-transform: uppercase;
  color: var(--color-sage-gray);
  padding: 7px 12px;
  border-radius: 999px;
  cursor: pointer;
}
.filters button span {
  margin-left: 4px;
  color: var(--color-sage-mist);
}
.filters button:hover {
  border-color: var(--color-lichen);
  color: var(--color-forest-ink);
}
.filters button.active {
  background: var(--color-bone);
  border-color: var(--color-mist);
  color: var(--color-forest-ink);
}
.library-grid {
  border-top: 1px solid var(--color-mist);
}
.document-card {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) 120px 130px 82px;
  align-items: center;
  gap: 16px;
  width: 100%;
  min-height: 58px;
  padding: 0 12px;
  text-align: left;
  border: 0;
  border-bottom: 1px solid var(--color-mist);
  background: transparent;
  font: inherit;
  color: var(--color-forest-ink);
  cursor: pointer;
  transition: background-color 160ms ease;
}
.document-card:hover {
  background: var(--color-bone);
}
.document-glyph {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  color: var(--color-sage-leaf);
}
.document-title {
  font-size: 15px;
  font-weight: 400;
  letter-spacing: -0.015em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.document-kind,
.document-time {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
  color: var(--color-sage-gray);
}
.document-time {
  color: var(--color-sage-mist);
}
.document-open {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 3px;
  font-family: var(--font-mono);
  font-size: 10px;
  text-align: right;
  color: var(--color-deep-teal);
  opacity: 0;
  transition: opacity 160ms ease;
}
.document-card:hover .document-open {
  opacity: 1;
}
.loading-grid {
  border-top: 1px solid var(--color-mist);
}
.skeleton {
  height: 58px;
  border-bottom: 1px solid var(--color-mist);
  background: linear-gradient(90deg, var(--color-linen) 25%, var(--color-bone) 50%, var(--color-linen) 75%);
  background-size: 200% 100%;
  animation: shimmer 1.6s linear infinite;
}
.error-panel,
.empty-library {
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  padding: 32px;
  background: var(--color-bone);
  color: var(--color-sage-gray);
}
.panel-label {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-mist);
}
.error-panel p {
  margin: 10px 0 8px;
  font-size: 18px;
  color: var(--color-forest-ink);
}
.error-panel code {
  display: block;
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1.5;
  color: var(--color-crimson-specimen);
  margin-bottom: 16px;
  white-space: pre-wrap;
}
.error-panel button,
.empty-library button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--color-lichen);
  background: transparent;
  border-radius: 999px;
  height: 32px;
  padding: 0 16px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
  color: var(--color-olive-press);
  cursor: pointer;
}
.empty-library h3 {
  margin: 10px 0 6px;
  font-family: var(--font-sans);
  font-weight: 400;
  font-size: 22px;
  color: var(--color-forest-ink);
}
.empty-library p {
  margin: 0;
  font-size: 14px;
}
footer {
  background: var(--color-slate-hollow);
  color: var(--color-linen);
}
.footer-inner {
  max-width: var(--page-max-width);
  margin: 0 auto;
  padding: 64px 48px;
  display: flex;
  justify-content: space-between;
  gap: 40px;
}
.footer-tag {
  margin: 0 0 18px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-mist);
}
.footer-inner h2 {
  margin: 0;
  font-family: var(--font-sans);
  font-weight: 400;
  font-size: 30px;
  line-height: 1.16;
  letter-spacing: -0.02em;
}
.footer-meta {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: flex-end;
  justify-content: flex-end;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
  color: var(--color-sage-mist);
}
@keyframes shimmer {
  to { background-position: -200% 0; }
}
@media (max-width: 900px) {
  .nav-tag,
  .nav-status {
    display: none;
  }
  nav {
    gap: 12px;
  }
  .home-header {
    height: calc(64px + var(--safe-area-top));
    padding-top: var(--safe-area-top);
  }
  .home-header,
  main,
  .footer-inner {
    padding-left: 24px;
    padding-right: 24px;
  }
  .hero {
    grid-template-columns: 1fr;
    gap: 40px;
    padding-top: 44px;
  }
  .hero-art {
    height: 380px;
  }
  .create-grid {
    grid-template-columns: 1fr;
  }
  .library-head,
  .section-head,
  .footer-inner {
    flex-direction: column;
    align-items: flex-start;
  }
  .document-card {
    grid-template-columns: 42px minmax(0, 1fr) 84px;
  }
  .document-kind,
  .document-time {
    display: none;
  }
  .document-open {
    opacity: 1;
  }
  .footer-meta {
    align-items: flex-start;
  }
}
</style>
