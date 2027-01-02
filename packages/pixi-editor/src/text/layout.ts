import type { TextMarks } from "@visionary/core";
import type { BlockTextStyle } from "./style.js";
import { withMarks } from "./style.js";

export interface DeltaLike {
  insert: string;
  attributes?: TextMarks;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutGlyph {
  start: number;
  end: number;
  x: number;
  width: number;
  lineIndex: number;
  text: string;
  attributes?: TextMarks;
  style: BlockTextStyle;
}

export interface LayoutRun {
  start: number;
  end: number;
  x: number;
  width: number;
  lineIndex: number;
  text: string;
  attributes?: TextMarks;
  style: BlockTextStyle;
}

export interface LayoutLine {
  index: number;
  start: number;
  end: number;
  y: number;
  height: number;
  width: number;
  glyphs: LayoutGlyph[];
}

export interface RichTextLayout {
  text: string;
  lines: LayoutLine[];
  runs: LayoutRun[];
  glyphs: LayoutGlyph[];
  height: number;
  style: BlockTextStyle;
  maxWidth: number;
  revision: string;
  hitTest(point: Point): number;
  caretRect(offset: number): Rect;
  selectionRects(anchor: number, focus: number): Rect[];
}

interface GlyphSeed {
  start: number;
  end: number;
  text: string;
  attributes?: TextMarks;
  style: BlockTextStyle;
  width: number;
}

interface TokenSeed {
  glyphs: GlyphSeed[];
  width: number;
  newline: boolean;
}

const graphemeSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

const CJK_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WHITESPACE_PATTERN = /[\s\u00a0]/u;
// Closing punctuation should not start a line (kinsoku shori). When one lands
// on the boundary, move the preceding glyph down with it instead of orphaning
// the mark at the head of the next line.
const CLOSING_PUNCTUATION = /^[、。，．！？：；）\]】》」』〕〉〗〙〞’”…,.;:!?]$/u;

function splitGraphemes(text: string): { segment: string; index: number }[] {
  if (graphemeSegmenter) {
    return [...graphemeSegmenter.segment(text)].map((item) => ({
      segment: item.segment,
      index: item.index,
    }));
  }
  const result: { segment: string; index: number }[] = [];
  let index = 0;
  for (const segment of Array.from(text)) {
    result.push({ segment, index });
    index += segment.length;
  }
  return result;
}

function buildGlyphSeeds(delta: DeltaLike[], style: BlockTextStyle, measure: (text: string, style: BlockTextStyle) => number): GlyphSeed[] {
  const seeds: GlyphSeed[] = [];
  let offset = 0;
  for (const op of delta) {
    const text = op.insert.replace(/\r\n/g, "\n");
    if (text.length === 0) continue;
    const runStyle = withMarks(style, op.attributes);
    for (const { segment } of splitGraphemes(text)) {
      seeds.push({
        start: offset,
        end: offset + segment.length,
        text: segment,
        attributes: op.attributes,
        style: runStyle,
        width:
          segment === "\n"
            ? 0
            : measure(segment, runStyle) + runStyle.letterSpacing,
      });
      offset += segment.length;
    }
  }
  return seeds;
}

function buildTokens(glyphs: GlyphSeed[]): TokenSeed[] {
  const tokens: TokenSeed[] = [];
  let current: GlyphSeed[] = [];
  let currentWidth = 0;
  let currentKind: "word" | "space" | "cjk" | null = null;

  const flush = () => {
    if (current.length === 0) return;
    tokens.push({ glyphs: current, width: currentWidth, newline: false });
    current = [];
    currentWidth = 0;
    currentKind = null;
  };

  for (const glyph of glyphs) {
    if (glyph.text === "\n") {
      flush();
      tokens.push({ glyphs: [glyph], width: 0, newline: true });
      continue;
    }
    const kind: "word" | "space" | "cjk" = WHITESPACE_PATTERN.test(glyph.text)
      ? "space"
      : CJK_PATTERN.test(glyph.text)
        ? "cjk"
        : "word";
    if (kind !== currentKind || kind === "cjk") {
      flush();
      current = [glyph];
      currentWidth = glyph.width;
      currentKind = kind;
      if (kind === "cjk") {
        tokens.push({ glyphs: current, width: currentWidth, newline: false });
        current = [];
        currentWidth = 0;
        currentKind = null;
      }
    } else {
      current.push(glyph);
      currentWidth += glyph.width;
    }
  }
  flush();
  return tokens;
}

function textFromDelta(delta: DeltaLike[]): string {
  return delta
    .map((op) => op.insert.replace(/\r\n/g, "\n"))
    .join("");
}

