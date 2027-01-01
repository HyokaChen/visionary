import { describe, expect, it } from "vitest";
import {
  computeFitViewport,
  insertionTransform,
  panViewport,
  zoomViewportAt,
} from "@/editor/presentation/viewport";

describe("presentation viewport helpers", () => {
  it("fits the editing stage between the rail, inspector and notes dock", () => {
    const view = computeFitViewport({
      width: 1440,
      height: 900,
      railWidth: 172,
      inspectorWidth: 292,
      bottomHeight: 150,
    });
    expect(view.scale).toBeGreaterThan(0);
    expect(view.scale).toBeLessThanOrEqual(1);
    expect(view.x).toBeGreaterThanOrEqual(172);
    expect(view.x + 1280 * view.scale).toBeLessThanOrEqual(1440 - 292 + 0.001);
    expect(view.y + 720 * view.scale).toBeLessThanOrEqual(900 - 150);
  });

  it("fits the complete slide on a compact viewport", () => {
    const view = computeFitViewport({
      width: 390,
      height: 780,
      railWidth: 172,
      inspectorWidth: 292,
      bottomHeight: 150,
      compact: true,
    });
    expect(view.scale).toBeCloseTo(Math.min((390 - 32) / 1280, (780 - 124) / 720), 6);
    expect(view.x).toBeCloseTo((390 - 1280 * view.scale) / 2, 6);
    expect(view.y).toBe(100);
    expect(view.x + 1280 * view.scale).toBeLessThanOrEqual(390);
    expect(view.y + 720 * view.scale).toBeLessThanOrEqual(780);
  });

  it("reserves compact chrome when height dominates the fit", () => {
    const view = computeFitViewport({
      width: 1200,
      height: 400,
      railWidth: 172,
      inspectorWidth: 292,
      compact: true,
    });
    expect(view.scale).toBeCloseTo((400 - 124) / 720, 6);
    expect(view.y).toBe(100);
    expect(view.y + 720 * view.scale).toBeLessThanOrEqual(400);
  });

  it("contain-fits the presentation stage without reserving editor chrome", () => {
    const view = computeFitViewport({
      width: 1600,
      height: 900,
      railWidth: 172,
      inspectorWidth: 292,
      presenting: true,
    });
    expect(view.scale).toBeCloseTo(Math.min((1600 - 48) / 1280, (900 - 48) / 720), 6);
    expect(view.x).toBeCloseTo((1600 - 1280 * view.scale) / 2, 6);
    expect(view.y).toBeCloseTo((900 - 720 * view.scale) / 2, 6);
  });

  it("keeps the slide point under the pointer fixed while zooming", () => {
    const base = { scale: 0.5, x: 100, y: 40 };
    const pointer = { x: 400, y: 260 };
    const slidePoint = {
      x: (pointer.x - base.x) / base.scale,
      y: (pointer.y - base.y) / base.scale,
    };
    const next = zoomViewportAt(base, pointer, 1.8);
    expect(next.scale).toBeCloseTo(0.9, 6);
    expect(next.x + slidePoint.x * next.scale).toBeCloseTo(pointer.x, 6);
    expect(next.y + slidePoint.y * next.scale).toBeCloseTo(pointer.y, 6);
  });

  it("clamps zoom out and in", () => {
    expect(zoomViewportAt({ scale: 1, x: 0, y: 0 }, { x: 0, y: 0 }, 0.0001).scale).toBe(0.05);
    expect(zoomViewportAt({ scale: 1, x: 0, y: 0 }, { x: 0, y: 0 }, 1000).scale).toBe(4);
  });

  it("pans without changing zoom", () => {
    expect(panViewport({ scale: 0.75, x: 10, y: 20 }, -12, 8)).toEqual({
      scale: 0.75,
      x: -2,
      y: 28,
    });
  });

  it("places a default frame at a click and keeps it inside the slide", () => {
    const rect = insertionTransform({ x: 1260, y: 700 }, { x: 1260, y: 700 }, { width: 320, height: 180 }, false);
    expect(rect).toMatchObject({ x: 960, y: 540, width: 320, height: 180, rotation: 0 });
  });

  it("uses dragged bounds once the pointer moves past the threshold", () => {
    const rect = insertionTransform({ x: 900, y: 600 }, { x: 100, y: 200 }, { width: 320, height: 180 }, true);
    expect(rect).toMatchObject({ x: 100, y: 200, width: 800, height: 400 });
  });

  it("never produces a zero-sized dragged frame", () => {
    const rect = insertionTransform({ x: 100, y: 100 }, { x: 100, y: 100 }, { width: 320, height: 180 }, true);
    expect(rect.width).toBe(1);
    expect(rect.height).toBe(1);
  });
});
