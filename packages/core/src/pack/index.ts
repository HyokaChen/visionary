import { decode, encode } from "@msgpack/msgpack";
import type { DocumentSnapshot, RootBlock } from "../schema.js";
import { SchemaValidationError, checkRootBlocks, checkSnapshot } from "../validate.js";
import {
  Codec,
  FILE_HEADER_SIZE,
  FOOTER_SIZE,
  INDEX_ENTRY_SIZE,
  INDEX_HEADER_SIZE,
  RECORD_HEADER_SIZE,
  RecordType,
  buildFileHeader,
  buildFooter,
  buildIndexEntry,
  buildIndexHeader,
  buildRecordHeader,
  bytesToHex,
  bytesToUuid,
  crc32,
  packKindFor,
  parseFileHeader,
  parseFooter,
  parseIndexEntries,
  parseRecordHeader,
  recordKeyFor,
  recordTypeFor,
  recordTypeForPackKind,
} from "./format.js";

export interface PagePackEntry {
  recordKey: string;
  businessId?: string;
  ordinal: number;
  offset: number;
  recordLength: number;
  rawLength: number;
  recordType: number;
  codec: number;
  rawCrc32: number;
}

export interface PagePackMetadata {
  documentId: string;
  kind: number;
  createdAt: number;
  recordCount: number;
}

export class PagePackReader {
  private readonly source: Uint8Array;
  private readonly entriesByKey: Map<string, PagePackEntry>;
  private readonly entriesByOrdinal: PagePackEntry[];
  readonly metadata: PagePackMetadata;

  constructor(source: Uint8Array, metadata: PagePackMetadata, entries: PagePackEntry[]) {
    this.source = source;
    this.metadata = metadata;
    this.entriesByKey = new Map(entries.map((entry) => [entry.recordKey, entry]));
    this.entriesByOrdinal = [...entries].sort(
      (left, right) => left.ordinal - right.ordinal || left.recordKey.localeCompare(right.recordKey),
    );
  }

  get entries(): PagePackEntry[] {
    return [...this.entriesByOrdinal];
  }

  async readById(businessId: string): Promise<RootBlock> {
    const entry = this.entriesByKey.get(bytesToHex(recordKeyFor(businessId)));
    if (!entry) throw new SchemaValidationError(`PagePack does not contain ${businessId}`);
    return this.readEntry(entry);
  }

  async readAt(ordinal: number): Promise<RootBlock> {
    if (!Number.isInteger(ordinal) || ordinal < 0 || ordinal >= this.entriesByOrdinal.length) {
      throw new SchemaValidationError(`PagePack ordinal ${ordinal} is out of range`);
    }
    return this.readEntry(this.entriesByOrdinal[ordinal]);
  }

  private async readEntry(entry: PagePackEntry): Promise<RootBlock> {
    if (entry.offset < FILE_HEADER_SIZE || entry.offset + entry.recordLength > this.source.length) {
      throw new SchemaValidationError("PagePack record offset is outside the file");
    }
    const header = this.source.subarray(entry.offset, entry.offset + RECORD_HEADER_SIZE);
    const parsed = parseRecordHeader(header);
    if (parsed.recordType !== entry.recordType) throw new SchemaValidationError("Record type mismatch");
    if (parsed.codec !== entry.codec) throw new SchemaValidationError("Record codec mismatch");
    if (parsed.ordinal !== entry.ordinal) throw new SchemaValidationError("Record ordinal mismatch");
    if (parsed.rawLength !== entry.rawLength) throw new SchemaValidationError("Record raw length mismatch");
    if (parsed.rawCrc32 !== entry.rawCrc32) throw new SchemaValidationError("Record CRC metadata mismatch");
    if (bytesToHex(parsed.key) !== entry.recordKey) throw new SchemaValidationError("Record key mismatch");
    if (parsed.storedLength + RECORD_HEADER_SIZE !== entry.recordLength) {
      throw new SchemaValidationError("Record length mismatch");
    }
    const payloadStart = entry.offset + RECORD_HEADER_SIZE;
    const payload = this.source.subarray(payloadStart, payloadStart + parsed.storedLength);
    const raw = await decodePayload(payload, parsed.codec);
    if (raw.length !== parsed.rawLength) throw new SchemaValidationError("Record raw length mismatch");
    if (crc32(raw) !== parsed.rawCrc32) throw new SchemaValidationError("Record CRC mismatch");
    const block = decodeBlock(raw);
    if (block.id !== entry.businessId && entry.businessId !== undefined) {
      throw new SchemaValidationError("Record business id mismatch");
    }
    if (bytesToHex(recordKeyFor(block.id)) !== entry.recordKey) {
      throw new SchemaValidationError("Record key does not match payload id");
    }
    if (recordTypeForPackKind(this.metadata.kind) !== entry.recordType) {
      throw new SchemaValidationError("Record type does not match PagePack kind");
    }
    if (this.metadata.kind === 3 && block.type !== "page") {
      throw new SchemaValidationError("Presentation PagePack record must be a page");
    }
    if (this.metadata.kind === 2 && block.type !== "database") {
      throw new SchemaValidationError("Database PagePack record must be a database block");
    }
    if (this.metadata.kind === 1 && block.type === "page") {
      throw new SchemaValidationError("Document PagePack record must not be a page");
    }
    return block;
  }
}

