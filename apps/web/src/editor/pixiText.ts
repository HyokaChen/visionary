import { Text, type CanvasTextOptions, type TextStyleFontWeight } from "pixi.js";

const graphemeSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

export interface LooseTextOptions {
  text: string;
  style?: Record<string, unknown>;
  resolution?: number;
}

/**
 * Pixi accepts numeric CSS weights at runtime but its TextStyle type only
 * models named weights. Normalize once instead of casting at every call site.
 */
export function createText(options: LooseTextOptions): Text {
  const style = options.style ? { ...options.style } : undefined;
  if (style && typeof style.fontWeight === "number") {
    style.fontWeight = String(style.fontWeight) as TextStyleFontWeight;
  }
  return new Text({ ...options, style } as unknown as CanvasTextOptions);
}

/** Truncates a single-line Pixi label without splitting grapheme clusters. */
export function fitText(text: Text, maxWidth: number): void {
  if (maxWidth <= 0) {
    text.text = "";
    return;
  }
  if (text.width <= maxWidth) return;
  const full = text.text;
  const segments = graphemeSegmenter
    ? [...graphemeSegmenter.segment(full)].map((item) => item.segment)
    : Array.from(full);
  let low = 0;
  let high = segments.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    text.text = `${segments.slice(0, mid).join("")}…`;
    if (text.width <= maxWidth) low = mid;
    else high = mid - 1;
  }
  text.text = `${segments.slice(0, low).join("")}…`;
}
