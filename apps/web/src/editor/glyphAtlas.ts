import { CanvasSource, Texture } from "pixi.js";
const ATLAS_SIZE = 1024;
const PADDING = 3;

/** Canvas glyphs are rasterized at device resolution, then sampled at logical size. */
export function scaleFont(font: string, resolution: number): string {
  if (resolution === 1) return font;
  return font.replace(/(\d+(?:\.\d+)?)px/, (_, size: string) => `${Number(size) * resolution}px`);
}

export interface GlyphEntry {
  atlas: GlyphAtlas;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export class GlyphAtlas {
  readonly id: number;
  readonly texture: Texture;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly source: CanvasSource;
  private cursorX = 0;
  private cursorY = 0;
  private rowHeight = 0;
  private dirty = false;

  constructor(id: number, resolution: number) {
    this.id = id;
    this.canvas = document.createElement("canvas");
    this.canvas.width = ATLAS_SIZE * resolution;
    this.canvas.height = ATLAS_SIZE * resolution;
    this.context = this.canvas.getContext("2d", { willReadFrequently: true })!;
    this.source = new CanvasSource({
      resource: this.canvas,
      resolution: 1,
      autoDensity: false,
      scaleMode: "linear",
    });
    this.texture = new Texture({ source: this.source });
  }

  add(
    text: string,
    font: string,
    fontSize: number,
    resolution: number,
    sdf: boolean,
  ): GlyphEntry | null {
    if (text.trim().length === 0) return null;
    this.context.font = font;
    this.context.textBaseline = "alphabetic";
    const range = sdf ? Math.max(2, Math.round(fontSize * 0.18 * resolution)) : 0;
    const padding = sdf ? Math.max(PADDING, range + 1) : PADDING;
    const metrics = this.context.measureText(text);
    const ascent = Math.ceil(
      metrics.actualBoundingBoxAscent || metrics.fontBoundingBoxAscent || fontSize * 0.8,
    );
    const descent = Math.ceil(
      metrics.actualBoundingBoxDescent || metrics.fontBoundingBoxDescent || fontSize * 0.2,
    );
    const width = Math.max(1, Math.ceil(metrics.width) + padding * 2);
    const height = Math.max(1, ascent + descent + padding * 2);
    if (width > ATLAS_SIZE || height > ATLAS_SIZE) return null;
    if (this.cursorX + width > ATLAS_SIZE) {
      this.cursorX = 0;
      this.cursorY += this.rowHeight;
      this.rowHeight = 0;
    }
    if (this.cursorY + height > ATLAS_SIZE) return null;

    const pixelX = this.cursorX * resolution;
    const pixelY = this.cursorY * resolution;
    const pixelWidth = width * resolution;
    const pixelHeight = height * resolution;
    const glyphCanvas = document.createElement("canvas");
    glyphCanvas.width = pixelWidth;
    glyphCanvas.height = pixelHeight;
    const glyphContext = glyphCanvas.getContext("2d", { willReadFrequently: true })!;
    glyphContext.fillStyle = "#ffffff";
    glyphContext.font = scaleFont(font, resolution);
    glyphContext.textBaseline = "alphabetic";
    glyphContext.fillText(text, padding * resolution, (padding + ascent) * resolution);

    if (sdf) {
      const image = glyphContext.getImageData(0, 0, pixelWidth, pixelHeight);
      writeSignedDistance(image, range);
      glyphContext.putImageData(image, 0, 0);
    }
    this.context.drawImage(glyphCanvas, pixelX, pixelY);
    this.dirty = true;

    const entry: GlyphEntry = {
      atlas: this,
      offsetX: -padding,
      offsetY: -padding - ascent,
      width,
      height,
      u0: pixelX / this.canvas.width,
      v0: pixelY / this.canvas.height,
      u1: (pixelX + pixelWidth) / this.canvas.width,
      v1: (pixelY + pixelHeight) / this.canvas.height,
    };
    this.cursorX += width;
    this.rowHeight = Math.max(this.rowHeight, height);
    return entry;
  }

  commit(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.source.update();
  }
}

function writeSignedDistance(image: ImageData, range: number): void {
  const { data, width, height } = image;
  const count = width * height;
  const inside = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    inside[index] = data[index * 4 + 3] >= 128 ? 1 : 0;
  }
  const outsideDistance = distanceTransform(inside, width, height, 0);
  const insideDistance = distanceTransform(inside, width, height, 1);
  const limit = range * 2;
  for (let index = 0; index < count; index += 1) {
    const signed = inside[index]
      ? Math.min(outsideDistance[index], range)
      : -Math.min(insideDistance[index], range);
    const alpha = Math.max(0, Math.min(255, Math.round(((signed + range) / limit) * 255)));
    data[index * 4] = 255;
    data[index * 4 + 1] = 255;
    data[index * 4 + 2] = 255;
    data[index * 4 + 3] = alpha;
  }
}

function distanceTransform(
  mask: Uint8Array,
  width: number,
  height: number,
  target: 0 | 1,
): Float32Array {
  const large = width + height;
  const distance = new Float32Array(width * height);
  for (let index = 0; index < distance.length; index += 1) {
    distance[index] = mask[index] === target ? 0 : large;
  }
  const diagonal = Math.SQRT2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      let value = distance[index];
      if (x > 0) value = Math.min(value, distance[index - 1] + 1);
      if (y > 0) value = Math.min(value, distance[index - width] + 1);
      if (x > 0 && y > 0) value = Math.min(value, distance[index - width - 1] + diagonal);
      if (x + 1 < width && y > 0) value = Math.min(value, distance[index - width + 1] + diagonal);
      distance[index] = value;
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const index = y * width + x;
      let value = distance[index];
      if (x + 1 < width) value = Math.min(value, distance[index + 1] + 1);
      if (y + 1 < height) value = Math.min(value, distance[index + width] + 1);
      if (x + 1 < width && y + 1 < height) value = Math.min(value, distance[index + width + 1] + diagonal);
      if (x > 0 && y + 1 < height) value = Math.min(value, distance[index + width - 1] + diagonal);
      distance[index] = value;
    }
  }
  return distance;
}

export class GlyphAtlasManager {
  private atlases: GlyphAtlas[] = [];
  private cache = new Map<string, GlyphEntry | null>();
  private nextId = 1;

  glyph(
    text: string,
    font: string,
    fontSize: number,
    resolution: number,
    sdf: boolean,
  ): GlyphEntry | null {
    if (text.trim().length === 0) return null;
    const key = `${font}\u0000${text}\u0000${resolution}\u0000${sdf ? 1 : 0}`;
    if (this.cache.has(key)) return this.cache.get(key) ?? null;
    let atlas = this.atlases[this.atlases.length - 1];
    let entry: GlyphEntry | null = null;
    let attempts = 0;
    while (!entry && attempts < 2) {
      if (!atlas) {
        atlas = new GlyphAtlas(this.nextId, resolution);
        this.nextId += 1;
        this.atlases.push(atlas);
      }
      entry = atlas.add(text, font, fontSize, resolution, sdf);
      if (!entry) {
        atlas = new GlyphAtlas(this.nextId, resolution);
        this.nextId += 1;
        this.atlases.push(atlas);
      }
      attempts += 1;
    }
    this.cache.set(key, entry);
    return entry;
  }

  commit(): void {
    for (const atlas of this.atlases) atlas.commit();
  }
}

export const glyphAtlases = new GlyphAtlasManager();
