import { describe, expect, it } from "vitest";
import type { TextMarks } from "../src/schema.js";
import { applyTextDeltaDiff } from "../src/loro.js";

describe("applyTextDeltaDiff", () => {
  it("inserts text while preserving surrounding marks", () => {
    const bold: TextMarks = { bold: true };
    const delta = [
      { insert: "abc", attributes: bold },
      { insert: "def" },
    ];
    const applied = applyTextDeltaDiff(delta, [
      { retain: 2 },
      { insert: "x" },
      { retain: 4 },
    ]);
    expect(applied).toEqual([
      { insert: "ab", attributes: bold },
      { insert: "x" },
      { insert: "c", attributes: bold },
      { insert: "def" },
    ]);
  });

  it("deletes text inside a marked segment without dropping the remaining mark", () => {
    const bold: TextMarks = { bold: true };
    const applied = applyTextDeltaDiff([{ insert: "abcd", attributes: bold }], [
      { retain: 1 },
      { delete: 2 },
      { retain: 1 },
    ]);
    expect(applied).toEqual([{ insert: "ad", attributes: bold }]);
  });

  it("rejects diffs that carry attributes so callers use the exact snapshot", () => {
    expect(
      applyTextDeltaDiff([{ insert: "abc" }], [{ retain: 1, insert: "x", attributes: { bold: true } }]),
    ).toBeNull();
  });
});
