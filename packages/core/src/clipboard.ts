import type {
  Attachment,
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
      return Array.isArray(value) ? JSON.stringify(value) : "";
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
    const number = parseNumberText(text);
    if (number === null) return { value: null, error: `"${raw}" is not a number` };
    return { value: number, error: null };
  }
  if (field.type === "checkbox") {
    const normalized = text.toLocaleLowerCase();
    if (normalized.length === 0) return { value: null, error: null };
    if (["true", "1", "yes", "y", "checked", "是", "✓", "✔", "对"].includes(normalized)) {
      return { value: true, error: null };
    }
    if (["false", "0", "no", "n", "unchecked", "否", "✗", "✘", "错"].includes(normalized)) {
      return { value: false, error: null };
    }
    return { value: null, error: `"${raw}" is not a checkbox value` };
  }
  if (field.type === "date") {
    if (text.length === 0) return { value: null, error: null };
    const match = /^(\d{4})[-/年.](\d{1,2})[-/月.](\d{1,2})日?$/.exec(text);
    if (!match) return { value: null, error: `"${raw}" is not a year-first date` };
    return {
      value: `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`,
      error: null,
    };
  }
  if (field.type === "singleSelect") {
    if (text.length === 0) return { value: null, error: null };
    const match = findOption(field.config.options, text);
    if (!match) return { value: null, error: `Unknown option "${raw}"` };
    return { value: match.id, error: null };
  }
  if (field.type === "person") {
    if (text.length === 0) return { value: null, error: null };
    const parsed = parseJson(text);
    const names = Array.isArray(parsed)
      ? parsed
          .map((item) =>
            isinstancePerson(item) ? item : typeof item === "string" ? { id: newBlockId(), name: item } : null,
          )
          .filter((item): item is PersonValue => item !== null)
      : splitList(text).map((name) => ({ id: newBlockId(), name }));
    const people = names
      .map((person) => ({ id: person.id || newBlockId(), name: person.name.trim() }))
      .filter((person) => person.name.length > 0)
      .slice(0, field.config.multiple ? 50 : 1);
    if (people.length === 0) return { value: null, error: null };
    return { value: field.config.multiple ? people : people[0], error: null };
  }
  if (field.type === "link") {
    if (text.length === 0) return { value: null, error: null };
    const parsed = parseJson(text);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      const candidate = parsed as Partial<LinkValue>;
      const url = typeof candidate.url === "string" ? candidate.url.trim() : "";
      if (!/^https?:\/\/\S+$/i.test(url)) return { value: null, error: `"${raw}" is not a URL` };
      return {
        value: { text: typeof candidate.text === "string" && candidate.text.trim() ? candidate.text : url, url },
        error: null,
      };
    }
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
    const parsed = parseJson(text);
    const parts = Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : splitList(text);
    const ids: string[] = [];
    for (const part of parts) {
      const match = findOption(field.config.options, part);
      if (!match) return { value: null, error: `Unknown option "${part}"` };
      if (!ids.includes(match.id)) ids.push(match.id);
    }
    return { value: ids, error: null };
  }
  if (field.type === "attachment") {
    if (text.length === 0) return { value: null, error: null };
    const parsed = parseJson(text);
    if (!Array.isArray(parsed)) {
      return { value: null, error: `"${raw}" is not an attachment list` };
    }
    const attachments = parsed
      .map((item) => (isAttachment(item) ? item : null))
      .filter((item): item is Attachment => item !== null);
    return attachments.length > 0
      ? { value: attachments, error: null }
      : { value: null, error: `"${raw}" is not an attachment list` };
  }
  return { value: null, error: "This field cannot be pasted as text" };
}

function parseNumberText(text: string): number | null {
  let value = text.trim();
  if (value.length === 0) return null;
  let negative = false;
  if (value.startsWith("(") && value.endsWith(")")) {
    negative = true;
    value = value.slice(1, -1);
  }
  value = value.replace(/[,\s]/g, "").replace(/^[¥$€£₩]+/, "").replace(/%$/, "");
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return negative ? -number : number;
}

function splitList(text: string): string[] {
  return text
    .split(/[,，、;；\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseJson(text: string): unknown {
  const value = text.trim();
  if (!value.startsWith("[") && !value.startsWith("{")) return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function isinstancePerson(value: unknown): value is PersonValue {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { name?: unknown }).name === "string" &&
    typeof (value as { id?: unknown }).id === "string"
  );
}

function isAttachment(value: unknown): value is Attachment {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Partial<Attachment>;
  return (
    typeof item.id === "string" &&
    typeof item.name === "string" &&
    typeof item.url === "string" &&
    typeof item.mimeType === "string" &&
    typeof item.size === "number"
  );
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
