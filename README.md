# Visionary

Canvas-native documents, databases and presentations — built with **Vue 3.5**, **PixiJS 8**, **Motion for Vue**, **Lucide Vue**, **Loro CRDT**, and **ASP.NET Core 10**.

Every visible character, cell, table, shape and slide is drawn on a Pixi canvas. Vue owns only the application shell, menus, toolbars and the hidden textarea that drives keyboard/IME input. Loro is the only collaborative source of truth; the server's Loro document is the authoritative merge point.

## What is implemented

- **Word-like document**: Notion-style flow blocks (paragraph, headings, lists, todo, quote, code, divider, container, embedded database), slash commands, hover add/drag handles with reordering, selection toolbar, Markdown shortcuts, rich-text marks, IME-safe input, undo/redo, block split/merge/indent, embedded table blocks.
- **Multidimensional database**: typed fields (text, number, checkbox, single/multi select, date, URL, attachment, person, link, formula), rows, **seven views** — grid, gallery, form, gantt, kanban, search and calendar — with shared filters, sorts, search, view-local configuration, Notion-style click-select/double-click-edit, fill handle, frozen columns, keyboard navigation, and rectangular TSV copy/paste. Multiple data tables share one database document; the table switcher keeps each table's fields, rows and views separate. Formulas support current-row `[Field]` and `[Start]:[End]` ranges, whole-column `[数据表].[Field]`, cross-table `[Table].[Field]`, `CurrentValue`, `SUMIF`, `COUNTIF`, and aggregate methods. People fields use live collaborators, existing records, and an enterprise directory snapshot.
- **Presentation**: 1280×720 free canvas, slide rail, text/shape/image blocks, group/ungroup, resize/rotate, z-order, duplicated slides, animated inspector, empty-stage guidance and fullscreen-style presentation mode.
- **Collaboration**: official Loro protocol over WebSockets, server-side `LoroCs` room, presence via an ephemeral store, IndexedDB local updates/checkpoints, reconnect and offline editing.
- **Export**: canonical JSONL (one outermost block/page per line) and PagePack `.vspk` (MessagePack records + offset index + CRC32).

## Documentation

- [DESIGN.md](./DESIGN.md) — visual system, components, motion, and interaction contract.
- [架构.md](./架构.md) — English architecture, data structures, protocol, persistence, and verification.
- [design/visionary-ui.fig](./design/visionary-ui.fig) — OpenPencil design file with 12 product pages.
- [design/previews](./design/previews) — PNG previews for every page.
- [VISIONARY_PLAN.md](./VISIONARY_PLAN.md) — original long-form product plan (historical planning context).

## Repository layout

```text
apps/web                 Vue application and Pixi renderers
apps/server              ASP.NET Core 10 server, Loro rooms, SQLite persistence
apps/server.Tests        xUnit protocol/persistence/seed tests
packages/core            framework-free schema, Loro mapping, commands, views, JSONL, PagePack
packages/pixi-editor     text layout, input bridge, flow index, canvas geometry
apps/server/Seeds        generated .loro seed snapshots (document/database/presentation)
```

## Requirements

- Node.js ≥ 24 and pnpm 12
- .NET SDK 10 (`net10.0`)
- Chromium for Playwright (`pnpm --filter @visionary/web exec playwright install chromium`)

## Run locally

```bash
pnpm install
pnpm seed                 # regenerate apps/server/Seeds/*.loro when schema/seed changes
pnpm dev                  # Vite on :5173 + ASP.NET Core on :5100
```

Or run the two processes separately:

```bash
dotnet run --project apps/server --urls http://localhost:5100
pnpm --filter @visionary/web dev
```

 Open `http://127.0.0.1:5173`. Vite proxies `/api` and `/ws` to `http://localhost:5100`. The SQLite file lives at `apps/server/App_Data/visionary.db`; seeds are imported for every newly created document.

### Enterprise directory

The server can ingest a normalized organization snapshot from a connector file or URL:

