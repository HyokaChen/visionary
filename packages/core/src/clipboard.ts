import type {
  CanvasBlock,
  CellValue,
  DeltaOp,
  Field,
  LinkValue,
  PersonValue,
  RootBlock,
} from "./schema.js";
import { newBlockId } from "./ids.js";

export type ClipboardPayload =
  | { type: "blocks"; blocks: RootBlock[] }
  | { type: "delta"; runs: { text: DeltaOp[] }[] }
  | { type: "tsv"; rows: string[][] }
  | { type: "canvas"; blocks: CanvasBlock[] };

export interface ClipboardData {
  schemaVersion: 1;
  payload: ClipboardPayload;
}

export interface ParsedTsvCell {
  value: CellValue;
  error: string | null;
}

export function createClipboard(payload: ClipboardPayload): ClipboardData {
  return { schemaVersion: 1, payload };
}

export function tsvClipboard(rows: string[][]): ClipboardData {
  return createClipboard({ type: "tsv", rows: rows.map((row) => [...row]) });
}

export function encodeTsv(rows: string[][]): string {
  return rows
    .map((row) =>
      row.map((cell) => cell.replace(/\t/g, " ").replace(/\r?\n/g, " ")).join("\t"),
    )
    .join("\n");
}

export function decodeTsv(text: string): string[][] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (normalized.length === 0) return [];
  const lines = normalized.split("\n");
  while (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines.map((line) => line.split("\t"));
}

export function cellToTsv(field: Field, value: CellValue): string {
  if (value === null || value === undefined) return "";
  switch (field.type) {
    case "text":
    case "url":
    case "number":
    case "date":
      return String(value);
    case "checkbox":
      return value === true ? "true" : "false";
    case "singleSelect":
      return field.config.options.find((option) => option.id === value)?.label ?? "";
    case "multiSelect":
      return Array.isArray(value)
        ? (value as string[])
            .map((id) => field.config.options.find((option) => option.id === id)?.label ?? id)
            .join(", ")
        : "";
    case "attachment":
      return Array.isArray(value)
        ? (value as { name?: string }[]).map((item) => item.name ?? "").filter(Boolean).join(", ")
        : "";
    case "person":
      if (Array.isArray(value)) return (value as PersonValue[]).map((item) => item.name).join(", ");
      return (value as PersonValue).name;
    case "link": {
      const link = value as LinkValue;
      return link.text && link.text !== link.url ? `${link.text} <${link.url}>` : link.url;
    }
    case "formula":
      return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : "";
  }
}

export function parseTsvCell(field: Field, raw: string): ParsedTsvCell {
  const text = raw.trim();
  if (field.type === "text" || field.type === "url") {
    return { value: raw.length === 0 ? null : raw, error: null };
  }
  if (field.type === "number") {
    if (text.length === 0) return { value: null, error: null };
    const number = Number(text);
    if (!Number.isFinite(number)) return { value: null, error: `"${raw}" is not a number` };
    return { value: number, error: null };
  }
  if (field.type === "checkbox") {
    const normalized = text.toLocaleLowerCase();
    if (normalized.length === 0) return { value: null, error: null };
    if (["true", "1", "yes", "y", "checked"].includes(normalized)) {
      return { value: true, error: null };
    }
    if (["false", "0", "no", "n", "unchecked"].includes(normalized)) {
      return { value: false, error: null };
    }
    return { value: null, error: `"${raw}" is not a checkbox value` };
  }
  if (field.type === "date") {
    if (text.length === 0) return { value: null, error: null };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return { value: null, error: `"${raw}" is not YYYY-MM-DD` };
    return { value: text, error: null };
  }
  if (field.type === "singleSelect") {
    if (text.length === 0) return { value: null, error: null };
    const match = findOption(field.config.options, text);
    if (!match) return { value: null, error: `Unknown option "${raw}"` };
    return { value: match.id, error: null };
  }
  if (field.type === "person") {
    if (text.length === 0) return { value: null, error: null };
    const people: PersonValue[] = text
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean)
      .slice(0, field.config.multiple ? 50 : 1)
      .map((name) => ({ id: newBlockId(), name }));
    if (people.length === 0) return { value: null, error: null };
    return { value: field.config.multiple ? people : people[0], error: null };
  }
  if (field.type === "link") {
    if (text.length === 0) return { value: null, error: null };
    const match = /^(.*?)\s*<(https?:\/\/\S+)>$/i.exec(text);
    const url = (match?.[2] ?? text).trim();
    if (!/^https?:\/\/\S+$/i.test(url)) return { value: null, error: `"${raw}" is not a URL` };
    return { value: { text: match?.[1]?.trim() || url, url }, error: null };
  }
  if (field.type === "formula") {
    return { value: null, error: "Formula fields are calculated and cannot be pasted" };
  }
  if (field.type === "multiSelect") {
    if (text.length === 0) return { value: [], error: null };
    const ids: string[] = [];
    for (const part of text.split(",").map((item) => item.trim()).filter(Boolean)) {
      const match = findOption(field.config.options, part);
      if (!match) return { value: null, error: `Unknown option "${part}"` };
      if (!ids.includes(match.id)) ids.push(match.id);
    }
    return { value: ids, error: null };
  }
  return { value: null, error: "Attachments cannot be pasted as text" };
}

function findOption(
  options: { id: string; label: string }[],
  text: string,
): { id: string; label: string } | undefined {
  const normalized = text.normalize("NFKC").toLocaleLowerCase();
  return (
    options.find((option) => option.id === text) ??
    options.find((option) => option.label.normalize("NFKC").toLocaleLowerCase() === normalized)
  );
}
