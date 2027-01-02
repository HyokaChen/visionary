import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

async function createDatabase(
  request: APIRequestContext,
  title: string,
): Promise<string> {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title },
  });
  return ((await created.json()) as { id: string }).id;
}

async function addField(
  page: Page,
  type: string,
  name: string,
  expression?: string,
): Promise<void> {
  const fields = page.locator(".fields-popover");
  await fields.getByRole("button", { name: "Add field" }).click();
  await fields.locator(".add-field select").selectOption({ label: type });
  await fields.locator(".add-field input").fill(name);
  if (expression !== undefined) {
    await fields.locator(".add-field textarea").fill(expression);
  }
  await fields.locator(".add-field").getByRole("button", { name: "Add" }).click();
}

test("database parity fields, fill handle and record values", async ({ page, request }) => {
  const id = await createDatabase(request, "Parity database");
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");

  for (let index = 0; index < 3; index += 1) {
    await page.getByRole("button", { name: "New record" }).click();
  }
  await expect(page.locator(".database-status")).toContainText("3 records");

  await page.getByRole("button", { name: "Show and hide fields" }).click();
  await addField(page, "People", "Owner");
  await addField(page, "Link", "Reference");
  await addField(page, "Formula", "Label", 'CONCATENATE({Name}, " · ok")');
  await page.keyboard.press("Escape");

  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("database canvas has no box");
  const cell = (column: number, row: number) => ({
    x: box.x + 40 + 48 + column * 160 + 80,
    y: box.y + 104 + 58 + 40 + row * 36 + 18,
  });

  await page.mouse.click(box.x + 20, box.y + 560);
  for (const [row, name] of ["Alpha", "Beta", "Gamma"].entries()) {
    const point = cell(0, row);
    await page.mouse.click(point.x, point.y);
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(80);
  }

  await page.mouse.click(cell(2, 0).x, cell(2, 0).y);
  const cellPopover = page.locator(".cell-popover");
  await expect(cellPopover).toBeVisible();
  await cellPopover.getByLabel("Person name").fill("Ada");
  await cellPopover.getByRole("button", { name: "Add", exact: true }).click();
  await cellPopover.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(cellPopover).toHaveCount(0);

  await page.mouse.click(cell(3, 0).x, cell(3, 0).y);
  await expect(cellPopover).toBeVisible();
  await cellPopover.getByLabel("Link label").fill("Spec");
  await cellPopover.getByLabel("Link URL").fill("https://example.com/spec");
  await cellPopover.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(cellPopover).toHaveCount(0);

  const nameCell = cell(0, 0);
  await page.mouse.click(nameCell.x, nameCell.y);
  await page.mouse.move(nameCell.x + 76, nameCell.y + 14);
  await page.mouse.down();
  await page.mouse.move(nameCell.x + 76, cell(0, 2).y + 18, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);

  await page.mouse.click(cell(0, 1).x, cell(0, 1).y);
  await page.getByRole("button", { name: "Open record details" }).click();
  await expect(page.locator('.record-fields input[aria-label="Name"]')).toHaveValue("Alpha");
  await page.getByRole("button", { name: "Close record details" }).click();

  await page.mouse.click(cell(0, 0).x, cell(0, 0).y);
  await page.getByRole("button", { name: "Open record details" }).click();
  await expect(page.locator(".record-formula")).toHaveText("Alpha · ok");
  await expect(page.locator(".record-fields li", { hasText: "Owner" })).toContainText("Ada");
  await expect(page.locator(".record-fields li", { hasText: "Reference" })).toContainText("Spec");
});

