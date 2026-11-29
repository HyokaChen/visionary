export interface EditorCommand<C> {
  id: string;
  title: string;
  keywords?: readonly string[];
  shortcut?: string;
  when?(context: C): boolean;
  enabledReason?(context: C): string | null;
  run(context: C): void | Promise<void>;
}

export class CommandRegistry<C> {
  private readonly commands = new Map<string, EditorCommand<C>>();

  constructor(commands: readonly EditorCommand<C>[] = []) {
    for (const command of commands) this.register(command);
  }

  register(command: EditorCommand<C>): void {
    if (this.commands.has(command.id)) throw new Error(`Duplicate command id: ${command.id}`);
    this.commands.set(command.id, command);
  }

  visible(context: C, query = ""): EditorCommand<C>[] {
    const normalized = query.trim().toLocaleLowerCase();
    return [...this.commands.values()].filter((command) => {
      if (command.when && !command.when(context)) return false;
      if (!normalized) return true;
      return [command.title, ...(command.keywords ?? [])]
        .some((value) => value.toLocaleLowerCase().includes(normalized));
    });
  }

  async run(id: string, context: C): Promise<boolean> {
    const command = this.commands.get(id);
    if (!command || (command.when && !command.when(context))) return false;
    if (command.enabledReason?.(context)) return false;
    await command.run(context);
    return true;
  }
}
