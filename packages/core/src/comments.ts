import { Cursor, isContainer, type LoroDoc, type LoroMap, type LoroText } from "loro-crdt";
import { newBlockId } from "./ids.js";

export interface CommentInput {
  blockId: string | null;
  start: number;
  end: number;
  quote: string;
  body: string;
  authorId: string;
  authorName: string;
}

export interface CommentRecord {
  id: string;
  blockId: string | null;
  anchorStart: Uint8Array;
  anchorEnd: Uint8Array;
  quote: string;
  body: string;
  authorId: string;
  authorName: string;
  createdAt: number;
  resolved: boolean;
  deleted: boolean;
}

export interface CommentRange {
  start: number;
  end: number;
}

function textForBlock(doc: LoroDoc, blockId: string | null): LoroText | undefined {
  if (blockId === null) return doc.getText("title");
  for (const node of doc.getTree("blocks").nodes()) {
    if (String(node.data.get("id")) !== blockId) continue;
    const text = node.data.get("text");
    return isContainer(text) && text.kind() === "Text" ? (text as LoroText) : undefined;
  }
  return undefined;
}

export function createComment(doc: LoroDoc, input: CommentInput): string {
  const text = textForBlock(doc, input.blockId);
  if (!text) throw new Error("Comment anchor block has no text");
  const start = Math.max(0, Math.min(text.length, input.start));
  const end = Math.max(start, Math.min(text.length, input.end));
  const startCursor = text.getCursor(start, 0);
  const endCursor = text.getCursor(end, 1);
  if (!startCursor || !endCursor) throw new Error("Could not encode comment anchor");
  const id = newBlockId();
  const comment = doc.getMap("comments").ensureMergeableMap(id);
  comment.set("blockId", input.blockId ?? "");
  comment.set("anchorStart", startCursor.encode());
  comment.set("anchorEnd", endCursor.encode());
  comment.set("quote", input.quote);
  comment.set("authorId", input.authorId);
  comment.set("authorName", input.authorName);
  comment.set("createdAt", Date.now());
  comment.set("resolved", false);
  comment.set("deleted", false);
  comment.ensureMergeableText("body").insert(0, input.body);
  doc.commit({ origin: "comment:create" });
  return id;
}

export function readComments(doc: LoroDoc): CommentRecord[] {
  const comments = doc.getMap("comments");
  const result: CommentRecord[] = [];
  for (const key of comments.keys()) {
    const value = comments.get(key);
    if (!isContainer(value) || value.kind() !== "Map") continue;
    const map = value as LoroMap;
    const body = map.get("body");
    const anchorStart = map.get("anchorStart");
    const anchorEnd = map.get("anchorEnd");
    if (!(anchorStart instanceof Uint8Array) || !(anchorEnd instanceof Uint8Array)) continue;
    result.push({
      id: String(map.get("id") ?? key),
      blockId: String(map.get("blockId") ?? "") || null,
      anchorStart,
      anchorEnd,
      quote: String(map.get("quote") ?? ""),
      body:
        isContainer(body) && body.kind() === "Text"
          ? (body as LoroText).toString()
          : String(body ?? ""),
      authorId: String(map.get("authorId") ?? ""),
      authorName: String(map.get("authorName") ?? "Anonymous"),
      createdAt: Number(map.get("createdAt") ?? 0),
      resolved: map.get("resolved") === true,
      deleted: map.get("deleted") === true,
    });
  }
  return result.sort((left, right) => left.createdAt - right.createdAt);
}

export function resolveCommentRange(doc: LoroDoc, comment: CommentRecord): CommentRange | null {
  try {
    const start = doc.getCursorPos(Cursor.decode(comment.anchorStart));
    const end = doc.getCursorPos(Cursor.decode(comment.anchorEnd));
    if (!start || !end) return null;
    return { start: start.offset, end: end.offset };
  } catch {
    return null;
  }
}

export function updateCommentBody(doc: LoroDoc, commentId: string, body: string): void {
  const value = doc.getMap("comments").get(commentId);
  if (!isContainer(value) || value.kind() !== "Map") return;
  const text = (value as LoroMap).ensureMergeableText("body");
  if (text.length > 0) text.delete(0, text.length);
  if (body.length > 0) text.insert(0, body);
  doc.commit({ origin: "comment:update" });
}

export function setCommentResolved(doc: LoroDoc, commentId: string, resolved: boolean): void {
  const value = doc.getMap("comments").get(commentId);
  if (!isContainer(value) || value.kind() !== "Map") return;
  (value as LoroMap).set("resolved", resolved);
  doc.commit({ origin: "comment:resolve" });
}

export function deleteComment(doc: LoroDoc, commentId: string): void {
  const value = doc.getMap("comments").get(commentId);
  if (!isContainer(value) || value.kind() !== "Map") return;
  (value as LoroMap).set("deleted", true);
  doc.commit({ origin: "comment:delete" });
}