export async function encodePagePack(
  snapshot: DocumentSnapshot,
  documentId: string = snapshot.manifest.documentId,
): Promise<Uint8Array> {
  checkSnapshot(snapshot);
  if (snapshot.manifest.documentId !== documentId) {
    throw new SchemaValidationError("Snapshot documentId does not match PagePack documentId");
  }
  const documentIdBytes = uuidBytes(documentId);
  const records: {
    block: RootBlock;
    recordType: number;
    ordinal: number;
    raw: Uint8Array;
    stored: Uint8Array;
    codec: number;
    rawCrc32: number;
  }[] = [];

  for (let ordinal = 0; ordinal < snapshot.blocks.length; ordinal += 1) {
    const block = snapshot.blocks[ordinal];
    const raw = encode(block);
    const rawCrc32 = crc32(raw);
    const stored = await compressPayload(raw);
    records.push({
      block,
      recordType: recordTypeFor(snapshot.manifest.kind),
      ordinal,
      raw,
      stored: stored.bytes,
      codec: stored.codec,
      rawCrc32,
    });
  }

  let offset = FILE_HEADER_SIZE;
  const indexEntries: ReturnType<typeof buildIndexEntry>[] = [];
  const recordChunks: Uint8Array[] = [];
  for (const record of records) {
    const key = recordKeyFor(record.block.id);
    const header = buildRecordHeader(
      key,
      record.ordinal,
      record.recordType,
      record.codec,
      record.stored.length,
      record.raw.length,
      record.rawCrc32,
    );
    const chunk = new Uint8Array(header.length + record.stored.length);
    chunk.set(header, 0);
    chunk.set(record.stored, header.length);
    recordChunks.push(chunk);
    indexEntries.push(
      buildIndexEntry({
        recordKey: key,
        offset,
        recordLength: chunk.length,
        rawLength: record.raw.length,
        ordinal: record.ordinal,
        recordType: record.recordType,
        codec: record.codec,
        rawCrc32: record.rawCrc32,
        version: 1,
      }),
    );
    offset += chunk.length;
  }

  const indexBody = new Uint8Array(indexEntries.length * INDEX_ENTRY_SIZE);
  indexEntries.forEach((entry, index) => indexBody.set(entry, index * INDEX_ENTRY_SIZE));
  const indexHeader = buildIndexHeader(indexEntries.length, indexBody.length, crc32(indexBody));
  const indexBytes = new Uint8Array(indexHeader.length + indexBody.length);
  indexBytes.set(indexHeader, 0);
  indexBytes.set(indexBody, indexHeader.length);
  const indexOffset = offset;
  const fileLength = indexOffset + indexBytes.length + FOOTER_SIZE;

  const fileHeader = buildFileHeader({
    kind: packKindFor(snapshot.manifest.kind),
    documentId: documentIdBytes,
    createdAt: Date.now(),
    recordCount: records.length,
  });
  const footer = buildFooter({
    indexOffset,
    indexLength: indexBytes.length,
    indexCrc32: crc32(indexBytes),
    fileLength,
    recordCount: records.length,
  });

  const output = new Uint8Array(fileLength);
  let cursor = 0;
  output.set(fileHeader, cursor);
  cursor += fileHeader.length;
  for (const chunk of recordChunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }
  output.set(indexBytes, cursor);
  cursor += indexBytes.length;
  output.set(footer, cursor);
  return output;
}

