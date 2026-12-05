import { describe, expect, it } from "vitest";
import type { DeltaOp } from "@visionary/core";
import { textDeltaKey } from "../src/editor/presentation/textDeltaKey.js";

describe("textDeltaKey", () => {
  it("is stable for the same delta", () => {
    const delta: DeltaOp[] = [
      { insert: "hello" },
      { insert: " world", attributes: { bold: true } },
    ];
    expect(textDeltaKey(delta)).toBe(textDeltaKey(structuredClone(delta)));
  });

  it("changes when inserted text changes", () => {
    expect(textDeltaKey([{ insert: "hello" }])).not.toBe(
      textDeltaKey([{ insert: "hello!" }]),
    );
  });

  it("changes when any mark changes", () => {
    const plain = textDeltaKey([{ insert: "x" }]);
    const marked = textDeltaKey([{ insert: "x", attributes: { bold: true } }]);
    expect(marked).not.toBe(plain);
    expect(textDeltaKey([{ insert: "x", attributes: { italic: true } }])).not.toBe(marked);
    expect(
      textDeltaKey([{ insert: "x", attributes: { code: true, strike: true } }]),
    ).not.toBe(textDeltaKey([{ insert: "x", attributes: { code: true } }]));
  });

  it("changes when mark values change", () => {
    const a = textDeltaKey([{ insert: "x", attributes: { link: "https://a" } }]);
    const b = textDeltaKey([{ insert: "x", attributes: { link: "https://b" } }]);
    const c = textDeltaKey([{ insert: "x", attributes: { color: "#111111" } }]);
    const d = textDeltaKey([{ insert: "x", attributes: { color: "#222222" } }]);
    expect(new Set([a, b, c, d]).size).toBe(4);
  });

  it("keeps op boundaries unambiguous", () => {
    // Without the length prefix, moving a separator into the text could make two
    // different deltas produce the same key and freeze the rendered text.
    const split = textDeltaKey([{ insert: "a" }, { insert: "b" }]);
    const merged = textDeltaKey([{ insert: "ab" }]);
    const smuggled = textDeltaKey([{ insert: "a\u00001:b\u0000" }]);
    expect(split).not.toBe(merged);
    expect(smuggled).not.toBe(merged);
    expect(smuggled).not.toBe(split);
  });

  it("treats an empty delta as the empty key", () => {
    expect(textDeltaKey([])).toBe("");
  });
});
