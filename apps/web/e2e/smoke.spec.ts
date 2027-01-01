import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("home page scrolls and exposes the workspace index entry", async ({ page }) => {
  await page.goto("/");
  const home = page.locator(".home");
  await expect(home).toBeVisible();
  await expect(home).toHaveCSS("overflow-y", "auto");
  await page.getByRole("button", { name: /^Workspaces \d+$/ }).click();
  await expect.poll(() => home.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await expect(page.locator(".library")).toBeVisible();
});

test("creates a document, types on the canvas and exports merged JSONL", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".create-card")).toHaveCount(3);
  await page.locator(".create-card").first().click();
  await page.waitForURL(/\/d\/[0-9a-f-]+$/);
  await expect(page.locator(".rich-toolbar")).toBeVisible();
  await expect(page.locator(".floating-toolbar")).toHaveCount(0);
  await expect(page.locator(".selection-toolbar")).toHaveCount(1);
  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("tabindex", "0");

  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas has no box");
  await page.mouse.click(box.x + 300, box.y + 150);
  await expect(page.locator(".rich-toolbar")).toBeVisible();
  await expect(page.locator(".text-toolbar")).toHaveCount(0);
  await page.keyboard.type("A canvas-native sentence");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.getByRole("button", { name: "Bold", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Strikethrough", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Inline code", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Text color", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Align left", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Bulleted list", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Numbered list", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "To-do list", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Bold", exact: true }).click();
  await expect(page.getByRole("button", { name: "Bold", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Clear formatting", exact: true }).click();
  await expect(page.getByRole("button", { name: "Bold", exact: true })).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Text color", exact: true }).click();
  await expect(page.locator(".color-palette")).toBeVisible();
  await expect(page.locator(".color-palette")).toBeInViewport();
  await expect(page.locator(".color-palette .swatch")).toHaveCount(7);
  await page.keyboard.press("Escape");
  await expect(page.locator(".color-palette")).toHaveCount(0);
  await expect(page.locator(".text-toolbar")).toHaveCount(0);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second paragraph");
  await expect(page.locator(".doc-status")).toContainText(/2\s*blocks/i);

  await page.locator(".export").click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "JSONL snapshot" }).click();
  const download = await downloadPromise;
  const path = await download.path();
  if (!path) throw new Error("Download path is missing");
  const jsonl = await readFile(path, "utf8");
  expect(jsonl).toContain("A canvas-native sentence");
  expect(jsonl).toContain("Second paragraph");
  expect(jsonl.split("\n").filter(Boolean)).toHaveLength(2);
});

test("slash menu inserts a heading through keyboard navigation", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "document", title: "Slash smoke" },
  });
  expect(created.status()).toBe(201);
  const body = (await created.json()) as { id: string };
  await page.goto(`/d/${body.id}`);
  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas has no box");
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("/head");
  await expect(page.locator(".slash-menu")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".slash-menu")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".block-toolbar .block-type-button")).toHaveAttribute("data-block-type", "heading1");
});

test("block type menu switches the active block with Lucide icons", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "document", title: "Block type smoke" },
  });
  expect(created.status()).toBe(201);
  const body = (await created.json()) as { id: string };
  await page.goto(`/d/${body.id}`);
  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas has no box");
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("Switch this block");
  await page.keyboard.press("Escape");
  await page.locator(".block-toolbar .block-type-button").click();
  await expect(page.locator(".type-menu")).toBeVisible();
  await page.getByRole("button", { name: /Heading 2/ }).click();
  await expect(page.locator(".type-menu")).toHaveCount(0);
  await expect(page.locator(".block-toolbar .block-type-button")).toHaveAttribute("data-block-type", "heading2");
});

