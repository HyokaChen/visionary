import type { Directive } from "vue";

export const COMMAND_PALETTE_EVENT = "visionary:command-palette";

export function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

export function shouldUseGlobalShortcut(event: KeyboardEvent): boolean {
  return !event.isComposing && event.keyCode !== 229 && !isEditableTarget(event.target);
}

function nativeFocusGroup(): boolean {
  return typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype;
}

function controls(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("button, [role='button']")]
    .filter((item) => item.closest("[role='toolbar']") === root)
    .filter((item) => !item.hasAttribute("disabled") && item.getAttribute("aria-disabled") !== "true");
}

function syncToolbar(root: HTMLElement, active?: HTMLElement): void {
  if (nativeFocusGroup()) return;
  const items = controls(root);
  const selected = active && items.includes(active)
    ? active
    : items.find((item) => item.tabIndex === 0) ?? items[0];
  for (const item of items) item.tabIndex = item === selected ? 0 : -1;
}

function toolbarKeydown(event: KeyboardEvent): void {
  if (nativeFocusGroup()) return;
  const root = event.currentTarget as HTMLElement;
  const items = controls(root);
  if (!items.length) return;
  const current = items.indexOf(document.activeElement as HTMLElement);
  const vertical = root.getAttribute("aria-orientation") === "vertical";
  const rtl = getComputedStyle(root).direction === "rtl";
  let next = -1;
  let step = 0;
  if (vertical) {
    if (event.key === "ArrowDown") step = 1;
    else if (event.key === "ArrowUp") step = -1;
  } else {
    const forward = rtl ? -1 : 1;
    if (event.key === "ArrowRight") step = forward;
    else if (event.key === "ArrowLeft") step = -forward;
  }
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = items.length - 1;
  else if (step !== 0) next = (current + step + items.length) % items.length;
  else return;
  event.preventDefault();
  const target = items[next < 0 ? 0 : next];
  syncToolbar(root, target);
  target.focus({ preventScroll: true });
}

export const toolbarDirective: Directive<HTMLElement> = {
  mounted(el) {
    el.setAttribute("focusgroup", el.getAttribute("aria-orientation") === "vertical" ? "toolbar wrap block" : "toolbar wrap");
    syncToolbar(el);
    el.addEventListener("keydown", toolbarKeydown);
    el.addEventListener("focusin", onFocusIn);
  },
  updated(el) {
    syncToolbar(el);
  },
  unmounted(el) {
    el.removeEventListener("keydown", toolbarKeydown);
    el.removeEventListener("focusin", onFocusIn);
  },
};

function onFocusIn(event: FocusEvent): void {
  syncToolbar(event.currentTarget as HTMLElement, event.target as HTMLElement);
}

function menuKeydown(event: KeyboardEvent): void {
  if (nativeFocusGroup()) return;
  const root = event.currentTarget as HTMLElement;
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const items = [...root.querySelectorAll<HTMLElement>("button, [role='menuitem']")]
    .filter((item) => item.closest("[role='menu']") === root)
    .filter((item) => !item.hasAttribute("disabled") && item.getAttribute("aria-disabled") !== "true");
  if (!items.length) return;
  const current = items.indexOf(document.activeElement as HTMLElement);
  let next: number;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = items.length - 1;
  else {
    const step = event.key === "ArrowUp" ? -1 : 1;
    next = (current + step + items.length) % items.length;
  }
  event.preventDefault();
  event.stopImmediatePropagation();
  items[next < 0 ? 0 : next].focus({ preventScroll: true });
}

export const menuDirective: Directive<HTMLElement> = {
  mounted(el) {
    el.setAttribute("focusgroup", "menu nomemory");
    if (!nativeFocusGroup()) {
      el.setAttribute("role", "menu");
      el.querySelectorAll("button:not([role])").forEach((item) => item.setAttribute("role", "menuitem"));
    }
    el.addEventListener("keydown", menuKeydown, true);
  },
  updated(el) {
    if (!nativeFocusGroup()) {
      el.querySelectorAll("button:not([role])").forEach((item) => item.setAttribute("role", "menuitem"));
    }
  },
  unmounted(el) {
    el.removeEventListener("keydown", menuKeydown, true);
  },
};

export function restoreFocus(target: Element | null): void {
  if (target instanceof HTMLElement && target.isConnected) target.focus({ preventScroll: true });
}
