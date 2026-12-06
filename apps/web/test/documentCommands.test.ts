import { describe, expect, it, vi } from "vitest";
import type { DocumentEditor, DocumentUiState } from "@/editor/DocumentEditor";
import {
  BLOCK_HANDLE_COMMANDS,
  BLOCK_MORE_COMMANDS,
  BLOCK_TOOLBAR_COMMANDS,
  SLASH_COMMAND_IDS,
  TEXT_MORE_COMMANDS,
  TEXT_TOOLBAR_COMMANDS,
  TURN_INTO_OPTIONS,
  createDocumentRegistry,
  documentCommand,
  type DocumentCommandContext,
} from "@/interaction/documentCommands";
import { normalizeLinkUrl } from "@/interaction/documentLink";

function state(overrides: Partial<DocumentUiState> = {}): DocumentUiState {
  return {
    title: "Untitled",
    blockType: "paragraph",
    comments: [],
    marks: {},
    canUndo: false,
    canRedo: false,
    activeBlockId: "b1",
    blockCount: 3,
    slash: null,
    selection: null,
    blockMenu: null,
    contextMenu: null,
    selectionKind: "none",
    selectedBlockIds: [],
    selectedCharacters: 0,
    selectedWords: 0,
    selectedLines: 0,
    selectionPercent: 0,
    selectionAnchor: null,
    selectionFocus: null,
    wordCount: 0,
    characterCount: 0,
    caret: null,
    align: "left",
    indent: 0,
    composing: false,
    editing: false,
    activeBlockOrder: null,
    blockRange: null,
    selectionDirection: "none",
    scrollPercent: 0,
    ...overrides,
  };
}

function fakeEditor() {
  return {
    toggleMark: vi.fn(),
    setTextColor: vi.fn(),
    setLink: vi.fn(),
    clearTextFormatting: vi.fn(),
    setSelectionAlign: vi.fn(),
    setBlockType: vi.fn(),
    convertBlock: vi.fn(),
    insertBlock: vi.fn(),
    blockTypeOf: vi.fn(() => "paragraph"),
    copySelection: vi.fn(async () => "text"),
    cutSelection: vi.fn(async () => "text"),
    pasteText: vi.fn(),
    deleteTextSelection: vi.fn(),
    deleteBlockSelection: vi.fn(),
    deleteBlock: vi.fn(),
    duplicateBlock: vi.fn(),
    duplicateBlockSelection: vi.fn(),
    editBlock: vi.fn(),
    editBlockSelection: vi.fn(),
    changeBlockSelectionIndent: vi.fn(),
    moveBlock: vi.fn(),
    clearBlockSelection: vi.fn(),
    selectAllBlocks: vi.fn(),
    selectTitleAll: vi.fn(),
    chooseSlashById: vi.fn(() => true),
  };
}

function context(overrides: Partial<DocumentCommandContext> = {}): DocumentCommandContext {
  return {
    editor: fakeEditor() as unknown as DocumentEditor,
    state: state(),
    targetBlockId: "b1",
    targetMode: "selection",
    notify: vi.fn(),
    openLinkDialog: vi.fn(),
    copyBlockLink: vi.fn(),
    ...overrides,
  };
}

function allPlacementIds(): string[] {
  return [
    ...TEXT_TOOLBAR_COMMANDS,
    ...TEXT_MORE_COMMANDS,
    ...BLOCK_TOOLBAR_COMMANDS,
    ...BLOCK_MORE_COMMANDS,
    ...BLOCK_HANDLE_COMMANDS,
  ];
}

