import { expect, test, type Page } from "@playwright/test";

async function createDocument(page: Page, kind: "document" | "presentation", title: string) {
  const response = await page.request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind, title },
  });
  expect(response.status()).toBe(201);
  const body = (await response.json()) as { id: string };
  await page.goto(`/d/${body.id}`);
  await expect(page.locator("canvas")).toBeVisible();
  return body.id;
}

async function copyCurrentSelection(page: Page): Promise<string> {
  return page.evaluate(() => {
    const target = document.activeElement ?? document.body;
    const data = new DataTransfer();
    const event = new ClipboardEvent("copy", {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return data.getData("text/plain");
  });
}

async function copyActiveSelection(page: Page): Promise<string> {
  await page.keyboard.press("ControlOrMeta+a");
  return copyCurrentSelection(page);
}

async function pasteIntoActive(page: Page, text: string): Promise<void> {
  await page.evaluate((payload) => {
    const data = new DataTransfer();
    data.setData("text/plain", payload);
    const event = new ClipboardEvent("paste", {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    });
    (document.activeElement ?? document.body).dispatchEvent(event);
  }, text);
}

async function documentCanvas(page: Page) {
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("Document canvas has no box");
  return box;
}

test("document toolbar marks reflect the current selection immediately", async ({ page }) => {
  await createDocument(page, "document", "Mark state");
  const box = await documentCanvas(page);
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("alpha");
  await page.keyboard.press("ControlOrMeta+a");

  const bold = page.getByRole("button", { name: "Bold" });
  await bold.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  const italic = page.getByRole("button", { name: "Italic" });
  await italic.click();
  await expect(italic).toHaveAttribute("aria-pressed", "true");
});

test("pasting multiple lines creates blocks and undoes as one step", async ({ page }) => {
  await createDocument(page, "document", "Multiline paste");
  const box = await documentCanvas(page);
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("start");
  await page.keyboard.press("ControlOrMeta+a");
  await pasteIntoActive(page, "one\ntwo\nthree");
  await expect(page.locator(".doc-status")).toContainText("3 blocks");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".doc-status")).toContainText("1 block");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(page.locator(".doc-status")).toContainText("3 blocks");
});

test("markdown heading shortcut and its undo keep the original text", async ({ page }) => {
  await createDocument(page, "document", "Markdown undo");
  const box = await documentCanvas(page);
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("# ");
  await expect(page.locator(".block-type-button")).toHaveAttribute("data-block-type", "heading1");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".block-type-button")).toHaveAttribute("data-block-type", "paragraph");
  await expect.poll(() => copyActiveSelection(page)).toBe("# ");
});

test("link dialog applies and removes a link", async ({ page }) => {
  await createDocument(page, "document", "Link state");
  const box = await documentCanvas(page);
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("alpha");
  await page.keyboard.press("ControlOrMeta+a");

  const link = page.getByRole("button", { name: "Link", exact: true });
  await link.click();
  await page.getByLabel("Link URL").fill("https://example.com/path");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(link).toHaveAttribute("aria-pressed", "true");

  await link.click();
  await page.getByLabel("Link URL").fill("");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(link).toHaveAttribute("aria-pressed", "false");
});

test("presentation double-click edits text, then click moves the caret", async ({ page }) => {
  await createDocument(page, "presentation", "Text hit");
  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Presentation canvas has no box");
  await page.getByRole("button", { name: "Text tool" }).click();
  await page.mouse.click(box.x + 610, box.y + 350);
  await page.keyboard.type("alpha beta");
  await page.keyboard.press("Escape");

  await page.mouse.dblclick(box.x + 690, box.y + 360);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName))
    .toBe("TEXTAREA");
  await expect.poll(() => copyCurrentSelection(page)).toBe("beta");

  await page.mouse.click(box.x + 614, box.y + 360);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName))
    .toBe("TEXTAREA");
  await page.keyboard.type("X");
  await expect.poll(() => copyActiveSelection(page)).toBe("Xalpha beta");
});

test("presentation enter replaces selection and undo works while editing", async ({ page }) => {
  await createDocument(page, "presentation", "Text replace");
  const box = await documentCanvas(page);
  await page.getByRole("button", { name: "Text tool" }).click();
  await page.mouse.click(box.x + 610, box.y + 350);
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Enter");
  await expect.poll(() => copyActiveSelection(page)).toBe("\n");

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => copyActiveSelection(page)).toBe("one\ntwo");
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName))
    .toBe("TEXTAREA");
});

