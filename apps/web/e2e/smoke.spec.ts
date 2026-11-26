import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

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
  await expect(page.locator(".surface-hint")).toContainText("2 blocks");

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

test("database views and presentation stage stay canvas-rendered", async ({ page, request }) => {
  const database = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "View smoke" },
  });
  expect(database.status()).toBe(201);
  const databaseBody = (await database.json()) as { id: string };
  await page.goto(`/d/${databaseBody.id}`);
  await expect(page.locator(".topbar")).toBeVisible();
  await page.locator(".view-tab.add").click();
  await page.getByRole("button", { name: "Gantt" }).click();
  await expect(page.locator("canvas")).toBeVisible();

  const presentation = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "presentation", title: "Stage smoke" },
  });
  expect(presentation.status()).toBe(201);
  const presentationBody = (await presentation.json()) as { id: string };
  await page.goto(`/d/${presentationBody.id}`);
  await expect(page.getByRole("button", { name: "Present ▸" })).toBeVisible();
  await page.getByRole("button", { name: "+ Text" }).click();
  await page.keyboard.type("Canvas stage");
  await expect(page.locator(".slide-status")).toContainText("1 / 1");
});
