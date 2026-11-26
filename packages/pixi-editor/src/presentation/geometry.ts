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
