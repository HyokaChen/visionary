import type { Transform } from "@visionary/core";

export interface Matrix2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const IDENTITY: Matrix2D = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

export function multiply(left: Matrix2D, right: Matrix2D): Matrix2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    e: left.a * right.e + left.c * right.f + left.e,
    f: left.b * right.e + left.d * right.f + left.f,
  };
}

export function invert(matrix: Matrix2D): Matrix2D {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
  if (Math.abs(determinant) < 1e-12) {
    return { ...IDENTITY };
  }
  const inverse = 1 / determinant;
  return {
    a: matrix.d * inverse,
    b: -matrix.b * inverse,
    c: -matrix.c * inverse,
    d: matrix.a * inverse,
    e: (matrix.c * matrix.f - matrix.d * matrix.e) * inverse,
    f: (matrix.b * matrix.e - matrix.a * matrix.f) * inverse,
  };
}

export function applyMatrix(matrix: Matrix2D, point: { x: number; y: number }): { x: number; y: number } {
  return {
    x: matrix.a * point.x + matrix.c * point.y + matrix.e,
    y: matrix.b * point.x + matrix.d * point.y + matrix.f,
  };
}

export function translation(x: number, y: number): Matrix2D {
  return { a: 1, b: 0, c: 0, d: 1, e: x, f: y };
}

export function rotation(degrees: number): Matrix2D {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
}

export function scaling(x: number, y: number): Matrix2D {
  return { a: x, b: 0, c: 0, d: y, e: 0, f: 0 };
}

export function localMatrix(
  transform: Transform,
  naturalWidth: number = transform.width,
  naturalHeight: number = transform.height,
): Matrix2D {
  const safeNaturalWidth = naturalWidth > 0 ? naturalWidth : 1;
  const safeNaturalHeight = naturalHeight > 0 ? naturalHeight : 1;
  let matrix = translation(
    transform.x + transform.width / 2,
    transform.y + transform.height / 2,
  );
  matrix = multiply(matrix, rotation(transform.rotation));
  matrix = multiply(
    matrix,
    scaling(
      (transform.flipX ? -1 : 1) * (transform.width / safeNaturalWidth),
      (transform.flipY ? -1 : 1) * (transform.height / safeNaturalHeight),
    ),
  );
  matrix = multiply(matrix, translation(-safeNaturalWidth / 2, -safeNaturalHeight / 2));
  return matrix;
}

export function worldMatrix(parentWorld: Matrix2D, local: Matrix2D): Matrix2D {
  return multiply(parentWorld, local);
}

export function corners(transform: Transform): { x: number; y: number }[] {
  return [
    { x: transform.x, y: transform.y },
    { x: transform.x + transform.width, y: transform.y },
    { x: transform.x + transform.width, y: transform.y + transform.height },
    { x: transform.x, y: transform.y + transform.height },
  ];
}