test("presentation inspector commits, clamps and restores invalid values", async ({ page }) => {
  await createDocument(page, "presentation", "Inspector");
  const box = await documentCanvas(page);
  await page.getByRole("button", { name: "Shape tool: Rectangle" }).click();
  await page.mouse.move(box.x + 400, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 520, box.y + 380, { steps: 6 });
  await page.mouse.up();

  const x = page.getByRole("spinbutton", { name: "X" });
  await expect(x).toHaveValue(/^\d+(\.\d{1,2})?$/);
  const width = page.getByRole("spinbutton", { name: "W", exact: true });

  await x.fill("100");
  await x.press("Enter");
  await expect(x).toHaveValue(/^100(\.0+)?$/);

  await width.fill("0");
  await width.press("Enter");
  await expect.poll(async () => Number(await width.inputValue())).toBeGreaterThan(0);

  const before = await width.inputValue();
  await width.fill("");
  await width.blur();
  await expect(width).toHaveValue(before);
});

test("slide rail drag reorders slides and undoes", async ({ page }) => {
  await createDocument(page, "presentation", "Rail reorder");
  await page.getByRole("button", { name: "Add slide" }).click();
  await page.getByRole("button", { name: "Add slide" }).click();
  await expect(page.locator(".slide-status")).toContainText("3 / 3");

  const box = await documentCanvas(page);
  await page.mouse.move(box.x + 80, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 170, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".slide-status")).toContainText("2 / 3");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".slide-status")).toContainText("1 / 3");
});

test("slash menu filters to the typed command and inserts it", async ({ page }) => {
  await createDocument(page, "document", "Slash filter");
  const box = await documentCanvas(page);
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("/head");
  const menu = page.locator(".slash-menu");
  await expect(menu).toBeVisible();
  await expect(menu).toContainText("Heading 1");
  await expect(menu).not.toContainText("Bulleted list");
  await page.keyboard.press("Enter");
  await expect(page.locator(".block-type-button")).toHaveAttribute("data-block-type", "heading1");
});

test("markdown list prefix survives Enter and an empty item exits the list", async ({ page }) => {
  await createDocument(page, "document", "List prefix");
  const box = await documentCanvas(page);
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("- ");
  await expect(page.locator(".block-type-button")).toHaveAttribute("data-block-type", "bulleted");
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await expect(page.locator(".doc-status")).toContainText("2 blocks");
  await expect(page.locator(".block-type-button")).toHaveAttribute("data-block-type", "bulleted");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("body");
  await expect(page.locator(".block-type-button")).toHaveAttribute("data-block-type", "paragraph");
});

test("presentation arrow nudges selection and shift-click extends it", async ({ page }) => {
  await createDocument(page, "presentation", "Nudge");
  const box = await documentCanvas(page);
  await page.getByRole("button", { name: "Shape tool: Rectangle" }).click();
  await page.mouse.move(box.x + 400, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 480, box.y + 360, { steps: 6 });
  await page.mouse.up();

  const x = page.getByRole("spinbutton", { name: "X" });
  const before = Number(await x.inputValue());
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => Number(await x.inputValue())).toBeCloseTo(before + 1, 1);

  await page.getByRole("button", { name: "Shape tool: Rectangle" }).click();
  await page.mouse.move(box.x + 700, box.y + 420);
  await page.mouse.down();
  await page.mouse.move(box.x + 760, box.y + 470, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.down("Shift");
  await page.mouse.click(box.x + 440, box.y + 330);
  await page.keyboard.up("Shift");
  await expect(page.locator(".slide-status")).toContainText("2 selected");
});

test("presentation bold mark survives leaving and re-entering text editing", async ({ page }) => {
  await createDocument(page, "presentation", "Text mark");
  const box = await documentCanvas(page);
  await page.getByRole("button", { name: "Text tool" }).click();
  await page.mouse.click(box.x + 610, box.y + 350);
  await page.keyboard.type("alpha");
  await page.keyboard.press("ControlOrMeta+a");

  const bold = page.getByRole("button", { name: "Bold" });
  await bold.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");

  await page.mouse.dblclick(box.x + 650, box.y + 360);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName))
    .toBe("TEXTAREA");
  await page.keyboard.press("ControlOrMeta+a");
  await expect(bold).toHaveAttribute("aria-pressed", "true");
});
