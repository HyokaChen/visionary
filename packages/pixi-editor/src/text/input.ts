export interface InputSelection {
  start: number;
  end: number;
}

export interface TextInputHost {
  replaceRange(start: number, end: number, text: string): void;
  getSelection?(): InputSelection | null;
  deleteBackward(): void;
  deleteForward(): void;
  handleKey(event: KeyboardEvent): boolean;
  /** Synchronous snapshot for the native copy/cut event clipboardData. */
  copySelectionText(): string;
  cutSelectionText(): string;
  pasteText?(text: string): void;
  focusChanged?(focused: boolean): void;
  compositionPreview?(text: string | null): void;
}

export interface CaretBox {
  x: number;
  y: number;
  height: number;
}

/**
 * A single hidden textarea owns keyboard, IME and clipboard input. The Pixi
 * scene still renders every visible character; this element is never shown.
 */
export class TextInputController {
  private readonly textarea: HTMLTextAreaElement;
  private host: TextInputHost | null = null;
  private composing = false;
  private compositionStart: InputSelection = { start: 0, end: 0 };
  private listeners: (() => void)[] = [];
  private lastCaret: CaretBox | null = null;

  constructor() {
    const textarea = document.createElement("textarea");
    textarea.autocomplete = "off";
    textarea.autocapitalize = "off";
    textarea.spellcheck = false;
    textarea.setAttribute("aria-label", "Document text input");
    textarea.tabIndex = -1;
    textarea.style.position = "fixed";
    textarea.style.left = "0";
    textarea.style.top = "0";
    textarea.style.width = "1px";
    textarea.style.height = "1px";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    textarea.style.zIndex = "9999";
    textarea.style.resize = "none";
    textarea.style.border = "0";
    textarea.style.padding = "0";
    textarea.style.margin = "0";
    textarea.style.overflow = "hidden";
    textarea.style.caretColor = "transparent";
    textarea.style.background = "transparent";
    document.body.appendChild(textarea);
    this.textarea = textarea;
    this.bind();
  }

  attach(host: TextInputHost): void {
    this.host = host;
  }

  get element(): HTMLTextAreaElement {
    return this.textarea;
  }

  get isComposing(): boolean {
    return this.composing;
  }

  focus(caret: CaretBox, selection: InputSelection): void {
    this.lastCaret = caret;
    this.position(caret);
    this.textarea.style.height = `${Math.max(16, caret.height)}px`;
    if (document.activeElement !== this.textarea) {
      this.textarea.focus({ preventScroll: true });
      this.host?.focusChanged?.(true);
    }
    this.textarea.value = "";
    this.textarea.setSelectionRange(0, 0);
    this.currentSelection = selection;
  }

  private currentSelection: InputSelection = { start: 0, end: 0 };

  moveCaret(caret: CaretBox, selection: InputSelection): void {
    this.lastCaret = caret;
    this.position(caret);
    this.currentSelection = selection;
    if (document.activeElement === this.textarea) {
      this.textarea.style.height = `${Math.max(16, caret.height)}px`;
    }
  }

  private position(caret: CaretBox): void {
    this.textarea.style.left = `${Math.round(caret.x)}px`;
    this.textarea.style.top = `${Math.round(caret.y)}px`;
  }

  blur(): void {
    if (document.activeElement === this.textarea) {
      this.textarea.blur();
    }
  }

  commitComposition(): void {
    if (!this.composing) return;
    this.composing = false;
    const value = this.textarea.value;
    this.textarea.value = "";
    this.host?.compositionPreview?.(null);
    if (value.length > 0) {
      this.host?.replaceRange(this.compositionStart.start, this.compositionStart.end, value);
    }
  }

  cancelComposition(): void {
    if (!this.composing) return;
    this.composing = false;
    this.textarea.value = "";
    this.host?.compositionPreview?.(null);
  }

  destroy(): void {
    for (const remove of this.listeners) remove();
    this.listeners = [];
    this.textarea.remove();
  }

