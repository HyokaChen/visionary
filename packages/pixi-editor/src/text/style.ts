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
  fontWeight: 400 | 500 | 600 | 700;
  italic: boolean;
  lineHeight: number;
  textColor: string;
  codeFill: string;
  linkColor: string;
  align: "left" | "center" | "right";
  maxWidth: number;
}

export const FONT_STACK: Record<FontFamilyToken, string> = {
  sans: '"Inter", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  serif: '"Noto Serif SC", "Songti SC", Georgia, serif',
  mono: '"JetBrains Mono", "SFMono-Regular", Consolas, monospace',
};

export const TEXT_COLOR = "#111827";
export const MUTED_COLOR = "#6B7280";
export const LINK_COLOR = "#2563EB";
export const CODE_FILL = "#F3F4F6";

export interface FlowStyleSpec {
  fontSize: number;
  fontWeight: 400 | 500 | 600 | 700;
  lineHeight: number;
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
        marginTop: 4,
        marginBottom: 4,
        fontFamily: "sans",
        textColor: "#374151",
      };
    case "code":
      return {
        fontSize: 14,
        fontWeight: 400,
        lineHeight: 1.55,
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
    textColor: spec.textColor,
    codeFill: CODE_FILL,
    linkColor: LINK_COLOR,
    align,
    maxWidth,
  };
}

export function withMarks(
  style: BlockTextStyle,
  marks: { bold?: boolean; italic?: boolean; code?: boolean; color?: string; link?: string } | undefined,
): BlockTextStyle {
  if (!marks) return style;
  return {
    ...style,
    fontFamily: marks.code ? "mono" : style.fontFamily,
    fontSize: marks.code ? Math.max(12, style.fontSize - 2) : style.fontSize,
    fontWeight: marks.bold ? 700 : style.fontWeight,
    italic: marks.italic === true,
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
  const specs: Record<typeof variant, { weight: 400 | 600 | 700; lineHeight: number; color: string; family: FontFamilyToken }> = {
    title: { weight: 700, lineHeight: 1.2, color: TEXT_COLOR, family: "sans" },
    subtitle: { weight: 600, lineHeight: 1.25, color: TEXT_COLOR, family: "sans" },
    body: { weight: 400, lineHeight: 1.4, color: TEXT_COLOR, family: "sans" },
    bullet: { weight: 400, lineHeight: 1.4, color: TEXT_COLOR, family: "sans" },
    quote: { weight: 400, lineHeight: 1.4, color: "#374151", family: "sans" },
    code: { weight: 400, lineHeight: 1.5, color: TEXT_COLOR, family: "mono" },
  };
  const spec = specs[variant];
  return {
    fontFamily,
    fontSize,
    fontWeight: spec.weight,
    italic: false,
    lineHeight: spec.lineHeight,
    textColor: spec.color,
    codeFill: CODE_FILL,
    linkColor: LINK_COLOR,
    align: horizontalAlign,
    maxWidth,
  };
}
