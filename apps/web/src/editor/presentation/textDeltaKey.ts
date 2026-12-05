import type { CanvasTextBlock } from "@visionary/core";

/**
 * Compact, collision-free identity of a canvas text delta.
 *
 * `JSON.stringify` emitted quotes, escapes and every attribute key name for the
 * whole op array whenever a block was measured, which ran per block per frame.
 * This writes each insert length-prefixed, five mark bits and the two optional
 * string marks instead.
 *
 * The key is deliberately exact rather than hashed: a hash collision would
 * compare equal after an edit and leave stale text on the canvas until the next
 * unrelated change.
 */
export function textDeltaKey(delta: CanvasTextBlock["text"]): string {
  let key = "";
  for (const op of delta) {
    const marks = op.attributes;
    key += `${op.insert.length}:${op.insert}`;
    if (marks) {
      key += `|${marks.bold ? 1 : 0}${marks.italic ? 1 : 0}${marks.underline ? 1 : 0}${marks.strike ? 1 : 0}${marks.code ? 1 : 0}`;
      if (marks.fontSize !== undefined) key += `|fs${marks.fontSize}`;
      if (marks.link !== undefined) key += `|${marks.link}`;
      if (marks.color !== undefined) key += `|${marks.color}`;
    }
    key += "\u0000";
  }
  return key;
}
