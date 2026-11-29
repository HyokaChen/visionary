import type { TextFlowType } from "@visionary/core";
import type {
  DocumentEditor,
  DocumentUiState,
  SlashOptionId,
} from "@/editor/DocumentEditor";
import { CommandRegistry, type EditorCommand } from "./commands";

export interface DocumentCommandContext {
  editor: DocumentEditor;
  state: DocumentUiState;
  targetBlockId: string | null;
  targetMode: "selection" | "single-block";
  notify: (message: string) => void;
  openLinkDialog: () => void;
  copyBlockLink: (blockId: string) => Promise<void> | void;
}

export interface TurnIntoOption {
  type: TextFlowType | "todo";
  label: string;
  shortcut: string;
}

/** Turn-into never includes divider/database: those are insertion-only blocks. */
export const TURN_INTO_OPTIONS: readonly TurnIntoOption[] = [
  { type: "paragraph", label: "Text", shortcut: "/text" },
  { type: "heading1", label: "Heading 1", shortcut: "/h1" },
  { type: "heading2", label: "Heading 2", shortcut: "/h2" },
  { type: "heading3", label: "Heading 3", shortcut: "/h3" },
  { type: "bulleted", label: "Bulleted list", shortcut: "/bullet" },
  { type: "numbered", label: "Numbered list", shortcut: "/number" },
  { type: "todo", label: "To-do", shortcut: "/todo" },
  { type: "quote", label: "Quote", shortcut: "/quote" },
  { type: "code", label: "Code", shortcut: "/code" },
];

const CONVERTIBLE_TYPES = new Set<string>(TURN_INTO_OPTIONS.map((option) => option.type));

export function isConvertibleBlockType(type: string | null | undefined): boolean {
  return typeof type === "string" && CONVERTIBLE_TYPES.has(type);
}

export function hasTextRange(state: DocumentUiState): boolean {
  return state.selectionKind === "text" && state.selectedCharacters > 0;
}

export function hasBlockSelection(state: DocumentUiState): boolean {
  return state.selectionKind === "blocks" && state.selectedBlockIds.length > 0;
}

export function canCopySelection(state: DocumentUiState): boolean {
  return hasBlockSelection(state) || (state.selectionKind !== "blocks" && state.selectedCharacters > 0);
}

export function canPasteSelection(state: DocumentUiState): boolean {
  return state.selectionKind === "text" || state.selectionKind === "title";
}

export function canTurnIntoSelection(state: DocumentUiState): boolean {
  if (state.selectionKind === "title" || !isConvertibleBlockType(state.blockType)) return false;
  return state.selectionKind !== "none" || state.editing;
}

export interface TextColorOption {
  value: string;
  label: string;
  commandId: string;
}

export const TEXT_COLOR_OPTIONS: readonly TextColorOption[] = [
  { value: "#0a1d08", label: "Forest ink" },
  { value: "#6b7860", label: "Sage gray" },
  { value: "#2b6b5e", label: "Deep teal" },
  { value: "#4a6d47", label: "Sage leaf" },
  { value: "#991e4b", label: "Crimson" },
  { value: "#80581c", label: "Amber" },
  { value: "#c27c93", label: "Rose clay" },
].map((color) => ({
  ...color,
  commandId: `document.text.color.${color.value.slice(1)}`,
}));

const SLASH_IDS: readonly SlashOptionId[] = [
  "paragraph",
  "heading1",
  "heading2",
  "heading3",
  "bulleted",
  "numbered",
  "todo",
  "quote",
  "code",
  "divider",
  "database",
];

export const SLASH_COMMAND_IDS: Record<SlashOptionId, string> = Object.fromEntries(
  SLASH_IDS.map((id) => [id, `document.slash.${id}`]),
) as Record<SlashOptionId, string>;

function commandForSlash(id: SlashOptionId): EditorCommand<DocumentCommandContext> {
  return {
    id: SLASH_COMMAND_IDS[id],
    title: `Insert ${id}`,
    keywords: ["slash", "insert", id],
    when: (context) => context.state.slash !== null,
    run: (context) => {
      context.editor.chooseSlashById(id);
    },
  };
}

function isConvertibleContext(context: DocumentCommandContext): boolean {
  if (context.targetMode === "single-block") {
    return isConvertibleBlockType(
      context.targetBlockId ? context.editor.blockTypeOf(context.targetBlockId) : null,
    );
  }
  return canTurnIntoSelection(context.state);
}

