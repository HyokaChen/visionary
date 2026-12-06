import { describe, expect, it } from "vitest";
import { galleryWindow } from "../src/editor/databaseGallery.js";

const cardHeight = 272;
const gap = 14;
const viewportHeight = 600;
const stride = cardHeight + gap;

describe("galleryWindow", () => {
  it("bounds the visible range at 1k rows", () => {
    const visible = galleryWindow(1_000, 3, 0, viewportHeight, cardHeight, gap);
    const rowsInWindow = Math.ceil(viewportHeight / stride) + 3;
    expect(visible.firstIndex).toBe(0);
    expect(visible.endIndex).toBeLessThanOrEqual(rowsInWindow * 3);
    expect(visible.endIndex).toBeGreaterThan(0);
    expect(visible.maxScroll).toBeGreaterThan(0);
  });

  it("keeps the 10k-row window bounded and scroll clamped", () => {
    const middle = galleryWindow(10_000, 3, 30_000, viewportHeight, cardHeight, gap);
    const atEnd = galleryWindow(10_000, 3, 10_000_000, viewportHeight, cardHeight, gap);
    const rowsInWindow = Math.ceil(viewportHeight / stride) + 3;
    expect(middle.endIndex - middle.firstIndex).toBeLessThanOrEqual(rowsInWindow * 3);
    expect(atEnd.endIndex).toBe(10_000);
    expect(atEnd.scrollY).toBe(atEnd.maxScroll);
  });

  it("returns an empty window for no rows", () => {
    const visible = galleryWindow(0, 3, 0, viewportHeight, cardHeight, gap);
    expect(visible.firstIndex).toBe(0);
    expect(visible.endIndex).toBe(0);
    expect(visible.contentHeight).toBe(0);
    expect(visible.maxScroll).toBe(0);
  });
});
