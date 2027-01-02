import { expect, test } from "@playwright/test";

test("duplicates a field next to its source", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Duplicate field smoke" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");
  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Database canvas has no box");
  await page.mouse.click(box.x + 168, box.y + 180);
  await page.getByRole("button", { name: "Duplicate field", exact: true }).click();
  await expect(page.locator(".database-status")).toContainText("3 fields");
});

test("creates and edits a field group", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Field group smoke" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");
  await page.getByRole("button", { name: "Display settings" }).click();
  await page.getByRole("button", { name: "New field group" }).click();
  const dialog = page.getByRole("dialog", { name: "Field group" });
  await dialog.getByLabel("Field group name").fill("Group A");
  await dialog.getByRole("checkbox", { name: "Name", exact: true }).check();
  await dialog.getByRole("checkbox", { name: "Status", exact: true }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Display settings" }).click();
  await expect(page.locator(".field-group-list")).toContainText("Group A");
  await page.getByRole("button", { name: "Edit field group" }).click();
  await expect(dialog.getByLabel("Field group name")).toHaveValue("Group A");
  await dialog.getByRole("button", { name: "Cancel" }).click();
});

test("reorders and collapses field groups", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Field group controls" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");

  async function createGroup(name: string, fieldName: string): Promise<void> {
    await page.getByRole("button", { name: "Display settings" }).click();
    await page.getByRole("button", { name: "New field group" }).click();
    const dialog = page.getByRole("dialog", { name: "Field group" });
    await dialog.getByLabel("Field group name").fill(name);
    await dialog.getByRole("checkbox", { name: fieldName, exact: true }).check();
    await dialog.getByRole("button", { name: "Save" }).click();
  }

  await createGroup("Group A", "Name");
  await createGroup("Group B", "Status");
  await page.getByRole("button", { name: "Display settings" }).click();
  const rows = page.locator(".field-group-list li");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Group A");
  await expect(rows.nth(1)).toContainText("Group B");
  await rows.nth(0).scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);

  await rows.nth(1).dragTo(rows.nth(0), { targetPosition: { x: 24, y: 12 } });
  await expect(rows.nth(0)).toContainText("Group B");
  await expect(rows.nth(1)).toContainText("Group A");
  await page.getByRole("button", { name: "Apply to view" }).click();

  await page.reload();
  await expect(page.locator(".database-status")).toContainText("2 fields");
  await page.getByRole("button", { name: "Display settings" }).click();
  await expect(rows.nth(0)).toContainText("Group B");
  await expect(rows.nth(1)).toContainText("Group A");

  await rows.nth(0).getByRole("button", { name: "Collapse field group" }).click();
  await expect(rows.nth(0).getByRole("button", { name: "Expand field group" })).toBeVisible();
  await rows.nth(0).getByRole("button", { name: "Expand field group" }).click();
  await expect(rows.nth(0).getByRole("button", { name: "Collapse field group" })).toBeVisible();

  await rows.nth(0).getByRole("button", { name: "Move field group down" }).click();
  await expect(rows.nth(0)).toContainText("Group A");
  await expect(rows.nth(1)).toContainText("Group B");
});

test("inserts a column left or right of the chosen field", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Insert column smoke" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");
  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Database canvas has no box");
  await page.mouse.click(box.x + 168, box.y + 180);
  await page.getByRole("button", { name: "Insert column right" }).click();
  const dialog = page.getByRole("dialog", { name: "Insert column" });
  await dialog.getByLabel("Column name").fill("Inserted");
  await dialog.getByRole("button", { name: "Insert", exact: true }).click();
  await expect(page.locator(".database-status")).toContainText("3 fields");
});

test("renames a database from the header title", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Rename me" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;
  await page.goto(`/d/${id}`);
  const title = page.locator(".title-button");
  await expect(title).toHaveText("Rename me");
  await title.click();
  const input = page.getByLabel("Document title");
  await input.fill("Renamed database");
  await input.press("Enter");
  await expect(title).toHaveText("Renamed database");
  await page.reload();
  await expect(page.locator(".title-button")).toHaveText("Renamed database");
});

test("select options navigate and mark the current value from the keyboard", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Select keyboard smoke" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");
  await page.getByRole("button", { name: "New record" }).click();
  await expect(page.locator(".database-status")).toContainText("1 record");
  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Database canvas has no box");
  const statusCell = { x: box.x + 400, y: box.y + 222 };
  await page.mouse.click(statusCell.x, statusCell.y);
  const search = page.getByRole("searchbox", { name: "Search options" });
  await expect(search).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cell-popover")).toHaveCount(0);

  await page.mouse.click(statusCell.x, statusCell.y);
  await expect(page.locator(".cell-popover .option-row.selected")).toContainText("In Progress");
  await expect(page.locator(".cell-popover .option-row.selected .check")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(search).toBeVisible();
});

test("switching filter fields resets the operator and value", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Filter reset smoke" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");
  await page.getByRole("button", { name: "Filter records" }).click();
  const selects = page.locator(".filter-popover select");
  await selects.nth(0).selectOption({ label: "Status" });
  await expect(selects.nth(1)).toHaveValue("eq");
  await expect(page.locator(".filter-popover").getByRole("button", { name: "Add" })).toBeVisible();
});

test("clicking blank space below the grid does not add a record", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Blank space smoke" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");
  await page.getByRole("button", { name: "New record" }).click();
  await expect(page.locator(".database-status")).toContainText("1 record");
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("Database canvas has no box");
  await page.mouse.click(box.x + 700, box.y + 500);
  await page.waitForTimeout(300);
  await expect(page.locator(".database-status")).toContainText("1 record");
});

test("native clipboard events copy and paste typed cells", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Native clipboard smoke" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");
  await page.getByRole("button", { name: "New record" }).click();
  await expect(page.locator(".database-status")).toContainText("1 record");
  const box = await page.locator("canvas").boundingBox();
  if (!box) throw new Error("Database canvas has no box");
  await page.mouse.click(box.x + 140, box.y + 222);

  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "Pasted name");
    const event = new ClipboardEvent("paste", {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);
  });
  const copied = await page.evaluate(() => {
    const data = new DataTransfer();
    const event = new ClipboardEvent("copy", {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(event);
    return data.getData("text/plain");
  });
  expect(copied).toBe("Pasted name");

  await page.getByRole("button", { name: "Open record details" }).click();
  await expect(page.locator('.record-panel input[aria-label="Name"]')).toHaveValue("Pasted name");
});

test("creates a select option from a cell", async ({ page, request }) => {
  const created = await request.post("http://127.0.0.1:5100/api/documents", {
    data: { kind: "database", title: "Select option smoke" },
  });
  expect(created.status()).toBe(201);
  const id = ((await created.json()) as { id: string }).id;
  await page.goto(`/d/${id}`);
  await expect(page.locator(".database-status")).toContainText("2 fields");
  await page.getByRole("button", { name: "New record" }).click();
  await expect(page.locator(".database-status")).toContainText("1 record");

  const canvas = page.locator("canvas");
  const box = await canvas.boundingBox();
  if (!box) throw new Error("Database canvas has no box");
  const statusCell = { x: box.x + 400, y: box.y + 222 };
  await page.mouse.click(statusCell.x, statusCell.y);
  const search = page.getByRole("searchbox", { name: "Search options" });
  await expect(search).toBeVisible();
  await search.fill("Launched");
  await page.getByRole("button", { name: "Create “Launched”" }).click();

  await page.mouse.click(statusCell.x, statusCell.y);
  await expect(page.locator(".cell-popover .option-row.selected")).toContainText("Launched");
});
