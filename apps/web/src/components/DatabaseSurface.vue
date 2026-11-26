<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, useTemplateRef } from "vue";
import type { LoroDoc } from "loro-crdt";
import type {
  CellValue,
  Field,
  FilterGroup,
  FilterOperator,
  FilterRule,
  SortSpec,
  ViewType,
} from "@visionary/core";
import type { CollabSession } from "@/collab/session";
import { createPixiStage, type PixiStage } from "@/editor/pixi";
import {
  DatabaseEditor,
  type CellMenuRequest,
  type DatabaseUiState,
} from "@/editor/DatabaseEditor";

const props = defineProps<{
  doc: LoroDoc;
  documentId: string;
  session: CollabSession;
}>();

const host = useTemplateRef<HTMLDivElement>("host");
const state = reactive<DatabaseUiState>({
  databaseName: "",
  views: [],
  activeViewId: "",
  viewType: null,
  fields: [],
  rowCount: 0,
  searchText: "",
  filters: { op: "and", rules: [] },
  sorts: [],
  visibleFieldIds: [],
  requiredFieldIds: [],
  month: "",
  selectedRowId: null,
  selectedFieldId: null,
  canDeleteView: false,
  canDeleteField: false,
});
let stage: PixiStage | null = null;
let editor: DatabaseEditor | null = null;

const viewMenuOpen = ref(false);
const fieldsMenuOpen = ref(false);
const filterMenuOpen = ref(false);
const sortMenuOpen = ref(false);
const addFieldOpen = ref(false);
const cellMenu = ref<CellMenuRequest | null>(null);
const multiSelection = ref<string[]>([]);
const dateValue = ref("");

const filterFieldId = ref("");
const filterOperator = ref<FilterOperator>("contains");
const filterValue = ref("");
const sortFieldId = ref("");
const sortDirection = ref<"asc" | "desc">("asc");
const newFieldType = ref<Field["type"]>("text");
const newFieldName = ref("");
const viewportWidth = window.innerWidth;
const viewportHeight = window.innerHeight;

const activeView = computed(() =>
  state.views.find((view) => view.id === state.activeViewId) ?? null,
);
const currentFieldOptions = computed(() =>
  state.fields.map((field) => ({ id: field.id, name: field.name, type: field.type })),
);
const filterField = computed(() =>
  state.fields.find((field) => field.id === filterFieldId.value) ?? null,
);
const operators = computed<FilterOperator[]>(() => {
  const field = filterField.value;
  if (!field) return ["contains"];
  if (field.type === "text" || field.type === "url") {
    return ["contains", "notContains", "eq", "neq", "isEmpty", "isNotEmpty"];
  }
  if (field.type === "number") return ["eq", "neq", "gt", "gte", "lt", "lte", "isEmpty", "isNotEmpty"];
  if (field.type === "checkbox") return ["eq"];
  if (field.type === "singleSelect") return ["eq", "neq", "isEmpty", "isNotEmpty"];
  if (field.type === "multiSelect") return ["eq", "neq", "isEmpty", "isNotEmpty"];
  if (field.type === "date") return ["eq", "neq", "before", "after", "isEmpty", "isNotEmpty"];
  return ["isEmpty", "isNotEmpty"];
});
const cellField = computed(() => {
  const request = cellMenu.value;
  if (!request) return null;
  return state.fields.find((field) => field.id === request.fieldId) ?? null;
});

onMounted(async () => {
  if (!host.value) return;
  stage = await createPixiStage(host.value);
  editor = new DatabaseEditor(
    stage,
    props.doc,
    props.documentId,
    (next) => Object.assign(state, next),
    (request) => openCellMenu(request),
    (presence) => {
      props.session.updatePresence({
        kind: "grid",
        databaseId: presence.databaseId,
        viewId: presence.viewId,
        rowId: presence.rowId,
        fieldId: presence.fieldId,
      });
    },
  );
  filterFieldId.value = state.fields[0]?.id ?? "";
  sortFieldId.value = state.fields[0]?.id ?? "";
});

onBeforeUnmount(() => {
  editor?.destroy();
  stage?.destroy();
  editor = null;
  stage = null;
});

function closeMenus() {
  viewMenuOpen.value = false;
  fieldsMenuOpen.value = false;
  filterMenuOpen.value = false;
  sortMenuOpen.value = false;
  addFieldOpen.value = false;
  cellMenu.value = null;
}

