import { expect, test } from "@playwright/test";

test("document presence and edits reach a second client", async ({ browser }) => {
  const alice = await browser.newContext();
  const bob = await browser.newContext();
  await alice.addInitScript(() => {
    localStorage.setItem("visionary.user.name", "Alice");
    localStorage.setItem("visionary.user.color", "#0D9488");
  });
  await bob.addInitScript(() => {
    localStorage.setItem("visionary.user.name", "Bob");
    localStorage.setItem("visionary.user.color", "#4F46E5");
  });

  const pageA = await alice.newPage();
  await pageA.goto("/");
  await pageA.locator(".create-card").first().click();
  await pageA.waitForURL(/\/d\/[0-9a-f-]+$/);
  const url = pageA.url();

  const pageB = await bob.newPage();
  await pageB.goto(url);
  await expect(pageA.locator('.peer[title="Bob"]')).toHaveCount(1);
  await expect(pageB.locator('.peer[title="Alice"]')).toHaveCount(1);

  const canvasA = pageA.locator("canvas");
  const box = await canvasA.boundingBox();
  if (!box) throw new Error("Canvas has no box");
  await pageA.bringToFront();
  await pageA.mouse.click(box.x + 300, box.y + 150);
  await pageA.keyboard.type("Awareness peer cursor");
  await pageA.keyboard.press("Enter");
  await pageA.keyboard.type("Second paragraph");
  await expect(pageB.locator(".doc-status")).toContainText(/2\s*blocks/i);

  await alice.close();
  await bob.close();
});
