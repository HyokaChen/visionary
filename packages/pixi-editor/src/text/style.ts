export type FontFamilyToken = "sans" | "serif" | "mono";

export type FlowTextKind =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulleted"
  | "numbered"
  | "quote"
  | "code"
  | "todo";

export interface BlockTextStyle {
  fontFamily: FontFamilyToken;
  fontSize: number;
  fontWeight: 300 | 400 | 500 | 600 | 700;
  italic: boolean;
  lineHeight: number;
  /** Extra tracking in canvas pixels, applied after every grapheme. */
  letterSpacing: number;
  textColor: string;
  codeFill: string;
  linkColor: string;
  align: "left" | "center" | "right";
  maxWidth: number;
}

export const FONT_STACK: Record<FontFamilyToken, string> = {
  sans: '"Inter", "IBM Plex Sans", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  serif: '"Newsreader", "Cormorant Garamond", "Songti SC", Georgia, serif',
  mono: '"Fragment Mono", "JetBrains Mono", "SFMono-Regular", monospace',
};

export const TEXT_COLOR = "#0a1d08";
export const MUTED_COLOR = "#6b7860";
export const LINK_COLOR = "#2b6b5e";
export const CODE_FILL = "#eff2e8";

export interface FlowStyleSpec {
  fontSize: number;
  fontWeight: 300 | 400 | 500 | 600 | 700;
  lineHeight: number;
  letterSpacing: number;
  marginTop: number;
  marginBottom: number;
  fontFamily: FontFamilyToken;
  textColor: string;
}

export function flowStyleSpec(kind: FlowTextKind): FlowStyleSpec {
  switch (kind) {
    case "heading1":
      return {
        fontSize: 32,
        fontWeight: 700,
        lineHeight: 1.25,
        letterSpacing: -0.64,
        marginTop: 24,
        marginBottom: 8,
        fontFamily: "sans",
        textColor: TEXT_COLOR,
      };
    case "heading2":
      return {
        fontSize: 24,
        fontWeight: 600,
        lineHeight: 1.3,
        letterSpacing: -0.48,
        marginTop: 20,
        marginBottom: 6,
        fontFamily: "sans",
        textColor: TEXT_COLOR,
      };
    case "heading3":
      return {
        fontSize: 20,
        fontWeight: 600,
        lineHeight: 1.35,
        letterSpacing: -0.4,
        marginTop: 16,
        marginBottom: 4,
        fontFamily: "sans",
        textColor: TEXT_COLOR,
      };
    case "quote":
      return {
        fontSize: 16,
        fontWeight: 400,
        lineHeight: 1.6,
        letterSpacing: 0,
        marginTop: 4,
        marginBottom: 4,
        fontFamily: "sans",
        textColor: "#6b7860",
      };
    case "code":
      return {
        fontSize: 14,
        fontWeight: 400,
        lineHeight: 1.55,
        letterSpacing: 0,
        marginTop: 8,
        marginBottom: 8,
        fontFamily: "mono",
        textColor: TEXT_COLOR,
      };
    case "bulleted":
    case "numbered":
    case "todo":
    case "paragraph":
    default:
      return {
        fontSize: 16,
        fontWeight: 400,
        lineHeight: 1.6,
        letterSpacing: -0.24,
        marginTop: 4,
        marginBottom: 4,
        fontFamily: "sans",
        textColor: TEXT_COLOR,
      };
  }
}

export function flowTextStyle(
  kind: FlowTextKind,
  align: "left" | "center" | "right",
  maxWidth: number,
): BlockTextStyle {
  const spec = flowStyleSpec(kind);
  return {
    fontFamily: spec.fontFamily,
    fontSize: spec.fontSize,
    fontWeight: spec.fontWeight,
    italic: false,
    lineHeight: spec.lineHeight,
    letterSpacing: spec.letterSpacing,
    textColor: spec.textColor,
    codeFill: CODE_FILL,
    linkColor: LINK_COLOR,
    align,
    maxWidth,
  };
}

export function withMarks(
  style: BlockTextStyle,
  marks: {
    bold?: boolean;
    italic?: boolean;
    code?: boolean;
    color?: string;
    link?: string;
    fontSize?: number;
  } | undefined,
): BlockTextStyle {
  if (!marks) return style;
  return {
    ...style,
    fontFamily: marks.code ? "mono" : style.fontFamily,
    fontSize:
      marks.fontSize ?? (marks.code ? Math.max(12, style.fontSize - 2) : style.fontSize),
    fontWeight: marks.bold ? 700 : style.fontWeight,
    italic: marks.italic ?? style.italic,
    letterSpacing: marks.code ? 0 : style.letterSpacing,
    textColor: marks.color ?? style.textColor,
    linkColor: marks.link ? style.linkColor : style.linkColor,
  };
}

export function fontString(style: BlockTextStyle): string {
  const italic = style.italic ? "italic " : "";
  return `${italic}${style.fontWeight} ${style.fontSize}px ${FONT_STACK[style.fontFamily]}`;
}

export function canvasVariantStyle(
  variant: "title" | "subtitle" | "body" | "bullet" | "quote" | "code",
  fontSize: number,
  fontFamily: FontFamilyToken,
  horizontalAlign: "left" | "center" | "right",
  maxWidth: number,
): BlockTextStyle {
  const specs: Record<
    typeof variant,
    {
      weight: 300 | 400 | 600 | 700;
      lineHeight: number;
      letterSpacing: number;
      color: string;
    }
  > = {
    title: { weight: 300, lineHeight: 1.1, letterSpacing: -0.02, color: TEXT_COLOR },
    subtitle: { weight: 400, lineHeight: 1.25, letterSpacing: 0, color: MUTED_COLOR },
    body: { weight: 400, lineHeight: 1.4, letterSpacing: -0.015, color: TEXT_COLOR },
    bullet: { weight: 400, lineHeight: 1.4, letterSpacing: -0.015, color: TEXT_COLOR },
    quote: { weight: 400, lineHeight: 1.4, letterSpacing: 0, color: "#6b7860" },
    code: { weight: 400, lineHeight: 1.5, letterSpacing: 0, color: TEXT_COLOR },
  };
  const spec = specs[variant];
  return {
    fontFamily,
    fontSize,
    fontWeight: spec.weight,
    italic: false,
    lineHeight: spec.lineHeight,
    letterSpacing: spec.letterSpacing * fontSize,
    textColor: spec.color,
    codeFill: CODE_FILL,
    linkColor: LINK_COLOR,
    align: horizontalAlign,
    maxWidth,
  };
}
