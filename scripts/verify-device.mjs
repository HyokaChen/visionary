#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiPort = Number(process.env.VISIONARY_DEVICE_API_PORT ?? 5100);
const webPort = Number(process.env.VISIONARY_DEVICE_WEB_PORT ?? 5174);
const collectorPort = Number(process.env.VISIONARY_DEVICE_COLLECTOR_PORT ?? 5199);
const timeoutArg = process.argv.find((argument) => argument.startsWith("--timeout="));
const timeoutMs = Number(timeoutArg?.slice("--timeout=".length) ?? 300) * 1000;
const kinds = process.argv.includes("--all")
  ? ["document", "database", "presentation"]
  : ["database"];

function lanAddress() {
  const interfaces = networkInterfaces();
  for (const name of ["en0", "en1"]) {
    const address = interfaces[name]?.find(
      (entry) => entry.family === "IPv4" && !entry.internal,
    );
    if (address) return address.address;
  }
  for (const entries of Object.values(interfaces)) {
    const address = entries?.find(
      (entry) => entry.family === "IPv4" && !entry.internal,
    );
    if (address) return address.address;
  }
  return null;
}

async function reachable(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function waitFor(url, label) {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (await reachable(url)) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${label} did not become ready at ${url}`);
}

const children = [];
let collector = null;
let finished = false;
const records = new Map();

function stopChildren() {
  for (const child of children) {
    try {
      process.kill(-child.pid, "SIGINT");
    } catch {
      child.kill("SIGINT");
    }
  }
}

async function finish(code) {
  if (finished) return;
  finished = true;
  collector?.close();
  stopChildren();
  const results = [...records.values()];
  const directory = path.join(repoRoot, "apps/web/test-results");
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, "device-safe-area.json");
  await writeFile(
    file,
    JSON.stringify({ capturedAt: new Date().toISOString(), results }, null, 2),
  );
  const failures = results.filter((result) =>
    result.checks.some((check) => !check.ok),
  );
  console.log(
    `\n${results.length} capture(s), ${failures.length} failing. Results: ${file}`,
  );
  process.exit(code);
}

function startCollector() {
  collector = createServer((request, response) => {
    response.setHeader("Access-Control-Allow-Origin", "*");
    response.setHeader("Access-Control-Allow-Headers", "content-type");
    response.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    if (request.method === "OPTIONS") {
      response.writeHead(204).end();
      return;
    }
    if (request.method !== "POST" || request.url !== "/result") {
      response.writeHead(404).end();
      return;
    }
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      if (body.length < 1_000_000) body += chunk;
    });
    request.on("end", () => {
      try {
        const result = JSON.parse(body);
        if (
          typeof result.kind !== "string" ||
          !Array.isArray(result.checks) ||
          !result.safe ||
          !result.viewport
        ) {
          throw new Error("invalid probe payload");
        }
        const key = `${result.kind}:${result.orientation}`;
        records.set(key, result);
        const failed = result.checks.filter((check) => !check.ok);
        console.log(
          `[${result.kind}] ${result.orientation} ${failed.length === 0 ? "PASS" : "FAIL"} ` +
            `safe=${result.safe.top}/${result.safe.right}/${result.safe.bottom}/${result.safe.left}`,
        );
        for (const check of failed) console.log(`  - ${check.name}: ${check.detail}`);
        response.writeHead(204).end();
        const expected = kinds.every((kind) =>
          ["portrait", "landscape"].every((orientation) =>
            records.has(`${kind}:${orientation}`),
          ),
        );
        if (expected) {
          const failedCaptures = [...records.values()].some((capture) =>
            capture.checks.some((check) => !check.ok),
          );
          response.once("finish", () => {
            setTimeout(() => {
              void finish(failedCaptures ? 1 : 0);
            }, 5000);
          });
        }
      } catch (error) {
        response.writeHead(400).end(String(error));
      }
    });
  });
  return new Promise((resolve) => {
    collector.listen(collectorPort, "0.0.0.0", resolve);
  });
}

async function startServices() {
  const apiUrl = `http://127.0.0.1:${apiPort}/api/documents`;
  if (!(await reachable(apiUrl))) {
    const server = spawn(
      "dotnet",
      ["run", "--project", "apps/server", "--urls", `http://0.0.0.0:${apiPort}`],
      { cwd: repoRoot, stdio: "inherit", detached: true },
    );
    children.push(server);
    await waitFor(apiUrl, "API server");
  }
  const webUrl = `http://${lan}:${webPort}`;
  if (!(await reachable(webUrl))) {
    const web = spawn(
      "pnpm",
      ["exec", "vite", "--config", "vite.test.config.ts", "--host", "0.0.0.0"],
      { cwd: path.join(repoRoot, "apps/web"), stdio: "inherit", detached: true },
    );
    children.push(web);
    await waitFor(webUrl, "web server");
  }
}

async function createDocument(kind) {
  const response = await fetch(`http://127.0.0.1:${apiPort}/api/documents`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind, title: `Device probe ${kind}` }),
  });
  if (!response.ok) throw new Error(`create ${kind} failed: ${response.status}`);
  return (await response.json()).id;
}

process.on("SIGINT", () => {
  void finish(130);
});
process.on("SIGTERM", () => {
  void finish(130);
});

const lan = lanAddress();
if (!lan) {
  console.error("No LAN IPv4 address found. Connect Wi-Fi and retry.");
  process.exit(1);
}

await startCollector();
await startServices();

const collectorUrl = `http://${lan}:${collectorPort}`;
console.log("\nOpen these URLs in Safari on the iPhone:");
for (const kind of kinds) {
  const id = await createDocument(kind);
  const probe = new URLSearchParams({
    "device-probe": "1",
    collect: collectorUrl,
    kind,
  });
  console.log(`  ${kind}: http://${lan}:${webPort}/d/${id}?${probe}`);
}
console.log(
  "\nAllow Local Network access if Safari asks. Rotate portrait -> landscape on each page.\n" +
    "The probe posts automatically; Ctrl+C writes a partial report.",
);

setTimeout(() => {
  console.error(`\nTimed out after ${timeoutMs / 1000}s.`);
  void finish(1);
}, timeoutMs);
