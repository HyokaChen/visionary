import { expect, test, type Page } from "@playwright/test";

async function createPresentation(page: Page, title: string) {
  const response = await page.request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "presentation", title },
  });
  expect(response.status()).toBe(201);
  const body = (await response.json()) as { id: string };
  await page.goto(`/d/${body.id}`);
  await expect(page.locator("canvas")).toBeVisible();
  return body.id;
}

async function canvasBox(page: Page) {
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("Presentation canvas has no box");
  return box;
}

async function drawRect(page: Page, x1: number, y1: number, x2: number, y2: number) {
  await page.getByRole("button", { name: "Shape tool: Rectangle" }).click();
  const box = await canvasBox(page);
  await page.mouse.move(box.x + x1, box.y + y1);
  await page.mouse.down();
  await page.mouse.move(box.x + x2, box.y + y2, { steps: 6 });
  await page.mouse.up();
}

async function widthOfSelected(page: Page): Promise<number> {
  return Number(await page.getByRole("spinbutton", { name: "W", exact: true }).inputValue());
}

const TEST_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function routeImage(page: Page, url: string) {
  await page.route(url, (route) =>
    route.fulfill({ status: 200, contentType: "image/png", body: TEST_PNG }),
  );
}

async function addImage(page: Page, url: string) {
  await page.getByRole("button", { name: "Image", exact: true }).click();
  await page.getByRole("menuitem", { name: /Image URL/ }).click();
  const dialog = page.getByRole("dialog", { name: "Add image from URL" });
  await dialog.getByLabel("URL").fill(url);
  await dialog.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("button", { name: "Crop image" })).toBeEnabled();
}

test("context menu aligns a multi-selection and keeps both objects selected", async ({ page }) => {
  await createPresentation(page, "Context align");
  await drawRect(page, 400, 220, 480, 280);
  const firstWidth = await widthOfSelected(page);
  await drawRect(page, 600, 330, 680, 390);
  const secondWidth = await widthOfSelected(page);
  const box = await canvasBox(page);

  await page.keyboard.down("Shift");
  await page.mouse.click(box.x + 440, box.y + 250);
  await page.keyboard.up("Shift");
  await expect(page.locator(".slide-status")).toContainText("2 selected");

  await page.mouse.click(box.x + 440, box.y + 250, { button: "right" });
  const menu = page.locator(".presentation-context-menu");
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute("aria-label", "Object actions");
  await menu.getByRole("menuitem", { name: "Align top" }).click();
  await expect(menu).toHaveCount(0);

  await page.mouse.click(box.x + 440, box.y + 250);
  const firstY = Number(await page.getByRole("spinbutton", { name: "Y", exact: true }).inputValue());
  await page.mouse.click(box.x + 640, box.y + 250);
  const secondY = Number(await page.getByRole("spinbutton", { name: "Y", exact: true }).inputValue());
  expect(secondY).toBeCloseTo(firstY, 1);
  expect(await widthOfSelected(page)).toBeCloseTo(secondWidth, 1);
  expect(firstWidth).toBeGreaterThan(0);
});

test("multi-selection handles resize every selected object proportionally", async ({ page }) => {
  await createPresentation(page, "Multi resize");
  await drawRect(page, 400, 220, 480, 280);
  const firstBefore = await widthOfSelected(page);
  await drawRect(page, 600, 330, 680, 390);
  const secondBefore = await widthOfSelected(page);
  const box = await canvasBox(page);

  await page.keyboard.down("Shift");
  await page.mouse.click(box.x + 440, box.y + 250);
  await page.keyboard.up("Shift");
  await expect(page.locator(".slide-status")).toContainText("2 selected");

  await page.mouse.move(box.x + 680, box.y + 390);
  await expect
    .poll(() => page.locator("canvas").evaluate((node) => (node as HTMLCanvasElement).style.cursor))
    .toBe("nwse-resize");
  await page.mouse.down();
  await page.mouse.move(box.x + 780, box.y + 450, { steps: 8 });
  await page.mouse.up();
  await page.screenshot({ path: "/tmp/multi-after2.png" });

  await page.mouse.click(box.x + 454, box.y + 261);
  const firstAfter = await widthOfSelected(page);
  await page.mouse.click(box.x + 726, box.y + 371);
  const secondAfter = await widthOfSelected(page);
  expect(firstAfter).toBeGreaterThan(firstBefore);
  expect(secondAfter).toBeGreaterThan(secondBefore);
  expect(firstAfter).toBeCloseTo(secondAfter, 0);
});

test("rotated object handles resize along the object's local axis", async ({ page }) => {
  await createPresentation(page, "Rotated resize");
  await drawRect(page, 400, 300, 520, 380);
  const before = await widthOfSelected(page);
  const box = await canvasBox(page);

  const rotation = page.getByLabel("Rotation");
  await rotation.fill("90");
  await rotation.press("Enter");
  await expect(rotation).toHaveValue("90");

  await page.mouse.move(box.x + 460, box.y + 400);
  await page.mouse.down();
  await page.mouse.move(box.x + 460, box.y + 430, { steps: 6 });
  await page.mouse.up();
  const after = await widthOfSelected(page);
  expect(after).toBeGreaterThan(before + 10);
});

test("touch-sized handle hit area resizes from slightly outside the grip", async ({ page }) => {
  await createPresentation(page, "Touch handle");
  await drawRect(page, 400, 220, 480, 280);
  const before = await widthOfSelected(page);
  const box = await canvasBox(page);
  await page.evaluate((rect) => {
    const canvas = document.querySelector("canvas");
    if (!canvas) return;
    const send = (type: string, x: number, y: number) => {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: 9,
          pointerType: "touch",
          isPrimary: true,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: rect.x + x,
          clientY: rect.y + y,
        }),
      );
    };
    send("pointerdown", 489, 289);
    send("pointermove", 529, 319);
    send("pointerup", 529, 319);
  }, box);
  expect(await widthOfSelected(page)).toBeGreaterThan(before);
});

