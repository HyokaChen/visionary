const graphemeSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;
const wordSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : null;

/** Start of the grapheme before `offset`; survives surrogate pairs and ZWJ. */
export function previousBoundary(text: string, offset: number): number {
  if (offset <= 0) return 0;
  const slice = text.slice(0, offset);
  if (graphemeSegmenter) {
    let last = 0;
    for (const item of graphemeSegmenter.segment(slice)) last = item.index;
    return last;
  }
  const points = Array.from(slice);
  return offset - (points[points.length - 1]?.length ?? 1);
}

/** End of the grapheme at `offset`; survives surrogate pairs and ZWJ. */
export function nextBoundary(text: string, offset: number): number {
  if (offset >= text.length) return text.length;
  const slice = text.slice(offset);
  if (graphemeSegmenter) {
    for (const item of graphemeSegmenter.segment(slice)) return offset + item.segment.length;
  }
  return offset + (Array.from(slice)[0]?.length ?? 1);
}

/** Word under `offset`, falling back to the surrounding grapheme run. */
export function wordRangeAt(text: string, offset: number): { start: number; end: number } {
  if (text.length === 0) return { start: 0, end: 0 };
  const target = Math.max(0, Math.min(offset, text.length));
  if (wordSegmenter) {
    let fallback: { start: number; end: number } | null = null;
    for (const segment of wordSegmenter.segment(text)) {
      const start = segment.index;
      const end = start + segment.segment.length;
      if (target < start || target > end) continue;
      if (segment.isWordLike) return { start, end };
      fallback ??= { start, end };
    }
    if (fallback) return fallback;
  }
  return {
    start: previousBoundary(text, target),
    end: nextBoundary(text, target),
  };
}
