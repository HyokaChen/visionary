import * as CRC32 from "crc-32";
import { v5 as uuidv5 } from "uuid";
import type { DocumentKind, RootBlock } from "../schema.js";
import { SchemaValidationError } from "../validate.js";

export const FILE_HEADER_SIZE = 64;
export const RECORD_HEADER_SIZE = 40;
export const INDEX_HEADER_SIZE = 32;
export const INDEX_ENTRY_SIZE = 48;
export const FOOTER_SIZE = 64;
export const PACK_NAMESPACE = "f4a7c1d2-3b4e-4f60-9a8b-1c2d3e4f5061";

export const FILE_MAGIC = "VSPK";
export const RECORD_MAGIC = "VSR1";
export const INDEX_MAGIC = "VSIX";
export const FOOTER_MAGIC = "VSFT";

export const PAGE_PACK_VERSION = 1;

export const PackKind = {
  Document: 1,
  Database: 2,
  Presentation: 3,
} as const;

export const RecordType = {
  FlowBlock: 1,
  DatabaseBlock: 2,
  Page: 3,
} as const;

export const Codec = {
  None: 0,
  Gzip: 1,
} as const;

export interface PackRecord {
  block: RootBlock;
  key: Uint8Array;
  recordType: number;
  ordinal: number;
  payload: Uint8Array;
}

export interface PackIndexEntry {
  recordKey: Uint8Array;
  offset: number;
  recordLength: number;
  rawLength: number;
  ordinal: number;
  recordType: number;
  codec: number;
  rawCrc32: number;
  version: number;
}

export interface FileHeader {
  kind: number;
  documentId: Uint8Array;
  createdAt: number;
  recordCount: number;
}

export interface Footer {
  indexOffset: number;
  indexLength: number;
  indexCrc32: number;
  fileLength: number;
  recordCount: number;
}

export function packKindFor(kind: DocumentKind): number {
  if (kind === "database") return PackKind.Database;
  if (kind === "presentation") return PackKind.Presentation;
  return PackKind.Document;
}

export function recordTypeFor(kind: DocumentKind): number {
  if (kind === "presentation") return RecordType.Page;
  if (kind === "database") return RecordType.DatabaseBlock;
  return RecordType.FlowBlock;
}

export function recordTypeForPackKind(kind: number): number {
  if (kind === PackKind.Presentation) return RecordType.Page;
  if (kind === PackKind.Database) return RecordType.DatabaseBlock;
  return RecordType.FlowBlock;
}

export function crc32(bytes: Uint8Array): number {
  return CRC32.buf(bytes) >>> 0;
}

export function uuidToBytes(uuid: string): Uint8Array {
  const normalized = uuid.replace(/-/g, "");
  if (!/^[0-9a-f]{32}$/i.test(normalized)) {
    throw new SchemaValidationError(`Invalid UUID: ${uuid}`);
  }
  const result = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) {
    result[index] = Number.parseInt(normalized.slice(index * 2, index * 2 + 2), 16);
  }
  return result;
}

export function bytesToUuid(bytes: Uint8Array): string {
  if (bytes.length !== 16) throw new SchemaValidationError("UUID requires 16 bytes");
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function recordKeyFor(id: string): Uint8Array {
  return uuidToBytes(uuidv5(id, PACK_NAMESPACE));
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function writeU16(target: DataView, offset: number, value: number): void {
  target.setUint16(offset, value, true);
}

export function writeU32(target: DataView, offset: number, value: number): void {
  target.setUint32(offset, value >>> 0, true);
}

export function writeU64(target: DataView, offset: number, value: number): void {
  target.setBigUint64(offset, BigInt(value), true);
}

export function readU32(source: DataView, offset: number): number {
  return source.getUint32(offset, true);
}

export function readU64(source: DataView, offset: number): number {
  return Number(source.getBigUint64(offset, true));
}

export function writeAscii(target: Uint8Array, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    target[offset + index] = text.charCodeAt(index);
  }
}

export function readAscii(source: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...source.subarray(offset, offset + length));
}

