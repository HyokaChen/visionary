<script setup lang="ts">
import { nextTick, useId, useTemplateRef, watch } from "vue";

const open = defineModel<boolean>("open", { required: true });
const value = defineModel<string>("value", { default: "" });
const props = withDefaults(defineProps<{
  title: string;
  label?: string;
  description?: string;
  placeholder?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  requiresValue?: boolean;
  anchor?: { x: number; y: number };
}>(), {
  label: "",
  description: "",
  placeholder: "",
  confirmLabel: "Apply",
  cancelLabel: "Cancel",
  danger: false,
  requiresValue: false,
});
const emit = defineEmits<{ confirm: [value: string]; cancel: [] }>();
const dialog = useTemplateRef<HTMLDialogElement>("dialog");
const input = useTemplateRef<HTMLInputElement>("input");
const titleId = useId();
const descriptionId = useId();
let pressedOutside = false;

watch(open, async (visible) => {
  const element = dialog.value;
  if (!element) return;
  if (visible && !element.open) {
    element.showModal();
    await nextTick();
    if (props.anchor) {
      const rect = element.getBoundingClientRect();
      element.style.position = "fixed";
      element.style.margin = "0";
      element.style.left = `${Math.max(16, Math.min(props.anchor.x, window.innerWidth - rect.width - 16))}px`;
      element.style.top = `${Math.max(16, Math.min(props.anchor.y, window.innerHeight - rect.height - 16))}px`;
    } else {
      element.style.removeProperty("position");
      element.style.removeProperty("margin");
      element.style.removeProperty("left");
      element.style.removeProperty("top");
    }
    input.value?.focus();
    input.value?.select();
  } else if (!visible && element.open) {
    element.close();
  }
}, { immediate: true });

function outside(event: PointerEvent): boolean {
  const rect = dialog.value?.getBoundingClientRect();
  return Boolean(rect && (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom));
}
function pointerDown(event: PointerEvent): void {
  if (!("closedBy" in HTMLDialogElement.prototype)) pressedOutside = outside(event);
}
function pointerUp(event: PointerEvent): void {
  if (!("closedBy" in HTMLDialogElement.prototype) && pressedOutside && outside(event)) cancel();
  pressedOutside = false;
}
function cancel(): void {
  emit("cancel");
  open.value = false;
}
function confirm(): void {
  if (props.requiresValue && !value.value.trim()) {
    input.value?.focus();
    return;
  }
  emit("confirm", value.value.trim());
  open.value = false;
}
function onClose(): void {
  if (!dialog.value?.open) open.value = false;
}
</script>

<template>
  <dialog
    ref="dialog"
    class="app-dialog"
    closedby="any"
    :aria-labelledby="titleId"
    :aria-describedby="description ? descriptionId : undefined"
    @cancel.prevent="cancel"
    @close="onClose"
    @pointerdown="pointerDown"
    @pointerup="pointerUp"
  >
    <form method="dialog" @submit.prevent="confirm">
      <h1 :id="titleId">{{ title }}</h1>
      <p v-if="description" :id="descriptionId" class="dialog-description">{{ description }}</p>
      <label v-if="label" class="dialog-field">
        <span>{{ label }}</span>
        <input ref="input" v-model="value" :placeholder="placeholder" :required="requiresValue" autocomplete="off" />
      </label>
      <div class="dialog-actions">
        <button type="button" autofocus @click="cancel">{{ cancelLabel }}</button>
        <button type="submit" class="primary" :class="{ danger }">{{ confirmLabel }}</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.app-dialog {
  width: min(420px, calc(100vw - 32px));
  max-height: calc(var(--visual-viewport-height) - 32px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
  color: var(--color-forest-ink);
  box-shadow: 0 18px 50px rgb(10 29 8 / 16%);
}
.app-dialog::backdrop { background: rgb(10 29 8 / 20%); overscroll-behavior: contain; }
.app-dialog:modal { overscroll-behavior: contain; }
@media (max-width: 640px) {
  .app-dialog {
    position: fixed;
    top: calc(var(--visual-viewport-top) + 12px);
    right: 0;
    bottom: auto;
    left: 0;
    margin: 0 auto;
  }
}
form { padding: 22px; }
h1 { margin: 0 0 10px; font-size: 18px; line-height: 1.35; }
.dialog-description { margin: 0 0 18px; color: var(--color-sage-gray); font-size: 13px; line-height: 1.55; }
.dialog-field { display: grid; gap: 7px; margin: 16px 0 20px; font-size: 12px; color: var(--color-sage-gray); }
.dialog-field input { min-height: 38px; padding: 7px 10px; border: 1px solid var(--color-mist); border-radius: var(--radius-md); background: var(--color-linen); color: inherit; font-size: 14px; }
.dialog-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 20px; }
button { min-height: 32px; padding: 6px 12px; border: 1px solid var(--color-mist); border-radius: var(--radius-md); background: var(--color-bone); color: inherit; cursor: pointer; }
button.primary { border-color: var(--color-forest-ink); background: var(--color-forest-ink); color: var(--color-linen); }
button.primary.danger { border-color: var(--color-crimson-specimen); background: var(--color-crimson-specimen); }
@media (prefers-reduced-motion: no-preference) {
  .app-dialog[open] { animation: dialog-in 140ms ease-out; }
  @keyframes dialog-in { from { opacity: 0; translate: 0 4px; } to { opacity: 1; translate: 0 0; } }
}
</style>
