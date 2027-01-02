import { EphemeralStore, LoroDoc, type Value } from "loro-crdt";
import { LoroWebsocketClient, ClientStatus } from "loro-websocket";
import { LoroAdaptor, LoroEphemeralAdaptor } from "loro-adaptors/loro";
import { configureDocument, createUuid, rootMeta } from "@visionary/core";
import {
  appendLocalUpdate,
  loadLocalState,
  saveLocalCheckpoint,
} from "./localStore.js";

import type { DocSelectionPresence } from "./docPresence.js";
import { mergePeople, type DirectoryPerson } from "@/people/directory";

export type ConnectionState = "connecting" | "connected" | "disconnected";

export interface PresenceTarget {
  kind: "title" | "flow" | "grid" | "canvas" | "view";
  blockId?: string;
  slideId?: string;
  databaseId?: string;
  viewId?: string;
  rowId?: string;
  fieldId?: string;
  doc?: DocSelectionPresence | null;
}

export interface PeerPresence {
  peerId: string;
  userId: string;
  name: string;
  color: string;
  target: PresenceTarget | null;
}

interface PresenceRecord {
  user: { id?: string; name: string; color: string };
  target: PresenceTarget | null;
}

export interface CollabSessionOptions {
  documentId: string;
  onConnection: (state: ConnectionState) => void;
  onPeers: (peers: PeerPresence[]) => void;
}

const ID_KEY = "visionary.user.id";
const NAME_KEY = "visionary.user.name";
const COLOR_KEY = "visionary.user.color";
const CHECKPOINT_INTERVAL = 100;
const PRESENCE_TTL = 60_000;
const PRESENCE_HEARTBEAT = 15_000;

export function localIdentity(): { id: string; name: string; color: string } {
  const storedId = localStorage.getItem(ID_KEY);
  const storedName = localStorage.getItem(NAME_KEY);
  const storedColor = localStorage.getItem(COLOR_KEY);
  if (storedId && storedName && storedColor) {
    return { id: storedId, name: storedName, color: storedColor };
  }
  const id = storedId ?? createUuid();
  const name = storedName ?? `Guest ${Math.floor(Math.random() * 900 + 100)}`;
  const palette = ["#0D9488", "#4F46E5", "#C2410C", "#7C3AED", "#0369A1", "#BE123C"];
  const color =
    storedColor ?? palette[Math.floor(Math.random() * palette.length)];
  localStorage.setItem(ID_KEY, id);
  localStorage.setItem(NAME_KEY, name);
  localStorage.setItem(COLOR_KEY, color);
  return { id, name, color };
}

export class CollabSession {
  readonly doc: LoroDoc;
  readonly store: EphemeralStore;
  readonly documentId: string;
  private readonly options: CollabSessionOptions;
  private client: LoroWebsocketClient | null = null;
  private documentRoom: Awaited<ReturnType<LoroWebsocketClient["join"]>> | null = null;
  private ephemeralRoom: Awaited<ReturnType<LoroWebsocketClient["join"]>> | null = null;
  private localUnsubscribe: (() => void) | null = null;
  private readonly unsubscribes: (() => void)[] = [];
  private readonly identity = localIdentity();
  private sequence = 1;
  private writes: Promise<void> = Promise.resolve();
  private presenceTarget: PresenceTarget | null = null;
  private presencePublished = false;
  private presenceKey = "";
  private presenceWriteQueued = false;
  private peersKey = "";
  private presenceHeartbeat: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private peersSubscribed = false;
  private destroyed = false;

  constructor(options: CollabSessionOptions, doc?: LoroDoc) {
    this.options = options;
    this.documentId = options.documentId;
    this.doc = doc ?? new LoroDoc();
    configureDocument(this.doc);
    this.store = new EphemeralStore(PRESENCE_TTL);
    this.presenceHeartbeat = window.setInterval(() => {
      if (this.presencePublished) this.writePresence();
    }, PRESENCE_HEARTBEAT);
  }

  static async open(options: CollabSessionOptions): Promise<CollabSession> {
    const doc = new LoroDoc();
    configureDocument(doc);
    const state = await loadLocalState(options.documentId);
    if (state.checkpoint) {
      doc.import(state.checkpoint.snapshot);
      if (state.checkpoint.pending) doc.import(state.checkpoint.pending);
    }
    for (const update of state.updates) {
      try {
        doc.import(update.bytes);
      } catch {
        // Corrupt local tail: ignore it; the server remains authoritative.
      }
    }
    const session = new CollabSession(options, doc);
    session.sequence = (state.updates[state.updates.length - 1]?.seq ?? state.checkpoint?.seq ?? 0) + 1;
    session.persistLocalEdits();
    session.start();
    return session;
  }

  get ready(): boolean {
    const meta = rootMeta(this.doc);
    return meta.schemaVersion === 1;
  }

  get peerId(): string {
    return this.doc.peerIdStr;
  }

  private persistLocalEdits(): void {
    this.localUnsubscribe = this.doc.subscribeLocalUpdates((bytes) => {
      const seq = this.sequence++;
      this.writes = this.writes
        .then(() => appendLocalUpdate(this.documentId, seq, bytes))
        .then(() => {
          if (seq % CHECKPOINT_INTERVAL === 0) return this.checkpoint(seq);
          return undefined;
        })
        .catch(() => undefined);
    });
  }

  private async checkpoint(seq: number): Promise<void> {
    if (this.destroyed) return;
    const snapshot = this.doc.export({ mode: "snapshot" });
    const pending = this.doc.exportPendingUpdates() ?? null;
    await saveLocalCheckpoint(this.documentId, snapshot, pending, seq);
  }

