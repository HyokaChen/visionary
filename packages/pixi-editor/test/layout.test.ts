import { describe, expect, it } from "vitest";
import {
  FlowLayoutIndex,
  applyMatrix,
  canvasVariantStyle,
  fixedMeasure,
  invert,
  layoutRichText,
  layoutRichTextIncremental,
  localMatrix,
  multiply,
  transformedAabb,
} from "../src/index.js";

describe("rich text layout", () => {
  const style = { ...canvasVariantStyle("body", 16, "sans", "left", 100), letterSpacing: 0 };
  const measure = fixedMeasure(10);

  it("applies tracking between glyphs", () => {
    const tracked = { ...style, letterSpacing: -2 };
    const layout = layoutRichText([{ insert: "abc" }], tracked, 100, measure);
    expect(layout.glyphs.map((glyph) => glyph.x)).toEqual([0, 8, 16]);
    expect(layout.lines[0].width).toBeCloseTo(24);
    const bold = layoutRichText(
      [{ insert: "a", attributes: { bold: true, code: true } }, { insert: "bc" }],
      tracked,
      100,
      measure,
    );
    expect(bold.glyphs[1].x).toBeCloseTo(8.75, 6);
  });

  it("does not orphan closing CJK punctuation at the start of a line", () => {
    const layout = layoutRichText([{ insert: "中中中。" }], style, 30, measure);
    expect(layout.lines.map((line) => line.glyphs.map((glyph) => glyph.text).join(""))).toEqual([
      "中中",
      "中。",
    ]);
  });

  it("keeps surrogate pairs and grapheme clusters intact", () => {
    const layout = layoutRichText([{ insert: "A中🙂e\u0301" }], style, 1000, measure);
    expect(layout.text).toBe("A中🙂e\u0301");
    const boundaries = new Set(layout.glyphs.flatMap((glyph) => [glyph.start, glyph.end]));
    expect(boundaries.has(3)).toBe(false);
    expect(layout.glyphs.map((glyph) => glyph.text)).toContain("🙂");
    expect(layout.glyphs.map((glyph) => glyph.text)).toContain("e\u0301");
  });

  it("keeps italic when bold is applied", () => {
    const layout = layoutRichText(
      [{ insert: "a", attributes: { bold: true, italic: true } }],
      style,
      100,
      measure,
    );
    expect(layout.runs[0].style.italic).toBe(true);
    expect(layout.runs[0].style.fontWeight).toBe(700);
  });

  it("ends a run at its own last glyph, not the first glyph of the next run", () => {
    const layout = layoutRichText(
      [{ insert: "a", attributes: { bold: true } }, { insert: "bc" }],
      style,
      1000,
      measure,
    );
    expect(layout.runs.map((run) => run.text)).toEqual(["a", "bc"]);
    expect(layout.runs[0].end).toBe(1);
    expect(layout.runs[0].width).toBeCloseTo(10);
    expect(layout.runs[1].x).toBeCloseTo(10);
    expect(layout.runs[1].width).toBeCloseTo(20);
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

  it("reuses unchanged layout prefixes for local text edits", () => {
    const delta = [{ insert: "alpha beta gamma delta" }];
    const previous = layoutRichText(delta, style, 60, measure);
    const edited = [{ insert: "alpha betx gamma delta" }];
    const incremental = layoutRichTextIncremental(edited, style, 60, measure, previous);
    const full = layoutRichText(edited, style, 60, measure);
    expect(incremental.lines).toEqual(full.lines);
    expect(incremental.runs).toEqual(full.runs);
    expect(incremental.height).toBe(full.height);
    expect(layoutRichTextIncremental(edited, style, 60, measure, incremental)).toBe(incremental);
  });

  it("falls back to full layout when the style or width changes", () => {
    const delta = [{ insert: "alpha beta gamma" }];
    const previous = layoutRichText(delta, style, 60, measure);
    const widerStyle = { ...style, maxWidth: 120 };
    expect(layoutRichTextIncremental(delta, widerStyle, 60, measure, previous)).not.toBe(previous);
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
    expect(index.entryAt(100_000)).toMatchObject({ id: "block-5000", y: 100_000, height: 80 });
    expect(index.entryAt(100_079)).toMatchObject({ id: "block-5000", y: 100_000 });
    expect(index.entryAt(100_080)).toMatchObject({ id: "block-5001", y: 100_080 });
    const bottom = index.visibleRange(200_041, 200_060);
    expect(bottom.map((entry) => entry.id)).toEqual(["block-9999"]);
    expect(index.entryAt(200_041)?.id).toBe("block-9999");
    expect(visible.find((entry) => entry.id === "block-5000")?.height).toBe(80);
  });
});

describe("flow layout visibleRangeInto", () => {
  const entries = Array.from({ length: 200 }, (_, index) => ({
    id: `b-${index}`,
    height: index % 3 === 0 ? 40 : 20,
  }));

  it("matches visibleRange exactly and reuses the buffer", () => {
    const index = new FlowLayoutIndex(entries);
    const buffer: Parameters<FlowLayoutIndex["visibleRangeInto"]>[2] = [];
    const cases: [number, number][] = [
      [0, 200],
      [500, 560],
      [1_000, 1_080],
      [4_000, 4_100],
      [0, 0],
    ];
    for (const [startY, endY] of cases) {
      const expected = index.visibleRange(startY, endY);
      const actual = index.visibleRangeInto(startY, endY, buffer);
      expect(actual).toBe(buffer);
      expect(actual.map((entry) => entry.id)).toEqual(expected.map((entry) => entry.id));
      expect(actual.map((entry) => entry.y)).toEqual(expected.map((entry) => entry.y));
      expect(actual.map((entry) => entry.height)).toEqual(expected.map((entry) => entry.height));
    }
    // The buffer must shrink back down after a wide query instead of
    // retaining stale entries beyond the current count.
    const total = index.totalHeight;
    const narrowed = index.visibleRangeInto(total - 10, total, buffer);
    expect(narrowed.map((entry) => entry.id)).toEqual(["b-199"]);
    expect(buffer.length).toBe(1);
  });

  it("keeps entry objects stable across calls", () => {
    const index = new FlowLayoutIndex(entries);
    const buffer: Parameters<FlowLayoutIndex["visibleRangeInto"]>[2] = [];
    index.visibleRangeInto(0, 200, buffer);
    const identity = buffer.map((entry) => entry);
    index.visibleRangeInto(1_000, 1_080, buffer);
    for (let slot = 0; slot < buffer.length; slot += 1) {
      expect(buffer[slot]).toBe(identity[slot]);
    }
  });

  it("reflects height updates in the reused buffer", () => {
    const index = new FlowLayoutIndex(entries);
    const buffer: Parameters<FlowLayoutIndex["visibleRangeInto"]>[2] = [];
    index.updateHeight("b-3", 400);
    index.visibleRangeInto(400, 600, buffer);
    const moved = buffer.find((entry) => entry.id === "b-4");
    // b-0(40) + b-1(20) + b-2(20) + b-3(400)
    expect(moved?.y).toBe(480);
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