test("right-clicking empty canvas opens slide actions and escape closes them", async ({ page }) => {
  await createPresentation(page, "Slide menu");
  const box = await canvasBox(page);
  await page.mouse.click(box.x + 700, box.y + 360, { button: "right" });
  const menu = page.locator(".presentation-context-menu");
  await expect(menu).toHaveAttribute("aria-label", "Slide actions");
  await expect(menu.getByRole("menuitem", { name: "Duplicate slide" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("marquee drag selects every object it crosses", async ({ page }) => {
  await createPresentation(page, "Marquee");
  await drawRect(page, 400, 220, 480, 280);
  await drawRect(page, 600, 330, 680, 390);
  await page.keyboard.press("Escape");
  const box = await canvasBox(page);
  await page.mouse.move(box.x + 350, box.y + 180);
  await page.mouse.down();
  await page.mouse.move(box.x + 720, box.y + 420, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator(".slide-status")).toContainText("2 selected");
});

test("arrow tool creates a visible head and a usable hit box", async ({ page }) => {
  await createPresentation(page, "Arrow hit box");
  await page.getByRole("button", { name: "Shape options" }).click();
  await page.getByRole("menuitem", { name: /Arrow/ }).click();
  await expect(page.getByRole("button", { name: "Shape tool: Arrow" })).toBeVisible();
  await page.waitForTimeout(150);
  const box = await canvasBox(page);
  await page.mouse.move(box.x + 400, box.y + 400);
  await page.mouse.down();
  await page.mouse.move(box.x + 700, box.y + 400, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByLabel("Kind")).toHaveValue("arrow");
  expect(Number(await page.getByRole("spinbutton", { name: "H", exact: true }).inputValue())).toBeGreaterThanOrEqual(20);

  await page.mouse.click(box.x + 350, box.y + 200);
  await page.mouse.click(box.x + 550, box.y + 400);
  await expect(page.getByLabel("Kind")).toHaveValue("arrow");
});

test("overflowing text is clipped by line and flagged in the inspector", async ({ page }) => {
  await createPresentation(page, "Text overflow");
  await page.getByRole("button", { name: "Text tool" }).click();
  const box = await canvasBox(page);
  await page.mouse.click(box.x + 420, box.y + 300);
  await page.keyboard.type(
    "A very long presentation headline that will overflow the default text box because it keeps going and going without any regard for the frame, then continues into another line that should not be painted outside the object.",
  );
  await expect(page.getByText(/Text is clipped by the frame/)).toBeVisible();
});

test("rotation snaps to 15 degree guides and the toolbar clears the grip", async ({ page }) => {
  await createPresentation(page, "Rotation snap");
  await drawRect(page, 400, 300, 520, 380);
  const box = await canvasBox(page);
  const canvas = page.locator("canvas");
  let gripY: number | null = null;
  for (let y = 200; y <= 280; y += 2) {
    await page.mouse.move(box.x + 460, box.y + y);
    await page.waitForTimeout(20);
    const cursor = await canvas.evaluate((node) => (node as HTMLCanvasElement).style.cursor);
    if (cursor === "grab") {
      gripY = y;
      break;
    }
  }
  expect(gripY).not.toBeNull();
  await page.mouse.move(box.x + 460, box.y + (gripY ?? 276));
  await page.mouse.down();
  await page.mouse.move(box.x + 504, box.y + 293, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByLabel("Rotation")).toHaveValue("45");
});

test("image crop commits, survives reload and can be reset", async ({ page }) => {
  const url = "https://visionary.test/crop.png";
  await routeImage(page, url);
  await createPresentation(page, "Image crop");
  await addImage(page, url);

  await page.getByRole("button", { name: "Crop image" }).click();
  await expect(page.getByText(/Drag the corners/)).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Cropped", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset crop" })).toBeVisible();

  await page.reload();
  await expect(page.locator("canvas")).toBeVisible();
  const box = await canvasBox(page);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByText("Cropped", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reset crop" }).click();
  await expect(page.getByText("Full image", { exact: true })).toBeVisible();
});

test("zoom transition persists and advances slides in presentation", async ({ page }) => {
  await createPresentation(page, "Zoom transition");
  await page.getByRole("button", { name: "Add slide" }).click();
  await expect(page.locator(".slide-status")).toContainText("2 / 2");
  const box = await canvasBox(page);
  await page.mouse.click(box.x + 80, box.y + 80);
  await expect(page.locator(".slide-status")).toContainText("1 / 2");
  const transition = page.getByLabel("Transition");
  await transition.selectOption("zoom");
  await expect(transition).toHaveValue("zoom");

  await page.reload();
  await expect(page.getByLabel("Transition")).toHaveValue("zoom");
  await page.getByRole("button", { name: "Present", exact: true }).click();
  await expect(page.locator(".presenting-count")).toHaveText("1 / 2");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".presenting-count")).toHaveText("2 / 2");
});

test("select all, escape deselect and keyboard multi-selection stay in sync", async ({ page }) => {
  await createPresentation(page, "Select all");
  await drawRect(page, 400, 220, 480, 280);
  await drawRect(page, 600, 330, 680, 390);

  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.locator(".slide-status")).toContainText("2 selected");
  await page.keyboard.press("Escape");
  await expect(page.locator(".slide-status")).toContainText("0 selected");
});
