<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from "vue";
import type { EditorCommand } from "@/interaction/commands";

const open = defineModel<boolean>("open", { required: true });
const props = defineProps<{ commands: readonly EditorCommand<unknown>[]; context: unknown }>();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const input = useTemplateRef<HTMLInputElement>("input");
const query = ref("");
const activeIndex = ref(0);
const titleId = useId();
const listId = useId();
const visible = computed(() => {
  const normalized = query.value.trim().toLocaleLowerCase();
  return props.commands.filter((command) => {
    if (command.when && !command.when(props.context)) return false;
    if (!normalized) return true;
    return [command.title, ...(command.keywords ?? [])]
      .some((text) => text.toLocaleLowerCase().includes(normalized));
  });
});
watch(open, async (show) => {
  const element = dialog.value;
  if (!element) return;
  if (show && !element.open) {
    query.value = "";
    activeIndex.value = 0;
    element.showModal();
    await nextTick();
    input.value?.focus();
  } else if (!show && element.open) element.close();
}, { immediate: true });
watch(visible, (commands) => { activeIndex.value = Math.min(activeIndex.value, Math.max(0, commands.length - 1)); });
function move(delta: number): void {
  if (!visible.value.length) return;
  activeIndex.value = (activeIndex.value + delta + visible.value.length) % visible.value.length;
}
async function run(command: EditorCommand<unknown>): Promise<void> {
  if (command.enabledReason?.(props.context)) return;
  open.value = false;
  await command.run(props.context);
}
function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === "ArrowDown") { event.preventDefault(); move(1); }
  else if (event.key === "ArrowUp") { event.preventDefault(); move(-1); }
  else if (event.key === "Home") { event.preventDefault(); activeIndex.value = 0; }
  else if (event.key === "End") { event.preventDefault(); activeIndex.value = Math.max(0, visible.value.length - 1); }
  else if (event.key === "Enter" && visible.value[activeIndex.value]) {
    event.preventDefault();
    void run(visible.value[activeIndex.value]);
  }
}
function onClose(): void {
  if (!dialog.value?.open) open.value = false;
}
</script>

<template>
  <dialog ref="dialog" class="command-dialog" :aria-labelledby="titleId" @cancel.prevent="open = false" @close="onClose">
    <h1 :id="titleId" class="sr-only">Command palette</h1>
    <input
      ref="input"
      v-model="query"
      type="search"
      role="combobox"
      aria-label="Search commands"
      aria-autocomplete="list"
      :aria-controls="listId"
      :aria-activedescendant="visible[activeIndex] ? `${listId}-${visible[activeIndex].id}` : undefined"
      :aria-expanded="open"
      placeholder="Type a command…"
      @keydown="onKeydown"
    />
    <div :id="listId" class="command-list" role="listbox" aria-label="Commands">
      <button
        v-for="(command, index) in visible"
        :id="`${listId}-${command.id}`"
        :key="command.id"
        type="button"
        role="option"
        :aria-selected="index === activeIndex"
        :aria-disabled="command.enabledReason?.(context) ? 'true' : undefined"
        :class="{ active: index === activeIndex }"
        @mouseenter="activeIndex = index"
        @click="run(command)"
      >
        <span>{{ command.title }}</span>
        <kbd v-if="command.shortcut">{{ command.shortcut }}</kbd>
        <small v-else-if="command.enabledReason?.(context)">{{ command.enabledReason(context) }}</small>
      </button>
      <p v-if="!visible.length" class="empty">No matching commands.</p>
    </div>
  </dialog>
</template>

<style scoped>
.command-dialog { width: min(560px, calc(100vw - 32px)); max-height: min(560px, calc(100vh - 64px)); max-height: min(560px, calc(var(--visual-viewport-height) - 64px)); overflow-y: auto; overscroll-behavior: contain; padding: 0; border: 1px solid var(--color-mist); border-radius: var(--radius-lg); background: var(--color-surface-glow); color: var(--color-forest-ink); box-shadow: 0 20px 60px rgb(10 29 8 / 18%); }
@media (max-width: 640px) {
  .command-dialog {
    position: fixed;
    top: calc(var(--visual-viewport-top) + 12px);
    right: 0;
    bottom: auto;
    left: 0;
    max-height: calc(var(--visual-viewport-height) - 24px);
    margin: 0 auto;
  }
}
.command-dialog::backdrop { background: rgb(10 29 8 / 18%); overscroll-behavior: contain; }
.command-dialog:modal { overscroll-behavior: contain; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
input { width: 100%; min-height: 52px; padding: 12px 16px; border: 0; border-bottom: 1px solid var(--color-mist); outline: 0; background: transparent; color: inherit; font-size: 15px; }
.command-list { max-height: 430px; overflow-y: auto; padding: 8px; }
.command-list button { display: flex; align-items: center; justify-content: space-between; gap: 16px; width: 100%; min-height: 36px; padding: 7px 10px; border: 0; border-radius: var(--radius-md); background: transparent; color: inherit; text-align: left; cursor: pointer; }
.command-list button.active { background: var(--color-bone); }
.command-list button[aria-disabled="true"] { color: var(--color-sage-mist); cursor: default; }
kbd, small { color: var(--color-sage-gray); font-size: 11px; }
.empty { margin: 20px 10px; color: var(--color-sage-gray); font-size: 13px; }
</style>