const commands: EditorCommand<DocumentCommandContext>[] = [
  ...TURN_INTO_OPTIONS.map((option): EditorCommand<DocumentCommandContext> => ({
    id: `document.block.turnInto.${option.type}`,
    title: option.label,
    keywords: ["turn into", option.type, option.label],
    when: (context) => isConvertibleContext(context),
    run: (context) => {
      if (context.targetMode === "single-block" && context.targetBlockId) {
        context.editor.convertBlock(context.targetBlockId, option.type);
      } else {
        context.editor.setBlockType(option.type);
      }
    },
  })),
  {
    id: "document.text.mark.bold",
    title: "Bold",
    keywords: ["strong"],
    shortcut: "Mod+B",
    when: (context) => hasTextRange(context.state),
    run: (context) => context.editor.toggleMark("bold"),
  },
  {
    id: "document.text.mark.italic",
    title: "Italic",
    keywords: ["emphasis"],
    shortcut: "Mod+I",
    when: (context) => hasTextRange(context.state),
    run: (context) => context.editor.toggleMark("italic"),
  },
  {
    id: "document.text.mark.underline",
    title: "Underline",
    shortcut: "Mod+U",
    when: (context) => hasTextRange(context.state),
    run: (context) => context.editor.toggleMark("underline"),
  },
  {
    id: "document.text.mark.strike",
    title: "Strikethrough",
    when: (context) => hasTextRange(context.state),
    run: (context) => context.editor.toggleMark("strike"),
  },
  {
    id: "document.text.mark.code",
    title: "Inline code",
    shortcut: "Mod+E",
    when: (context) => hasTextRange(context.state),
    run: (context) => context.editor.toggleMark("code"),
  },
  {
    id: "document.text.link",
    title: "Link",
    keywords: ["url", "href"],
    shortcut: "Mod+K",
    when: (context) => hasTextRange(context.state),
    run: (context) => context.openLinkDialog(),
  },
  {
    id: "document.text.clearFormatting",
    title: "Clear formatting",
    keywords: ["remove", "format", "plain"],
    when: (context) => hasTextRange(context.state),
    run: (context) => context.editor.clearTextFormatting(),
  },
  ...TEXT_COLOR_OPTIONS.map((color): EditorCommand<DocumentCommandContext> => ({
    id: color.commandId,
    title: color.label,
    keywords: ["color", "text color", color.value],
    when: (context) => hasTextRange(context.state),
    run: (context) => context.editor.setTextColor(color.value),
  })),
  ...(["left", "center", "right"] as const).map((align): EditorCommand<DocumentCommandContext> => ({
    id: `document.text.align.${align}`,
    title: `Align ${align}`,
    keywords: ["align", align],
    when: (context) => {
      if (context.targetMode === "single-block") {
        return isConvertibleBlockType(
          context.targetBlockId ? context.editor.blockTypeOf(context.targetBlockId) : null,
        );
      }
      return (
        (context.state.selectionKind === "text" || context.state.selectionKind === "blocks" || context.state.editing) &&
        isConvertibleBlockType(context.state.blockType)
      );
    },
    run: (context) => context.editor.setSelectionAlign(align),
  })),
  {
    id: "document.clipboard.copy",
    title: "Copy",
    keywords: ["clipboard"],
    shortcut: "Mod+C",
    when: (context) => canCopySelection(context.state),
    run: async (context) => {
      const text = await context.editor.copySelection();
      if (!text) return;
      try {
        await writeClipboard(text);
        context.notify("Copied selection");
      } catch {
        context.notify("Clipboard unavailable");
      }
    },
  },
  {
    id: "document.clipboard.cut",
    title: "Cut",
    keywords: ["clipboard", "delete"],
    shortcut: "Mod+X",
    when: (context) => canCopySelection(context.state),
    run: async (context) => {
      const text = await context.editor.copySelection();
      if (!text) return;
      try {
        await writeClipboard(text);
      } catch {
        context.notify("Clipboard unavailable");
        return;
      }
      await context.editor.cutSelection();
      context.notify("Cut selection");
    },
  },
  {
    id: "document.clipboard.paste",
    title: "Paste",
    keywords: ["clipboard", "insert"],
    shortcut: "Mod+V",
    when: (context) => canPasteSelection(context.state),
    run: async (context) => {
      try {
        const text = await readClipboard();
        if (text) context.editor.pasteText(text.replace(/\r\n/g, "\n"));
      } catch {
        context.notify("Clipboard read unavailable");
      }
    },
  },
  {
    id: "document.selection.delete",
    title: "Delete",
    keywords: ["remove", "trash"],
    when: (context) => {
      if (context.targetMode === "single-block") return Boolean(context.targetBlockId);
      return hasBlockSelection(context.state) || context.state.selectedCharacters > 0;
    },
    run: (context) => {
      if (context.targetMode === "single-block" && context.targetBlockId) {
        context.editor.deleteBlock(context.targetBlockId);
        context.notify("Deleted block");
        return;
      }
      if (context.state.selectionKind === "blocks") {
        context.editor.deleteBlockSelection();
      } else {
        context.editor.deleteTextSelection();
      }
      context.notify("Deleted selection");
    },
  },
  {
    id: "document.block.duplicate",
    title: "Duplicate",
    keywords: ["copy", "clone"],
    shortcut: "Mod+D",
    when: (context) =>
      context.targetMode === "single-block"
        ? Boolean(context.targetBlockId)
        : hasBlockSelection(context.state),
    run: (context) => {
      if (context.targetMode === "single-block" && context.targetBlockId) {
        context.editor.duplicateBlock(context.targetBlockId);
        context.notify("Duplicated block");
        return;
      }
      context.editor.duplicateBlockSelection();
      context.notify("Duplicated selection");
    },
  },
  {
    id: "document.block.edit",
    title: "Edit block",
    keywords: ["edit", "text"],
    when: (context) =>
      context.targetMode === "single-block"
        ? Boolean(context.targetBlockId)
        : hasBlockSelection(context.state),
    run: (context) => {
      if (context.targetMode === "single-block" && context.targetBlockId) {
        context.editor.editBlock(context.targetBlockId);
        return;
      }
      context.editor.editBlockSelection();
    },
  },
  {
    id: "document.block.indent",
    title: "Indent",
    keywords: ["nest"],
    shortcut: "Tab",
    when: (context) => hasBlockSelection(context.state),
    run: (context) => context.editor.changeBlockSelectionIndent(false),
  },
  {
    id: "document.block.outdent",
    title: "Outdent",
    keywords: ["unnest"],
    shortcut: "Shift+Tab",
    when: (context) => hasBlockSelection(context.state),
    run: (context) => context.editor.changeBlockSelectionIndent(true),
  },
  {
    id: "document.block.moveUp",
    title: "Move up",
    when: (context) => Boolean(context.targetBlockId),
    run: (context) => {
      if (context.targetBlockId) context.editor.moveBlock(context.targetBlockId, -1);
    },
  },
  {
    id: "document.block.moveDown",
    title: "Move down",
    when: (context) => Boolean(context.targetBlockId),
    run: (context) => {
      if (context.targetBlockId) context.editor.moveBlock(context.targetBlockId, 1);
    },
  },
  {
    id: "document.block.copyLink",
    title: "Copy link",
    keywords: ["url", "anchor"],
    when: (context) => Boolean(context.targetBlockId),
    run: (context) => {
      if (context.targetBlockId) void context.copyBlockLink(context.targetBlockId);
    },
  },
  {
    id: "document.block.clearSelection",
    title: "Clear selection",
    keywords: ["deselect", "escape"],
    when: (context) => hasBlockSelection(context.state),
    run: (context) => context.editor.clearBlockSelection(),
  },
  {
    id: "document.selection.selectAll",
    title: "Select all blocks",
    keywords: ["select all"],
    shortcut: "Mod+A",
    when: (context) => context.state.blockCount > 0,
    run: (context) => context.editor.selectAllBlocks(),
  },
  {
    id: "document.selection.selectTitle",
    title: "Select title",
    run: (context) => context.editor.selectTitleAll(),
  },
  ...SLASH_IDS.map(commandForSlash),
];