test("formula ranges and the people directory work end to end", async ({ page, request }) => {
  const id = await createDatabase(request, "Range database");
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");

  for (let index = 0; index < 3; index += 1) {
    await page.getByRole("button", { name: "New record" }).click();
  }
  await expect(page.locator(".database-status")).toContainText("3 records");

  await page.getByRole("button", { name: "Show and hide fields" }).click();
  await addField(page, "Number", "Score");
  await addField(
    page,
    "Formula",
    "All scores",
    "SUM([数据表].[Score])",
  );
  await addField(
    page,
    "Formula",
    "Big scores",
    "SUMIF([Score], CurrentValue > 50)",
  );
  await addField(
    page,
    "Formula",
    "Big count",
    "COUNTIF([Score], CurrentValue > 50)",
  );
  await addField(page, "People", "Owner");
  await page.keyboard.press("Escape");

  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("database canvas has no box");
  const cell = (column: number, row: number) => ({
    x: box.x + 40 + 48 + column * 160 + 80,
    y: box.y + 104 + 58 + 40 + row * 36 + 18,
  });

  await page.mouse.click(box.x + 20, box.y + 560);
  for (const [row, name, score] of [
    [0, "Alpha", "100"],
    [1, "Beta", "40"],
    [2, "Gamma", "0"],
  ] as const) {
    await page.mouse.click(cell(0, row).x, cell(0, row).y);
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
    await page.mouse.click(cell(2, row).x, cell(2, row).y);
    await page.keyboard.type(score);
    await page.keyboard.press("Enter");
  }

  await page.mouse.click(cell(0, 0).x, cell(0, 0).y);
  await page.getByRole("button", { name: "Open record details" }).click();
  await expect(page.locator('.record-fields input[aria-label="Score"]')).toHaveValue("100");
  await expect(
    page.locator(".record-fields li", { hasText: "All scores" }).locator(".record-formula"),
  ).toHaveText("140");
  await expect(
    page.locator(".record-fields li", { hasText: "Big scores" }).locator(".record-formula"),
  ).toHaveText("100");
  await expect(
    page.locator(".record-fields li", { hasText: "Big count" }).locator(".record-formula"),
  ).toHaveText("1");
  await page.getByRole("button", { name: "Close record details" }).click();
  await expect(page.locator(".record-panel")).toHaveCount(0);

  await page.mouse.click(cell(6, 0).x, cell(6, 0).y);
  const cellPopover = page.locator(".cell-popover");
  await expect(cellPopover).toBeVisible();
  await cellPopover.getByLabel("Person name").fill("Ada");
  await cellPopover.getByRole("button", { name: "Add", exact: true }).click();
  await cellPopover.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(cellPopover).toHaveCount(0);

  await page.mouse.click(cell(6, 1).x, cell(6, 1).y);
  await expect(cellPopover).toBeVisible();
  await expect(cellPopover.locator(".person-suggestions")).toContainText("Ada");
  await cellPopover.locator(".person-suggestions .person-option", { hasText: "Ada" }).click();
  await cellPopover.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(cellPopover).toHaveCount(0);

  await page.mouse.click(cell(0, 1).x, cell(0, 1).y);
  await page.getByRole("button", { name: "Open record details" }).click();
  await expect(page.locator(".record-fields li", { hasText: "Owner" })).toContainText("Ada");
});

test("form reflows on resize and scrolls attachment fields into view", async ({ page, request }) => {
  const id = await createDatabase(request, "Scrollable form");
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");

  await page.getByRole("button", { name: "Show and hide fields" }).click();
  await addField(page, "Checkbox", "Done");
  await addField(page, "Number", "Score");
  await addField(page, "Date", "Due");
  await addField(page, "Files", "Files");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "New view" }).click();
  await page.getByRole("button", { name: "Form", exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 520 });
  await page.waitForTimeout(250);

  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("database canvas has no box");
  await page.mouse.move(box.x + 600, box.y + 300);
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(250);

  await page.mouse.click(box.x + 500, box.y + 302);
  const popover = page.locator(".cell-popover");
  await expect(popover).toBeVisible();
  await expect(popover).toContainText("Files stay as http(s) links.");
  await popover.getByLabel("Attachment URL").fill("https://example.com/spec.pdf");
  await popover.locator(".attachment-add").getByRole("button", { name: "Add" }).click();
  await expect(popover).toHaveCount(0);

  await page.mouse.click(box.x + 300, box.y + 364);
  await expect(page.locator(".database-status")).toContainText("1 record");
  await expect(page.locator(".database-status")).not.toContainText("0 of");

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("tab", { name: "Grid" }).click();
  const gridBox = await page.locator("canvas").boundingBox();
  if (!gridBox) throw new Error("database canvas has no box");
  await page.mouse.click(gridBox.x + 40 + 48 + 80, gridBox.y + 104 + 58 + 40 + 18);
  await page.getByRole("button", { name: "Open record details" }).click();
  await expect(
    page.locator(".record-fields li", { hasText: "Files" }),
  ).toContainText("spec.pdf");
});

test("frozen columns stay fixed while the grid scrolls", async ({ page, request }) => {
  const id = await createDatabase(request, "Freeze database");
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");
  await page.getByRole("button", { name: "Show and hide fields" }).click();
  for (let index = 1; index <= 6; index += 1) {
    await addField(page, "Text", `Extra ${index}`);
  }
  await page.keyboard.press("Escape");

  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("database canvas has no box");
  await page.mouse.click(box.x + 20, box.y + 560);
  await page.mouse.click(box.x + 40 + 48 + 160 + 80, box.y + 104 + 58 + 20);
  const menu = page.locator(".field-popover");
  await expect(menu).toBeVisible();
  await menu.getByRole("button", { name: "Freeze up to this column" }).click();
  await page.waitForTimeout(200);

  await page.mouse.click(box.x + 40 + 48 + 160 + 80, box.y + 104 + 58 + 20);
  await expect(page.locator(".field-popover")).toBeVisible();
  await expect(
    page.locator(".field-popover").getByRole("button", { name: "Unfreeze columns" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  await page.mouse.move(box.x + 700, box.y + 360);
  await page.mouse.wheel(700, 0);
  await page.waitForTimeout(200);
  await expect(page.locator("canvas")).toBeVisible();
});
