export type SlideTransitionKind = "none" | "fade" | "slide" | "zoom" | "rise" | "wipe";

export interface SlideTransitionBase {
  x: number;
  y: number;
  scale: number;
}

export interface SlideTransitionFrame {
  x: number;
  y: number;
  scale: number;
  alpha: number;
  /** Horizontal reveal fraction for wipe; 1 means fully visible. */
  wipe: number;
}

const SLIDE_OFFSET = 84;
const RISE_OFFSET = 36;
const ZOOM_START = 0.93;

/**
 * Pure frame for the incoming slide. Keeping the easing and per-transition
 * offsets here makes the canvas loop trivial and the motion testable.
 */
export function slideTransitionFrame(
  transition: SlideTransitionKind,
  direction: -1 | 0 | 1,
  progress: number,
  base: SlideTransitionBase,
): SlideTransitionFrame {
  const clamped = Math.min(1, Math.max(0, progress));
  const eased = 1 - (1 - clamped) ** 3;
  const frame: SlideTransitionFrame = {
    x: base.x,
    y: base.y,
    scale: base.scale,
    alpha: 1,
    wipe: 1,
  };
  if (transition === "none") return frame;
  if (transition === "fade") {
    frame.alpha = eased;
  } else if (transition === "slide") {
    frame.x = base.x + direction * SLIDE_OFFSET * (1 - eased);
    frame.alpha = 0.2 + 0.8 * eased;
  } else if (transition === "zoom") {
    frame.scale = base.scale * (ZOOM_START + (1 - ZOOM_START) * eased);
    frame.alpha = eased;
  } else if (transition === "rise") {
    frame.y = base.y + RISE_OFFSET * (1 - eased);
    frame.alpha = eased;
  } else if (transition === "wipe") {
    frame.wipe = eased;
  }
  return frame;
}