test("context menu focuses its first item and navigates with the keyboard", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "document", title: "Context smoke" },
  });
  expect(created.status()).toBe(201);
  const body = (await created.json()) as { id: string };
  await page.goto(`/d/${body.id}`);
  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas has no box");
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("Context menu");
  await page.mouse.click(box.x + 300, box.y + 150, { button: "right" });
  await expect(page.locator(".context-menu")).toBeVisible();
  await expect(page.locator(":focus")).toContainText("Edit block");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(":focus")).toContainText("Duplicate");
  await page.keyboard.press("Escape");
  await expect(page.locator(".context-menu")).toHaveCount(0);
});

test("creates another data table and evaluates a cross-table formula", async ({ page, request }) => {
  const database = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Multi table smoke" },
  });
  expect(database.status()).toBe(201);
  const body = (await database.json()) as { id: string };
  await page.goto(`/d/${body.id}`);
  const table = page.getByRole("combobox", { name: "Data table" });
  await expect(table.locator("option:checked")).toHaveText("Untitled database");
  await page.getByRole("button", { name: "New table" }).click();
  await expect(table.locator("option:checked")).toHaveText("Table 2");
  await page.getByRole("button", { name: "New record" }).click();
  await page.keyboard.type("Alpha");
  await page.keyboard.press("Enter");
  await table.selectOption({ label: "Untitled database" });
  await expect(table.locator("option:checked")).toHaveText("Untitled database");

  await page.getByRole("button", { name: "Show and hide fields" }).click();
  await page.locator(".fields-popover").getByRole("button", { name: "Add field" }).click();
  const fieldForm = page.locator(".add-field");
  await fieldForm.locator("select").selectOption("formula");
  await fieldForm.locator("input").fill("Count A");
  await fieldForm.locator("textarea").fill('COUNTIF([Table 2].[Name], CurrentValue != "")');
  await fieldForm.getByRole("button", { name: "Add", exact: true }).click();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "New record" }).click();
  await page.getByRole("button", { name: "Open record details" }).click();
  await expect(
    page.locator(".record-fields li", { hasText: "Count A" }).locator(".record-formula"),
  ).toHaveText("1");
});

