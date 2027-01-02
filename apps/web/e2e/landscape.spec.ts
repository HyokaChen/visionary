import { devices, expect, test, type APIRequestContext, type Page } from "@playwright/test";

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

async function applyInsets(page: Page): Promise<void> {
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--safe-area-top", "0px");
    root.style.setProperty("--safe-area-right", "47px");
    root.style.setProperty("--safe-area-bottom", "21px");
    root.style.setProperty("--safe-area-left", "47px");
  });
}

test.describe("landscape safe-area insets", () => {
  test.use({
    viewport: { width: 844, height: 390 },
    userAgent: devices["iPhone 13"].userAgent,
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  });

  test("keeps chrome and canvas inside left and right notches", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    await applyInsets(page);
    const homeHeader = await page.locator(".home-header").boundingBox();
    expect(homeHeader?.x ?? 0).toBeGreaterThanOrEqual(47);
    expect((homeHeader?.x ?? 0) + (homeHeader?.width ?? 0)).toBeLessThanOrEqual(797);

    const documentId = await createDocument(request, "document", "Landscape document");
    await page.goto(`/d/${documentId}`);
    await applyInsets(page);
    const appHeader = await page.locator(".app-header").boundingBox();
    expect(appHeader?.x ?? 0).toBeGreaterThanOrEqual(47);
    expect((appHeader?.x ?? 0) + (appHeader?.width ?? 0)).toBeLessThanOrEqual(797);
    const canvas = await page.locator("canvas").boundingBox();
    expect(canvas?.x ?? 0).toBeGreaterThanOrEqual(47);
    expect((canvas?.x ?? 0) + (canvas?.width ?? 0)).toBeLessThanOrEqual(797);

    const databaseId = await createDocument(request, "database", "Landscape database");
    await page.goto(`/d/${databaseId}`);
    await applyInsets(page);
    await expect(page.locator(".database-status")).toContainText("2 fields");
    const surface = await page.locator(".database-surface").boundingBox();
    expect(surface?.x ?? 0).toBeGreaterThanOrEqual(47);
    expect((surface?.x ?? 0) + (surface?.width ?? 0)).toBeLessThanOrEqual(797);
    const databaseCanvas = await page.locator("canvas").boundingBox();
    expect(databaseCanvas?.x ?? 0).toBeGreaterThanOrEqual(47);
    expect((databaseCanvas?.x ?? 0) + (databaseCanvas?.width ?? 0)).toBeLessThanOrEqual(797);

    await page.getByRole("button", { name: "New record" }).click();
    await expect(page.locator(".database-status")).toContainText("1 record");
    await page.waitForTimeout(200);
    const databaseBox = await page.locator("canvas").boundingBox();
    if (!databaseBox) throw new Error("database canvas has no box");
    await page.touchscreen.tap(databaseBox.x + 300, databaseBox.y + 220);
    const popover = page.locator(".cell-popover");
    await expect(popover).toBeVisible();
    expect(await popover.evaluate((element) => getComputedStyle(element).left)).toBe("55px");
    expect(await popover.evaluate((element) => getComputedStyle(element).right)).toBe("55px");
    expect(await popover.evaluate((element) => getComputedStyle(element).bottom)).toBe("29px");

    const presentationId = await createDocument(request, "presentation", "Landscape deck");
    await page.goto(`/d/${presentationId}`);
    await applyInsets(page);
    const presentation = await page.locator(".presentation-surface").boundingBox();
    expect(presentation?.x ?? 0).toBeGreaterThanOrEqual(47);
    expect((presentation?.x ?? 0) + (presentation?.width ?? 0)).toBeLessThanOrEqual(797);
    await expect(page.locator(".slide-status")).toHaveText(/1 \/ 1/);
    const slideStatus = await page.locator(".slide-status").boundingBox();
    expect(slideStatus?.x ?? 0).toBeGreaterThanOrEqual(63);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(845);
  });
});