describe("document command table", () => {
  it("registers every placement and keeps one definition per action", () => {
    expect(() => createDocumentRegistry()).not.toThrow();
    for (const id of allPlacementIds()) expect(documentCommand(id), id).not.toBeNull();
    for (const option of TURN_INTO_OPTIONS) {
      expect(documentCommand(`document.block.turnInto.${option.type}`)).not.toBeNull();
    }
    for (const id of Object.values(SLASH_COMMAND_IDS)) expect(documentCommand(id)).not.toBeNull();
    expect(allPlacementIds()).not.toContain("document.history.undo");
    expect(documentCommand("document.history.undo")).toBeNull();
  });

  it("keeps divider and database insertion-only", () => {
    expect(TURN_INTO_OPTIONS.map((option) => option.type)).not.toContain("divider");
    expect(TURN_INTO_OPTIONS.map((option) => option.type)).not.toContain("database");
    expect(documentCommand(SLASH_COMMAND_IDS.divider)).not.toBeNull();
    expect(documentCommand(SLASH_COMMAND_IDS.database)).not.toBeNull();
    expect(documentCommand("document.block.turnInto.divider")).toBeNull();
  });

  it("gates text marks and links away from titles and empty selections", async () => {
    const registry = createDocumentRegistry();
    const editor = fakeEditor();
    const title = context({
      editor: editor as unknown as DocumentEditor,
      state: state({ selectionKind: "title", selectedCharacters: 4 }),
    });
    expect(await registry.run("document.text.mark.bold", title)).toBe(false);
    expect(await registry.run("document.text.link", title)).toBe(false);
    expect(editor.toggleMark).not.toHaveBeenCalled();

    const text = context({
      editor: editor as unknown as DocumentEditor,
      state: state({ selectionKind: "text", selectedCharacters: 3 }),
    });
    expect(await registry.run("document.text.mark.bold", text)).toBe(true);
    expect(editor.toggleMark).toHaveBeenCalledWith("bold");
  });

  it("clears all direct text marks for a real selection", async () => {
    const registry = createDocumentRegistry();
    const editor = fakeEditor();
    const text = context({
      editor: editor as unknown as DocumentEditor,
      state: state({ selectionKind: "text", selectedCharacters: 3 }),
    });
    expect(await registry.run("document.text.clearFormatting", text)).toBe(true);
    expect(editor.clearTextFormatting).toHaveBeenCalledOnce();
  });

  it("runs turn-into through the selection and single-block adapters", async () => {
    const registry = createDocumentRegistry();
    const editor = fakeEditor();
    const selection = context({
      editor: editor as unknown as DocumentEditor,
      state: state({ selectionKind: "blocks", selectedBlockIds: ["b1"], blockType: "heading2" }),
    });
    expect(await registry.run("document.block.turnInto.heading1", selection)).toBe(true);
    expect(editor.setBlockType).toHaveBeenCalledWith("heading1");
    expect(editor.insertBlock).not.toHaveBeenCalled();

    const single = context({
      editor: editor as unknown as DocumentEditor,
      targetMode: "single-block",
      state: state({ selectionKind: "blocks", selectedBlockIds: ["b1"], blockType: "paragraph" }),
    });
    expect(await registry.run("document.block.turnInto.quote", single)).toBe(true);
    expect(editor.convertBlock).toHaveBeenCalledWith("b1", "quote");
  });

  it("never turns a database or divider selection into a new block", async () => {
    const registry = createDocumentRegistry();
    const editor = fakeEditor();
    editor.blockTypeOf.mockReturnValue("database");
    const selection = context({
      editor: editor as unknown as DocumentEditor,
      state: state({ selectionKind: "blocks", selectedBlockIds: ["db"], blockType: "database" }),
      targetBlockId: "db",
    });
    expect(await registry.run("document.block.turnInto.paragraph", selection)).toBe(false);
    expect(editor.setBlockType).not.toHaveBeenCalled();
    expect(editor.insertBlock).not.toHaveBeenCalled();
  });

  it("opens the link dialog instead of a native prompt", async () => {
    const registry = createDocumentRegistry();
    const openLinkDialog = vi.fn();
    const prompt = vi.spyOn(window, "prompt");
    const promptContext = context({
      state: state({ selectionKind: "text", selectedCharacters: 2 }),
      openLinkDialog,
    });
    expect(await registry.run("document.text.link", promptContext)).toBe(true);
    expect(openLinkDialog).toHaveBeenCalledOnce();
    expect(prompt).not.toHaveBeenCalled();
    prompt.mockRestore();
  });

  it("delegates slash insertion to the editor's query-aware handler", async () => {
    const registry = createDocumentRegistry();
    const editor = fakeEditor();
    const slash = context({
      editor: editor as unknown as DocumentEditor,
      state: state({
        slash: { blockId: "b1", query: "h1", selectedIndex: 0, x: 0, y: 0, options: [] },
      }),
    });
    expect(await registry.run(SLASH_COMMAND_IDS.heading1, slash)).toBe(true);
    expect(editor.chooseSlashById).toHaveBeenCalledWith("heading1");
  });
});

describe("normalizeLinkUrl", () => {
  it("adds https to schemeless URLs", () => {
    expect(normalizeLinkUrl("example.com")).toEqual({ valid: true, url: "https://example.com/" });
    expect(normalizeLinkUrl("//example.com/path")).toEqual({ valid: true, url: "https://example.com/path" });
    expect(normalizeLinkUrl("example.com:8080/path")).toEqual({ valid: true, url: "https://example.com:8080/path" });
  });

  it("treats empty input as removal", () => {
    expect(normalizeLinkUrl("   ")).toEqual({ valid: true, url: null });
  });

  it("rejects non-http schemes and empty hosts", () => {
    expect(normalizeLinkUrl("mailto:a@example.com").valid).toBe(false);
    expect(normalizeLinkUrl("ftp://example.com").valid).toBe(false);
    expect(normalizeLinkUrl("javascript:alert(1)").valid).toBe(false);
    expect(normalizeLinkUrl("https://").valid).toBe(false);
  });
});
