export type BlockCommandErrorCode =
  | "invalid_input"
  | "not_found"
  | "invalid_structure"
  | "group_not_uniform"
  | "unsupported"
  | "last_view"
  | "last_slide";

export class BlockCommandError extends Error {
  readonly code: BlockCommandErrorCode;

  constructor(code: BlockCommandErrorCode, message: string) {
    super(message);
    this.name = "BlockCommandError";
    this.code = code;
  }
}

export function invalidCommand(message: string): never {
  throw new BlockCommandError("invalid_input", message);
}

export function missingCommand(message: string): never {
  throw new BlockCommandError("not_found", message);
}
