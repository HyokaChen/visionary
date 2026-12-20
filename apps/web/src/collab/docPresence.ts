import { Cursor, type LoroDoc, type LoroText } from "loro-crdt";

export interface DocPresencePoint {
  kind: "text";
  cursor: string;
}

export interface DocSelectionPresence {
  anchor: DocPresencePoint;
  focus: DocPresencePoint;
}

export interface DocumentPresence {
  blockId: string | null;
  selection: DocSelectionPresence | null;
}

export interface ResolvedDocPoint {
  containerId: string;
  offset: number;
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** Encode a caret as a Loro CRDT cursor so peer inserts/deletes move it. */
export function encodeDocPoint(text: LoroText, offset: number): DocPresencePoint | null {
  const cursor = text.getCursor(Math.max(0, Math.min(text.length, offset)), -1);
  if (!cursor) return null;
  try {
    return { kind: "text", cursor: encodeBase64(cursor.encode()) };
  } finally {
    cursor.free();
  }
}

/**
 * Loro advances a left-anchored cursor past text inserted exactly at its
 * offset. Keep the local caret before that insertion instead.
 */
export function insertedAtCaret(origin: string, current: string, offset: number): boolean {
  if (current.length <= origin.length) return false;
  let prefix = 0;
  const limit = Math.min(origin.length, current.length);
  while (prefix < limit && origin.charCodeAt(prefix) === current.charCodeAt(prefix)) prefix += 1;
  if (prefix !== offset) return false;
  const inserted = current.length - origin.length;
  return origin.slice(prefix) === current.slice(prefix + inserted);
}

/**
 * A peer Enter keeps the prefix in the old text container and moves the
 * suffix to a new sibling. Relocate a caret that was inside that suffix.
 */
export function relocatedOffset(
  origin: string,
  current: string,
  offset: number,
  nextText: string,
): number | null {
  if (offset <= current.length || current.length === 0 || !origin.startsWith(current)) {
    return null;
  }
  const index = nextText.indexOf(origin.slice(current.length));
  if (index < 0) return null;
  return index + offset - current.length;
}

export function resolveDocPoint(
  doc: LoroDoc,
  point: DocPresencePoint,
): ResolvedDocPoint | null {
  let cursor: Cursor | null = null;
  try {
    cursor = Cursor.decode(decodeBase64(point.cursor));
    const containerId = cursor.containerId();
    const position = doc.getCursorPos(cursor);
    if (!position) return null;
    if (position.update && position.update !== cursor) position.update.free();
    return { containerId, offset: position.offset };
  } catch {
    return null;
  } finally {
    cursor?.free();
  }
}
