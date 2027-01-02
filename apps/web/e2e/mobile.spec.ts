import { devices, expect, test, type APIRequestContext } from "@playwright/test";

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

test("desktop panel state survives a compact breakpoint", async ({ page, request }) => {
  const id = await createDocument(request, "presentation", "Breakpoint state");
  await page.goto(`/d/${id}`);
  const inspector = page.locator(".inspector-panel");
  await expect(inspector).toBeVisible();
  await page.getByRole("button", { name: "Collapse inspector" }).click();
  await expect(inspector).toHaveCount(0);
  await page.getByRole("button", { name: "Collapse slide rail" }).click();
  const surface = page.locator(".presentation-surface");
  await expect(surface).toHaveClass(/rail-collapsed/);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.waitForTimeout(200);
  await expect(inspector).toHaveCount(0);
  await expect(surface).toHaveClass(/rail-collapsed/);
});

test.describe("touch layout", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("database cell editor becomes a reachable bottom sheet", async ({ page, request }) => {
    const id = await createDocument(request, "database", "Touch database");
    await page.goto(`/d/${id}`);
    await expect(page.locator(".database-status")).toContainText("2 fields");
    await page.getByRole("button", { name: "New record" }).click();
    await expect(page.locator(".database-status")).toContainText("1 record");
    await page.waitForTimeout(200);
    const canvas = page.locator("canvas");
    const box = await canvas.boundingBox();
    if (!box) throw new Error("database canvas has no box");
    await page.touchscreen.tap(box.x + 300, box.y + 220);
    const popover = page.locator(".cell-popover");
    await expect(popover).toBeVisible();
    const popoverBox = await popover.boundingBox();
    expect(popoverBox?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((popoverBox?.x ?? 0) + (popoverBox?.width ?? 0)).toBeLessThanOrEqual(390);
    expect((popoverBox?.y ?? 0) + (popoverBox?.height ?? 0)).toBeLessThanOrEqual(844);
    expect(popoverBox?.width ?? 0).toBeGreaterThan(330);
  });

  test("double tap opens in-cell text editing", async ({ page, request }) => {
    const id = await createDocument(request, "database", "Touch edit database");
    await page.goto(`/d/${id}`);
    await expect(page.locator(".database-status")).toContainText("2 fields");
    await page.getByRole("button", { name: "New record" }).click();
    await expect(page.locator(".database-status")).toContainText("1 record");
    await page.waitForTimeout(200);
    const canvas = page.locator("canvas");
    const box = await canvas.boundingBox();
    if (!box) throw new Error("database canvas has no box");
    const point = { x: box.x + 140, y: box.y + 220 };
    await page.touchscreen.tap(point.x, point.y);
    await page.waitForTimeout(80);
    await page.touchscreen.tap(point.x, point.y);
    await page.keyboard.type("Touch row");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Open record details" })).toBeVisible();
    await page.getByRole("button", { name: "Open record details" }).click();
    await expect(page.locator('.record-fields input[aria-label="Name"]')).toHaveValue("Touch row");
  });
});

test("mobile viewport opts into safe-area insets", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    "content",
    /viewport-fit=cover/,
  );
});