  private start(): void {
    this.options.onConnection("connecting");
    void this.connect();
  }

  private async connect(): Promise<void> {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const client = new LoroWebsocketClient({
      url: `${protocol}//${location.host}/ws`,
      pingIntervalMs: 20_000,
    });
    this.client = client;
    const offStatus = client.onStatusChange((status) => {
      if (this.destroyed) return;
      if (status === ClientStatus.Connected) this.options.onConnection("connected");
      else if (status === ClientStatus.Disconnected) this.options.onConnection("disconnected");
      else this.options.onConnection("connecting");
    });
    this.unsubscribes.push(offStatus);

    try {
      await client.waitConnected();
      const documentAdaptor = new LoroAdaptor(this.doc, {
        onImportError: (error) => console.error("Loro import failed", error),
        onUpdateError: (updates, code, reason) =>
          console.error("Loro update rejected", { bytes: updates.length, code, reason }),
      });
      const ephemeralAdaptor = new LoroEphemeralAdaptor(this.store);
      this.documentRoom = await client.join({
        roomId: this.documentId,
        crdtAdaptor: documentAdaptor,
      });
      this.ephemeralRoom = await client.join({
        roomId: this.documentId,
        crdtAdaptor: ephemeralAdaptor,
      });
      await Promise.all([
        this.documentRoom.waitForReachingServerVersion().catch(() => undefined),
        this.ephemeralRoom.waitForReachingServerVersion().catch(() => undefined),
      ]);
      if (this.destroyed) return;
      this.presenceKey = "";
      this.setPresence(this.presenceTarget);
      this.reconnectAttempt = 0;
      this.options.onConnection("connected");
      await this.checkpoint(this.sequence - 1);
    } catch (error) {
      console.error("Collaboration connection failed", error);
      void this.ephemeralRoom?.destroy().catch(() => undefined);
      void this.documentRoom?.destroy().catch(() => undefined);
      this.ephemeralRoom = null;
      this.documentRoom = null;
      this.client = null;
      client.destroy();
      if (!this.destroyed) {
        this.options.onConnection("disconnected");
        this.scheduleReconnect();
      }
    }

    if (!this.peersSubscribed) {
      const offStore = this.store.subscribe((event) => {
        if (event.by === "local") return;
        const own = this.doc.peerIdStr;
        let foreign = false;
        for (const id of event.added) {
          if (id !== own) foreign = true;
        }
        for (const id of event.updated) {
          if (id !== own) foreign = true;
        }
        for (const id of event.removed) {
          if (id !== own) foreign = true;
        }
        if (foreign) this.emitPeers();
      });
      this.unsubscribes.push(offStore);
      this.peersSubscribed = true;
    }
    this.emitPeers();
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.reconnectTimer !== null) return;
    const delay = Math.min(5_000, 500 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.destroyed) void this.connect();
    }, delay);
  }

  setPresence(target: PresenceTarget | null): void {
    if (this.destroyed) return;
    this.presenceTarget = target;
    this.presencePublished = true;
    const key = JSON.stringify(target);
    if (key === this.presenceKey) return;
    this.presenceKey = key;
    if (this.presenceWriteQueued) return;
    this.presenceWriteQueued = true;
    queueMicrotask(() => {
      this.presenceWriteQueued = false;
      if (!this.destroyed) this.writePresence();
    });
  }

  private writePresence(): void {
    if (this.destroyed) return;
    this.store.set(this.doc.peerIdStr, {
      user: this.identity,
      target: this.presenceTarget,
    } as unknown as Value);
  }

  updatePresence(target: PresenceTarget | null): void {
    this.setPresence(target);
  }

  directory(): DirectoryPerson[] {
    const records = this.store.getAllStates() as Record<string, PresenceRecord | undefined>;
    const people: DirectoryPerson[] = [
      { id: this.identity.id, name: this.identity.name, color: this.identity.color },
    ];
    for (const record of Object.values(records)) {
      const user = record?.user;
      if (!user) continue;
      if (typeof user.id === "string" && typeof user.name === "string" && user.name.trim()) {
        people.push({ id: user.id, name: user.name.trim(), color: user.color });
      }
    }
    return mergePeople(people);
  }

  private emitPeers(): void {
    const records = this.store.getAllStates() as Record<string, PresenceRecord | undefined>;
    const peers: PeerPresence[] = [];
    for (const [peerId, record] of Object.entries(records)) {
      if (!record || peerId === this.doc.peerIdStr) continue;
      const color = /^#[0-9A-Fa-f]{6}$/.test(record.user?.color ?? "")
        ? record.user.color
        : "#64748B";
      const name = typeof record.user?.name === "string" ? record.user.name.trim() : "";
      peers.push({
        peerId,
        userId:
          typeof record.user?.id === "string" && record.user.id
            ? record.user.id
            : peerId,
        name: name || "Anonymous",
        color,
        target: record.target ?? null,
      });
    }
    const key = peers
      .map(
        (peer) =>
          `${peer.peerId}\u0000${peer.userId}\u0000${peer.name}\u0000${peer.color}\u0000${JSON.stringify(peer.target)}`,
      )
      .sort()
      .join("\u0001");
    if (key === this.peersKey) return;
    this.peersKey = key;
    this.options.onPeers(peers);
  }

  async flush(): Promise<void> {
    await this.checkpoint(this.sequence - 1);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.localUnsubscribe?.();
    if (this.presenceHeartbeat !== null) window.clearInterval(this.presenceHeartbeat);
    this.presenceHeartbeat = null;
    if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    void this.ephemeralRoom?.destroy().catch(() => undefined);
    void this.documentRoom?.destroy().catch(() => undefined);
    this.client?.destroy();
    this.store.destroy();
  }
}