function revisionFromDelta(delta: DeltaLike[]): string {
  return delta
    .map((op) => `${op.insert}\u0000${JSON.stringify(op.attributes ?? null)}`)
    .join("\u0001");
}

function sameLayoutStyle(left: BlockTextStyle, right: BlockTextStyle): boolean {
  return (
    left.fontFamily === right.fontFamily &&
    left.fontSize === right.fontSize &&
    left.fontWeight === right.fontWeight &&
    left.lineHeight === right.lineHeight &&
    left.letterSpacing === right.letterSpacing &&
    left.textColor === right.textColor &&
    left.codeFill === right.codeFill &&
    left.linkColor === right.linkColor &&
    left.align === right.align &&
    left.maxWidth === right.maxWidth
  );
}

function canSliceDeltaAtOffset(delta: DeltaLike[], offset: number): boolean {
  if (offset <= 0 || offset >= textFromDelta(delta).length) return true;
  let position = 0;
  for (const op of delta) {
    const start = position;
    const end = position + op.insert.length;
    if (offset > start && offset < end && op.attributes) return false;
    position = end;
  }
  return true;
}

function sliceDeltaAtOffset(delta: DeltaLike[], offset: number): DeltaLike[] {
  const result: DeltaLike[] = [];
  let position = 0;
  for (const op of delta) {
    const start = position;
    const end = position + op.insert.length;
    if (end <= offset) {
      position = end;
      continue;
    }
    if (start >= offset) {
      result.push(op);
    } else {
      result.push({ insert: op.insert.slice(offset - start), attributes: op.attributes });
    }
    position = end;
  }
  return result;
}

function buildRuns(lines: LayoutLine[]): LayoutRun[] {
  const runs: LayoutRun[] = [];
  for (const line of lines) {
    let runStart: LayoutGlyph | null = null;
    let runLast: LayoutGlyph | null = null;
    let runText = "";
    for (const glyph of line.glyphs) {
      if (runStart === null) {
        runStart = glyph;
        runLast = glyph;
        runText = glyph.text;
        continue;
      }
      if (sameAttributes(runStart.attributes, glyph.attributes) && sameStyle(runStart.style, glyph.style)) {
        runLast = glyph;
        runText += glyph.text;
        continue;
      }
      if (runLast) runs.push(makeRun(runStart, runLast, line, runText));
      runStart = glyph;
      runLast = glyph;
      runText = glyph.text;
    }
    if (runStart && runLast) {
      runs.push(makeRun(runStart, runLast, line, runText));
    }
  }
  return runs;
}

