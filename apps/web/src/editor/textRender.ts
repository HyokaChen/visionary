import { Container, Filter, Graphics, Mesh, MeshGeometry, Rectangle } from "pixi.js";
import { fontString, type RichTextLayout } from "@visionary/pixi-editor";
import { glyphAtlases, type GlyphAtlas } from "./glyphAtlas.js";

export interface TextRenderOptions {
  x?: number;
  y?: number;
  alpha?: number;
  resolution?: number;
  firstLine?: number;
  lastLine?: number;
}

interface TextDisplayState {
  layout: RichTextLayout | null;
  firstLine: number;
  lastLine: number;
  resolution: number;
  nodes: (Mesh | Graphics)[];
}

const SDF_VERTEX = `
  in vec2 aPosition;
  out vec2 vTextureCoord;
  uniform vec4 uInputSize;
  uniform vec4 uOutputFrame;
  uniform vec4 uOutputTexture;
  vec4 filterVertexPosition(void) {
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    return vec4(position, 0.0, 1.0);
  }
  vec2 filterTextureCoord(void) {
    return aPosition * (uOutputFrame.zw * uInputSize.zw);
  }
  void main(void) {
    gl_Position = filterVertexPosition();
    vTextureCoord = filterTextureCoord();
  }
`;

const displayStates = new WeakMap<Container, TextDisplayState>();
const sdfFilter = createSdfFilter();

function createSdfFilter(): Filter | null {
  try {
    return Filter.from({
      gl: {
        vertex: SDF_VERTEX,
        fragment: `
          in vec2 vTextureCoord;
          out vec4 finalColor;
          uniform sampler2D uTexture;
          void main(void) {
            vec4 color = texture(uTexture, vTextureCoord);
            finalColor = vec4(color.rgb, smoothstep(0.45, 0.55, color.a));
          }
        `,
      },
    });
  } catch {
    return null;
  }
}


function parseColor(value: string, fallback: number): number {
  return /^#[0-9a-f]{6}$/i.test(value) ? parseInt(value.slice(1), 16) : fallback;
}

function drawMarks(
  graphics: Graphics,
  layout: RichTextLayout,
  firstLine: number,
  lastLine: number,
  colorFallback: number,
): void {
  for (const run of layout.runs) {
    if (run.lineIndex < firstLine || run.lineIndex > lastLine) continue;
    const line = layout.lines[run.lineIndex];
    if (!line) continue;
    const attributes = run.attributes;
    if (!attributes || (!attributes.code && !attributes.underline && !attributes.strike && !attributes.link)) continue;
    if (attributes.code) {
      graphics
        .roundRect(
          run.x - 2,
          line.y + (line.height - run.style.fontSize) / 2 - 1,
          run.width + 4,
          run.style.fontSize + 4,
          3,
        )
        .fill({ color: parseColor(run.style.codeFill, 0xeff2e8), alpha: 0.85 });
    }
    if (attributes.underline || attributes.link) {
      graphics
        .rect(
          run.x,
          line.y + line.height / 2 + run.style.fontSize / 2 + 1.5,
          run.width,
          1,
        )
        .fill({
          color: parseColor(
            attributes.link ? run.style.linkColor : run.style.textColor,
            colorFallback,
          ),
          alpha: 0.9,
        });
    }
    if (attributes.strike) {
      graphics
        .rect(run.x, line.y + line.height / 2 + 1, run.width, 1)
        .fill({ color: parseColor(run.style.textColor, colorFallback), alpha: 0.85 });
    }
  }
}

interface GlyphGroup {
  sdf: boolean;
  atlas: GlyphAtlas;
  color: number;
  positions: number[];
  uvs: number[];
  indices: number[];
}

/** Renders layout glyphs from a shared SDF atlas; falls back to bitmap glyphs without WebGL filters. */
export function updateRichTextDisplay(
  container: Container,
  layout: RichTextLayout,
  options: TextRenderOptions = {},
): void {
  let state = displayStates.get(container);
  if (!state) {
    state = {
      layout: null,
      firstLine: 0,
      lastLine: 0,
      resolution: 0,
      nodes: [],
    };
    displayStates.set(container, state);
  }
  const resolution = Math.min(2, Math.max(1, options.resolution ?? 1));
  const firstLine = Math.max(0, options.firstLine ?? 0);
  const lastLine = Math.min(
    layout.lines.length - 1,
    options.lastLine ?? layout.lines.length - 1,
  );
  if (
    state.layout === layout &&
    state.firstLine === firstLine &&
    state.lastLine === lastLine &&
    state.resolution === resolution
  ) {
    return;
  }
  state.layout = layout;
  state.firstLine = firstLine;
  state.lastLine = lastLine;
  state.resolution = resolution;
  for (const node of state.nodes) {
    if (node instanceof Mesh) node.destroy({ texture: false, textureSource: false });
    else node.destroy();
  }
  state.nodes.length = 0;
  container.removeChildren();

  const groups = new Map<string, GlyphGroup>();
  let hasSdf = false;
  for (const glyph of layout.glyphs) {
    if (glyph.lineIndex < firstLine || glyph.lineIndex > lastLine) continue;
    const line = layout.lines[glyph.lineIndex];
    if (!line) continue;
    const useSdf = sdfFilter !== null && glyph.style.fontSize >= 24;
    if (useSdf) hasSdf = true;
    const atlasResolution = Math.max(2, resolution);
    const entry = glyphAtlases.glyph(
      glyph.text,
      fontString(glyph.style),
      glyph.style.fontSize,
      atlasResolution,
      useSdf,
    );
    if (!entry) continue;
    const color = parseColor(glyph.style.textColor, 0x0a1d08);
    const key = `${entry.atlas.id}:${color}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        sdf: useSdf,
        atlas: entry.atlas,
        color,
        positions: [],
        uvs: [],
        indices: [],
      };
      groups.set(key, group);
    } else if (useSdf) {
      group.sdf = true;
    }
    const x = glyph.x + entry.offsetX;
    const y = line.y + line.height * 0.78 + entry.offsetY;
    const base = group.positions.length / 2;
    group.positions.push(
      x,
      y,
      x + entry.width,
      y,
      x + entry.width,
      y + entry.height,
      x,
      y + entry.height,
    );
    group.uvs.push(entry.u0, entry.v0, entry.u1, entry.v0, entry.u1, entry.v1, entry.u0, entry.v1);
    group.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const marks = new Graphics();
  drawMarks(marks, layout, firstLine, lastLine, 0x0a1d08);
  container.addChild(marks);
  state.nodes.push(marks);

  glyphAtlases.commit();
  for (const group of groups.values()) {
    const geometry = new MeshGeometry({
      positions: new Float32Array(group.positions),
      uvs: new Float32Array(group.uvs),
      indices: new Uint32Array(group.indices),
      topology: "triangle-list",
    });
    const mesh = new Mesh({
      geometry,
      texture: group.atlas.texture,
    });
    mesh.tint = group.color;
    mesh.blendMode = group.sdf ? "max" : "normal";
    container.addChild(mesh);
    state.nodes.push(mesh);
  }

  if (sdfFilter && hasSdf) {
    container.filters = [sdfFilter];
    container.filterArea = new Rectangle(0, 0, layout.maxWidth, layout.height);
  } else {
    container.filters = null;
    container.filterArea = undefined;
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