  private bind(): void {
    this.listen(this.textarea, "compositionstart", () => {
      this.composing = true;
      this.compositionStart = this.currentSelection;
      this.textarea.value = "";
    });
    this.listen(this.textarea, "compositionupdate", (event) => {
      this.host?.compositionPreview?.((event as CompositionEvent).data ?? "");
    });
    this.listen(this.textarea, "compositionend", (event) => {
      if (!this.composing) return;
      this.composing = false;
      const value = (event as CompositionEvent).data || this.textarea.value;
      this.textarea.value = "";
      this.host?.compositionPreview?.(null);
      if (value.length > 0) {
        this.host?.replaceRange(this.compositionStart.start, this.compositionStart.end, value);
      }
    });
    this.listen(this.textarea, "beforeinput", (event) => {
      const input = event as InputEvent;
      if (this.composing) return;
      const type = input.inputType;
      if (type === "insertText") {
        input.preventDefault();
        const selection = this.host?.getSelection?.() ?? this.currentSelection;
        if (input.data) this.host?.replaceRange(selection.start, selection.end, input.data);
        return;
      }
      if (type === "insertLineBreak" || type === "insertParagraph") {
        input.preventDefault();
        this.dispatchSyntheticKey("Enter");
        return;
      }
      if (type === "deleteContentBackward") {
        input.preventDefault();
        this.host?.deleteBackward();
        return;
      }
      if (type === "deleteContentForward") {
        input.preventDefault();
        this.host?.deleteForward();
        return;
      }
      if (type === "historyUndo" || type === "historyRedo") {
        input.preventDefault();
        this.dispatchSyntheticKey("z", type === "historyUndo", false);
      }
    });
    this.listen(this.textarea, "keydown", (event) => {
      const key = event as KeyboardEvent;
      if (this.composing || key.isComposing) return;
      const host = this.host;
      if (!host) return;
      if (host.handleKey(key)) {
        key.preventDefault();
      }
    });
    this.listen(this.textarea, "blur", () => {
      this.commitComposition();
      this.host?.focusChanged?.(false);
    });
    // Use the native copy/cut/paste events instead of navigator.clipboard:
    // they work in non-secure LAN contexts and Safari, and clipboardData is
    // writable synchronously while the event is dispatched. The window
    // listener also covers block selection while the textarea is blurred.
    this.listen(window, "copy", (event) => {
      if (!this.acceptsClipboardEvent(event)) return;
      const clipboard = (event as ClipboardEvent).clipboardData;
      const text = this.host?.copySelectionText() ?? "";
      if (!clipboard || text.length === 0) return;
      event.preventDefault();
      clipboard.setData("text/plain", text);
    });
    this.listen(window, "cut", (event) => {
      if (!this.acceptsClipboardEvent(event)) return;
      const clipboard = (event as ClipboardEvent).clipboardData;
      const text = this.host?.cutSelectionText() ?? "";
      if (!clipboard || text.length === 0) return;
      event.preventDefault();
      clipboard.setData("text/plain", text);
    });
    this.listen(window, "paste", (event) => {
      if (!this.acceptsClipboardEvent(event)) return;
      const text = (event as ClipboardEvent).clipboardData?.getData("text/plain") ?? "";
      if (!text || !this.host?.pasteText) return;
      event.preventDefault();
      this.host.pasteText(text.replace(/\r\n/g, "\n"));
    });
  }

  private acceptsClipboardEvent(event: Event): boolean {
    const target = event.target;
    if (target === this.textarea) return true;
    return !(
      target instanceof HTMLElement &&
      target.closest("input, textarea, select, [contenteditable='true']")
    );
  }

  private dispatchSyntheticKey(key: string, meta = false, shift = false): void {
    const event = new KeyboardEvent("keydown", {
      key,
      metaKey: meta,
      shiftKey: shift,
      bubbles: true,
      cancelable: true,
    });
    if (this.host?.handleKey(event)) event.preventDefault();
  }

  private listen(
    target: EventTarget,
    type: string,
    listener: (event: Event) => void,
  ): void {
    target.addEventListener(type, listener);
    this.listeners.push(() => target.removeEventListener(type, listener));
  }
}
