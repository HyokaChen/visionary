import { afterEach, describe, expect, it } from "vitest";
import { syncViewport } from "../src/viewport";

const originalViewport = Object.getOwnPropertyDescriptor(window, "visualViewport");
const originalInnerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");

function setViewport(height: number, offsetTop: number, scale = 1) {
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: { height, offsetTop, scale },
  });
}

afterEach(() => {
  if (originalViewport) Object.defineProperty(window, "visualViewport", originalViewport);
  else Reflect.deleteProperty(window, "visualViewport");
  if (originalInnerHeight) {
    Object.defineProperty(window, "innerHeight", originalInnerHeight);
  }
  document.documentElement.removeAttribute("style");
});

describe("syncViewport", () => {
  it("reports the keyboard inset from the iOS visual viewport", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    setViewport(500, 0);
    syncViewport();

    const style = document.documentElement.style;
    expect(style.getPropertyValue("--visual-viewport-height")).toBe("500px");
    expect(style.getPropertyValue("--visual-viewport-top")).toBe("0px");
    expect(style.getPropertyValue("--keyboard-inset")).toBe("344px");
  });

  it("accounts for a scrolled visual viewport", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    setViewport(500, 20);
    syncViewport();

    expect(
      document.documentElement.style.getPropertyValue("--keyboard-inset"),
    ).toBe("324px");
  });

  it("does not treat pinch zoom as a keyboard", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    setViewport(400, 0, 2);
    syncViewport();

    expect(
      document.documentElement.style.getPropertyValue("--keyboard-inset"),
    ).toBe("0px");
  });

  it("falls back to the layout viewport when visualViewport is absent", () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 700 });
    Reflect.deleteProperty(window, "visualViewport");
    syncViewport();

    const style = document.documentElement.style;
    expect(style.getPropertyValue("--visual-viewport-height")).toBe("700px");
    expect(style.getPropertyValue("--keyboard-inset")).toBe("0px");
  });
});
