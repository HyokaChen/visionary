const DATABASE_NAME = "visionary-local";
const DATABASE_VERSION = 1;
const CHECKPOINTS = "checkpoints";
const UPDATES = "updates";

export interface LocalCheckpoint {
  documentId: string;
  snapshot: Uint8Array;
  pending: Uint8Array | null;
  seq: number;
  savedAt: number;
}

export interface LocalUpdate {
  documentId: string;
  seq: number;
  bytes: Uint8Array;
  createdAt: number;
}

export interface LocalState {
  checkpoint: LocalCheckpoint | null;
  updates: LocalUpdate[];
}

let databasePromise: Promise<IDBDatabase> | null = null;

/** Safari before 17.4 has no Promise.withResolvers. */
function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  const { promise, resolve, reject } = deferred<IDBDatabase>();
  databasePromise = promise;
  const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
  request.onupgradeneeded = () => {
    const database = request.result;
    if (!database.objectStoreNames.contains(CHECKPOINTS)) {
      database.createObjectStore(CHECKPOINTS, { keyPath: "documentId" });
    }
    if (!database.objectStoreNames.contains(UPDATES)) {
      const store = database.createObjectStore(UPDATES, { keyPath: ["documentId", "seq"] });
      store.createIndex("byDocument", "documentId", { unique: false });
    }
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error("Cannot open IndexedDB"));
  return promise;
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  const { promise, resolve, reject } = deferred<void>();
  transaction.oncomplete = () => resolve();
  transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
  transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  return promise;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  const { promise, resolve, reject } = deferred<T>();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  return promise;
}

export async function loadLocalState(documentId: string): Promise<LocalState> {
  const database = await openDatabase();
  const transaction = database.transaction([CHECKPOINTS, UPDATES], "readonly");
  const checkpoint = (await requestResult(
    transaction.objectStore(CHECKPOINTS).get(documentId),
  )) as LocalCheckpoint | undefined;
  const index = transaction.objectStore(UPDATES).index("byDocument");
  const updates = (await requestResult(index.getAll(documentId))) as LocalUpdate[];
  await transactionDone(transaction);
  updates.sort((left, right) => left.seq - right.seq);
  return {
    checkpoint: checkpoint
      ? {
          ...checkpoint,
          snapshot: new Uint8Array(checkpoint.snapshot),
          pending: checkpoint.pending ? new Uint8Array(checkpoint.pending) : null,
        }
      : null,
    updates: updates.map((update) => ({ ...update, bytes: new Uint8Array(update.bytes) })),
  };
}

export async function appendLocalUpdate(
  documentId: string,
  seq: number,
  bytes: Uint8Array,
): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction(UPDATES, "readwrite");
  transaction.objectStore(UPDATES).put({
    documentId,
    seq,
    bytes,
    createdAt: Date.now(),
  } satisfies LocalUpdate);
  await transactionDone(transaction);
}

export async function saveLocalCheckpoint(
  documentId: string,
  snapshot: Uint8Array,
  pending: Uint8Array | null,
  seq: number,
): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction([CHECKPOINTS, UPDATES], "readwrite");
  transaction.objectStore(CHECKPOINTS).put({
    documentId,
    snapshot,
    pending,
    seq,
    savedAt: Date.now(),
  } satisfies LocalCheckpoint);
  const index = transaction.objectStore(UPDATES).index("byDocument");
  const cursorRequest = index.openCursor(IDBKeyRange.only(documentId));
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    const value = cursor.value as LocalUpdate;
    if (value.seq <= seq) cursor.delete();
    cursor.continue();
  };
  await transactionDone(transaction);
}

export async function clearLocalState(documentId: string): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction([CHECKPOINTS, UPDATES], "readwrite");
  transaction.objectStore(CHECKPOINTS).delete(documentId);
  const index = transaction.objectStore(UPDATES).index("byDocument");
  const cursorRequest = index.openCursor(IDBKeyRange.only(documentId));
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result;
    if (!cursor) return;
    cursor.delete();
    cursor.continue();
  };
  await transactionDone(transaction);
}
