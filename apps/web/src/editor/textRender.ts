import { Container, Graphics } from "pixi.js";
import type { TextMarks } from "@visionary/core";
import { createText } from "./pixiText.js";
import type { RichTextLayout } from "@visionary/pixi-editor";

export interface TextRenderOptions {
  x?: number;
  y?: number;
  clipWidth?: number;
  alpha?: number;
  resolution?: number;
}

interface RichTextDisplayState {
  /** Content signature → containers in visual order (identical runs). */
  buckets: Map<string, Container[]>;
  /** Per-frame count of how many containers each signature needs. */
  counts: Map<string, number>;
}

const displayStates = new WeakMap<Container, RichTextDisplayState>();

function styleKey(style: RichTextLayout["style"]): string {
  return [
    style.fontFamily,
    style.fontSize,
    style.fontWeight,
    style.italic,
    style.textColor,
    style.codeFill,
    style.linkColor,
    style.align,
  ].join("|");
}

function attributesKey(attributes?: TextMarks): string {
  if (!attributes) return "";
  return Object.entries(attributes)
    .filter(([, value]) => value !== false && value !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join(",");
}

/**
 * Identity of a rendered run, derived only from what is actually drawn.
 * Absolute offsets are deliberately excluded: inserting one character shifts
 * every later run's start/end, which would rebuild the whole paragraph.
 */
function runSignature(run: RichTextLayout["runs"][number], resolution: number): string {
  return `${run.text}\u0000${styleKey(run.style)}\u0000${attributesKey(run.attributes)}\u0000${resolution}`;
}

function createRunContainer(run: RichTextLayout["runs"][number], resolution: number): Container {
  const container = new Container();
  const text = createText({
    text: run.text,
    style: {
      fontFamily: run.style.fontFamily === "mono"
        ? '"Fragment Mono", "JetBrains Mono", "SFMono-Regular", monospace'
        : run.style.fontFamily === "serif"
          ? '"Newsreader", "Cormorant Garamond", "Songti SC", Georgia, serif'
          : '"Inter", "IBM Plex Sans", "PingFang SC", system-ui, sans-serif',
      fontSize: run.style.fontSize,
      fontWeight: run.style.fontWeight,
      fontStyle: run.style.italic ? "italic" : "normal",
      fill: run.style.textColor,
      letterSpacing: 0,
    },
    resolution,
  });
  container.addChild(text);
  if (run.attributes?.code) {
    const y = (run.style.fontSize + 4) / 2;
    const background = new Graphics()
      .roundRect(-2, -1, run.width + 4, run.style.fontSize + 4, 3)
      .fill({ color: run.style.codeFill, alpha: 0.85 });
    container.addChildAt(background, 0);
  }
  if (run.attributes?.underline || run.attributes?.link) {
    const underline = new Graphics()
      .rect(0, run.style.fontSize + 1.5, run.width, 1)
      .fill({ color: run.attributes.link ? run.style.linkColor : run.style.textColor, alpha: 0.9 });
    container.addChild(underline);
  }
  if (run.attributes?.strike) {
    const strike = new Graphics()
      .rect(0, run.style.fontSize / 2 + 1, run.width, 1)
      .fill({ color: run.style.textColor, alpha: 0.85 });
    container.addChild(strike);
  }
  return container;
}

export function updateRichTextDisplay(
  container: Container,
  layout: RichTextLayout,
  options: TextRenderOptions = {},
): void {
  let state = displayStates.get(container);
  if (!state) {
    state = { buckets: new Map(), counts: new Map() };
    displayStates.set(container, state);
  }
  const { buckets, counts } = state;
  counts.clear();
  const resolution = options.resolution ?? 1;
  for (const run of layout.runs) {
    if (run.text.length === 0) continue;
    const line = layout.lines[run.lineIndex];
    if (!line) continue;
    const signature = runSignature(run, resolution);
    const occurrence = counts.get(signature) ?? 0;
    counts.set(signature, occurrence + 1);
    let bucket = buckets.get(signature);
    if (!bucket) {
      bucket = [];
      buckets.set(signature, bucket);
    }
    let child = bucket[occurrence];
    if (!child) {
      child = createRunContainer(run, resolution);
      bucket[occurrence] = child;
      container.addChild(child);
    }
    // Reused containers always get fresh coordinates; identical content
    // renders identically, so z-order among runs is irrelevant.
    child.x = run.x;
    child.y = line.y + (line.height - run.style.fontSize) / 2;
  }
  for (const [signature, bucket] of buckets) {
    const keep = counts.get(signature) ?? 0;
    for (let index = keep; index < bucket.length; index += 1) {
      const extra = bucket[index];
      container.removeChild(extra);
      extra.destroy({ children: true });
    }
    if (keep === 0) buckets.delete(signature);
    else bucket.length = keep;
  }
}

export function createRichTextDisplay(
  layout: RichTextLayout,
  options: TextRenderOptions = {},
): Container {
  const container = new Container();
  container.x = options.x ?? 0;
  container.y = options.y ?? 0;
  if (options.alpha !== undefined) container.alpha = options.alpha;
  updateRichTextDisplay(container, layout, options);
  return container;
}
