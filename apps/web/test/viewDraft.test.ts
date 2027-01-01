import { describe, expect, it } from "vitest";
import type { Field, View } from "@visionary/core";
import {
  applyPatchToDraft,
  createViewDraft,
  diffViewDraft,
  reconcileViewDraft,
  resetViewDraft,
  setDraftFieldWidth,
  setDraftValue,
} from "@/editor/viewDraft";

const fields: Field[] = [
  { id: "name", name: "Name", type: "text", config: {} },
  { id: "status", name: "Status", type: "singleSelect", config: { options: [] } },
];

function gridView(): View {
  return {
    id: "grid",
    name: "Grid",
    type: "grid",
    config: {
      visibleFieldIds: ["name"],
      filters: { op: "and", rules: [] },
      sorts: [],
      searchText: "",
      fieldWidths: { name: 120, status: 160 },
      rowHeight: 36,
      columnColors: {},
    },
  };
}

describe("view config drafts", () => {
  it("diffs only keys that differ from the saved baseline", () => {
    const draft = createViewDraft(gridView());
    const filters = {
      op: "and" as const,
      rules: [{ fieldId: "name" as const, operator: "contains" as const, value: "a" }],
    };
    setDraftValue(draft, "filters", filters);
    setDraftFieldWidth(draft, "name", 200);
    expect(diffViewDraft(draft)).toEqual({
      filters,
      fieldWidths: { name: 200 },
    });
    setDraftValue(draft, "filters", { op: "and", rules: [] });
    setDraftFieldWidth(draft, "name", 120);
    expect(diffViewDraft(draft)).toEqual({});
    expect(draft.dirtyKeys.size).toBe(0);
  });

  it("prunes a frozen field that disappears remotely", () => {
    const draft = createViewDraft(gridView());
    setDraftValue(draft, "frozenFieldId", "status");
    const latest = gridView();
    if (latest.type !== "grid") throw new Error("expected grid");
    latest.config.frozenFieldId = "status";
    reconcileViewDraft(
      draft,
      latest.config,
      fields.filter((field) => field.id === "name"),
    );
    expect(draft.draft.frozenFieldId).toBeNull();
  });

  it("drafts and removes a frozen column boundary", () => {
    const draft = createViewDraft(gridView());
    setDraftValue(draft, "frozenFieldId", "status");
    expect(diffViewDraft(draft)).toEqual({ frozenFieldId: "status" });
    setDraftValue(draft, "frozenFieldId", null);
    expect(diffViewDraft(draft)).toEqual({ frozenFieldId: null });
    setDraftValue(draft, "frozenFieldId", undefined);
    expect(diffViewDraft(draft)).toEqual({});
  });

  it("merges column widths per field", () => {
    const draft = createViewDraft(gridView());
    setDraftFieldWidth(draft, "name", 200);
    setDraftFieldWidth(draft, "status", 300);
    setDraftFieldWidth(draft, "name", 120);
    expect(diffViewDraft(draft)).toEqual({ fieldWidths: { status: 300 } });
    setDraftFieldWidth(draft, "status", null);
    expect(diffViewDraft(draft)).toEqual({ fieldWidths: { status: null } });
  });

  it("rebases untouched keys and keeps local dirty keys", () => {
    const draft = createViewDraft(gridView());
    const filters = {
      op: "and" as const,
      rules: [{ fieldId: "name" as const, operator: "contains" as const, value: "a" }],
    };
    setDraftValue(draft, "filters", filters);
    const latest = gridView();
    if (latest.type !== "grid") throw new Error("expected grid");
    latest.config.sorts = [{ fieldId: "name", direction: "asc" }];
    latest.config.rowHeight = 48;
    reconcileViewDraft(draft, latest.config, fields);
    expect(draft.draft.filters).toEqual(filters);
    expect(draft.draft.sorts).toEqual([{ fieldId: "name", direction: "asc" }]);
    expect(draft.draft.rowHeight).toBe(48);
    expect(draft.conflicts.size).toBe(0);
    expect(diffViewDraft(draft)).toEqual({ filters });
  });

  it("preserves a remote width added while another config key is dirty", () => {
    const draft = createViewDraft(gridView());
    const filters = {
      op: "and" as const,
      rules: [{ fieldId: "name" as const, operator: "contains" as const, value: "a" }],
    };
    setDraftValue(draft, "filters", filters);
    const latest = gridView();
    if (latest.type !== "grid") throw new Error("expected grid");
    latest.config.fieldWidths = { status: 300 };
    reconcileViewDraft(draft, latest.config, fields);
    expect(draft.draft.fieldWidths).toEqual({ status: 300 });
    expect(diffViewDraft(draft)).toEqual({ filters });
  });

  it("flags a conflict only when the same dirty key changed remotely", () => {
    const draft = createViewDraft(gridView());
    setDraftValue(draft, "rowHeight", 48);
    const latest = gridView();
    if (latest.type !== "grid") throw new Error("expected grid");
    latest.config.rowHeight = 56;
    reconcileViewDraft(draft, latest.config, fields);
    expect(draft.conflicts.has("rowHeight")).toBe(true);
    expect(draft.draft.rowHeight).toBe(48);
    expect(diffViewDraft(draft)).toEqual({ rowHeight: 48 });
    resetViewDraft(draft, latest.config);
    expect(draft.conflicts.size).toBe(0);
    expect(draft.dirtyKeys.size).toBe(0);
    expect(diffViewDraft(draft)).toEqual({});
  });

  it("prunes deleted fields and appends newly visible fields", () => {
    const draft = createViewDraft(gridView());
    setDraftValue(draft, "visibleFieldIds", ["name"]);
    const latest = gridView();
    latest.config.visibleFieldIds = ["name", "status"];
    reconcileViewDraft(draft, latest.config, fields);
    expect(draft.draft.visibleFieldIds).toEqual(["name", "status"]);
    reconcileViewDraft(
      draft,
      { ...latest.config, visibleFieldIds: ["name"] },
      [fields[0]],
    );
    expect(draft.draft.visibleFieldIds).toEqual(["name"]);
    expect(diffViewDraft(draft).visibleFieldIds).toBeUndefined();
  });

  it("applies a sparse patch using the same null semantics as the command", () => {
    const draft = createViewDraft(gridView());
    applyPatchToDraft(draft, {
      rowHeight: null,
      groupByFieldIds: ["status"],
      fieldWidths: { status: 180 },
    });
    expect(diffViewDraft(draft)).toEqual({
      rowHeight: null,
      groupByFieldIds: ["status"],
      fieldWidths: { status: 180 },
    });
  });
});