export function layoutRichText(
  delta: DeltaLike[],
  style: BlockTextStyle,
  maxWidth: number,
  measure: (text: string, style: BlockTextStyle) => number,
): RichTextLayout {
  const seeds = buildGlyphSeeds(delta, style, measure);
  const tokens = buildTokens(seeds);
  const text = seeds.map((seed) => seed.text).join("");
  const lineHeight = style.fontSize * style.lineHeight;
  const builtLines: {
    start: number;
    end: number;
    y: number;
    height: number;
    glyphs: GlyphSeed[];
    width: number;
  }[] = [];

  let currentGlyphs: GlyphSeed[] = [];
  let currentWidth = 0;
  let lineY = 0;
  let lineStart = 0;
  let lineEnd = 0;

  const finishLine = (end: number) => {
    const width = Math.min(currentWidth, maxWidth);
    builtLines.push({
      start: currentGlyphs.length > 0 ? currentGlyphs[0].start : lineStart,
      end: currentGlyphs.length > 0 ? currentGlyphs[currentGlyphs.length - 1].end : end,
      y: lineY,
      height: lineHeight,
      glyphs: currentGlyphs,
      width,
    });
    lineY += lineHeight;
    currentGlyphs = [];
    currentWidth = 0;
    lineStart = end;
    lineEnd = end;
  };

  for (const token of tokens) {
    if (token.newline) {
      finishLine(token.glyphs[0]?.start ?? lineEnd);
      continue;
    }
    if (token.width <= maxWidth && currentWidth + token.width <= maxWidth) {
      for (const glyph of token.glyphs) currentGlyphs.push(glyph);
      currentWidth += token.width;
      lineEnd = token.glyphs[token.glyphs.length - 1]?.end ?? lineEnd;
      continue;
    }

    if (
      token.glyphs.length === 1 &&
      CLOSING_PUNCTUATION.test(token.glyphs[0]?.text ?? "") &&
      currentGlyphs.length > 0
    ) {
      if (currentGlyphs.length > 1) {
        const previous = currentGlyphs.pop();
        if (previous) {
          currentWidth -= previous.width;
          finishLine(previous.start);
          currentGlyphs.push(previous);
          currentWidth = previous.width;
          lineEnd = previous.end;
        }
      }
      const punctuation = token.glyphs[0];
      currentGlyphs.push(punctuation);
      currentWidth += punctuation.width;
      lineEnd = punctuation.end;
      continue;
    }

    if (currentGlyphs.length > 0) {
      finishLine(token.glyphs[0]?.start ?? lineEnd);
    }

    if (token.width <= maxWidth) {
      for (const glyph of token.glyphs) currentGlyphs.push(glyph);
      currentWidth = token.width;
      lineEnd = token.glyphs[token.glyphs.length - 1]?.end ?? lineEnd;
      continue;
    }

    for (const glyph of token.glyphs) {
      if (currentGlyphs.length > 0 && currentWidth + glyph.width > maxWidth) {
        if (CLOSING_PUNCTUATION.test(glyph.text) && currentGlyphs.length > 1) {
          const previous = currentGlyphs.pop();
          if (previous) {
            currentWidth -= previous.width;
            finishLine(previous.start);
            currentGlyphs.push(previous);
            currentWidth = previous.width;
            lineEnd = previous.end;
          }
        } else {
          finishLine(glyph.start);
        }
      }
      currentGlyphs.push(glyph);
      currentWidth += glyph.width;
      lineEnd = glyph.end;
    }
  }

  if (currentGlyphs.length > 0 || builtLines.length === 0 || text.endsWith("\n")) {
    finishLine(text.length);
  }

  const glyphs: LayoutGlyph[] = [];
  const lines: LayoutLine[] = builtLines.map((line, index) => {
    const offset =
      style.align === "center"
        ? (maxWidth - line.width) / 2
        : style.align === "right"
          ? maxWidth - line.width
          : 0;
    let cursor = offset;
    const layoutGlyphs: LayoutGlyph[] = line.glyphs.map((glyph) => {
      const item: LayoutGlyph = {
        start: glyph.start,
        end: glyph.end,
        x: cursor,
        width: glyph.width,
        lineIndex: index,
        text: glyph.text,
        attributes: glyph.attributes,
        style: glyph.style,
      };
      cursor += glyph.width;
      glyphs.push(item);
      return item;
    });
    return {
      index,
      start: line.start,
      end: line.end,
      y: line.y,
      height: line.height,
      width: line.width,
      glyphs: layoutGlyphs,
    };
  });

  const runs = buildRuns(lines);

  const height = lines.length * lineHeight;
  return {
    text,
    lines,
    runs,
    glyphs,
    height,
    style,
    maxWidth,
    revision: revisionFromDelta(delta),
    hitTest(point) {
      return hitTest(lines, point);
    },
    caretRect(offset) {
      return caretRect(lines, text.length, offset, lineHeight, style.fontSize);
    },
    selectionRects(anchor, focus) {
      return selectionRects(lines, anchor, focus, style.fontSize);
    },
  };
}

export function layoutRichTextIncremental(
  delta: DeltaLike[],
  style: BlockTextStyle,
  maxWidth: number,
  measure: (text: string, style: BlockTextStyle) => number,
  previous?: RichTextLayout | null,
): RichTextLayout {
  const text = textFromDelta(delta);
  if (!previous || previous.maxWidth !== maxWidth || !sameLayoutStyle(previous.style, style)) {
    return layoutRichText(delta, style, maxWidth, measure);
  }
  if (text === previous.text) {
    return previous.revision === revisionFromDelta(delta)
      ? previous
      : layoutRichText(delta, style, maxWidth, measure);
  }

  let common = 0;
  const limit = Math.min(text.length, previous.text.length);
  while (common < limit && text[common] === previous.text[common]) common += 1;
  const previousLine = lineAtOffset(previous.lines, common);
  const lineStart = previousLine.start;
  if (!canSliceDeltaAtOffset(delta, lineStart)) {
    return layoutRichText(delta, style, maxWidth, measure);
  }

  const suffix = layoutRichText(sliceDeltaAtOffset(delta, lineStart), style, maxWidth, measure);
  const prefixLines = previous.lines.slice(0, previousLine.index);
  const prefixHeight = prefixLines.reduce((total, line) => total + line.height, 0);
  const lines: LayoutLine[] = [
    ...prefixLines,
    ...suffix.lines.map((line, offset) => ({
      index: prefixLines.length + offset,
      start: line.start + lineStart,
      end: line.end + lineStart,
      y: prefixHeight + line.y,
      height: line.height,
      width: line.width,
      glyphs: line.glyphs.map((glyph) => ({
        ...glyph,
        start: glyph.start + lineStart,
        end: glyph.end + lineStart,
        lineIndex: prefixLines.length + offset,
      })),
    })),
  ];
  const glyphs = [
    ...previous.glyphs.filter((glyph) => glyph.lineIndex < previousLine.index),
    ...lines.slice(prefixLines.length).flatMap((line) => line.glyphs),
  ];
  const height = lines.length * style.fontSize * style.lineHeight;
  return {
    text,
    lines,
    runs: buildRuns(lines),
    glyphs,
    height,
    style,
    maxWidth,
    revision: revisionFromDelta(delta),
    hitTest(point) {
      return hitTest(lines, point);
    },
    caretRect(offset) {
      return caretRect(lines, text.length, offset, height / lines.length, style.fontSize);
    },
    selectionRects(anchor, focus) {
      return selectionRects(lines, anchor, focus, style.fontSize);
    },
  };
}

