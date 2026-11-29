import { describe, expect, it, vi } from "vitest";
import { CommandRegistry, type EditorCommand } from "@/interaction/commands";

describe("CommandRegistry", () => {
  const context = { selected: true, saved: false };

  it("filters commands by context, title and keywords", () => {
    const commands: EditorCommand<typeof context>[] = [
      { id: "delete", title: "Delete block", keywords: ["remove"], when: (value) => value.selected, run: vi.fn() },
      { id: "save", title: "Save view", when: (value) => !value.saved, run: vi.fn() },
      { id: "present", title: "Present", run: vi.fn() },
    ];
    const registry = new CommandRegistry(commands);
    expect(registry.visible(context).map((command) => command.id)).toEqual(["delete", "save", "present"]);
    expect(registry.visible(context, "remove").map((command) => command.id)).toEqual(["delete"]);
    expect(registry.visible({ selected: false, saved: true }).map((command) => command.id)).toEqual(["present"]);
  });

  it("rejects duplicate ids and disabled execution", async () => {
    const run = vi.fn();
    const command: EditorCommand<typeof context> = { id: "apply", title: "Apply", enabledReason: (value) => value.saved ? "Already saved" : null, run };
    const registry = new CommandRegistry([command]);
    expect(() => registry.register(command)).toThrow("Duplicate command id");
    expect(await registry.run("apply", { selected: true, saved: true })).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(await registry.run("apply", context)).toBe(true);
    expect(run).toHaveBeenCalledOnce();
  });
});
