/**
 * iOS Safari keeps the layout viewport at full height while the keyboard is
 * open. Mirror the visual viewport into CSS so fixed sheets and dialogs can
 * stay above the keyboard instead of being clipped behind it.
 */
export function syncViewport(): void {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const layoutHeight = window.innerHeight;
  const height = viewport?.height ?? layoutHeight;
  const top = viewport?.offsetTop ?? 0;
  const keyboardInset =
    viewport && viewport.scale === 1 ? Math.max(0, layoutHeight - height - top) : 0;
  root.style.setProperty("--visual-viewport-height", `${Math.round(height)}px`);
  root.style.setProperty("--visual-viewport-top", `${Math.round(top)}px`);
  root.style.setProperty("--keyboard-inset", `${Math.round(keyboardInset)}px`);
}
