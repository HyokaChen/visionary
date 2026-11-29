import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";
import { menuDirective, shouldUseGlobalShortcut, toolbarDirective } from "@/interaction/keyboard";

describe("keyboard interaction", () => {
  it("keeps global shortcuts out of editable controls and IME composition", () => {
    const input = document.createElement("input");
    let keydown: KeyboardEvent | null = null;
    input.addEventListener("keydown", (event) => { keydown = event; });
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "k", bubbles: true }));
    expect(keydown).not.toBeNull();
    expect(shouldUseGlobalShortcut(keydown!)).toBe(false);

    const composition = new KeyboardEvent("keydown", { key: "k" });
    Object.defineProperty(composition, "isComposing", { value: true });
    expect(shouldUseGlobalShortcut(composition)).toBe(false);
  });

  it("provides one toolbar tab stop and wraps arrow navigation", async () => {
    const wrapper = mount({
      template: `<div v-toolbar role="toolbar" aria-label="Formatting">
        <button type="button">Bold</button>
        <span role="separator"></span>
        <button type="button">Italic</button>
        <button type="button">Link</button>
      </div>`,
    }, { global: { directives: { toolbar: toolbarDirective } }, attachTo: document.body });
    const bar = wrapper.element;
    const buttons = wrapper.findAll("button").map((button) => button.element);
    expect(bar.getAttribute("focusgroup")).toBe("toolbar wrap");
    expect(buttons.map((button) => button.tabIndex)).toEqual([0, -1, -1]);

    buttons[0].focus();
    await wrapper.vm.$nextTick();
    await wrapper.trigger("keydown", { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons[1]);
    expect(buttons.map((button) => button.tabIndex)).toEqual([-1, 0, -1]);

    await wrapper.trigger("keydown", { key: "End" });
    expect(document.activeElement).toBe(buttons[2]);
    await wrapper.trigger("keydown", { key: "ArrowRight" });
    expect(document.activeElement).toBe(buttons[0]);

    const tab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
    bar.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    wrapper.unmount();
  });

  it("adds menu semantics to dynamic items and navigates them", async () => {
    const wrapper = mount({
      data: () => ({ items: ["First"] }),
      template: `<div v-menu aria-label="Actions"><button v-for="item in items" :key="item" type="button">{{ item }}</button></div>`,
    }, { global: { directives: { menu: menuDirective } }, attachTo: document.body });
    await wrapper.setData({ items: ["First", "Second"] });
    const buttons = wrapper.findAll("button").map((button) => button.element);
    expect(buttons.map((button) => button.getAttribute("role"))).toEqual(["menuitem", "menuitem"]);
    buttons[0].focus();
    await wrapper.trigger("keydown", { key: "ArrowDown" });
    expect(document.activeElement).toBe(buttons[1]);
    await wrapper.trigger("keydown", { key: "Home" });
    expect(document.activeElement).toBe(buttons[0]);
    wrapper.unmount();
  });
});