export function buildFileHeader(header: FileHeader): Uint8Array {
  const bytes = new Uint8Array(FILE_HEADER_SIZE);
  const view = new DataView(bytes.buffer);
  writeAscii(bytes, 0, FILE_MAGIC);
  writeU16(view, 4, PAGE_PACK_VERSION);
  writeU16(view, 6, FILE_HEADER_SIZE);
  view.setUint8(8, header.kind);
  view.setUint8(9, Codec.Gzip);
  writeU16(view, 10, 0);
  bytes.set(header.documentId, 12);
  writeU64(view, 28, header.createdAt);
  writeU32(view, 36, header.recordCount);
  writeU32(view, 56, crc32(bytes.subarray(0, 56)));
  return bytes;
}

export function parseFileHeader(bytes: Uint8Array): FileHeader {
  if (bytes.length < FILE_HEADER_SIZE) throw new SchemaValidationError("File header is truncated");
  const header = bytes.subarray(0, FILE_HEADER_SIZE);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (readAscii(header, 0, 4) !== FILE_MAGIC) throw new SchemaValidationError("Invalid PagePack magic");
  if (view.getUint16(4, true) !== PAGE_PACK_VERSION) {
    throw new SchemaValidationError("Unsupported PagePack version");
  }
  if (view.getUint16(6, true) !== FILE_HEADER_SIZE) {
    throw new SchemaValidationError("Invalid PagePack header length");
  }
  if (crc32(header.subarray(0, 56)) !== view.getUint32(56, true)) {
    throw new SchemaValidationError("PagePack header CRC mismatch");
  }
  return {
    kind: view.getUint8(8),
    documentId: header.slice(12, 28),
    createdAt: readU64(view, 28),
    recordCount: readU32(view, 36),
  };
}

export function buildRecordHeader(
  key: Uint8Array,
  ordinal: number,
  recordType: number,
  codec: number,
  storedLength: number,
  rawLength: number,
  rawCrc32: number,
): Uint8Array {
  const bytes = new Uint8Array(RECORD_HEADER_SIZE);
  const view = new DataView(bytes.buffer);
  writeAscii(bytes, 0, RECORD_MAGIC);
  view.setUint8(4, recordType);
  view.setUint8(5, codec);
  writeU16(view, 6, 0);
  if (key.length !== 16) throw new SchemaValidationError("Record key requires 16 bytes");
  bytes.set(key, 8);
  writeU32(view, 24, ordinal);
  writeU32(view, 28, storedLength);
  writeU32(view, 32, rawLength);
  writeU32(view, 36, rawCrc32);
  return bytes;
}

export function parseRecordHeader(bytes: Uint8Array): {
  recordType: number;
  codec: number;
  key: Uint8Array;
  ordinal: number;
  storedLength: number;
  rawLength: number;
  rawCrc32: number;
} {
  if (bytes.length < RECORD_HEADER_SIZE) throw new SchemaValidationError("Record header is truncated");
  const header = bytes.subarray(0, RECORD_HEADER_SIZE);
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (readAscii(header, 0, 4) !== RECORD_MAGIC) throw new SchemaValidationError("Invalid record magic");
  return {
    recordType: view.getUint8(4),
    codec: view.getUint8(5),
    key: header.slice(8, 24),
    ordinal: readU32(view, 24),
    storedLength: readU32(view, 28),
    rawLength: readU32(view, 32),
    rawCrc32: readU32(view, 36),
  };
}

export function buildIndexHeader(count: number, bodyLength: number, bodyCrc32: number): Uint8Array {
  const bytes = new Uint8Array(INDEX_HEADER_SIZE);
  const view = new DataView(bytes.buffer);
  writeAscii(bytes, 0, INDEX_MAGIC);
  writeU16(view, 4, PAGE_PACK_VERSION);
  writeU16(view, 6, INDEX_HEADER_SIZE);
  writeU32(view, 8, count);
  writeU16(view, 12, INDEX_ENTRY_SIZE);
  writeU16(view, 14, 0);
  writeU32(view, 16, bodyLength);
  writeU32(view, 20, bodyCrc32);
  writeU32(view, 24, 0);
  writeU32(view, 28, crc32(bytes.subarray(0, 28)));
  return bytes;
}

export function buildIndexEntry(entry: PackIndexEntry): Uint8Array {
  const bytes = new Uint8Array(INDEX_ENTRY_SIZE);
  const view = new DataView(bytes.buffer);
  if (entry.recordKey.length !== 16) throw new SchemaValidationError("Index key requires 16 bytes");
  bytes.set(entry.recordKey, 0);
  writeU64(view, 16, entry.offset);
  writeU32(view, 24, entry.recordLength);
  writeU32(view, 28, entry.rawLength);
  writeU32(view, 32, entry.ordinal);
  view.setUint8(36, entry.recordType);
  view.setUint8(37, entry.codec);
  writeU16(view, 38, 0);
  writeU32(view, 40, entry.rawCrc32);
  writeU32(view, 44, entry.version);
  return bytes;
}

