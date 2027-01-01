import { expect, test, type APIRequestContext } from "@playwright/test";

async function createDocument(
  request: APIRequestContext,
  kind: "document" | "database" | "presentation",
  title: string,
): Promise<string> {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind, title },
  });
  expect(created.status()).toBe(201);
  return ((await created.json()) as { id: string }).id;
}

test.describe("compact layout", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("document keeps the paper, toolbar and status inside the viewport", async ({ page, request }) => {
    const id = await createDocument(request, "document", "Mobile document");
    await page.goto(`/d/${id}`);
    await expect(page.locator(".rich-toolbar")).toBeVisible();
    await expect(page.locator(".app-header .crumb .title")).toHaveText("Mobile document");
    await expect(page.locator(".doc-status")).toContainText(/1\s*block/i);
    const canvas = page.locator("canvas");
    const box = await canvas.boundingBox();
    expect(box?.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
    await page.getByRole("button", { name: "Export" }).click();
    const menu = page.locator(".export-menu");
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect((menuBox?.x ?? 0) + (menuBox?.width ?? 0)).toBeLessThanOrEqual(390);
  });

  test("database command bar keeps every action reachable", async ({ page, request }) => {
    const id = await createDocument(request, "database", "Mobile database");
    await page.goto(`/d/${id}`);
    await expect(page.locator(".view-rail")).toBeVisible();
    await expect(page.getByRole("button", { name: "Filter records" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sort records" })).toBeVisible();
    await expect(page.getByRole("button", { name: "New record" })).toBeVisible();
    await expect(page.locator(".database-status")).toContainText("2 fields");
    await page.getByRole("button", { name: "New record" }).click();
    await expect(page.locator(".database-status")).toContainText("1 record");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  });

  test("presentation collapses chrome and opens the inspector as an overlay", async ({ page, request }) => {
    const id = await createDocument(request, "presentation", "Mobile presentation");
    await page.goto(`/d/${id}`);
    await expect(page.locator(".inspector-panel")).toHaveCount(0);
    await expect(page.locator(".presentation-bar")).toBeVisible();
    await expect(page.locator(".slide-status")).toContainText("1 / 1");
    const addSlide = page.getByRole("button", { name: "Add slide" });
    await expect(addSlide).toBeVisible();
    await addSlide.click();
    await expect(page.locator(".slide-status")).toContainText("2 / 2");
    await page.getByRole("button", { name: "Open inspector" }).click();
    await expect(page.locator(".inspector-panel")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  });
});
