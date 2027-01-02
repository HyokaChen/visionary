import { describe, expect, it } from "vitest";
import { slideTransitionFrame } from "../src/index.js";

const base = { x: 100, y: 50, scale: 1 };

describe("slide transition frames", () => {
  it("keeps none static", () => {
    expect(slideTransitionFrame("none", 1, 0, base)).toEqual({
      x: 100,
      y: 50,
      scale: 1,
      alpha: 1,
      wipe: 1,
    });
  });

  it("fades from transparent to opaque", () => {
    expect(slideTransitionFrame("fade", 1, 0, base).alpha).toBe(0);
    expect(slideTransitionFrame("fade", 1, 1, base).alpha).toBe(1);
  });

  it("slides in from the navigation direction", () => {
    const forward = slideTransitionFrame("slide", 1, 0, base);
    const backward = slideTransitionFrame("slide", -1, 0, base);
    expect(forward.x).toBeGreaterThan(base.x);
    expect(backward.x).toBeLessThan(base.x);
    expect(slideTransitionFrame("slide", 1, 1, base).x).toBe(base.x);
  });

  it("zooms up to the final scale", () => {
    const start = slideTransitionFrame("zoom", 1, 0, base);
    const end = slideTransitionFrame("zoom", 1, 1, base);
    expect(start.scale).toBeCloseTo(0.93, 6);
    expect(start.alpha).toBe(0);
    expect(end.scale).toBe(1);
    expect(end.alpha).toBe(1);
  });

  it("rises into place and wipes horizontally", () => {
    expect(slideTransitionFrame("rise", 1, 0, base).y).toBeGreaterThan(base.y);
    expect(slideTransitionFrame("rise", 1, 1, base).y).toBe(base.y);
    expect(slideTransitionFrame("wipe", 1, 0, base).wipe).toBe(0);
    expect(slideTransitionFrame("wipe", 1, 1, base).wipe).toBe(1);
  });

  it("clamps progress outside the animation window", () => {
    expect(slideTransitionFrame("fade", 1, -2, base).alpha).toBe(0);
    expect(slideTransitionFrame("fade", 1, 4, base).alpha).toBe(1);
  });
});
