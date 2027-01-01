import type { Attachment, CellValue, DatabaseData, Field, Row, View } from "@visionary/core";

export function canShareDatabaseColumns(): boolean {
  return typeof SharedArrayBuffer !== "undefined" && globalThis.crossOriginIsolated === true;
}

export type ColumnarColumn =
  | { kind: "number"; fieldId: string; values: Float64Array; present: Uint8Array }
  | { kind: "checkbox"; fieldId: string; values: Uint8Array; present: Uint8Array }
  | {
      kind: "text";
      fieldId: string;
      data: Uint8Array;
      offsets: Uint32Array;
      present: Uint8Array;
    }
  | { kind: "multiSelect"; fieldId: string; values: (string[] | null)[] }
  | { kind: "attachment"; fieldId: string; values: (Attachment[] | null)[] }
  | { kind: "json"; fieldId: string; values: (CellValue | null)[] };

export interface ColumnarDatabase {
  id: string;
  name: string;
  fields: Field[];
  views: View[];
  rowIds: string[];
  createdAt: Float64Array;
  columns: ColumnarColumn[];
}

export interface EncodedDatabase {
  payload: ColumnarDatabase;
  transfer: ArrayBuffer[];
}

function allocate(bytes: number, shared: boolean): ArrayBufferLike {
  return shared ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes);
}

function addTransfer(buffer: ArrayBufferLike, transfer: Set<ArrayBuffer>): void {
  if (buffer instanceof ArrayBuffer) transfer.add(buffer);
}

function encodeTextColumn(
  fieldId: string,
  rows: Row[],
  shared: boolean,
  transfer: Set<ArrayBuffer>,
): ColumnarColumn {
  const count = rows.length;
  const offsets = new Uint32Array(allocate((count + 1) * Uint32Array.BYTES_PER_ELEMENT, shared));
  const present = new Uint8Array(allocate(count, shared));
  let data = new Uint8Array(Math.max(64, count * 8));
  let length = 0;
  const encoder = new TextEncoder();
  for (let index = 0; index < count; index += 1) {
    offsets[index] = length;
    const value = rows[index].cells[fieldId];
    if (value === null || value === undefined) continue;
    present[index] = 1;
    const text = String(value);
    while (true) {
      const result = encoder.encodeInto(text, data.subarray(length));
      if (result.read === text.length) {
        length += result.written;
        break;
      }
      const next = new Uint8Array(
        Math.max(data.length * 2, length + text.length * 4 + 64),
      );
      next.set(data.subarray(0, length));
      data = next;
    }
  }
  offsets[count] = length;
  const bytes = data.subarray(0, length);
  // TextDecoder rejects SharedArrayBuffer views; text bytes stay transferable.
  addTransfer(bytes.buffer, transfer);
  addTransfer(offsets.buffer, transfer);
  addTransfer(present.buffer, transfer);
  return { kind: "text", fieldId, data: bytes, offsets, present };
}

function encodeColumn(field: Field, rows: Row[], shared: boolean, transfer: Set<ArrayBuffer>): ColumnarColumn {
  const count = rows.length;
  const fieldId = field.id;
  if (field.type === "number") {
    const values = new Float64Array(allocate(count * Float64Array.BYTES_PER_ELEMENT, shared));
    const present = new Uint8Array(allocate(count, shared));
    addTransfer(values.buffer, transfer);
    addTransfer(present.buffer, transfer);
    for (let index = 0; index < count; index += 1) {
      const value = rows[index].cells[fieldId];
      if (typeof value === "number") {
        values[index] = value;
        present[index] = 1;
      }
    }
    return { kind: "number", fieldId, values, present };
  }
  if (field.type === "checkbox") {
    const values = new Uint8Array(allocate(count, shared));
    const present = new Uint8Array(allocate(count, shared));
    addTransfer(values.buffer, transfer);
    addTransfer(present.buffer, transfer);
    for (let index = 0; index < count; index += 1) {
      const value = rows[index].cells[fieldId];
      if (value === true || value === false) {
        values[index] = value ? 1 : 0;
        present[index] = 1;
      }
    }
    return { kind: "checkbox", fieldId, values, present };
  }
  if (field.type === "multiSelect") {
    return {
      kind: "multiSelect",
      fieldId,
      values: rows.map((row) => {
        const value = row.cells[fieldId];
        return Array.isArray(value) ? (value as string[]) : null;
      }),
    };
  }
  if (field.type === "attachment") {
    return {
      kind: "attachment",
      fieldId,
      values: rows.map((row) => {
        const value = row.cells[fieldId];
        return Array.isArray(value) ? (value as Attachment[]) : null;
      }),
    };
  }
  if (field.type === "person" || field.type === "link") {
    return {
      kind: "json",
      fieldId,
      values: rows.map((row) => row.cells[fieldId] ?? null),
    };
  }
  return encodeTextColumn(fieldId, rows, shared, transfer);
}

export function encodeDatabaseColumns(database: DatabaseData, shared: boolean): EncodedDatabase {
  const transfer = new Set<ArrayBuffer>();
  const createdAt = new Float64Array(
    allocate(database.rows.length * Float64Array.BYTES_PER_ELEMENT, shared),
  );
  addTransfer(createdAt.buffer, transfer);
  for (let index = 0; index < database.rows.length; index += 1) {
    createdAt[index] = database.rows[index].createdAt;
  }
  const columns = database.fields.map((field) =>
    encodeColumn(field, database.rows, shared, transfer),
  );
  return {
    payload: {
      id: database.id,
      name: database.name,
      fields: database.fields,
      views: database.views,
      rowIds: database.rows.map((row) => row.id),
      createdAt,
      columns,
    },
    transfer: [...transfer],
  };
}

export function decodeDatabaseColumns(payload: ColumnarDatabase): DatabaseData {
  const rows: Row[] = payload.rowIds.map((id, index) => ({
    id,
    createdAt: payload.createdAt[index],
    cells: {},
  }));
  const decoder = new TextDecoder();
  for (const column of payload.columns) {
    for (let index = 0; index < rows.length; index += 1) {
      let value: CellValue = null;
      switch (column.kind) {
        case "number":
          if (column.present[index]) value = column.values[index];
          break;
        case "checkbox":
          if (column.present[index]) value = column.values[index] === 1;
          break;
        case "text":
          if (column.present[index]) {
            value = decoder.decode(
              column.data.subarray(column.offsets[index], column.offsets[index + 1]),
            );
          }
          break;
        case "multiSelect":
        case "attachment":
        case "json":
          value = column.values[index];
          break;
      }
      if (value !== null) rows[index].cells[column.fieldId] = value;
    }
  }
  return {
    id: payload.id,
    name: payload.name,
    fields: payload.fields,
    views: payload.views,
    rows,
  };
}
