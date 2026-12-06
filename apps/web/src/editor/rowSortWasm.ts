interface RowSortExports {
  memory: WebAssembly.Memory;
  alloc(size: number): number;
  reset_heap(): void;
  sort_indices_multi(
    keys: number,
    directions: number,
    indices: number,
    scratch: number,
    length: number,
    keyCount: number,
  ): void;
}

let gate: Promise<RowSortExports | null> | null = null;

export function loadRowSortWasm(): Promise<RowSortExports | null> {
  gate ??= (async () => {
    try {
      const url = new URL(`${import.meta.env.BASE_URL}wasm/row-sort.wasm`, self.location.origin);
      const response = await fetch(url);
      if (!response.ok) return null;
      let instance: WebAssembly.Instance;
      const fallback = response.clone();
      try {
        ({ instance } = await WebAssembly.instantiateStreaming(response, {}));
      } catch {
        ({ instance } = await WebAssembly.instantiate(await fallback.arrayBuffer(), {}));
      }
      return instance.exports as unknown as RowSortExports;
    } catch {
      return null;
    }
  })();
  return gate;
}

/** Returns stable indices sorted by column-major f64 keys, or null when unavailable. */
export function sortNumericIndices(
  wasm: RowSortExports | null,
  keys: Float64Array[],
  descending: boolean[],
): Uint32Array | null {
  if (!wasm || keys.length === 0) return null;
  const length = keys[0].length;
  if (length < 2 || keys.some((column) => column.length !== length)) return null;
  const keyCount = keys.length;
  const keyBytes = length * Float64Array.BYTES_PER_ELEMENT;
  wasm.reset_heap();
  const keysPointer = wasm.alloc(keyBytes * keyCount);
  const directionsPointer = wasm.alloc(keyCount * Uint32Array.BYTES_PER_ELEMENT);
  const indicesPointer = wasm.alloc(length * Uint32Array.BYTES_PER_ELEMENT);
  const scratchPointer = wasm.alloc(length * Uint32Array.BYTES_PER_ELEMENT);
  if (!keysPointer || !directionsPointer || !indicesPointer || !scratchPointer) return null;
  const directions = new Uint32Array(wasm.memory.buffer, directionsPointer, keyCount);
  for (let keyIndex = 0; keyIndex < keyCount; keyIndex += 1) {
    new Float64Array(
      wasm.memory.buffer,
      keysPointer + keyIndex * keyBytes,
      length,
    ).set(keys[keyIndex]);
    directions[keyIndex] = descending[keyIndex] ? 1 : 0;
  }
  wasm.sort_indices_multi(
    keysPointer,
    directionsPointer,
    indicesPointer,
    scratchPointer,
    length,
    keyCount,
  );
  return new Uint32Array(wasm.memory.buffer, indicesPointer, length).slice();
}
