<script setup lang="ts">
import { useId, useTemplateRef, watch } from "vue";
import type { DocumentKind } from "@visionary/core";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ kind: DocumentKind }>();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const titleId = useId();
const isMac = navigator.platform.toLowerCase().includes("mac");
const mod = isMac ? "⌘" : "Ctrl";
const common = [
  ["Command palette", `${mod} K`],
  ["Undo / redo", `${mod} Z / ${mod} ⇧ Z`],
  ["Duplicate", `${mod} D`],
  ["Keyboard shortcuts", "?"],
];
const byKind = {
  document: [
    ["Insert or turn into", "/"],
    ["Text → block selection → clear", "Esc"],
    ["Expand selection", `${mod} A`],
    ["Search within page", `${mod} F`],
    ["Link / command palette", `${mod} K`],
  ],
  database: [
    ["Focus quick search", `${mod} F`],
    ["Clear quick search", "Esc"],
    ["Edit cell", "F2 / Enter"],
    ["Open selected record", `Space / ${mod} Enter`],
    ["Move selection", "Arrow keys"],
  ],
  presentation: [
    ["Select / Hand / Text", "V / H / T"],
    ["Rectangle / ellipse / line", "R / O / L"],
    ["Fit / 100%", `${mod} 0 / ${mod} 1`],
    ["Present", "F5"],
    ["Fullscreen / notes / laser", "F / S / L"],
  ],
} as const;
const rows = () => [...common, ...byKind[props.kind]];
watch(open, (visible) => {
  const element = dialog.value;
  if (!element) return;
  if (visible && !element.open) element.showModal();
  else if (!visible && element.open) element.close();
}, { immediate: true });
function onClose(): void {
  if (!dialog.value?.open) open.value = false;
}
</script>

<template>
  <dialog ref="dialog" class="shortcuts-dialog" :aria-labelledby="titleId" @cancel.prevent="open = false" @close="onClose">
    <header>
      <div>
        <p>WORKSPACE</p>
        <h1 :id="titleId">Keyboard shortcuts</h1>
      </div>
      <button type="button" aria-label="Close shortcuts" autofocus @click="open = false">×</button>
    </header>
    <dl>
      <div v-for="[label, keys] in rows()" :key="label">
        <dt>{{ label }}</dt>
        <dd><kbd>{{ keys }}</kbd></dd>
      </div>
    </dl>
    <p class="shortcut-note">Shortcuts are scoped to the active editor. They never run while composing text with an IME.</p>
  </dialog>
</template>

<style scoped>
.shortcuts-dialog { width: min(520px, calc(100vw - 32px)); max-height: calc(var(--visual-viewport-height) - 32px); overflow-y: auto; overscroll-behavior: contain; padding: 0; border: 1px solid var(--color-mist); border-radius: var(--radius-lg); background: var(--color-surface-glow); color: var(--color-forest-ink); box-shadow: 0 18px 50px rgb(10 29 8 / 16%); }
@media (max-width: 640px) {
  .shortcuts-dialog {
    position: fixed;
    top: calc(var(--visual-viewport-top) + 12px);
    right: 0;
    bottom: auto;
    left: 0;
    margin: 0 auto;
  }
}
.shortcuts-dialog::backdrop { background: rgb(10 29 8 / 20%); overscroll-behavior: contain; }
.shortcuts-dialog:modal { overscroll-behavior: contain; }
header { display: flex; align-items: flex-start; justify-content: space-between; padding: 22px 22px 14px; }
header p { margin: 0 0 5px; color: var(--color-sage-gray); font-size: 10px; letter-spacing: .12em; }
h1 { margin: 0; font-size: 20px; }
header button { width: 30px; height: 30px; border: 0; border-radius: var(--radius-md); background: var(--color-bone); color: inherit; cursor: pointer; font-size: 20px; }
dl { margin: 0; padding: 0 22px 12px; }
dl div { display: flex; align-items: center; justify-content: space-between; gap: 20px; min-height: 38px; border-top: 1px solid var(--color-mist); }
dt { font-size: 13px; }
dd { margin: 0; }
kbd { padding: 3px 6px; border: 1px solid var(--color-mist); border-radius: var(--radius-md); background: var(--color-linen); color: var(--color-sage-gray); font-family: var(--font-mono); font-size: 11px; white-space: nowrap; }
.shortcut-note { margin: 0; padding: 12px 22px 20px; color: var(--color-sage-gray); font-size: 12px; line-height: 1.55; }
</style>
