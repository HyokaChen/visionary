import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LoroDoc } from "loro-crdt";
import {
  checkSnapshot,
  initializeDocument,
  materializeSnapshot,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const outputDirectory = resolve(here, "../../../apps/server/Seeds");

const kinds = ["document", "database", "presentation"] as const;

await mkdir(outputDirectory, { recursive: true });
for (const kind of kinds) {
  const doc = new LoroDoc();
  initializeDocument(doc, kind, { createdAt: 0 });
  const snapshot = materializeSnapshot(doc, "00000000-0000-4000-8000-000000000000", kind);
  checkSnapshot(snapshot);
  const bytes = doc.export({ mode: "snapshot" });
  const path = resolve(outputDirectory, `${kind}.loro`);
  await writeFile(path, bytes);
  console.log(`${kind}: ${bytes.length} bytes -> ${path}`);
}