function selectView(id: string) {
  closeMenus();
  editor?.setActiveView(id);
  const view = state.views.find((item) => item.id === id);
  if (view) {
    props.session.updatePresence({ kind: "view", databaseId: state.databaseName, viewId: id });
  }
}

function addView(type: ViewType) {
  closeMenus();
  editor?.addView(type);
}

function renameView() {
  if (!activeView.value) return;
  const name = window.prompt("View name", activeView.value.name);
  if (name) editor?.renameView(name);
}

function deleteView() {
  if (!state.canDeleteView) return;
  editor?.deleteActiveView();
}

function setSearch(value: string) {
  editor?.setSearchText(value);
}

function addFilter() {
  if (!filterFieldId.value) return;
  const field = filterField.value;
  if (!field) return;
  let value: unknown = filterValue.value;
  if (filterOperator.value === "isEmpty" || filterOperator.value === "isNotEmpty") value = undefined;
  else if (field.type === "number") value = Number(filterValue.value);
  else if (field.type === "checkbox") value = filterValue.value === "true";
  else if (field.type === "date") value = filterValue.value;
  else if (field.type === "singleSelect") value = filterValue.value;
  else if (field.type === "multiSelect") value = filterValue.value ? [filterValue.value] : [];
  const rule: FilterRule = {
    fieldId: filterFieldId.value,
    operator: filterOperator.value,
    ...(value === undefined ? {} : { value }),
  };
  const next: FilterGroup = {
    op: state.filters.op,
    rules: [...state.filters.rules, rule],
  };
  editor?.setFilters(next);
  filterValue.value = "";
}

function removeRule(index: number) {
  const rules = state.filters.rules.filter((_, ruleIndex) => ruleIndex !== index);
  editor?.setFilters({ op: state.filters.op, rules });
}

function toggleFilterJoin() {
  editor?.setFilters({ ...state.filters, op: state.filters.op === "and" ? "or" : "and" });
}

function addSort() {
  if (!sortFieldId.value) return;
  const next = state.sorts.filter((sort) => sort.fieldId !== sortFieldId.value);
  if (next.length >= 3) next.shift();
  next.push({ fieldId: sortFieldId.value, direction: sortDirection.value });
  editor?.setSorts(next);
}

function removeSort(fieldId: string) {
  editor?.setSorts(state.sorts.filter((sort) => sort.fieldId !== fieldId));
}

function fieldName(id: string) {
  return state.fields.find((field) => field.id === id)?.name ?? id.slice(0, 6);
}

function toggleField(fieldId: string) {
  editor?.toggleFieldVisibility(fieldId);
}

function toggleRequired(fieldId: string, required: boolean) {
  editor?.setRequiredField(fieldId, required);
}

function deleteField(fieldId: string) {
  if (!state.canDeleteField) return;
  editor?.deleteField(fieldId);
}

function addField() {
  const type = newFieldType.value;
  const name = newFieldName.value.trim() || fieldTypeLabel(type);
  editor?.addFieldOfType(type, name);
  newFieldName.value = "";
  addFieldOpen.value = false;
}

function fieldTypeLabel(type: Field["type"]) {
  const labels: Record<Field["type"], string> = {
    text: "Text",
    number: "Number",
    checkbox: "Checkbox",
    singleSelect: "Select",
    multiSelect: "Multi-select",
    date: "Date",
    url: "URL",
    attachment: "Files",
  };
  return labels[type];
}

function openCellMenu(request: CellMenuRequest) {
  cellMenu.value = request;
  if (request.kind === "select" || request.kind === "form-select") {
    multiSelection.value = Array.isArray(request.value) ? [...request.value] : [];
  } else {
    dateValue.value = request.value ?? "";
  }
}

function chooseSelect(value: string) {
  const request = cellMenu.value;
  if (!request || !editor) return;
  if (request.kind !== "select" && request.kind !== "form-select") return;
  if (request.multi) {
    multiSelection.value = multiSelection.value.includes(value)
      ? multiSelection.value.filter((item) => item !== value)
      : [...multiSelection.value, value];
    return;
  }
  if (request.kind === "form-select") editor.approveFormSelect(request.fieldId, value);
  else editor.approveSelect(request.rowId, request.fieldId, value);
  closeMenus();
}