test("database views and presentation stage stay canvas-rendered", async ({ page, request }) => {
  const database = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "View smoke" },
  });
  expect(database.status()).toBe(201);
  const databaseBody = (await database.json()) as { id: string };
  await page.goto(`/d/${databaseBody.id}`);
  await page.locator(".view-rail").waitFor();
  await expect(page.locator(".view-commandbar")).toBeVisible();
  await expect(page.locator("canvas")).toHaveAttribute("tabindex", "0");
  await page.getByRole("button", { name: "Sort records" }).click();
  await expect(page.locator(".sort-popover")).toBeVisible();
  await page.locator(".sort-popover").getByRole("button", { name: /^Add$/ }).click();
  await page.locator(".sort-popover").getByRole("button", { name: "Apply to view" }).click();
  await expect(page.locator(".view-commandbar")).toContainText("Sort");
  await expect(page.locator(".view-state-strip")).toHaveCount(0);
  await page.getByRole("button", { name: "Group records" }).click();
  await expect(page.locator(".group-popover")).toBeVisible();
  await page.locator(".group-popover").getByRole("button", { name: /Status/ }).click();
  await page.locator(".group-popover").getByRole("button", { name: "Apply to view" }).click();
  await expect(page.locator(".view-commandbar")).toContainText("Group");
  await expect(page.locator(".view-state-strip")).toHaveCount(0);
  await page.getByRole("button", { name: "New view" }).click();
  await page.getByRole("button", { name: "Gantt" }).click();
  await expect(page.locator("canvas")).toBeVisible();
  await page.getByRole("button", { name: "View settings" }).click();
  await expect(page.locator(".view-settings-popover")).toBeVisible();
  await page.getByRole("button", { name: "View settings" }).click();
  await expect(page.locator(".quick-search input")).toBeVisible();
  await page.locator(".quick-search input").fill("Alpha");
  await expect(page.locator(".quick-search input")).toHaveValue("Alpha");
  await expect(page.locator(".search-hero")).toHaveCount(0);
  await expect(page.locator(".view-tab.active")).toContainText("Gantt");
  await page.getByRole("button", { name: "New view" }).click();
  await page.getByRole("button", { name: "Form", exact: true }).click();
  await expect(page.locator(".view-tab.active")).toContainText("Form");
  await expect(page.locator(".quick-search")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Filter records" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sort records" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Display settings" })).toBeVisible();

  const presentation = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "presentation", title: "Stage smoke" },
  });
  expect(presentation.status()).toBe(201);
  const presentationBody = (await presentation.json()) as { id: string };
  await page.goto(`/d/${presentationBody.id}`);
  await expect(page.getByRole("button", { name: "Present", exact: true })).toBeVisible();
  await expect(page.locator(".inspector-panel")).toBeVisible();
  await page.getByRole("button", { name: "Text tool" }).click();
  const presentationCanvas = page.locator("canvas");
  const presentationBox = await presentationCanvas.boundingBox();
  if (!presentationBox) throw new Error("Presentation canvas has no box");
  await page.mouse.click(
    presentationBox.x + presentationBox.width / 2,
    presentationBox.y + presentationBox.height / 2,
  );
  await page.keyboard.type("Canvas stage");
  await expect(page.locator(".slide-status")).toContainText("1 / 1");
  await expect(page.locator(".selection-bar")).toBeVisible();
  await expect(page.getByRole("button", { name: "Align text center" })).toBeVisible();
  await page.getByRole("button", { name: "Align to slide" }).click();
  await expect(page.getByRole("menu", { name: "Align to slide" })).toBeVisible();
  await expect(page.locator(".notes-dock .notes-input")).toBeVisible();
  await expect(page.getByRole("button", { name: "Media", exact: true })).toBeVisible();
  const initialZoom = await page.locator(".zoom-value").textContent();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.locator(".zoom-value")).not.toHaveText(initialZoom ?? "");
  await page.getByRole("button", { name: "Fit slide" }).click();
  await expect(page.locator(".zoom-value")).toHaveText(initialZoom ?? "");
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page.locator(".app-header")).toHaveCount(0);
  await expect(page.locator(".presenting-hint")).toContainText(/fullscreen/i);
  await page.keyboard.press("Escape");
  await expect(page.locator(".app-header")).toBeVisible();
});

test("pointer transition commits composition before changing blocks", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "document", title: "IME pointer smoke" },
  });
  expect(created.status()).toBe(201);
  const body = (await created.json()) as { id: string };
  await page.goto(`/d/${body.id}`);
  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas has no box");
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("first");
  await page.keyboard.press("Enter");
  const input = page.locator("textarea[aria-label='Document text input']");
  await input.evaluate((element) => {
    element.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
    element.value = "拼";
    element.dispatchEvent(new CompositionEvent("compositionupdate", { data: "拼" }));
  });

  await page.mouse.click(box.x + 300, box.y + 150);
  await input.evaluate((element) => {
    element.dispatchEvent(new CompositionEvent("compositionend", { data: "拼" }));
  });

  await page.locator(".export").click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "JSONL snapshot" }).click();
  const download = await downloadPromise;
  const path = await download.path();
  if (!path) throw new Error("Download path is missing");
  const jsonl = await readFile(path, "utf8");
  expect(jsonl).toContain("first");
  expect(jsonl.match(/拼/g)).toHaveLength(1);
});

