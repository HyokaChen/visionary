import type { Transform } from "@visionary/core";

export const MIN_PRESENTATION_ZOOM = 0.05;
export const MAX_PRESENTATION_ZOOM = 4;
export const DRAG_THRESHOLD = 3;

export interface ViewportRect {
  scale: number;
  x: number;
  y: number;
}

export interface FitViewportInput {
  width: number;
  height: number;
  railWidth: number;
  inspectorWidth: number;
  bottomHeight?: number;
  presenting?: boolean;
  compact?: boolean;
  slideWidth?: number;
  slideHeight?: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Computes the automatic fit for the editing stage or the read-only
 * presentation stage. User zoom/pan is deliberately kept out of this helper:
 * the editor stores it separately so a Loro refresh never resets it.
 */
export function computeFitViewport(input: FitViewportInput): ViewportRect {
  const width = Math.max(1, input.width);
  const height = Math.max(1, input.height);
  const slideWidth = input.slideWidth ?? 1280;
  const slideHeight = input.slideHeight ?? 720;
  if (input.presenting) {
    const availableWidth = Math.max(1, width - 48);
    const availableHeight = Math.max(1, height - 48);
    const scale = clamp(
      Math.min(availableWidth / slideWidth, availableHeight / slideHeight),
      MIN_PRESENTATION_ZOOM,
      MAX_PRESENTATION_ZOOM,
    );
    return {
      scale,
      x: (width - slideWidth * scale) / 2,
      y: (height - slideHeight * scale) / 2,
    };
  }
  const compact = input.compact === true;
  const railWidth = compact ? 0 : Math.max(0, input.railWidth);
  const inspectorWidth = compact ? 0 : Math.max(0, input.inspectorWidth);
  const rightEdge = Math.max(railWidth + 1, width - inspectorWidth);
  const availableWidth = compact
    ? Math.max(160, width - 32)
    : Math.max(160, rightEdge - railWidth - 116);
  const availableHeight = Math.max(
    160,
    height - (compact ? 124 : 140) - Math.max(0, input.bottomHeight ?? 0),
  );
  const scale = clamp(
    Math.min(availableWidth / slideWidth, availableHeight / slideHeight),
    MIN_PRESENTATION_ZOOM,
    MAX_PRESENTATION_ZOOM,
  );
  return {
    scale,
    x: compact
      ? (width - slideWidth * scale) / 2
      : railWidth + Math.max(20, (rightEdge - railWidth - slideWidth * scale) / 2),
    y: compact ? 100 : 88,
  };
}

/** Zooms around a screen point, keeping the slide point under it fixed. */
export function zoomViewportAt(
  view: ViewportRect,
  point: Point,
  factor: number,
  min = MIN_PRESENTATION_ZOOM,
  max = MAX_PRESENTATION_ZOOM,
): ViewportRect {
  const scale = clamp(view.scale * factor, min, max);
  const slideX = (point.x - view.x) / view.scale;
  const slideY = (point.y - view.y) / view.scale;
  return {
    scale,
    x: point.x - slideX * scale,
    y: point.y - slideY * scale,
  };
}

/** Pans the view by a screen-space delta without changing zoom. */
export function panViewport(view: ViewportRect, dx: number, dy: number): ViewportRect {
  return { scale: view.scale, x: view.x + dx, y: view.y + dy };
}

/**
 * Bounds for a click-or-drag insertion. A click places the default frame with
 * its top-left at the pointer and keeps it fully inside the slide; a drag uses
 * the dragged rectangle with a one-pixel minimum.
 */
export function insertionTransform(
  start: Point,
  current: Point,
  defaultSize: Size,
  dragged: boolean,
  slideWidth = 1280,
  slideHeight = 720,
): Transform {
  if (!dragged) {
    const width = Math.min(defaultSize.width, slideWidth);
    const height = Math.min(defaultSize.height, slideHeight);
    return {
      x: clamp(start.x, 0, slideWidth - width),
      y: clamp(start.y, 0, slideHeight - height),
      width,
      height,
      rotation: 0,
      flipX: false,
      flipY: false,
    };
  }
  const fromX = clamp(start.x, 0, slideWidth);
  const fromY = clamp(start.y, 0, slideHeight);
  const toX = clamp(current.x, 0, slideWidth);
  const toY = clamp(current.y, 0, slideHeight);
  return {
    x: Math.min(fromX, toX),
    y: Math.min(fromY, toY),
    width: Math.max(1, Math.abs(toX - fromX)),
    height: Math.max(1, Math.abs(toY - fromY)),
    rotation: 0,
    flipX: false,
    flipY: false,
  };
}
