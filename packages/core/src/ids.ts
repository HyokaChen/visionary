import { v4 as uuidv4 } from "uuid";

export type IdFormat = "uuid" | "seed";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BLOCK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export function createUuid(): string {
  return uuidv4();
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function isSeedId(value: unknown): value is string {
  return typeof value === "string" && BLOCK_ID_PATTERN.test(value);
}

export function isValidBlockId(value: unknown, mode: IdFormat): value is string {
  return isSeedId(value) && (mode === "seed" || isUuid(value));
}

/**
 * User-created IDs always use a UUID; seed IDs may be human-readable but must
 * still match the shared block-id grammar.
 */
export function newBlockId(mode: IdFormat = "uuid"): string {
  if (mode === "uuid") {
    return crypto.randomUUID();
  }
  return `seed-${uuidv4()}`;
}

export function newDatabaseChildId(kind: string): string {
  return `${kind}-${uuidv4()}`;
}