test("quick search stays local and conflicting view drafts require a decision", async ({ browser, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Collaborative view smoke" },
  });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const contextA = await browser.newContext();
  const contextB = await browser.newContext();
  const pageA = await contextA.newPage();
  const pageB = await contextB.newPage();
  try {
    await Promise.all([pageA.goto(`/d/${id}`), pageB.goto(`/d/${id}`)]);
    await Promise.all([
      pageA.locator(".quick-search input").waitFor(),
      pageB.locator(".quick-search input").waitFor(),
    ]);

    await pageA.locator(".quick-search input").fill("Alpha");
    await expect(pageA.locator(".quick-search input")).toHaveValue("Alpha");
    await expect(pageB.locator(".quick-search input")).toHaveValue("");
    await expect(pageA.locator(".view-tab.active")).toContainText("Grid");
    await expect(pageB.locator(".view-tab.active")).toContainText("Grid");

    await pageA.getByRole("button", { name: "Sort records" }).click();
    await pageA.locator(".sort-popover").getByRole("button", { name: /^Add$/ }).click();
    await pageB.getByRole("button", { name: "Sort records" }).click();
    await pageB.locator(".sort-popover select").nth(1).selectOption("desc");
    await pageB.locator(".sort-popover").getByRole("button", { name: /^Add$/ }).click();
    await pageA.locator(".sort-popover").getByRole("button", { name: "Apply to view" }).click();

    await expect(pageB.locator(".draft-conflict")).toBeVisible();
    await expect(pageB.locator(".draft-conflict")).toContainText("Saved view changed");
    await pageB.locator(".draft-conflict").getByRole("button", { name: "Apply anyway" }).click();
    await expect(pageB.locator(".draft-conflict")).toHaveCount(0);
    await expect(pageA.locator(".view-commandbar")).toContainText("Sort");
    await expect(pageB.locator(".view-commandbar")).toContainText("Sort");
  } finally {
    await contextA.close();
    await contextB.close();
  }
});

test("global command palette and shortcuts stay keyboard accessible", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "document", title: "Command smoke" },
  });
  expect(created.status()).toBe(201);
  const body = (await created.json()) as { id: string };
  await page.goto(`/d/${body.id}`);
  await expect(page.locator(".command-trigger")).toBeVisible();
  const commandCanvas = page.locator("canvas");
  const commandBox = await commandCanvas.boundingBox();
  if (!commandBox) throw new Error("Command canvas has no box");
  await page.mouse.click(commandBox.x + 300, commandBox.y + 150);

  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.locator(".command-dialog")).toBeVisible();
  await page.getByRole("combobox", { name: "Search commands" }).fill("Keyboard shortcuts");
  await page.keyboard.press("Enter");
  await expect(page.locator(".shortcuts-dialog")).toBeVisible();
  await expect(page.locator(".shortcuts-dialog")).toContainText("Command palette");
  await page.keyboard.press("Escape");
  await expect(page.locator(".shortcuts-dialog")).not.toBeVisible();
  await expect(page.locator(".command-trigger")).toBeFocused();

  await page.keyboard.press("Shift+/");
  await expect(page.locator(".shortcuts-dialog")).toBeVisible();
  await page.getByRole("button", { name: "Close shortcuts" }).click();
  await page.getByRole("button", { name: "More document actions" }).click();
  await expect(page.getByRole("button", { name: "Copy document link" })).toBeVisible();
  await page.keyboard.press("Escape");
  await commandCanvas.focus();
  await page.keyboard.press("Shift+/");
  await expect(page.locator(".shortcuts-dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".shortcuts-dialog")).not.toBeVisible();
  await expect(commandCanvas).toBeFocused();
});

test("media upload stores and serves local files", async ({ request }) => {
  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  );
  const upload = await request.post("http://127.0.0.1:5100/api/media", {
    multipart: {
      file: { name: "pixel.png", mimeType: "image/png", buffer: pixel },
    },
  });
  expect(upload.status()).toBe(200);
  const body = (await upload.json()) as { url: string; size: number };
  expect(body.size).toBe(pixel.length);
  const served = await request.get(`http://127.0.0.1:5100${body.url}`);
  expect(served.status()).toBe(200);
  expect(served.headers()["content-type"]).toBe("image/png");
  expect((await served.body()).length).toBe(pixel.length);
});
