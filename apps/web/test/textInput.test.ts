import { describe, expect, it, vi } from "vitest";
import { TextInputController, type TextInputHost } from "@visionary/pixi-editor";

function host(replaceRange = vi.fn()): TextInputHost {
  return {
    replaceRange,
    deleteBackward: vi.fn(),
    deleteForward: vi.fn(),
    handleKey: vi.fn(() => false),
    copySelectionText: vi.fn(() => ""),
    cutSelectionText: vi.fn(() => ""),
  };
}

describe("TextInputController", () => {
  it("keeps the hidden textarea out of the tab order", () => {
    const controller = new TextInputController();
    expect(controller.element.tabIndex).toBe(-1);
    controller.destroy();
  });

  it("commits an IME composition exactly once", () => {
    const controller = new TextInputController();
    const replaceRange = vi.fn();
    controller.attach(host(replaceRange));
    const element = controller.element;
    element.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
    element.dispatchEvent(new CompositionEvent("compositionupdate", { data: "你" }));
    element.dispatchEvent(new CompositionEvent("compositionend", { data: "你" }));
    expect(replaceRange).toHaveBeenCalledOnce();
    expect(replaceRange).toHaveBeenCalledWith(0, 0, "你");
    controller.destroy();
  });

  it("writes and reads the native clipboard without navigator.clipboard", () => {
    const controller = new TextInputController();
    const pasteText = vi.fn();
    controller.attach({
      ...host(),
      copySelectionText: () => "copied text",
      cutSelectionText: () => "cut text",
      pasteText,
    });
    const copied = new Map<string, string>();
    const copy = new Event("copy", { bubbles: true, cancelable: true });
    Object.defineProperty(copy, "clipboardData", {
      value: {
        setData: (type: string, value: string) => copied.set(type, value),
      },
    });
    window.dispatchEvent(copy);
    expect(copied.get("text/plain")).toBe("copied text");
    expect(copy.defaultPrevented).toBe(true);

    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", {
      value: { getData: () => "pasted text" },
    });
    window.dispatchEvent(paste);
    expect(pasteText).toHaveBeenCalledWith("pasted text");
    controller.destroy();
  });

  it("does not route keys during composition", () => {
    const controller = new TextInputController();
    const handleKey = vi.fn(() => true);
    controller.attach({ ...host(), handleKey });
    const element = controller.element;
    element.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
    element.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }));
    expect(handleKey).not.toHaveBeenCalled();
    controller.destroy();
  });
});
