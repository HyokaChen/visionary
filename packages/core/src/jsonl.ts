import type {
  DocumentKind,
  DocumentSnapshot,
  Manifest,
  RootBlock,
} from "./schema.js";
import { LoroDoc } from "loro-crdt";
import { materializeSnapshot } from "./loro.js";
import {
  checkManifest,
  checkRootBlocks,
  checkSnapshot,
  SchemaValidationError,
} from "./validate.js";

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortCanonical(value));
}

export function sortCanonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortCanonical);
  if (value === null || typeof value !== "object") return value;
  const source = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(source).sort()) {
    const item = source[key];
    if (item === undefined) continue;
    result[key] = sortCanonical(item);
  }
  return result;
}

export function encodeManifest(manifest: Manifest): string {
  checkManifest(manifest);
  return canonicalJson(manifest);
}

export function decodeManifest(text: string): Manifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SchemaValidationError("Manifest is not valid JSON");
  }
  return checkManifest(parsed);
}

export function encodeBlockJsonl(blocks: RootBlock[]): string {
  if (blocks.length === 0) return "";
  return `${blocks.map((block) => canonicalJson(block)).join("\n")}\n`;
}

export function decodeBlockJsonl(text: string): RootBlock[] {
  if (text.length === 0) return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  const values: unknown[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim().length === 0) {
      throw new SchemaValidationError(`JSONL line ${index + 1} is blank`);
    }
    try {
      values.push(JSON.parse(lines[index]));
    } catch {
      throw new SchemaValidationError(`JSONL line ${index + 1} is not valid JSON`);
    }
  }
  const blocks = checkRootBlocks(values, "jsonl");
  assertUniqueBlockIds(blocks);
  return blocks;
}

export function encodeDocument(
  doc: LoroDoc,
  kind: DocumentKind,
  documentId: string,
): string {
  const snapshot = materializeSnapshot(doc, documentId, kind);
  checkSnapshot(snapshot);
  return encodeBlockJsonl(snapshot.blocks);
}

export function decodeDocument(manifest: Manifest, text: string): DocumentSnapshot {
  checkManifest(manifest);
  const blocks = decodeBlockJsonl(text);
  const snapshot: DocumentSnapshot = { manifest, blocks };
  checkSnapshot(snapshot);
  assertKindBoundary(manifest.kind, blocks);
  return snapshot;
}

export function encodeSnapshot(snapshot: DocumentSnapshot): string {
  checkSnapshot(snapshot);
  return `${encodeManifest(snapshot.manifest)}\n${encodeBlockJsonl(snapshot.blocks)}`;
}

export function decodeSnapshot(text: string): DocumentSnapshot {
  const newline = text.indexOf("\n");
  if (newline < 0) throw new SchemaValidationError("Snapshot requires a manifest line");
  const manifest = decodeManifest(text.slice(0, newline));
  return decodeDocument(manifest, text.slice(newline + 1));
}

function assertKindBoundary(kind: DocumentKind, blocks: RootBlock[]) {
  if (kind === "document" && blocks.length === 0) {
    throw new SchemaValidationError("Document requires at least one root block");
  }
  if (kind === "presentation" && blocks.length === 0) {
    throw new SchemaValidationError("Presentation requires at least one page");
  }
  if (kind === "database") {
    if (blocks.length === 0) throw new SchemaValidationError("Database requires at least one block");
    if (blocks.some((block) => block.type !== "database")) {
      throw new SchemaValidationError("Database snapshot roots must be database blocks");
    }
    if (!blocks.some((block) => block.type === "database" && block.props.id === "main")) {
      throw new SchemaValidationError("Database snapshot must contain the main database block");
    }
    if (blocks.some((block) => block.type === "database" && block.children.length !== 0)) {
      throw new SchemaValidationError("Database snapshot root children must be empty");
    }
  }
}

interface BlockLike {
  id: string;
  type: string;
  children?: BlockLike[];
}

export function assertUniqueBlockIds(blocks: RootBlock[]): void {
  const ids = new Set<string>();
  const visit = (block: BlockLike, pagesAllowed: boolean) => {
    if (block.type === "page" && !pagesAllowed) {
      throw new SchemaValidationError("A page must be a root block");
    }
    if (ids.has(block.id)) throw new SchemaValidationError(`Duplicate block id ${block.id}`);
    ids.add(block.id);
    for (const child of block.children ?? []) visit(child, false);
  };
  for (const block of blocks) {
    visit(block as unknown as BlockLike, block.type === "page");
  }
}