function sameAttributes(left: TextMarks | undefined, right: TextMarks | undefined): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const keys = ["bold", "italic", "underline", "strike", "code", "link", "color", "fontSize"] as const;
  return keys.every((key) => left[key] === right[key]);
}

function sameStyle(left: BlockTextStyle, right: BlockTextStyle): boolean {
  return (
    left.fontFamily === right.fontFamily &&
    left.fontSize === right.fontSize &&
    left.fontWeight === right.fontWeight &&
    left.italic === right.italic
  );
}

function makeRun(first: LayoutGlyph, last: LayoutGlyph, line: LayoutLine, text: string): LayoutRun {
  return {
    start: first.start,
    end: last.end,
    x: first.x,
    width: Math.max(0, last.x + last.width - first.x),
    lineIndex: line.index,
    text,
    attributes: first.attributes,
    style: first.style,
  };
}

function nearestGlyphOffset(line: LayoutLine | undefined, x: number): number {
  if (!line || line.glyphs.length === 0) return line?.start ?? 0;
  if (x <= line.glyphs[0].x) return line.glyphs[0].start;
  for (const glyph of line.glyphs) {
    if (x <= glyph.x + glyph.width) {
      return x <= glyph.x + glyph.width / 2 ? glyph.start : glyph.end;
    }
  }
  return line.glyphs[line.glyphs.length - 1].end;
}

function hitTest(lines: LayoutLine[], point: Point): number {
  if (lines.length === 0) return 0;
  const line =
    lines.find((candidate) => point.y >= candidate.y && point.y < candidate.y + candidate.height) ??
    (point.y < 0 ? lines[0] : lines[lines.length - 1]);
  return nearestGlyphOffset(line, point.x);
}

function lineAtOffset(lines: LayoutLine[], offset: number): LayoutLine {
  for (const line of lines) {
    if (offset <= line.end) return line;
  }
  return lines[lines.length - 1];
}

function caretRect(
  lines: LayoutLine[],
  textLength: number,
  offset: number,
  lineHeight: number,
  fontSize: number,
): Rect {
  const clamped = Math.max(0, Math.min(textLength, offset));
  const line = lineAtOffset(lines, clamped);
  const x = xAtOffset(line, clamped);
  return {
    x,
    y: line.y + (lineHeight - fontSize) / 2,
    width: 1.5,
    height: fontSize,
  };
}

function xAtOffset(line: LayoutLine, offset: number): number {
  if (line.glyphs.length === 0) return 0;
  if (offset <= line.glyphs[0].start) return line.glyphs[0].x;
  for (const glyph of line.glyphs) {
    if (offset <= glyph.end) {
      return offset <= glyph.start ? glyph.x : glyph.x + glyph.width;
    }
  }
  const last = line.glyphs[line.glyphs.length - 1];
  return last.x + last.width;
}

function selectionRects(lines: LayoutLine[], anchor: number, focus: number, fontSize: number): Rect[] {
  const start = Math.min(anchor, focus);
  const end = Math.max(anchor, focus);
  if (start === end) return [];
  const rects: Rect[] = [];
  for (const line of lines) {
    const lineStart = Math.max(start, line.start);
    const lineEnd = Math.min(end, line.end);
    if (lineStart > lineEnd || (lineStart === lineEnd && (line.glyphs.length === 0 || start === end))) continue;
    const left = xAtOffset(line, lineStart);
    const right = xAtOffset(line, lineEnd);
    if (right - left <= 0.5 && lineStart !== line.start) continue;
    rects.push({
      x: Math.min(left, right),
      y: line.y + (line.height - fontSize) / 2,
      width: Math.max(1, Math.abs(right - left)),
      height: fontSize,
    });
  }
  return rects;
}
