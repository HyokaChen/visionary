import { describe, expect, it } from "vitest";
import type { Field } from "../src/index.js";
import {
  cellToTsv,
  decodeTsv,
  encodeTsv,
  parseTsvCell,
  tsvClipboard,
} from "../src/index.js";

const fields: Record<string, Field> = {
  text: { id: "text", name: "Text", type: "text", config: {} },
  number: { id: "number", name: "Number", type: "number", config: { precision: 0 } },
  checkbox: { id: "checkbox", name: "Done", type: "checkbox", config: {} },
  date: { id: "date", name: "Date", type: "date", config: {} },
  single: {
    id: "single",
    name: "Status",
    type: "singleSelect",
    config: {
      options: [
        { id: "todo", label: "Todo", color: "#9CA3AF" },
        { id: "done", label: "Done", color: "#10B981" },
      ],
    },
  },
  multi: {
    id: "multi",
    name: "Tags",
    type: "multiSelect",
    config: {
      options: [
        { id: "bug", label: "Bug", color: "#F87171" },
        { id: "docs", label: "Docs", color: "#60A5FA" },
      ],
    },
  },
};

describe("TSV clipboard", () => {
  it("round-trips rows and collapses embedded tabs/newlines", () => {
    const text = encodeTsv([
      ["A", "B"],
      ["line\nbreak", "tab\there"],
      ["", "last"],
    ]);
    expect(text).toBe("A\tB\nline break\ttab here\n\tlast");
    expect(decodeTsv(text)).toEqual([
      ["A", "B"],
      ["line break", "tab here"],
      ["", "last"],
    ]);
  });

  it("keeps a trailing empty cell but drops the final line break", () => {
    expect(decodeTsv("a\tb\nc\t")).toEqual([["a", "b"], ["c", ""]]);
    expect(decodeTsv("a\n")).toEqual([["a"]]);
    expect(decodeTsv("")).toEqual([]);
  });

  it("serializes typed values as labels and scalars", () => {
    expect(cellToTsv(fields.text, "hello")).toBe("hello");
    expect(cellToTsv(fields.number, 42)).toBe("42");
    expect(cellToTsv(fields.checkbox, true)).toBe("true");
    expect(cellToTsv(fields.single, "done")).toBe("Done");
    expect(cellToTsv(fields.multi, ["bug", "docs"])).toBe("Bug, Docs");
    expect(cellToTsv(fields.text, null)).toBe("");
  });

  it("parses valid typed cells and reports invalid values", () => {
    expect(parseTsvCell(fields.text, "").value).toBeNull();
    expect(parseTsvCell(fields.number, "12.5")).toEqual({ value: 12.5, error: null });
    expect(parseTsvCell(fields.number, "nope").error).toContain("not a number");
    expect(parseTsvCell(fields.checkbox, "yes")).toEqual({ value: true, error: null });
    expect(parseTsvCell(fields.checkbox, "maybe").error).toContain("not a checkbox");
    expect(parseTsvCell(fields.date, "2026-11-26")).toEqual({ value: "2026-11-26", error: null });
    expect(parseTsvCell(fields.date, "2026/1/5")).toEqual({ value: "2026-01-05", error: null });
    expect(parseTsvCell(fields.date, "2026年12月20日")).toEqual({ value: "2026-12-20", error: null });
    expect(parseTsvCell(fields.date, "11/26/2026").error).toContain("year-first date");
    expect(parseTsvCell(fields.single, "done")).toEqual({ value: "done", error: null });
    expect(parseTsvCell(fields.single, "Done").value).toBe("done");
    expect(parseTsvCell(fields.single, "Blocked").error).toContain("Unknown option");
    expect(parseTsvCell(fields.multi, "Bug, Docs, Bug")).toEqual({ value: ["bug", "docs"], error: null });
    expect(parseTsvCell(fields.multi, "Bug、Docs")).toEqual({ value: ["bug", "docs"], error: null });
    expect(parseTsvCell(fields.multi, "Bug, Missing").error).toContain("Missing");
  });

  it("accepts formatted numbers, Chinese checkbox text and typed records", () => {
    expect(parseTsvCell(fields.number, "1,280.5").value).toBe(1280.5);
    expect(parseTsvCell(fields.number, "¥1,280.50").value).toBe(1280.5);
    expect(parseTsvCell(fields.number, "(1,280.50)").value).toBe(-1280.5);
    expect(parseTsvCell(fields.number, "50%").value).toBe(50);
    expect(parseTsvCell(fields.checkbox, "是")).toEqual({ value: true, error: null });
    expect(parseTsvCell(fields.checkbox, "否")).toEqual({ value: false, error: null });

    const person: Field = { id: "person", name: "Owner", type: "person", config: { multiple: true } };
    expect(parseTsvCell(person, "张三、李四").value).toEqual([
      { id: expect.any(String), name: "张三" },
      { id: expect.any(String), name: "李四" },
    ]);

    const attachment: Field = { id: "file", name: "File", type: "attachment", config: {} };
    const files = [{ id: "a1", name: "a.png", url: "https://example.com/a.png", mimeType: "image/png", size: 12 }];
    expect(cellToTsv(attachment, files)).toBe(JSON.stringify(files));
    expect(parseTsvCell(attachment, JSON.stringify(files))).toEqual({ value: files, error: null });
  });

  it("creates a versioned TSV clipboard payload", () => {
    expect(tsvClipboard([["a", "b"]])).toEqual({
      schemaVersion: 1,
      payload: { type: "tsv", rows: [["a", "b"]] },
    });
  });
});