export const DOCUMENT_COMMANDS: readonly EditorCommand<DocumentCommandContext>[] = commands;

const COMMAND_BY_ID = new Map(commands.map((command) => [command.id, command]));

export function documentCommand(id: string): EditorCommand<DocumentCommandContext> | null {
  return COMMAND_BY_ID.get(id) ?? null;
}

export function createDocumentRegistry(): CommandRegistry<DocumentCommandContext> {
  return new CommandRegistry(commands);
}

async function writeClipboard(text: string): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.clipboard) throw new Error("Clipboard unavailable");
  await navigator.clipboard.writeText(text);
}

async function readClipboard(): Promise<string> {
  if (typeof navigator === "undefined" || !navigator.clipboard) throw new Error("Clipboard unavailable");
  return navigator.clipboard.readText();
}

/** Direct rich-text controls, matching the high-frequency Feishu document toolbar. */
export const TEXT_TOOLBAR_COMMANDS = [
  "document.text.mark.bold",
  "document.text.mark.italic",
  "document.text.mark.underline",
  "document.text.mark.strike",
  "document.text.mark.code",
  "document.text.link",
] as const;

export const TEXT_ALIGN_COMMANDS = [
  "document.text.align.left",
  "document.text.align.center",
  "document.text.align.right",
] as const;

/** Overflow text actions; formatting and alignment stay directly visible. */
export const TEXT_MORE_COMMANDS = [
  "document.clipboard.copy",
  "document.clipboard.cut",
  "document.selection.delete",
  "document.selection.selectAll",
] as const;

/** Direct block-toolbar actions between the type trigger and More. */
export const BLOCK_TOOLBAR_COMMANDS = [
  "document.block.indent",
  "document.block.outdent",
  "document.block.duplicate",
  "document.selection.delete",
] as const;

/** Overflow block actions. */
export const BLOCK_MORE_COMMANDS = [
  "document.block.edit",
  "document.clipboard.copy",
  "document.clipboard.cut",
  "document.block.copyLink",
  "document.text.align.left",
  "document.text.align.center",
  "document.text.align.right",
  "document.selection.selectAll",
] as const;

/** The grip menu keeps contextual single-block actions. */
export const BLOCK_HANDLE_COMMANDS = [
  "document.block.duplicate",
  "document.block.moveUp",
  "document.block.moveDown",
  "document.block.copyLink",
  "document.selection.delete",
] as const;
