import { describe, expect, it } from "vitest";
import {
  FlowLayoutIndex,
  applyMatrix,
  canvasVariantStyle,
  fixedMeasure,
  invert,
  layoutRichText,
  localMatrix,
  multiply,
  transformedAabb,
} from "../src/index.js";

describe("rich text layout", () => {
  const style = canvasVariantStyle("body", 16, "sans", "left", 100);
  const measure = fixedMeasure(10);

  it("keeps surrogate pairs and grapheme clusters intact", () => {
    const layout = layoutRichText([{ insert: "A中🙂e\u0301" }], style, 1000, measure);
    expect(layout.text).toBe("A中🙂e\u0301");
    const boundaries = new Set(layout.glyphs.flatMap((glyph) => [glyph.start, glyph.end]));
    expect(boundaries.has(3)).toBe(false);
    expect(layout.glyphs.map((glyph) => glyph.text)).toContain("🙂");
    expect(layout.glyphs.map((glyph) => glyph.text)).toContain("e\u0301");
  });

  it("wraps words, hard-breaks long words, and preserves explicit newlines", () => {
    const layout = layoutRichText([{ insert: "alpha beta🙂\nsecond" }], style, 60, measure);
    expect(layout.lines.length).toBeGreaterThanOrEqual(3);
    expect(layout.lines[0].start).toBe(0);
    expect(layout.lines.some((line) => line.start > 0 && line.end > line.start)).toBe(true);
    const empty = layoutRichText([], style, 100, measure);
    expect(empty.lines).toHaveLength(1);
    expect(empty.lines[0].glyphs).toHaveLength(0);
    expect(empty.height).toBeCloseTo(16 * 1.4);
  });

  it("returns caret rectangles and hit-test offsets at grapheme boundaries", () => {
    const layout = layoutRichText([{ insert: "Hello world" }], style, 500, measure);
    const caret = layout.caretRect(5);
    expect(caret.x).toBeCloseTo(50);
    expect(layout.hitTest({ x: caret.x + 1, y: caret.y + 2 })).toBe(5);
    expect(layout.selectionRects(0, 5)).toHaveLength(1);
    expect(layout.selectionRects(0, 0)).toHaveLength(0);
    const long = layoutRichText([{ insert: "Hello world again" }], style, 70, measure);
    for (const line of long.lines) {
      expect(line.start % 2 === 0 || long.text[line.start] !== "\u0301").toBe(true);
    }
  });

  it("aligns lines within the layout width", () => {
    const right = layoutRichText([{ insert: "abc" }], { ...style, align: "right" }, 100, measure);
    expect(right.glyphs[0].x).toBeCloseTo(70);
    const centered = layoutRichText([{ insert: "abc" }], { ...style, align: "center" }, 100, measure);
    expect(centered.glyphs[0].x).toBeCloseTo(35);
  });
});

describe("flow layout AVL", () => {
  it("updates heights and resolves prefix positions in logarithmic time", () => {
    const entries = Array.from({ length: 10_000 }, (_, index) => ({
      id: `block-${index}`,
      height: 20,
    }));
    const index = new FlowLayoutIndex(entries);
    expect(index.totalHeight).toBe(200_000);
    expect(index.getY("block-5000")).toBe(100_000);
    index.updateHeight("block-5000", 80);
    expect(index.totalHeight).toBe(200_060);
    expect(index.getY("block-5001")).toBe(100_080);
    const visible = index.visibleRange(100_000, 100_100);
    expect(visible.some((entry) => entry.id === "block-5000")).toBe(true);
    expect(visible.find((entry) => entry.id === "block-5000")?.height).toBe(80);
    index.remove("block-5000");
    expect(index.totalHeight).toBe(199_980);
    index.insert(0, { id: "new", height: 10 });
    expect(index.getY("new")).toBe(0);
    expect(index.getY("block-0")).toBe(10);
  });
});

describe("canvas geometry", () => {
  it("inverts local transforms and computes rotated bounds", () => {
    const transform = {
      x: 100,
      y: 50,
      width: 200,
      height: 100,
      rotation: 45,
      flipX: false,
      flipY: false,
    };
    const matrix = localMatrix(transform);
    const center = applyMatrix(matrix, { x: 100, y: 50 });
    expect(center.x).toBeCloseTo(200);
    expect(center.y).toBeCloseTo(100);
    const inverse = invert(matrix);
    const local = applyMatrix(inverse, center);
    expect(local.x).toBeCloseTo(100);
    expect(local.y).toBeCloseTo(50);
    const bounds = transformedAabb(matrix, 200, 100);
    expect(bounds.maxX - bounds.minX).toBeCloseTo(Math.SQRT2 * 150, 4);
    const parent = localMatrix({ ...transform, x: 0, y: 0 });
    const composed = multiply(parent, invert(parent));
    const point = applyMatrix(composed, { x: 33, y: 44 });
    expect(point.x).toBeCloseTo(33);
    expect(point.y).toBeCloseTo(44);
  });
});
