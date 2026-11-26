import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  appendLocalUpdate,
  clearLocalState,
  loadLocalState,
  saveLocalCheckpoint,
} from "../src/collab/localStore.js";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("local IndexedDB persistence", () => {
  beforeEach(async () => {
    await clearLocalState(id);
  });

  it("stores updates in sequence and loads them in order", async () => {
    await appendLocalUpdate(id, 2, new Uint8Array([2]));
    await appendLocalUpdate(id, 1, new Uint8Array([1]));
    const state = await loadLocalState(id);
    expect(state.checkpoint).toBeNull();
    expect(state.updates.map((update) => update.seq)).toEqual([1, 2]);
    expect(Array.from(state.updates[0].bytes)).toEqual([1]);
  });

  it("writes a checkpoint and deletes covered updates", async () => {
    await appendLocalUpdate(id, 1, new Uint8Array([1]));
    await appendLocalUpdate(id, 2, new Uint8Array([2]));
    await appendLocalUpdate(id, 3, new Uint8Array([3]));
    await saveLocalCheckpoint(id, new Uint8Array([9, 9]), null, 2);
    const state = await loadLocalState(id);
    expect(state.checkpoint?.seq).toBe(2);
    expect(Array.from(state.checkpoint?.snapshot ?? [])).toEqual([9, 9]);
    expect(state.checkpoint?.pending).toBeNull();
    expect(state.updates.map((update) => update.seq)).toEqual([3]);
  });

  it("clears a document's local data", async () => {
    await appendLocalUpdate(id, 1, new Uint8Array([1]));
    await saveLocalCheckpoint(id, new Uint8Array([5]), new Uint8Array([6]), 1);
    await clearLocalState(id);
    const state = await loadLocalState(id);
    expect(state.checkpoint).toBeNull();
    expect(state.updates).toEqual([]);
  });
});
