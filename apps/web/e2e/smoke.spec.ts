import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("home page scrolls and exposes the workspace index entry", async ({ page }) => {
  await page.goto("/");
  const home = page.locator(".home");
  await expect(home).toBeVisible();
  await expect(home).toHaveCSS("overflow-y", "auto");
  await page.getByRole("button", { name: /^Workspaces \d+ ↓$/ }).click();
  await expect.poll(() => home.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  await expect(page.locator(".library")).toBeVisible();
});

test("creates a document, types on the canvas and exports merged JSONL", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".create-card")).toHaveCount(3);
  await page.locator(".create-card").first().click();
  await page.waitForURL(/\/d\/[0-9a-f-]+$/);
  await expect(page.locator(".floating-toolbar")).toBeVisible();
  const canvas = page.locator("canvas");
  await expect(canvas).toBeVisible();

  const box = await canvas.boundingBox();
  if (!box) throw new Error("Canvas has no box");
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("A canvas-native sentence");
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
  await expect(page.locator(".floating-toolbar select")).toHaveValue("heading1");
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

test("database views and presentation stage stay canvas-rendered", async ({ page, request }) => {
  const database = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "View smoke" },
  });
  expect(database.status()).toBe(201);
  const databaseBody = (await database.json()) as { id: string };
  await page.goto(`/d/${databaseBody.id}`);
  await page.locator(".view-rail").waitFor();
  await expect(page.locator(".view-commandbar")).toBeVisible();
  await page.getByRole("button", { name: "New view" }).click();
  await page.getByRole("button", { name: "Gantt" }).click();
  await expect(page.locator("canvas")).toBeVisible();

  const presentation = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "presentation", title: "Stage smoke" },
  });
  expect(presentation.status()).toBe(201);
  const presentationBody = (await presentation.json()) as { id: string };
  await page.goto(`/d/${presentationBody.id}`);
  await expect(page.getByRole("button", { name: "Present" })).toBeVisible();
  await expect(page.locator(".inspector-panel")).toBeVisible();
  await page.getByRole("button", { name: "Add text" }).click();
  await page.keyboard.type("Canvas stage");
  await expect(page.locator(".slide-status")).toContainText("1 / 1");
  await page.getByRole("button", { name: "Present" }).click();
  await expect(page.locator(".app-header")).toHaveCount(0);
  await expect(page.locator(".presenting-hint")).toContainText(/fullscreen/i);
  await page.keyboard.press("Escape");
  await expect(page.locator(".app-header")).toBeVisible();
});