export async function openPagePack(source: Uint8Array | ArrayBuffer): Promise<PagePackReader> {
  const bytes = source instanceof Uint8Array ? source : new Uint8Array(source);
  if (bytes.length < FILE_HEADER_SIZE + FOOTER_SIZE) {
    throw new SchemaValidationError("PagePack is too small");
  }
  const header = parseFileHeader(bytes.subarray(0, FILE_HEADER_SIZE));
  const footerBytes = bytes.subarray(bytes.length - FOOTER_SIZE);
  const footer = parseFooter(footerBytes);
  if (footer.fileLength !== bytes.length) throw new SchemaValidationError("PagePack file length mismatch");
  if (
    footer.indexOffset < FILE_HEADER_SIZE ||
    footer.indexLength < INDEX_HEADER_SIZE ||
    footer.indexOffset + footer.indexLength + FOOTER_SIZE !== bytes.length
  ) {
    throw new SchemaValidationError("PagePack index bounds are invalid");
  }
  const indexBytes = bytes.subarray(footer.indexOffset, footer.indexOffset + footer.indexLength);
  if (crc32(indexBytes) !== footer.indexCrc32) {
    throw new SchemaValidationError("PagePack index CRC mismatch");
  }
  const entries = parseIndexEntries(indexBytes).map((entry) => ({
    ...entry,
    recordKey: bytesToHex(entry.recordKey),
  }));
  if (entries.length !== header.recordCount || entries.length !== footer.recordCount) {
    throw new SchemaValidationError("PagePack record count mismatch");
  }
  const keys = new Set<string>();
  const ordinals = new Set<number>();
  for (const entry of entries) {
    if (keys.has(entry.recordKey)) throw new SchemaValidationError("Duplicate PagePack record key");
    if (ordinals.has(entry.ordinal)) throw new SchemaValidationError("Duplicate PagePack ordinal");
    keys.add(entry.recordKey);
    ordinals.add(entry.ordinal);
    if (entry.offset < FILE_HEADER_SIZE || entry.offset + entry.recordLength > footer.indexOffset) {
      throw new SchemaValidationError("PagePack record overlaps the index");
    }
    if (entry.version !== 1) throw new SchemaValidationError("Unsupported PagePack record version");
  }
  return new PagePackReader(
    bytes,
    {
      documentId: bytesToUuid(header.documentId),
      kind: header.kind,
      createdAt: header.createdAt,
      recordCount: header.recordCount,
    },
    entries,
  );
}

async function compressPayload(raw: Uint8Array): Promise<{ bytes: Uint8Array; codec: number }> {
  if (raw.length < 512) return { bytes: raw, codec: Codec.None };
  const compressed = await gzip(raw);
  if (compressed.length < raw.length * 0.95) {
    return { bytes: compressed, codec: Codec.Gzip };
  }
  return { bytes: raw, codec: Codec.None };
}

async function decodePayload(payload: Uint8Array, codec: number): Promise<Uint8Array> {
  if (codec === Codec.None) return payload;
  if (codec === Codec.Gzip) return gunzip(payload);
  throw new SchemaValidationError(`Unsupported PagePack codec ${codec}`);
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream("gzip");
  const writer = stream.writable.getWriter();
  void writer.write(bytes as unknown as Uint8Array<ArrayBuffer>);
  await writer.close();
  const buffer = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buffer);
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new DecompressionStream("gzip");
  const writer = stream.writable.getWriter();
  void writer.write(bytes as unknown as Uint8Array<ArrayBuffer>);
  await writer.close();
  const buffer = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buffer);
}

function decodeBlock(raw: Uint8Array): RootBlock {
  let value: unknown;
  try {
    value = decode(raw);
  } catch {
    throw new SchemaValidationError("PagePack payload is not valid MessagePack");
  }
  const blocks = checkRootBlocks([value], "pagepack.record");
  return blocks[0];
}

function uuidBytes(id: string): Uint8Array {
  const normalized = id.replace(/-/g, "");
  if (!/^[0-9a-f]{32}$/i.test(normalized)) {
    throw new SchemaValidationError(`PagePack document id must be a UUID: ${id}`);
  }
  const result = new Uint8Array(16);
  for (let index = 0; index < 16; index += 1) {
    result[index] = Number.parseInt(normalized.slice(index * 2, index * 2 + 2), 16);
  }
  return result;
}