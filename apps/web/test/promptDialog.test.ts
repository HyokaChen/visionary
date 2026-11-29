import { mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PromptDialog from "@/components/PromptDialog.vue";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true;
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  });
});

describe("PromptDialog", () => {
  it("submits the edited value once and closes through the v-model", async () => {
    const wrapper = mount(PromptDialog, {
      props: { open: true, value: "Old", title: "Rename view", label: "View name", requiresValue: true },
    });
    const input = wrapper.find("input");
    await input.setValue("Renamed");
    await wrapper.find("form").trigger("submit.prevent");
    expect(wrapper.emitted("confirm")).toEqual([["Renamed"]]);
    expect(wrapper.emitted("update:open")).toEqual([[false]]);
  });

  it("does not emit confirm for a required blank value", async () => {
    const wrapper = mount(PromptDialog, {
      props: { open: true, value: "   ", title: "Add link", label: "URL", requiresValue: true },
    });
    await wrapper.find("form").trigger("submit.prevent");
    expect(wrapper.emitted("confirm")).toBeUndefined();
  });

  it("ignores a stale close event while the dialog is open", async () => {
    const wrapper = mount(PromptDialog, {
      props: { open: true, value: "value", title: "Rename", label: "Name" },
    });
    const dialog = wrapper.find("dialog").element;
    dialog.open = true;
    dialog.dispatchEvent(new Event("close"));
    await wrapper.vm.$nextTick();
    expect(wrapper.emitted("update:open")).toBeUndefined();
  });
});
