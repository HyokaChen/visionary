import { Text, type CanvasTextOptions, type TextStyleFontWeight } from "pixi.js";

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
