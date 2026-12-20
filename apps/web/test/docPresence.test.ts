import { describe, expect, it } from "vitest";
import { LoroDoc } from "loro-crdt";
import {
  encodeDocPoint,
  insertedAtCaret,
  relocatedOffset,
  resolveDocPoint,
} from "../src/collab/docPresence.js";

describe("document presence points", () => {
  it("moves a text cursor with concurrent inserts and deletes", () => {
    const doc = new LoroDoc();
    const text = doc.getText("text");
    text.insert(0, "hello");
    const point = encodeDocPoint(text, 2);
    expect(point).not.toBeNull();
    if (!point) return;

    text.insert(0, "AB");
    expect(resolveDocPoint(doc, point)).toEqual({ containerId: text.id, offset: 4 });

    text.delete(0, 3);
    expect(resolveDocPoint(doc, point)).toEqual({ containerId: text.id, offset: 1 });
  });

  it("keeps caret affinity when text is inserted at its position", () => {
    const doc = new LoroDoc();
    const text = doc.getText("text");
    text.insert(0, "abc");
    const point = encodeDocPoint(text, 1);
    expect(point).not.toBeNull();
    if (!point) return;

    text.insert(1, "X");
    expect(resolveDocPoint(doc, point)?.offset).toBe(2);
    expect(insertedAtCaret("abc", "aXbc", 1)).toBe(true);
    expect(insertedAtCaret("abc", "abXc", 1)).toBe(false);
  });

  it("encodes codepoint-boundary offsets for astral text", () => {
    const doc = new LoroDoc();
    const text = doc.getText("text");
    text.insert(0, "😀a");
    const point = encodeDocPoint(text, 2);
    expect(point).not.toBeNull();
    if (!point) return;
    text.insert(2, "X");
    expect(resolveDocPoint(doc, point)?.offset).toBe(3);
    expect(insertedAtCaret("😀a", "😀Xa", 2)).toBe(true);
  });

  it("relocates a caret into the suffix block created by a peer Enter", () => {
    expect(relocatedOffset("hello world", "hello", 8, " world")).toBe(3);
    expect(relocatedOffset("hello", "", 5, "hello")).toBe(5);
    expect(relocatedOffset("hello world", "hello", 3, " world")).toBeNull();
    expect(relocatedOffset("hello world", "hello", 8, "other")).toBeNull();
    // A plain deletion must not look like a split just because a later block
    // happens to contain the same words.
    expect(relocatedOffset("hello world", "hello", 8, "the world is big")).toBeNull();
  });

});
