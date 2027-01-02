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

async function copyActiveSelection(page: Page): Promise<string> {
  await page.keyboard.press("ControlOrMeta+a");
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!element) return "";
    const data = new DataTransfer();
    element.dispatchEvent(
      new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }),
    );
    return data.getData("text/plain");
  });
}

test("caret keys collapse selections instead of extending them", async ({ page }) => {
  await createDocument(page, "document", "Caret collapse");
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("Document canvas has no box");
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("alpha");

  const status = page.locator(".doc-status");
  await page.keyboard.press("Home");
  await expect(status).not.toContainText("chars");
  await page.keyboard.type("X");
  await expect.poll(() => copyActiveSelection(page)).toBe("Xalpha");

  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await expect(status).not.toContainText("chars");
  await expect.poll(() => copyActiveSelection(page)).toBe("Xalpha");
});

test("caret arrows cross block edges and collapse a cross-block selection", async ({ page }) => {
  await createDocument(page, "document", "Caret crossing");
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("Document canvas has no box");
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("A");
  await page.keyboard.press("Enter");
  await page.keyboard.type("B");

  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("Y");
  await expect(page.locator(".doc-status")).not.toContainText("chars");
  await expect.poll(() => copyActiveSelection(page)).toBe("YB");

  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".doc-status")).not.toContainText("chars");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.type("X");
  await expect.poll(() => copyActiveSelection(page)).toBe("AX");
});

test("deleting a cross-block selection merges the blocks and undoes in one step", async ({ page }) => {
  await createDocument(page, "document", "Cross-block delete");
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("Document canvas has no box");
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("A");
  await page.keyboard.press("Enter");
  await page.keyboard.type("B");
  await page.waitForTimeout(1100);

  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.up("Shift");
  await expect(page.locator(".doc-status")).toContainText("B1–B2");

  await page.keyboard.press("Backspace");
  await expect(page.locator(".doc-status")).toContainText("1 block");
  await expect.poll(() => copyActiveSelection(page)).toBe("A");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".doc-status")).toContainText("2 blocks");
});

test("double and triple click select words and lines", async ({ page }) => {
  await createDocument(page, "document", "Pointer selection");
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("Document canvas has no box");
  const x = box.x + 330;
  const y = box.y + 150;
  await page.mouse.click(box.x + 300, y);
  await page.keyboard.type("hello world");
  await page.mouse.move(x, y);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await expect(page.locator(".doc-status")).toContainText("1 word · 5 chars");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const element = document.activeElement;
        const data = new DataTransfer();
        element?.dispatchEvent(
          new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true }),
        );
        return data.getData("text/plain");
      }),
    )
    .toMatch(/^(hello|world)$/);

  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await page.mouse.down({ clickCount: 3 });
  await page.mouse.up({ clickCount: 3 });
  await expect(page.locator(".doc-status")).toContainText("2 words · 11 chars");
  await expect.poll(() => copyActiveSelection(page)).toBe("hello world");
});

test("Tab indents inside a code block", async ({ page }) => {
  await createDocument(page, "document", "Code indentation");
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("Document canvas has no box");
  await page.mouse.click(box.x + 350, box.y + 150);
  await page.keyboard.type("/code");
  await expect(page.locator(".slash-menu")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".block-type-button").first()).toHaveAttribute(
    "data-block-type",
    "code",
  );
  await page.keyboard.type("line");
  await page.keyboard.press("Tab");
  await expect.poll(() => copyActiveSelection(page)).toBe("line  ");
});

test("delete at the end of a block pulls the next block forward", async ({ page }) => {
  await createDocument(page, "document", "Forward merge");
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("Document canvas has no box");
  await page.mouse.click(box.x + 300, box.y + 150);
  await page.keyboard.type("A");
  await page.keyboard.press("Enter");
  await page.keyboard.type("B");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.press("Delete");
  await expect(page.locator(".doc-status")).toContainText("1 block");
  await expect.poll(() => copyActiveSelection(page)).toBe("AB");
});

test("presentation text uses line-aware keys and rounded inspector values", async ({ page }) => {
  await createDocument(page, "presentation", "Presentation keys");
  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Presentation canvas has no box");
  await page.getByRole("button", { name: "Text tool" }).click();
  await page.mouse.click(box.x + 610, box.y + 350);
  await page.keyboard.type("one");
  await page.keyboard.press("Enter");
  await page.keyboard.type("two");
  await expect.poll(() => copyActiveSelection(page)).toBe("one\ntwo");

  await page.keyboard.press("Home");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Home");
  await page.keyboard.type("X");
  await expect.poll(() => copyActiveSelection(page)).toBe("one\nXtwo");

  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.type("Z");
  await expect.poll(() => copyActiveSelection(page)).toBe("Zone\nXtwo");

  await page.keyboard.press("Escape");
  await page.mouse.click(box.x + 610 + 40, box.y + 350 + 140);
  await page.mouse.move(box.x + 610 - 10, box.y + 350 - 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 610 + 320, box.y + 350 + 140, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".slide-status")).toContainText("1 selected");

  const x = page.getByRole("spinbutton", { name: "X" });
  await expect(x).toHaveValue(/^-?\d+(\.\d{1,2})?$/);
  await page.mouse.move(box.x + 610, box.y + 350);
  await page.mouse.down();
  await page.mouse.move(box.x + 640, box.y + 370, { steps: 4 });
  await page.mouse.up();
  await expect(x).toHaveValue(/^-?\d+(\.\d{1,2})?$/);
  const afterDrag = Number(await x.inputValue());
  expect(afterDrag).toBeGreaterThan(0);
});
