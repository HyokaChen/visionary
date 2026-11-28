import { Container, Graphics, Text } from "pixi.js";
import { createText } from "./pixiText.js";
import type { RichTextLayout } from "@visionary/pixi-editor";

export interface TextRenderOptions {
  x?: number;
  y?: number;
  clipWidth?: number;
  alpha?: number;
}

export function createRichTextDisplay(
  layout: RichTextLayout,
  options: TextRenderOptions = {},
): Container {
  const container = new Container();
  container.x = options.x ?? 0;
  container.y = options.y ?? 0;
  if (options.alpha !== undefined) container.alpha = options.alpha;

  for (const run of layout.runs) {
    if (run.text.length === 0) continue;
    const line = layout.lines[run.lineIndex];
    if (!line) continue;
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
      resolution: 2,
    });
    const y = line.y + (line.height - run.style.fontSize) / 2;
    text.x = run.x;
    text.y = y;
    container.addChild(text);

    if (run.attributes?.code) {
      const background = new Graphics()
        .roundRect(run.x - 2, y - 1, run.width + 4, run.style.fontSize + 4, 3)
        .fill({ color: run.style.codeFill, alpha: 0.85 });
      container.addChildAt(background, container.children.length - 1);
    }

    if (run.attributes?.underline || run.attributes?.link) {
      const underline = new Graphics()
        .rect(run.x, y + run.style.fontSize + 1.5, run.width, 1)
        .fill({ color: run.attributes.link ? run.style.linkColor : run.style.textColor, alpha: 0.9 });
      container.addChild(underline);
    }
    if (run.attributes?.strike) {
      const strike = new Graphics()
        .rect(run.x, y + run.style.fontSize / 2 + 1, run.width, 1)
        .fill({ color: run.style.textColor, alpha: 0.85 });
      container.addChild(strike);
    }
  }
  return container;
}