function clearSelect() {
  const request = cellMenu.value;
  if (!request || !editor) return;
  if (request.kind === "form-select") editor.approveFormSelect(request.fieldId, request.multi ? [] : null);
  else if (request.kind === "select") editor.approveSelect(request.rowId, request.fieldId, request.multi ? [] : null);
  closeMenus();
}

function applyMulti() {
  const request = cellMenu.value;
  if (!request || !editor) return;
  if (request.kind === "form-select") editor.approveFormSelect(request.fieldId, multiSelection.value);
  else if (request.kind === "select") editor.approveSelect(request.rowId, request.fieldId, multiSelection.value);
  closeMenus();
}

function applyDate() {
  const request = cellMenu.value;
  if (!request || !editor) return;
  if (request.kind === "form-date") editor.approveFormDate(request.fieldId, dateValue.value || null);
  else if (request.kind === "date") editor.approveDate(request.rowId, request.fieldId, dateValue.value || null);
  closeMenus();
}

function clearDate() {
  const request = cellMenu.value;
  if (!request || !editor) return;
  if (request.kind === "form-date") editor.approveFormDate(request.fieldId, null);
  else if (request.kind === "date") editor.approveDate(request.rowId, request.fieldId, null);
  closeMenus();
}

function addRow() {
  editor?.addRow();
}

function calendarMove(delta: number) {
  editor?.shiftMonth(delta);
}

function goToday() {
  editor?.goToday();
}

function formatChip(rule: FilterRule): string {
  const value =
    rule.value === undefined || rule.value === null
      ? ""
      : Array.isArray(rule.value)
        ? rule.value.join(", ")
        : String(rule.value);
  return `${fieldName(rule.fieldId)} ${rule.operator}${value ? ` ${value}` : ""}`;
}

const viewTypes: ViewType[] = ["grid", "gallery", "form", "gantt", "kanban", "search", "calendar"];
const viewTypeLabel: Record<ViewType, string> = {
  grid: "Grid",
  gallery: "Gallery",
  form: "Form",
  gantt: "Gantt",
  kanban: "Board",
  search: "Search",
  calendar: "Calendar",
};
const fieldTypes: Field["type"][] = ["text", "number", "checkbox", "singleSelect", "multiSelect", "date", "url", "attachment"];
</script>

