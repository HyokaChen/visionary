import { describe, expect, it } from "vitest";
import { resizeBounds, resizeTransform } from "../src/index.js";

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
