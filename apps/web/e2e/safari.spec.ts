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

async function applyLandscapeInsets(page: Page): Promise<void> {
  await page.evaluate(() => {
    const root = document.documentElement;
    root.style.setProperty("--safe-area-top", "0px");
    root.style.setProperty("--safe-area-right", "47px");
    root.style.setProperty("--safe-area-bottom", "21px");
    root.style.setProperty("--safe-area-left", "47px");
  });
}

test.use({
  ...devices["iPhone 13"],
  viewport: { width: 844, height: 390 },
});

test("WebKit loads without Promise.withResolvers and keeps landscape chrome safe", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(Promise, "withResolvers", {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(window.crypto, "randomUUID", {
      configurable: true,
      value: undefined,
    });
  });

  await page.goto("/");
  await applyLandscapeInsets(page);
  const homeHeader = await page.locator(".home-header").boundingBox();
  expect(homeHeader?.x ?? 0).toBeGreaterThanOrEqual(47);
  expect((homeHeader?.x ?? 0) + (homeHeader?.width ?? 0)).toBeLessThanOrEqual(797);

  const databaseId = await createDocument(request, "database", "WebKit landscape database");
  await page.goto(`/d/${databaseId}`);
  await applyLandscapeInsets(page);
  await expect(page.locator(".database-status")).toContainText("2 fields");
  const surface = await page.locator(".database-surface").boundingBox();
  expect(surface?.x ?? 0).toBeGreaterThanOrEqual(47);
  expect((surface?.x ?? 0) + (surface?.width ?? 0)).toBeLessThanOrEqual(797);
  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible();
  expect(
    await canvas.evaluate(
      (element) => Boolean(element.getContext("webgl2") || element.getContext("webgl")),
    ),
  ).toBe(true);

  await page.goto(`/d/${databaseId}?device-probe=1`);
  await expect(page.locator("#device-probe")).toContainText("PASS");

  const presentationId = await createDocument(
    request,
    "presentation",
    "WebKit landscape deck",
  );
  await page.goto(`/d/${presentationId}`);
  await applyLandscapeInsets(page);
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page.locator(".presenting-controls")).toBeVisible();
  expect(
    await page
      .locator(".presenting-controls")
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return style.getPropertyValue("-webkit-backdrop-filter") || style.backdropFilter;
      }),
  ).toContain("blur(");

  expect(errors).toEqual([]);
});