export function transformedAabb(matrix: Matrix2D, width: number, height: number): Bounds {
  const points = [
    applyMatrix(matrix, { x: 0, y: 0 }),
    applyMatrix(matrix, { x: width, y: 0 }),
    applyMatrix(matrix, { x: width, y: height }),
    applyMatrix(matrix, { x: 0, y: height }),
  ];
  return {
    minX: Math.min(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxX: Math.max(...points.map((point) => point.x)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

export function pointInRect(point: { x: number; y: number }, width: number, height: number): boolean {
  return point.x >= 0 && point.y >= 0 && point.x <= width && point.y <= height;
}

export function localPoint(matrix: Matrix2D, worldPoint: { x: number; y: number }): { x: number; y: number } {
  return applyMatrix(invert(matrix), worldPoint);
}

export function normalizeRotation(degrees: number): number {
  const value = degrees % 360;
  return value < 0 ? value + 360 : value;
}

/** Rotation snapping used by the canvas rotate handle. */
export function snapRotation(
  degrees: number,
  step = 15,
  tolerance = 4,
  hard = false,
): number {
  const normalized = normalizeRotation(degrees);
  const safeStep = step > 0 ? step : 15;
  const nearest = Math.round(normalized / safeStep) * safeStep;
  if (!hard && Math.abs(normalized - nearest) > Math.max(0, tolerance)) return normalized;
  return normalizeRotation(nearest);
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ContainRect {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

/** The rect a source image occupies inside a frame with `contain` scaling. */
export function containRect(
  sourceWidth: number,
  sourceHeight: number,
  frameWidth: number,
  frameHeight: number,
): ContainRect {
  const sourceW = Math.max(1, sourceWidth);
  const sourceH = Math.max(1, sourceHeight);
  const scale = Math.min(frameWidth / sourceW, frameHeight / sourceH);
  const width = sourceW * scale;
  const height = sourceH * scale;
  return { x: (frameWidth - width) / 2, y: (frameHeight - height) / 2, width, height, scale };
}

/**
 * The source rect that `cover` currently shows. Used as the starting crop so
 * entering crop mode does not jump the image.
 */
export function coverCrop(
  sourceWidth: number,
  sourceHeight: number,
  frameWidth: number,
  frameHeight: number,
): CropRect {
  const sourceAspect = Math.max(1, sourceWidth) / Math.max(1, sourceHeight);
  const frameAspect = frameWidth / Math.max(1, frameHeight);
  if (sourceAspect > frameAspect) {
    const width = frameAspect / sourceAspect;
    return { x: (1 - width) / 2, y: 0, width, height: 1 };
  }
  const height = sourceAspect / frameAspect;
  return { x: 0, y: (1 - height) / 2, width: 1, height };
}

export function clampCrop(crop: CropRect): CropRect {
  const width = Math.min(1, Math.max(0.01, crop.width));
  const height = Math.min(1, Math.max(0.01, crop.height));
  return {
    x: Math.min(1 - width, Math.max(0, crop.x)),
    y: Math.min(1 - height, Math.max(0, crop.y)),
    width,
    height,
  };
}

export function moveCrop(crop: CropRect, dx: number, dy: number): CropRect {
  return clampCrop({ ...crop, x: crop.x + dx, y: crop.y + dy });
}

/**
 * Resizes a crop rect from one corner while keeping the frame aspect ratio.
 * `point` is normalized to the full source image.
 */
export function resizeCrop(
  crop: CropRect,
  corner: "nw" | "ne" | "se" | "sw",
  point: { x: number; y: number },
  aspect: number,
  minSize = 0.04,
): CropRect {
  const safeAspect = aspect > 0 ? aspect : 1;
  const east = corner.includes("e");
  const south = corner.includes("s");
  const anchorX = east ? crop.x : crop.x + crop.width;
  const anchorY = south ? crop.y : crop.y + crop.height;
  const availableWidth = east ? 1 - anchorX : anchorX;
  const availableHeight = south ? 1 - anchorY : anchorY;
  const maxWidth = Math.max(0.01, Math.min(availableWidth, availableHeight * safeAspect));
  const requested = Math.max(
    Math.abs(point.x - anchorX),
    Math.abs(point.y - anchorY) * safeAspect,
  );
  const width = Math.min(maxWidth, Math.max(Math.max(0.01, minSize), requested));
  const height = width / safeAspect;
  return clampCrop({
    x: east ? anchorX : anchorX - width,
    y: south ? anchorY : anchorY - height,
    width,
    height,
  });
}

export type ResizeHandle =
  | "nw"
  | "n"
  | "ne"
  | "e"
  | "se"
  | "s"
  | "sw"
  | "w"
  | "rotate";

export interface ResizeOptions {
  /** Expand or contract around the rect center instead of the opposite edge. */
  fromCenter?: boolean;
  /** Keep the original width/height ratio for corner handles. */
  preserveAspect?: boolean;
  minSize?: number;
}

/**
 * Resizes an axis-aligned rect. Screen-space deltas are applied directly;
 * callers that need rotated objects use {@link resizeTransform} instead.
 */
export function resizeBounds(
  bounds: Bounds,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  options: ResizeOptions = {},
): Bounds {
  if (handle === "rotate") return { ...bounds };
  const minSize = Math.max(1, options.minSize ?? 1);
  const startWidth = Math.max(minSize, bounds.maxX - bounds.minX);
  const startHeight = Math.max(minSize, bounds.maxY - bounds.minY);
  const west = handle.includes("w");
  const east = handle.includes("e");
  const north = handle.includes("n");
  const south = handle.includes("s");
  const axis = (delta: number): number => (options.fromCenter ? delta * 2 : delta);

  let width = startWidth + (east ? axis(dx) : 0) - (west ? axis(dx) : 0);
  let height = startHeight + (south ? axis(dy) : 0) - (north ? axis(dy) : 0);
  width = Math.max(minSize, width);
  height = Math.max(minSize, height);

  if (options.preserveAspect && (west || east) && (north || south)) {
    const ratio = startWidth / startHeight;
    const widthFromHeight = height * ratio;
    if (Math.abs(width - startWidth) >= Math.abs(widthFromHeight - startWidth)) {
      height = width / ratio;
    } else {
      width = widthFromHeight;
    }
    width = Math.max(minSize, width);
    height = Math.max(minSize, height);
  }

  let minX = bounds.minX;
  let minY = bounds.minY;
  if (options.fromCenter && (west || east)) minX = bounds.minX + startWidth / 2 - width / 2;
  else if (west) minX = bounds.maxX - width;
  if (options.fromCenter && (north || south)) minY = bounds.minY + startHeight / 2 - height / 2;
  else if (north) minY = bounds.maxY - height;
  return { minX, minY, maxX: minX + width, maxY: minY + height };
}

/**
 * Resizes a canvas transform in its own rotated frame. The input deltas are
 * slide-space, so dragging a rotated east handle changes width along the
 * object's local x axis rather than the screen x axis.
 */
export function resizeTransform(
  transform: Transform,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  options: ResizeOptions = {},
): Transform {
  if (handle === "rotate") return { ...transform };
  const minSize = Math.max(1, options.minSize ?? 1);
  const radians = (transform.rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const localDx = dx * cos + dy * sin;
  const localDy = -dx * sin + dy * cos;
  const startWidth = Math.max(minSize, transform.width);
  const startHeight = Math.max(minSize, transform.height);
  const west = handle.includes("w");
  const east = handle.includes("e");
  const north = handle.includes("n");
  const south = handle.includes("s");
  const axis = (delta: number): number => (options.fromCenter ? delta * 2 : delta);

  let width = startWidth + (east ? axis(localDx) : 0) - (west ? axis(localDx) : 0);
  let height = startHeight + (south ? axis(localDy) : 0) - (north ? axis(localDy) : 0);
  width = Math.max(minSize, width);
  height = Math.max(minSize, height);

  if (options.preserveAspect && (west || east) && (north || south)) {
    const ratio = startWidth / startHeight;
    const widthFromHeight = height * ratio;
    if (Math.abs(width - startWidth) >= Math.abs(widthFromHeight - startWidth)) {
      height = width / ratio;
    } else {
      width = widthFromHeight;
    }
    width = Math.max(minSize, width);
    height = Math.max(minSize, height);
  }

  const shiftLocalX =
    options.fromCenter && (west || east)
      ? (startWidth - width) / 2
      : west
        ? startWidth - width
        : 0;
  const shiftLocalY =
    options.fromCenter && (north || south)
      ? (startHeight - height) / 2
      : north
        ? startHeight - height
        : 0;
  return {
    ...transform,
    x: transform.x + shiftLocalX * cos - shiftLocalY * sin,
    y: transform.y + shiftLocalX * sin + shiftLocalY * cos,
    width,
    height,
  };
}
