import { Application } from "pixi.js";

export interface PixiStage {
  app: Application;
  render: () => void;
  destroy: () => void;
  width: number;
  height: number;
}

export async function createPixiStage(host: HTMLElement): Promise<PixiStage> {
  const app = new Application();
  await app.init({
    resizeTo: host,
    background: "#f4f0e8",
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

  let frame = 0;
  let destroyed = false;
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
      app.destroy({ removeView: true, releaseGlobalResources: true }, { children: true });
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