<template>
  <div class="database-surface">
    <div ref="host" class="pixi-host" />

    <div class="topbar">
      <div class="view-tabs">
        <button
          v-for="view in state.views"
          :key="view.id"
          type="button"
          class="view-tab"
          :class="{ active: view.id === state.activeViewId }"
          @click="selectView(view.id)"
          @dblclick="renameView"
        >
          <span class="view-dot" :data-view="view.type" />
          {{ view.name }}
        </button>
        <button class="view-tab add" type="button" @click.stop="viewMenuOpen = !viewMenuOpen">+</button>
      </div>
      <div class="toolbar-actions">
        <label v-if="state.viewType === 'search'" class="search">
          <span>Search</span>
          <input
            :value="state.searchText"
            type="search"
            placeholder="Search all fields…"
            @input="setSearch(($event.target as HTMLInputElement).value)"
          />
        </label>
        <button type="button" :title="`Join filters with ${state.filters.op.toUpperCase()}`" @click="toggleFilterJoin">
          {{ state.filters.op.toUpperCase() }}
        </button>
        <button type="button" @click.stop="filterMenuOpen = !filterMenuOpen; fieldsMenuOpen = false; sortMenuOpen = false">
          Filter<span v-if="state.filters.rules.length" class="badge">{{ state.filters.rules.length }}</span>
        </button>
        <button type="button" @click.stop="sortMenuOpen = !sortMenuOpen; filterMenuOpen = false; fieldsMenuOpen = false">
          Sort<span v-if="state.sorts.length" class="badge">{{ state.sorts.length }}</span>
        </button>
        <button type="button" @click.stop="fieldsMenuOpen = !fieldsMenuOpen; filterMenuOpen = false; sortMenuOpen = false">
          Fields
        </button>
        <span class="v-divider" />
        <button type="button" class="primary" @click="addRow">+ New row</button>
      </div>
    </div>

    <div v-if="state.viewType === 'calendar'" class="calendar-controls">
      <button type="button" @click="calendarMove(-1)">‹</button>
      <strong>{{ state.month }}</strong>
      <button type="button" @click="calendarMove(1)">›</button>
      <button type="button" @click="goToday">Today</button>
    </div>

    <div v-if="viewMenuOpen" class="popover view-popover">
      <p class="popover-title">New view</p>
      <button v-for="type in viewTypes" :key="type" type="button" @click="addView(type)">
        {{ viewTypeLabel[type] }}
      </button>
      <hr />
      <button type="button" @click="renameView">Rename current</button>
      <button type="button" class="danger" :disabled="!state.canDeleteView" @click="deleteView">Delete current</button>
    </div>

    <div v-if="fieldsMenuOpen" class="popover fields-popover">
      <p class="popover-title">Visible fields</p>
      <div v-for="field in state.fields" :key="field.id" class="field-row">
        <label class="field-main">
          <input
            type="checkbox"
            :checked="state.visibleFieldIds.includes(field.id)"
            @change="toggleField(field.id)"
          />
          <span>{{ field.name }}</span>
        </label>
        <small>{{ fieldTypeLabel(field.type) }}</small>
        <label v-if="state.viewType === 'form'" class="required-toggle" @click.stop>
          <input
            type="checkbox"
            :checked="state.requiredFieldIds.includes(field.id)"
            @change="toggleRequired(field.id, ($event.target as HTMLInputElement).checked)"
          />
          req
        </label>
        <button type="button" class="icon danger" :disabled="!state.canDeleteField" @click.stop="deleteField(field.id)">×</button>
      </div>
      <hr />
      <button type="button" @click.stop="addFieldOpen = !addFieldOpen">+ Add field</button>
      <div v-if="addFieldOpen" class="add-field">
        <select v-model="newFieldType">
          <option v-for="type in fieldTypes" :key="type" :value="type">{{ fieldTypeLabel(type) }}</option>
        </select>
        <input v-model="newFieldName" placeholder="Field name" />
        <button type="button" class="primary" @click="addField">Add</button>
      </div>
    </div>

    <div v-if="filterMenuOpen" class="popover filter-popover">
      <p class="popover-title">Filters · match {{ state.filters.op }}</p>
      <div class="form-row">
        <select v-model="filterFieldId">
          <option v-for="field in currentFieldOptions" :key="field.id" :value="field.id">{{ field.name }}</option>
        </select>
        <select v-model="filterOperator">
          <option v-for="operator in operators" :key="operator" :value="operator">{{ operator }}</option>
        </select>
      </div>
      <div class="form-row" v-if="filterField && filterOperator !== 'isEmpty' && filterOperator !== 'isNotEmpty'">
        <select v-if="filterField.type === 'singleSelect' || filterField.type === 'multiSelect'" v-model="filterValue">
          <option value="">Choose…</option>
          <option v-for="option in filterField.config.options" :key="option.id" :value="option.id">{{ option.label }}</option>
        </select>
        <select v-else-if="filterField.type === 'checkbox'" v-model="filterValue">
          <option value="true">Checked</option>
          <option value="false">Unchecked</option>
        </select>
        <input v-else-if="filterField.type === 'date'" v-model="filterValue" type="date" />
        <input v-else v-model="filterValue" :type="filterField.type === 'number' ? 'number' : 'text'" placeholder="Value" />
        <button type="button" @click="addFilter">Add</button>
      </div>
      <button v-else-if="filterField" type="button" class="primary" @click="addFilter">Add rule</button>
      <ul v-if="state.filters.rules.length" class="rule-list">
        <li v-for="(rule, index) in state.filters.rules" :key="index">
          <span>{{ 'fieldId' in rule ? formatChip(rule) : 'Group' }}</span>
          <button type="button" class="icon" @click="removeRule(index)">×</button>
        </li>
      </ul>
      <p v-else class="empty-note">No filters yet.</p>
    </div>

    <div v-if="sortMenuOpen" class="popover sort-popover">
      <p class="popover-title">Sorts</p>
      <div class="form-row">
        <select v-model="sortFieldId">
          <option v-for="field in currentFieldOptions" :key="field.id" :value="field.id">{{ field.name }}</option>
        </select>
        <select v-model="sortDirection">
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
        <button type="button" @click="addSort">Add</button>
      </div>
      <ul v-if="state.sorts.length" class="rule-list">
        <li v-for="sort in state.sorts" :key="sort.fieldId">
          <span>{{ fieldName(sort.fieldId) }} · {{ sort.direction }}</span>
          <button type="button" class="icon" @click="removeSort(sort.fieldId)">×</button>
        </li>
      </ul>
      <p v-else class="empty-note">No sorts yet.</p>
    </div>

    <div v-if="cellMenu" class="cell-backdrop" @click="closeMenus" />
    <div
      v-if="cellMenu && cellField"
      class="popover cell-popover"
      :style="{ left: `${Math.min(cellMenu.x, viewportWidth - 260)}px`, top: `${Math.min(cellMenu.y, viewportHeight - 300)}px` }"
    >
      <p class="popover-title">
        {{ cellField.name }}
        <small v-if="(cellMenu.kind === 'select' || cellMenu.kind === 'form-select') && cellMenu.multi">multi-select</small>
      </p>
      <template v-if="(cellMenu.kind === 'select' || cellMenu.kind === 'form-select') && (cellField.type === 'singleSelect' || cellField.type === 'multiSelect')">
        <button
          v-for="option in cellField.config.options"
          :key="option.id"
          type="button"
          class="option-row"
          :class="{ selected: cellMenu.multi ? multiSelection.includes(option.id) : cellMenu.value === option.id }"
          @click="chooseSelect(option.id)"
        >
          <span class="option-dot" :style="{ background: option.color }" />
          {{ option.label }}
          <span v-if="cellMenu.multi && multiSelection.includes(option.id)" class="check">✓</span>
        </button>
        <div class="popover-actions">
          <button type="button" @click="clearSelect">Clear</button>
          <button v-if="cellMenu.multi" type="button" class="primary" @click="applyMulti">Apply</button>
        </div>
      </template>
      <template v-else-if="cellMenu.kind === 'date' || cellMenu.kind === 'form-date'">
        <input v-model="dateValue" type="date" class="date-input" />
        <div class="popover-actions">
          <button type="button" @click="clearDate">Clear</button>
          <button type="button" class="primary" @click="applyDate">Apply</button>
        </div>
      </template>
    </div>

    <div v-if="viewMenuOpen || fieldsMenuOpen || filterMenuOpen || sortMenuOpen" class="menu-backdrop" @click="closeMenus" />
  </div>
