import { describe, expect, it } from "vitest";
import { scaleFont } from "../src/editor/glyphAtlas.js";

describe("glyph atlas font scaling", () => {
  it("scales only the pixel size in a CSS font shorthand", () => {
    expect(scaleFont('300 48px "Newsreader", Georgia, serif', 2)).toBe(
      '300 96px "Newsreader", Georgia, serif',
    );
    expect(scaleFont("italic 500 16.5px Inter, sans-serif", 2)).toBe(
      "italic 500 33px Inter, sans-serif",
    );
    expect(scaleFont("400 16px Inter", 1)).toBe("400 16px Inter");
  });
});