- `Directory:SourcePath` or `Directory:SourceUrl` — connector output consumed by `POST /api/directory/sync`.
- `Directory:SourceToken` — optional bearer token for the connector URL.
- `Directory:SyncToken` — when set, sync requests must send `X-Directory-Token`.
- `Directory:SyncMinutes` — background refresh interval; `0` disables it.
- `Directory:Path` — persisted snapshot path, defaulting beside the SQLite database.

The feed is camelCase JSON with `departments: [{ id, name, parentId? }]` and `users: [{ id, name, email?, avatarUrl?, departmentIds? }]`. The connector is responsible for translating DingTalk, Feishu, LDAP or another directory into that shape.

## Verification

```bash
pnpm test                                  # core, editor primitives, web IndexedDB
dotnet test apps/server.Tests              # protocol, seed, SQLite and Loro interop
pnpm --filter @visionary/web build
pnpm --filter @visionary/web test:e2e      # Playwright smoke flow
```

WebKit and physical-iPhone checks:

```bash
pnpm --filter @visionary/web exec playwright install webkit
pnpm --filter @visionary/web test:e2e:safari  # Playwright WebKit + landscape insets
pnpm verify:device                            # database URL + LAN collector
pnpm verify:device -- --all                   # document, database and presentation
```

`verify:device` prints LAN URLs. Open each URL in iPhone Safari, allow Local
Network access, and rotate portrait to landscape. The probe posts measured
safe-area insets and layout bounds to the collector; results are written to
`apps/web/test-results/device-safe-area.json`. Playwright WebKit is an engine
check, not a substitute for the physical-device run.

The server exposes:

- `GET /api/documents`
- `POST /api/documents` `{ "kind": "document" | "database" | "presentation", "title": "..." }`
 - `GET /api/documents/{id}`
 - `GET /api/directory`, `GET /api/directory/users?q=...`
 - `POST /api/directory/sync`
 - `GET /ws` — Loro sync protocol (`%LOR` and `%EPH` rooms)

## Data and persistence model

- **Authoritative collaborative state:** server Loro snapshot + pending/update log in SQLite. Updates are appended before ACK and broadcast; snapshots compact periodically and on shutdown.
- **Client cache:** IndexedDB `visionary-local`, containing checkpoints and ordered local updates. A client reconstructs from snapshot → pending → updates, then reconnects and converges with the server.
- **Exports:** JSONL is canonical, deterministic and one physical line per outermost block/page. PagePack is a derived random-access binary container; neither replaces Loro.
- **PagePack layout:** `FileHeader(64) / Record* / Index / Footer(64)`, little-endian, UUIDv5 record keys, gzip optional, IEEE CRC-32 and strict fail-closed validation.

## Notes and limits

 - This is a single-process, trusted-environment product. There is no login, sharing ACL, multi-node scheduler or binary upload service.
 - Enterprise directory sync consumes a connector feed; no vendor SDK or OAuth flow is embedded in this repository.
 - Images and attachments are external `http(s)` URLs; unavailable/CORS-blocked images fall back to placeholders.
- The browser Loro WASM is loaded through the `loro-crdt/browser` entry to avoid bundler-dependent WASM initialization in Vite.
- Seeds are built once and copied by the server project; the browser never seeds a document and never supplies a snapshot on creation.

## Design references

- Vue `<script setup>` and macros: <https://vuejs.org/api/sfc-script-setup.html>
- PixiJS text systems: <https://pixijs.com/8.x/guides/components/text>
- Loro JS API: <https://loro.dev/docs/api/js>
- Loro sync protocol: <https://github.com/loro-dev/protocol/blob/main/protocol.md>
- loro-cs: <https://github.com/sensslen/loro-cs>
- ASP.NET Core WebSockets: <https://learn.microsoft.com/aspnet/core/fundamentals/websockets>
- Feishu Bitable formula semantics: [SUMIF](https://www.feishu.cn/hc/zh-CN/articles/318245300449), [COUNTIF](https://www.feishu.cn/hc/zh-CN/articles/690657049884), [CurrentValue](https://www.feishu.cn/hc/zh-CN/articles/129846167324)
- Feishu Bitable people fields: <https://www.feishu.cn/hc/zh-CN/articles/588912197499>
