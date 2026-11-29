import { mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CommandPalette from "@/components/CommandPalette.vue";
import type { EditorCommand } from "@/interaction/commands";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true; });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  });
});

describe("CommandPalette", () => {
  it("filters and executes a command without running disabled actions", async () => {
    const exportJson = vi.fn();
    const disabled = vi.fn();
    const commands: EditorCommand<unknown>[] = [
      { id: "export", title: "Export JSONL", keywords: ["download"], run: exportJson },
      { id: "apply", title: "Apply view", enabledReason: () => "No changes", run: disabled },
      { id: "library", title: "Go to library", run: vi.fn() },
    ];
    const wrapper = mount(CommandPalette, { props: { open: true, commands, context: null } });
    await wrapper.find("input").setValue("json");
    const options = wrapper.findAll("[role='option']");
    expect(options).toHaveLength(1);
    await options[0].trigger("click");
    expect(exportJson).toHaveBeenCalledOnce();
    expect(disabled).not.toHaveBeenCalled();
    expect(wrapper.emitted("update:open")?.at(-1)).toEqual([false]);
  });

  it("supports arrow navigation and Enter execution", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const commands: EditorCommand<unknown>[] = [
      { id: "first", title: "First", run: first },
      { id: "second", title: "Second", run: second },
    ];
    const wrapper = mount(CommandPalette, { props: { open: true, commands, context: null } });
    const input = wrapper.find("input");
    await input.trigger("keydown", { key: "ArrowDown" });
    await input.trigger("keydown", { key: "Enter" });
    expect(second).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  });
});
