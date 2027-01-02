import { describe, expect, it } from "vitest";
import {
  clampCrop,
  containRect,
  coverCrop,
  moveCrop,
  resizeBounds,
  resizeCrop,
  resizeTransform,
  snapRotation,
} from "../src/index.js";

const base = { x: 100, y: 50, width: 80, height: 40, rotation: 0, flipX: false, flipY: false };

describe("resize transform", () => {
  it("resizes from the opposite edge", () => {
    expect(resizeTransform(base, "se", 20, 10)).toMatchObject({
      x: 100,
      y: 50,
      width: 100,
      height: 50,
    });
    expect(resizeTransform(base, "nw", 10, 5)).toMatchObject({
      x: 110,
      y: 55,
      width: 70,
      height: 35,
    });
  });

  it("keeps the drag direction inside a rotated object's local frame", () => {
    const rotated = { ...base, rotation: 90 };
    expect(resizeTransform(rotated, "e", 0, 20)).toMatchObject({
      x: 100,
      y: 50,
      width: 100,
      height: 40,
    });
    expect(resizeTransform(rotated, "w", 0, 20)).toMatchObject({
      x: 100,
      y: 70,
      width: 60,
      height: 40,
    });
  });

  it("supports center resizing and aspect preservation", () => {
    expect(resizeTransform(base, "e", 10, 0, { fromCenter: true })).toMatchObject({
      x: 90,
      width: 100,
    });
    expect(resizeTransform(base, "se", 40, 0, { preserveAspect: true })).toMatchObject({
      width: 120,
      height: 60,
    });
  });

  it("never collapses a transform below the minimum size", () => {
    const result = resizeTransform(base, "se", -500, -500, { minSize: 8 });
    expect(result.width).toBe(8);
    expect(result.height).toBe(8);
  });
});

describe("image crop", () => {
  it("starts from the visible cover rect", () => {
    const wide = coverCrop(200, 100, 100, 100);
    expect(wide).toMatchObject({ x: 0.25, y: 0, width: 0.5, height: 1 });
    const tall = coverCrop(100, 200, 100, 100);
    expect(tall).toMatchObject({ x: 0, y: 0.25, width: 1, height: 0.5 });
  });

  it("centers a contained source and reports its frame rect", () => {
    expect(containRect(200, 100, 100, 100)).toMatchObject({
      x: 0,
      y: 25,
      width: 100,
      height: 50,
    });
  });

  it("resizes from a corner while keeping the frame aspect", () => {
    const crop = { x: 0.2, y: 0.2, width: 0.6, height: 0.3 };
    const resized = resizeCrop(crop, "se", { x: 0.9, y: 0.9 }, 2);
    expect(resized.x).toBeCloseTo(0.2, 6);
    expect(resized.y).toBeCloseTo(0.2, 6);
    expect(resized.width / resized.height).toBeCloseTo(2, 6);
    expect(resized.x + resized.width).toBeLessThanOrEqual(1 + 1e-6);
    expect(resized.y + resized.height).toBeLessThanOrEqual(1 + 1e-6);
  });

  it("keeps a crop inside the source and clamps movement", () => {
    const moved = moveCrop({ x: 0.1, y: 0.1, width: 0.4, height: 0.4 }, -0.5, 0.8);
    expect(moved).toMatchObject({ x: 0, y: 0.6, width: 0.4, height: 0.4 });
    expect(clampCrop({ x: 0.8, y: 0.9, width: 0.5, height: 0.5 })).toMatchObject({
      x: 0.5,
      y: 0.5,
    });
  });
});

describe("rotation snapping", () => {
  it("snaps to 15 degree steps near a guide", () => {
    expect(snapRotation(43)).toBe(45);
    expect(snapRotation(359)).toBe(0);
    expect(snapRotation(37)).toBe(37);
  });

  it("hard snaps while shift is held", () => {
    expect(snapRotation(37, 15, 4, true)).toBe(30);
    expect(snapRotation(53, 15, 4, true)).toBe(60);
  });
});

describe("resize bounds", () => {
  const bounds = { minX: 10, minY: 20, maxX: 110, maxY: 70 };

  it("resizes a multi-selection box from its opposite corner", () => {
    expect(resizeBounds(bounds, "se", 20, 10)).toEqual({
      minX: 10,
      minY: 20,
      maxX: 130,
      maxY: 80,
    });
    expect(resizeBounds(bounds, "nw", 10, 5)).toEqual({
      minX: 20,
      minY: 25,
      maxX: 110,
      maxY: 70,
    });
  });

  it("preserves aspect ratio and can resize around the center", () => {
    expect(resizeBounds(bounds, "se", 20, 0, { preserveAspect: true })).toEqual({
      minX: 10,
      minY: 20,
      maxX: 130,
      maxY: 80,
    });
    expect(resizeBounds(bounds, "e", 10, 0, { fromCenter: true })).toEqual({
      minX: 0,
      minY: 20,
      maxX: 120,
      maxY: 70,
    });
  });
});