export function parseIndexEntries(bytes: Uint8Array): PackIndexEntry[] {
  if (bytes.length < INDEX_HEADER_SIZE) throw new SchemaValidationError("Index header is truncated");
  const header = bytes.subarray(0, INDEX_HEADER_SIZE);
  const headerView = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (readAscii(header, 0, 4) !== INDEX_MAGIC) throw new SchemaValidationError("Invalid index magic");
  if (headerView.getUint16(4, true) !== PAGE_PACK_VERSION) {
    throw new SchemaValidationError("Unsupported index version");
  }
  if (headerView.getUint16(6, true) !== INDEX_HEADER_SIZE) {
    throw new SchemaValidationError("Invalid index header length");
  }
  if (headerView.getUint16(12, true) !== INDEX_ENTRY_SIZE) {
    throw new SchemaValidationError("Invalid index entry length");
  }
  if (crc32(header.subarray(0, 28)) !== headerView.getUint32(28, true)) {
    throw new SchemaValidationError("Index header CRC mismatch");
  }
  const count = headerView.getUint32(8, true);
  const bodyLength = headerView.getUint32(16, true);
  if (bodyLength !== count * INDEX_ENTRY_SIZE) {
    throw new SchemaValidationError("Index body length mismatch");
  }
  const body = bytes.subarray(INDEX_HEADER_SIZE, INDEX_HEADER_SIZE + bodyLength);
  if (body.length !== bodyLength) throw new SchemaValidationError("Index body is truncated");
  if (crc32(body) !== headerView.getUint32(20, true)) {
    throw new SchemaValidationError("Index body CRC mismatch");
  }
  const entries: PackIndexEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    const offset = index * INDEX_ENTRY_SIZE;
    const entry = body.subarray(offset, offset + INDEX_ENTRY_SIZE);
    const view = new DataView(entry.buffer, entry.byteOffset, entry.byteLength);
    entries.push({
      recordKey: entry.slice(0, 16),
      offset: readU64(view, 16),
      recordLength: readU32(view, 24),
      rawLength: readU32(view, 28),
      ordinal: readU32(view, 32),
      recordType: view.getUint8(36),
      codec: view.getUint8(37),
      rawCrc32: readU32(view, 40),
      version: readU32(view, 44),
    });
  }
  return entries;
}

export function buildFooter(footer: Footer): Uint8Array {
  const bytes = new Uint8Array(FOOTER_SIZE);
  const view = new DataView(bytes.buffer);
  writeAscii(bytes, 0, FOOTER_MAGIC);
  writeU16(view, 4, PAGE_PACK_VERSION);
  writeU16(view, 6, FOOTER_SIZE);
  writeU64(view, 8, footer.indexOffset);
  writeU32(view, 16, footer.indexLength);
  writeU32(view, 20, footer.indexCrc32);
  writeU64(view, 24, footer.fileLength);
  writeU32(view, 32, footer.recordCount);
  writeU32(view, 36, 0);
  writeU32(view, 56, crc32(bytes.subarray(0, 56)));
  return bytes;
}

export function parseFooter(bytes: Uint8Array): Footer {
  if (bytes.length !== FOOTER_SIZE) throw new SchemaValidationError("Footer is truncated");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (readAscii(bytes, 0, 4) !== FOOTER_MAGIC) throw new SchemaValidationError("Invalid footer magic");
  if (view.getUint16(4, true) !== PAGE_PACK_VERSION) {
    throw new SchemaValidationError("Unsupported footer version");
  }
  if (view.getUint16(6, true) !== FOOTER_SIZE) {
    throw new SchemaValidationError("Invalid footer length");
  }
  if (crc32(bytes.subarray(0, 56)) !== view.getUint32(56, true)) {
    throw new SchemaValidationError("Footer CRC mismatch");
  }
  return {
    indexOffset: readU64(view, 8),
    indexLength: readU32(view, 16),
    indexCrc32: readU32(view, 20),
    fileLength: readU64(view, 24),
    recordCount: readU32(view, 32),
  };
}