</template>



<style scoped>
.database-surface {
  position: absolute;
  inset: 0;
  overflow: hidden;
}
.pixi-host {
  position: absolute;
  inset: 0;
}
.topbar {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 58px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 0 22px;
  background: rgba(255, 253, 248, 0.92);
  border-bottom: 1px solid rgba(28, 25, 23, 0.08);
  backdrop-filter: blur(12px);
  z-index: 5;
}
.view-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: none;
}
.view-tab {
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  color: #78716c;
  height: 30px;
  padding: 0 10px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  white-space: nowrap;
}
.view-tab:hover {
  background: #f1ede4;
  color: #1c1917;
}
.view-tab.active {
  background: #1c1917;
  color: #fff;
}
.view-tab.add {
  font-size: 16px;
  padding: 0 8px;
}
.view-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #a8a29e;
}
.view-tab.active .view-dot {
  background: #5eead4;
}
.view-dot[data-view="grid"] { background: #60a5fa; }
.view-dot[data-view="gallery"] { background: #fbbf24; }
.view-dot[data-view="form"] { background: #a78bfa; }
.view-dot[data-view="gantt"] { background: #34d399; }
.view-dot[data-view="kanban"] { background: #f472b6; }
.view-dot[data-view="search"] { background: #fb7185; }
.view-dot[data-view="calendar"] { background: #2dd4bf; }
.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.toolbar-actions button,
.calendar-controls button {
  border: 0;
  background: transparent;
  color: #57534e;
  font: inherit;
  font-size: 12px;
  height: 30px;
  padding: 0 9px;
  border-radius: 7px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.toolbar-actions button:hover,
.calendar-controls button:hover {
  background: #f1ede4;
  color: #1c1917;
}
button.primary {
  background: #0f766e;
  color: #fff;
}
button.primary:hover {
  background: #115e59;
  color: #fff;
}
button:disabled {
  opacity: 0.35;
  cursor: default;
}
.badge {
  min-width: 16px;
  height: 16px;
  border-radius: 8px;
  background: #e7e5e4;
  color: #57534e;
  font-size: 10px;
  display: inline-grid;
  place-items: center;
  padding: 0 4px;
}
.v-divider {
  width: 1px;
  height: 20px;
  background: #e7e1d6;
  margin: 0 4px;
}
.search {
  display: flex;
  align-items: center;
  gap: 7px;
  border: 1px solid #e7e1d6;
  background: #fffdf8;
  border-radius: 8px;
  padding: 0 8px;
  height: 30px;
  color: #a8a29e;
  font-size: 11px;
}
.search input {
  border: 0;
  outline: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  width: 156px;
  color: #292524;
}
.calendar-controls {
  position: absolute;
  top: 66px;
  left: 36px;
  display: flex;
  align-items: center;
  gap: 8px;
  z-index: 4;
  color: #44403c;
}
.calendar-controls strong {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
}
.popover {
  position: absolute;
  z-index: 10;
  background: #fffdf8;
  border: 1px solid #e7e1d6;
  border-radius: 12px;
  padding: 10px;
  box-shadow: 0 18px 44px rgba(41, 37, 36, 0.16);
  min-width: 220px;
}
.view-popover {
  top: 48px;
  left: 22px;
}
.fields-popover {
  top: 48px;
  right: 120px;
  width: 300px;
}
.filter-popover {
  top: 48px;
  right: 60px;
  width: 390px;
}
.sort-popover {
  top: 48px;
  right: 20px;
  width: 360px;
}
.popover-title {
  margin: 4px 6px 9px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #a8a29e;
}
.popover button {
  border: 0;
  background: transparent;
  color: #44403c;
  font: inherit;
  font-size: 12px;
  padding: 6px 7px;
  border-radius: 6px;
  width: 100%;
  text-align: left;
  cursor: pointer;
}
.popover button:hover {
  background: #f1ede4;
}
.popover button.danger {
  color: #b91c1c;
}
.popover hr {
  border: 0;
  border-top: 1px solid #f0ece3;
  margin: 8px 0;
}
.field-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #44403c;
  padding: 5px 7px;
  border-radius: 6px;
}
.field-row:hover {
  background: #faf8f3;
}
.field-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.field-row small {
  margin-left: auto;
  color: #a8a29e;
  font-size: 10px;
}
.required-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 9px;
  color: #a8a29e;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
.required-toggle input {
  width: 12px;
  height: 12px;
  margin: 0;
}
.icon {
  width: 22px !important;
  height: 22px;
  padding: 0 !important;
  text-align: center !important;
  flex: none;
}
.add-field {
  display: flex;
  gap: 6px;
  padding: 8px 0 2px;
}
.add-field select,
.add-field input,
.form-row select,
.form-row input {
  height: 30px;
  border: 1px solid #e7e1d6;
  background: #fffdf8;
  border-radius: 7px;
  font: inherit;
  font-size: 12px;
  color: #292524;
  padding: 0 8px;
  min-width: 0;
}
.add-field input {
  flex: 1;
}
.add-field button {
  width: auto;
  padding: 0 12px;
}
.form-row {
  display: flex;
  gap: 6px;
  padding: 4px;
}
.form-row > * {
  flex: 1;
}
.form-row button {
  width: auto;
  flex: none;
  padding: 0 12px;
  border: 1px solid #e7e1d6;
}
.rule-list {
  list-style: none;
  padding: 5px 4px;
  margin: 0;
}
.rule-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: #57534e;
  padding: 3px 4px;
}
.empty-note {
  font-size: 12px;
  color: #a8a29e;
  padding: 4px 8px 8px;
  margin: 0;
}
.menu-backdrop {
  position: absolute;
  inset: 0;
  z-index: 8;
}
.cell-backdrop {
  position: fixed;
  inset: 0;
  z-index: 20;
}
.cell-popover {
  position: fixed;
  z-index: 21;
  width: 230px;
}
.option-row {
  display: flex !important;
  align-items: center;
  gap: 8px;
}
.option-row.selected {
  background: #f0fdfa !important;
}
.option-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
}
.check {
  margin-left: auto;
  color: #0f766e;
}
.popover-actions {
  display: flex;
  gap: 6px;
  border-top: 1px solid #f0ece3;
  margin-top: 6px;
  padding-top: 6px;
}
.popover-actions button {
  width: auto;
  flex: 1;
  text-align: center;
}
.date-input {
  width: 100%;
  height: 32px;
  border: 1px solid #e7e1d6;
  border-radius: 7px;
  padding: 0 8px;
  margin: 4px 0;
  font: inherit;
  font-size: 12px;
}
</style>
