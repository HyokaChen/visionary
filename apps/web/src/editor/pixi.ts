import { Application } from "pixi.js";

export interface PixiStage {
  app: Application;
  render: () => void;
  destroy: () => void;
  onResize: (listener: () => void) => () => void;
  width: number;
  height: number;
}

const RENDER_FONTS = [
  '300 16px "Inter"',
  '400 16px "Inter"',
  '500 16px "Inter"',
  '600 16px "Inter"',
  '700 16px "Inter"',
  '300 48px "Newsreader"',
  '400 16px "Newsreader"',
  '700 16px "Newsreader"',
  'italic 300 48px "Newsreader"',
  'italic 400 16px "Newsreader"',
  'italic 700 16px "Newsreader"',
  '400 16px "Fragment Mono"',
  '400 16px "JetBrains Mono"',
  '500 16px "JetBrains Mono"',
];

let fontGate: Promise<void> | null = null;

/**
 * Canvas text metrics are cached by both the editor and Pixi. Load the faces
 * before the first layout so neither cache is seeded with fallback metrics.
 */
export function loadRenderFonts(): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document)) {
    return Promise.resolve();
  }
  fontGate ??= (async () => {
    await Promise.allSettled(RENDER_FONTS.map((font) => document.fonts.load(font)));
    await document.fonts.ready;
  })();
  return fontGate;
}

export async function createPixiStage(host: HTMLElement): Promise<PixiStage> {
  const app = new Application();
  await app.init({
    resizeTo: host,
    background: "#f8f9f5",
    antialias: true,
    autoDensity: true,
    autoStart: false,
    resolution: Math.min(globalThis.devicePixelRatio || 1, 2),
    preference: "webgl",
  });
  host.appendChild(app.canvas);
  app.canvas.style.display = "block";
  app.canvas.style.width = "100%";
  app.canvas.style.height = "100%";
  app.canvas.style.touchAction = "none";
  app.canvas.style.userSelect = "none";
  app.canvas.style.setProperty("-webkit-user-select", "none");
  app.canvas.style.setProperty("-webkit-touch-callout", "none");
  // All editor hit testing is done in local canvas coordinates through DOM
  // pointer events, so Pixi's federated event system does not need to walk
  // the scene graph on every pointer move.
  app.stage.eventMode = "none";
  app.stage.interactiveChildren = false;

  let frame = 0;
  let destroyed = false;
  const resizeListeners = new Set<() => void>();
  const render = () => {
    if (frame || destroyed) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!destroyed) app.render();
    });
  };

  const resize = () => {
    const width = Math.max(1, host.clientWidth);
    const height = Math.max(1, host.clientHeight);
    app.renderer.resize(width, height);
    for (const listener of resizeListeners) listener();
    render();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();

  return {
    app,
    render,
    destroy: () => {
      destroyed = true;
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      resizeListeners.clear();
      app.destroy({ removeView: true, releaseGlobalResources: true }, { children: true });
    },
    onResize: (listener) => {
      resizeListeners.add(listener);
      return () => resizeListeners.delete(listener);
    },
    get width() {
      return app.screen.width;
    },
    get height() {
      return app.screen.height;
    },
  };
}

export function screenToLocal(
  canvas: HTMLCanvasElement,
  event: { clientX: number; clientY: number },
): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}