test.describe("device safe-area insets", () => {
  test.use({
    viewport: devices["iPhone 13"].viewport,
    userAgent: devices["iPhone 13"].userAgent,
    deviceScaleFactor: devices["iPhone 13"].deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
  });

  test("keeps header, status bar and bottom sheet clear of notches", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    await page.evaluate(() => {
      const root = document.documentElement;
      root.style.setProperty("--safe-area-top", "47px");
      root.style.setProperty("--safe-area-right", "0px");
      root.style.setProperty("--safe-area-bottom", "34px");
      root.style.setProperty("--safe-area-left", "12px");
    });
    const homeHeader = await page.locator(".home-header").boundingBox();
    expect(homeHeader?.height ?? 0).toBeGreaterThanOrEqual(111);

    const id = await createDocument(request, "database", "Safe area database");
    await page.goto(`/d/${id}`);
    await expect(page.locator(".database-status")).toContainText("2 fields");
    await page.evaluate(() => {
      const root = document.documentElement;
      root.style.setProperty("--safe-area-top", "47px");
      root.style.setProperty("--safe-area-right", "0px");
      root.style.setProperty("--safe-area-bottom", "34px");
      root.style.setProperty("--safe-area-left", "12px");
    });
    const appHeader = await page.locator(".app-header").boundingBox();
    expect(appHeader?.height ?? 0).toBeGreaterThanOrEqual(111);
    expect(
      await page
        .locator(".database-status")
        .evaluate((element) => getComputedStyle(element).paddingBottom),
    ).toBe("34px");

    await page.getByRole("button", { name: "New record" }).click();
    await expect(page.locator(".database-status")).toContainText("1 record");
    await page.waitForTimeout(200);
    const canvas = page.locator("canvas");
    const box = await canvas.boundingBox();
    if (!box) throw new Error("database canvas has no box");
    await page.touchscreen.tap(box.x + 300, box.y + 220);
    const popover = page.locator(".cell-popover");
    await expect(popover).toBeVisible();
    expect(
      await popover.evaluate((element) => getComputedStyle(element).bottom),
    ).toBe("42px");
    expect(
      await popover.evaluate((element) => getComputedStyle(element).left),
    ).toBe("20px");
  });
});

test.describe("compact layout", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("document keeps the paper, toolbar and status inside the viewport", async ({ page, request }) => {
    const id = await createDocument(request, "document", "Mobile document");
    await page.goto(`/d/${id}`);
    await expect(page.locator(".rich-toolbar")).toBeVisible();
    await expect(page.locator(".app-header .crumb .title")).toHaveText("Mobile document");
    await expect(page.locator(".doc-status")).toContainText(/1\s*block/i);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
    await page.getByRole("button", { name: "Export" }).click();
    const menu = page.locator(".export-menu");
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect((menuBox?.x ?? 0) + (menuBox?.width ?? 0)).toBeLessThanOrEqual(390);
    await page.getByRole("button", { name: "More document actions" }).click();
    await page.getByRole("button", { name: "Command palette" }).click();
    await expect(page.locator(".command-dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".command-dialog")).not.toBeVisible();
  });

  test("database command bar keeps every action reachable", async ({ page, request }) => {
    const id = await createDocument(request, "database", "Mobile database");
    await page.goto(`/d/${id}`);
    await expect(page.locator(".view-rail")).toBeInViewport();
    await expect(page.getByRole("button", { name: "Filter records" })).toBeInViewport();
    await expect(page.getByRole("button", { name: "Sort records" })).toBeInViewport();
    await expect(page.getByRole("button", { name: "New record" })).toBeInViewport();
    await expect(page.locator(".database-status")).toContainText("2 fields");
    await page.getByRole("button", { name: "New record" }).click();
    await expect(page.locator(".database-status")).toContainText("1 record");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  });

  test("presentation collapses chrome and opens the inspector as an overlay", async ({ page, request }) => {
    const id = await createDocument(request, "presentation", "Mobile presentation");
    await page.goto(`/d/${id}`);
    await expect(page.locator(".inspector-panel")).toHaveCount(0);
    await expect(page.locator(".presentation-bar")).toBeInViewport();
    await expect(page.locator(".slide-status")).toContainText("1 / 1");
    await page.getByRole("button", { name: "Shape options" }).click();
    const shapeMenu = page.locator(".inline-menu");
    await expect(shapeMenu).toBeVisible();
    await expect(shapeMenu).toBeInViewport();
    await page.keyboard.press("Escape");
    const addSlide = page.getByRole("button", { name: "Add slide" });
    await expect(addSlide).toBeInViewport();
    await addSlide.click();
    await expect(page.locator(".slide-status")).toContainText("2 / 2");
    await page.getByRole("button", { name: "Open speaker notes" }).click();
    const addBox = await addSlide.boundingBox();
    const notesBox = await page.locator(".notes-dock").boundingBox();
    expect((addBox?.y ?? 0) + (addBox?.height ?? 0)).toBeLessThanOrEqual(notesBox?.y ?? 0);
    await page.getByRole("button", { name: "Collapse speaker notes" }).click();
    await page.getByRole("button", { name: "Open inspector" }).click();
    const inspector = page.locator(".inspector-panel");
    await expect(inspector).toBeVisible();
    const box = await inspector.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  });
});
