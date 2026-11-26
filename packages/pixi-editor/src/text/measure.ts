import type { BlockTextStyle } from "./style.js";
import { fontString } from "./style.js";

export type MeasureText = (text: string, style: BlockTextStyle) => number;

export function createCanvasMeasure(): MeasureText {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas 2D is unavailable");
  }
  const cache = new Map<string, number>();
  return (text, style) => {
    if (text.length === 0) return 0;
    const font = fontString(style);
    const key = `${font}\u0000${text}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    context.font = font;
    const width = context.measureText(text).width;
    if (cache.size > 20_000) cache.clear();
    cache.set(key, width);
    return width;
  };
}

export function fixedMeasure(charWidth = 8): MeasureText {
  return (text, style) => {
    const factor = style.fontSize / 16;
    return [...text].length * charWidth * factor;
  };
}
