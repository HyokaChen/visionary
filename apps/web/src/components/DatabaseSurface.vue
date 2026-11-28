<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useTemplateRef, watch } from "vue";
import { AnimatePresence, motion } from "motion-v";
import {
  ArrowUpDown,
  CalendarDays,
  ChartGantt,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Columns3,
  Copy,
  FormInput,
  Grid3x3,
  Hash,
  Images,
  Kanban,
  Link2,
  ListFilter,
  Paperclip,
  PanelRight,
  Pencil,
  Plus,
  Rows3,
  Search,
  Settings2,
  Share2,
  Tags,
  Trash2,
  Type,
  Check,
  X,
} from "@lucide/vue";
import { springSnappy } from "@/motion";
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
  rowHeight: 36,
  searchText: "",
  filters: { op: "and", rules: [] },
  sorts: [],
  visibleFieldIds: [],
  requiredFieldIds: [],
  month: "",
  selectedRowId: null,
  selectedRowCells: {},
  selectedFieldId: null,
  canDeleteView: false,
  canDeleteField: false,
  notice: null,
});
let stage: PixiStage | null = null;
let editor: DatabaseEditor | null = null;

const viewMenuOpen = ref(false);
const fieldsMenuOpen = ref(false);
const filterMenuOpen = ref(false);
const sortMenuOpen = ref(false);
const rowHeightMenuOpen = ref(false);
const recordOpen = ref(false);
const addFieldOpen = ref(false);
const cellMenu = ref<CellMenuRequest | null>(null);
const multiSelection = ref<string[]>([]);
const dateValue = ref("");
const searchInput = useTemplateRef<HTMLInputElement>("searchInput");
const toast = ref<string | null>(null);
let toastTimer: number | null = null;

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
const monthLabel = computed(() => {
  const [year, month] = state.month.split("-").map(Number);
  if (!year || !month) return state.month;
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
});
const currentFieldOptions = computed(() =>
  state.fields.map((field) => ({ id: field.id, name: field.name, type: field.type })),
);
const recordTitle = computed(() => {
  const first = state.fields[0];
  if (!first) return state.selectedRowId?.slice(0, 8) ?? "Record";
  return displayValue(first, state.selectedRowCells[first.id]);
});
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
  if (toastTimer) window.clearTimeout(toastTimer);
  editor?.destroy();
  stage?.destroy();
  editor = null;
  stage = null;
});

watch(
  () => [recordOpen.value, state.selectedRowId] as const,
  ([open, rowId]) => {
    editor?.setSidePanelWidth(open && rowId ? 360 : 0);
  },
);

function closeMenus() {
  viewMenuOpen.value = false;
  fieldsMenuOpen.value = false;
  filterMenuOpen.value = false;
  sortMenuOpen.value = false;
  rowHeightMenuOpen.value = false;
  addFieldOpen.value = false;
  cellMenu.value = null;
}

function selectView(id: string) {
  closeMenus();
  editor?.setActiveView(id);
  const view = state.views.find((item) => item.id === id);
  if (view) {
    props.session.updatePresence({ kind: "view", databaseId: state.databaseName, viewId: id });
    if (view.type === "search") void nextTick(() => searchInput.value?.focus());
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

function duplicateView() {
  closeMenus();
  editor?.duplicateActiveView();
}

function renameField(fieldId: string) {
  const field = state.fields.find((item) => item.id === fieldId);
  if (!field) return;
  const name = window.prompt("Field name", field.name);
  if (name) editor?.renameField(fieldId, name);
}

function showToast(message: string) {
  toast.value = message;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.value = null;
    toastTimer = null;
  }, 1800);
}

async function shareView() {
  try {
    await navigator.clipboard.writeText(window.location.href);
    showToast("View link copied");
  } catch {
    showToast("Copy the address bar to share this view");
  }
}

function clearFilters() {
  editor?.setFilters({ op: "and", rules: [] });
}

function clearSorts() {
  editor?.setSorts([]);
}

function setRowHeight(value: number) {
  rowHeightMenuOpen.value = false;
  editor?.setRowHeight(value);
}

const rowHeightOptions = [
  { value: 32, label: "Compact" },
  { value: 36, label: "Default" },
  { value: 48, label: "Comfortable" },
];

const viewIcons: Record<ViewType, typeof Grid3x3> = {
  grid: Grid3x3,
  gallery: Images,
  form: FormInput,
  gantt: ChartGantt,
  kanban: Kanban,
  search: Search,
  calendar: CalendarDays,
};

function fieldIcon(type: Field["type"]) {
  const icons: Record<Field["type"], typeof Type> = {
    text: Type,
    number: Hash,
    checkbox: CheckSquare,
    singleSelect: CircleDot,
    multiSelect: Tags,
    date: CalendarDays,
    url: Link2,
    attachment: Paperclip,
  };
  return icons[type];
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

function displayValue(field: Field, value: CellValue | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) {
    if (field.type === "attachment") {
      return value.map((item) => (item as { name?: string }).name ?? "File").join(", ") || "—";
    }
    return (
      value
        .map((item) => {
          const option = field.type === "singleSelect" || field.type === "multiSelect"
            ? field.config.options.find((candidate) => candidate.id === item)
            : undefined;
          return option?.label ?? String(item);
        })
        .join(", ") || "—"
    );
  }
  if (typeof value === "boolean") return value ? "Checked" : "Unchecked";
  if (field.type === "singleSelect" && typeof value === "string") {
    return field.config.options.find((option) => option.id === value)?.label ?? value;
  }
  return String(value);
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
const popoverMotion = {
  initial: { opacity: 0, y: -6, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -4, scale: 0.98 },
  transition: springSnappy,
};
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

    <div class="view-rail">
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
          <component :is="viewIcons[view.type]" :size="14" :stroke-width="1.8" aria-hidden="true" />
          {{ view.name }}
        </button>
        <button class="view-tab add" type="button" aria-label="New view" title="New view" @click.stop="viewMenuOpen = !viewMenuOpen; rowHeightMenuOpen = false">
          <Plus :size="15" :stroke-width="1.8" />
        </button>
        <button class="view-tab add" type="button" aria-label="View settings" title="View settings" @click.stop="viewMenuOpen = !viewMenuOpen; rowHeightMenuOpen = false">
          <Settings2 :size="15" :stroke-width="1.8" />
        </button>
      </div>
    </div>
    <div class="view-commandbar">
      <div class="toolbar-actions command-primary">
        <button
          v-if="state.filters.rules.length"
          type="button"
          :aria-label="`Join filters with ${state.filters.op.toUpperCase()}`"
          :title="`Join filters with ${state.filters.op.toUpperCase()}`"
          @click="toggleFilterJoin"
        >
          <span class="join-chip">{{ state.filters.op.toUpperCase() }}</span>
        </button>
        <button type="button" aria-label="Filter records" title="Filter" @click.stop="filterMenuOpen = !filterMenuOpen; fieldsMenuOpen = false; sortMenuOpen = false; viewMenuOpen = false; rowHeightMenuOpen = false">
          <ListFilter :size="15" :stroke-width="1.8" />
          Filter<span v-if="state.filters.rules.length" class="badge">{{ state.filters.rules.length }}</span>
        </button>
        <button type="button" aria-label="Sort records" title="Sort" @click.stop="sortMenuOpen = !sortMenuOpen; filterMenuOpen = false; fieldsMenuOpen = false; viewMenuOpen = false; rowHeightMenuOpen = false">
          <ArrowUpDown :size="15" :stroke-width="1.8" />
          Sort<span v-if="state.sorts.length" class="badge">{{ state.sorts.length }}</span>
        </button>
        <button type="button" aria-label="Show and hide fields" title="Fields" @click.stop="fieldsMenuOpen = !fieldsMenuOpen; filterMenuOpen = false; sortMenuOpen = false; viewMenuOpen = false; rowHeightMenuOpen = false">
          <Columns3 :size="15" :stroke-width="1.8" />
          Fields
        </button>
        <div v-if="state.viewType === 'grid'" class="toolbar-menu">
          <button type="button" aria-label="Row height" title="Row height" @click.stop="rowHeightMenuOpen = !rowHeightMenuOpen; filterMenuOpen = false; sortMenuOpen = false; fieldsMenuOpen = false; viewMenuOpen = false">
            <Rows3 :size="15" :stroke-width="1.8" />
            Height
          </button>
          <AnimatePresence>
            <motion.div v-if="rowHeightMenuOpen" key="row-height-menu" class="popover rowheight-popover" v-bind="popoverMotion">
              <p class="popover-title">Row height</p>
              <button
                v-for="option in rowHeightOptions"
                :key="option.value"
                type="button"
                class="menu-line"
                @click="setRowHeight(option.value)"
              >
                <Check v-if="state.rowHeight === option.value" :size="13" :stroke-width="2.2" aria-hidden="true" />
                <span v-else class="menu-icon-space" aria-hidden="true" />
                {{ option.label }}
              </button>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      <div class="toolbar-actions command-secondary">
        <button type="button" class="record-button" aria-label="Open record details" title="Record details" :disabled="!state.selectedRowId" @click="recordOpen = !recordOpen">
          <PanelRight :size="15" :stroke-width="1.8" />
          Record
        </button>
        <button type="button" class="share" aria-label="Share view" title="Share view" @click="shareView">
          <Share2 :size="15" :stroke-width="1.8" />
          Share
        </button>
        <button type="button" class="primary" @click="addRow">
          <Plus :size="15" :stroke-width="1.9" />
          New record
        </button>
      </div>
    </div>

    <label v-if="state.viewType === 'search'" class="search-hero">
      <span class="search-label">SEARCH</span>
      <input
        ref="searchInput"
        :value="state.searchText"
        type="search"
        placeholder="Search every field..."
        @input="setSearch(($event.target as HTMLInputElement).value)"
      />
      <span class="search-hint">FILTERS STILL APPLY</span>
    </label>

    <div v-if="state.viewType === 'calendar'" class="calendar-controls">
      <button type="button" aria-label="Previous month" title="Previous month" @click="calendarMove(-1)">
        <ChevronLeft :size="15" :stroke-width="1.8" />
      </button>
      <strong>{{ monthLabel }}</strong>
      <button type="button" aria-label="Next month" title="Next month" @click="calendarMove(1)">
        <ChevronRight :size="15" :stroke-width="1.8" />
      </button>
      <button type="button" @click="goToday">
        <CalendarDays :size="14" :stroke-width="1.8" />
        Today
      </button>
    </div>

    <AnimatePresence>
      <motion.div v-if="viewMenuOpen" key="view-menu" class="popover view-popover" v-bind="popoverMotion">
      <p class="popover-title">New view</p>
      <button v-for="type in viewTypes" :key="type" type="button" class="menu-line" @click="addView(type)">
        <component :is="viewIcons[type]" :size="14" :stroke-width="1.8" aria-hidden="true" />
        {{ viewTypeLabel[type] }}
      </button>
      <hr />
      <button type="button" class="menu-line" @click="renameView">
        <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
        Rename current
      </button>
      <button type="button" class="menu-line" @click="duplicateView">
        <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
        Duplicate current
      </button>
      <button type="button" class="menu-line" @click="shareView">
        <Link2 :size="14" :stroke-width="1.8" aria-hidden="true" />
        Copy view link
      </button>
      <button type="button" class="menu-line danger" :disabled="!state.canDeleteView" @click="deleteView">
        <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
        Delete current
      </button>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div v-if="fieldsMenuOpen" key="fields-menu" class="popover fields-popover" v-bind="popoverMotion">
      <p class="popover-title">Visible fields</p>
      <div v-for="field in state.fields" :key="field.id" class="field-row">
        <label class="field-main">
          <input
            type="checkbox"
            :checked="state.visibleFieldIds.includes(field.id)"
            @change="toggleField(field.id)"
          />
          <component :is="fieldIcon(field.type)" :size="13" :stroke-width="1.8" aria-hidden="true" />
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
        <button type="button" class="icon" aria-label="Rename field" title="Rename field" @click.stop="renameField(field.id)">
          <Pencil :size="13" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon danger" aria-label="Delete field" title="Delete field" :disabled="!state.canDeleteField" @click.stop="deleteField(field.id)">
          <Trash2 :size="13" :stroke-width="1.8" />
        </button>
      </div>
      <hr />
      <button type="button" class="menu-line" @click.stop="addFieldOpen = !addFieldOpen">
        <Plus :size="14" :stroke-width="1.8" aria-hidden="true" />
        Add field
      </button>
      <div v-if="addFieldOpen" class="add-field">
        <select v-model="newFieldType">
          <option v-for="type in fieldTypes" :key="type" :value="type">{{ fieldTypeLabel(type) }}</option>
        </select>
        <input v-model="newFieldName" placeholder="Field name" />
        <button type="button" class="primary" @click="addField">Add</button>
      </div>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div v-if="filterMenuOpen" key="filter-menu" class="popover filter-popover" v-bind="popoverMotion">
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
          <button type="button" class="icon" aria-label="Remove filter" @click="removeRule(index)">
            <Trash2 :size="13" :stroke-width="1.8" />
          </button>
        </li>
      </ul>
      <p v-else class="empty-note">No filters yet.</p>
      <button v-if="state.filters.rules.length" type="button" class="clear-line" @click="clearFilters">Clear all</button>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div v-if="sortMenuOpen" key="sort-menu" class="popover sort-popover" v-bind="popoverMotion">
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
          <button type="button" class="icon" aria-label="Remove sort" @click="removeSort(sort.fieldId)">
            <Trash2 :size="13" :stroke-width="1.8" />
          </button>
        </li>
      </ul>
      <p v-else class="empty-note">No sorts yet.</p>
      <button v-if="state.sorts.length" type="button" class="clear-line" @click="clearSorts">Clear all</button>
      </motion.div>
    </AnimatePresence>

    <div v-if="cellMenu" class="cell-backdrop" @click="closeMenus" />
    <AnimatePresence>
    <motion.div
      v-if="cellMenu && cellField"
      key="cell-menu"
      class="popover cell-popover"
      :style="{ left: `${Math.min(cellMenu.x, viewportWidth - 260)}px`, top: `${Math.min(cellMenu.y, viewportHeight - 300)}px` }"
      v-bind="popoverMotion"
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
          <span v-if="cellMenu.multi && multiSelection.includes(option.id)" class="check">
            <Check :size="13" :stroke-width="2.2" />
          </span>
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
    </motion.div>
    </AnimatePresence>

    <div v-if="state.notice" class="notice" role="alert">{{ state.notice }}</div>
    <div v-if="toast" class="toast" role="status">{{ toast }}</div>

    <AnimatePresence>
      <motion.aside
        v-if="recordOpen && state.selectedRowId"
        key="record-panel"
        class="record-panel"
        :initial="{ opacity: 0, x: 14 }"
        :animate="{ opacity: 1, x: 0 }"
        :exit="{ opacity: 0, x: 10 }"
        :transition="springSnappy"
      >
        <header class="record-head">
          <div>
            <p class="record-kicker">RECORD DETAILS</p>
            <h3>{{ recordTitle }}</h3>
          </div>
          <button type="button" class="icon" aria-label="Close record details" title="Close" @click="recordOpen = false">
            <X :size="15" :stroke-width="1.8" />
          </button>
        </header>
        <ul class="record-fields">
          <li v-for="field in state.fields" :key="field.id">
            <span class="record-label">
              <component :is="fieldIcon(field.type)" :size="12" :stroke-width="1.8" aria-hidden="true" />
              {{ field.name }}
            </span>
            <span class="record-value" :class="{ empty: !state.selectedRowCells[field.id] }">
              {{ displayValue(field, state.selectedRowCells[field.id]) }}
            </span>
          </li>
        </ul>
      </motion.aside>
    </AnimatePresence>

    <footer class="database-status" aria-live="off">
      <span>{{ state.rowCount }} {{ state.rowCount === 1 ? "record" : "records" }}</span>
      <span>{{ state.visibleFieldIds.length }} fields</span>
      <span v-if="state.filters.rules.length">{{ state.filters.rules.length }} filters</span>
      <span v-if="state.sorts.length">{{ state.sorts.length }} sorts</span>
      <span class="database-status-spacer" />
      <span>{{ activeView?.name ?? viewTypeLabel[state.viewType ?? "grid"] }} · {{ state.rowHeight }}px rows</span>
    </footer>

    <div v-if="viewMenuOpen || fieldsMenuOpen || filterMenuOpen || sortMenuOpen || rowHeightMenuOpen" class="menu-backdrop" @click="closeMenus" />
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
.notice {
  position: absolute;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 8;
  max-width: min(560px, calc(100% - 48px));
  padding: 8px 12px;
  border: 1px solid var(--color-blush);
  border-radius: var(--radius-md);
  background: var(--color-surface-glow);
  color: var(--color-crimson-specimen);
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1.4;
  letter-spacing: 0.02em;
}
.view-rail {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 40px;
  display: flex;
  align-items: center;
  padding: 0 22px;
  background: var(--color-linen);
  border-bottom: 1px solid var(--color-mist);
  z-index: 9;
}
.view-commandbar {
  position: absolute;
  top: 40px;
  left: 0;
  right: 0;
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 0 22px;
  background: var(--color-bone);
  border-bottom: 1px solid var(--color-mist);
  z-index: 9;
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
  color: #6b7860;
  height: 30px;
  padding: 0 10px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  white-space: nowrap;
}
.view-tab:hover {
  background: #eff2e8;
  color: #0a1d08;
}
.view-tab.active {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.view-tab.add {
  font-size: 16px;
  padding: 0 8px;
}
.view-tab svg {
  flex: none;
  opacity: 0.82;
}
.view-tab.active svg {
  opacity: 1;
}
.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.toolbar-actions.command-primary {
  min-width: 0;
}
.toolbar-actions.command-secondary {
  flex: none;
  margin-left: auto;
}
.database-status {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 28px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 22px;
  border-top: 1px solid var(--color-mist);
  background: var(--color-linen);
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  z-index: 7;
  pointer-events: none;
}
.database-status-spacer {
  flex: 1;
}
.toolbar-menu {
  position: relative;
  display: flex;
}
.rowheight-popover {
  top: 38px;
  right: 0;
  width: 180px;
}
.menu-icon-space {
  display: inline-block;
  width: 13px;
  height: 13px;
  flex: none;
}
.toolbar-actions button,
.calendar-controls button {
  border: 0;
  background: transparent;
  color: #6b7860;
  font: inherit;
  font-size: 12px;
  height: 30px;
  padding: 0 9px;
  border-radius: 999px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.toolbar-actions button:hover,
.calendar-controls button:hover {
  background: #eff2e8;
  color: #0a1d08;
}
button.primary {
  background: var(--color-forest-ink);
  color: var(--color-linen);
}
button.primary:hover {
  background: var(--color-olive-press);
  color: var(--color-linen);
}
button:disabled {
  opacity: 0.35;
  cursor: default;
}
.badge {
  min-width: 16px;
  height: 16px;
  border-radius: var(--radius-md);
  background: #e1e6df;
  color: #6b7860;
  font-size: 10px;
  display: inline-grid;
  place-items: center;
  padding: 0 4px;
}
.v-divider {
  width: 1px;
  height: 20px;
  background: #e1e6df;
  margin: 0 4px;
}
.search-hero {
  position: absolute;
  top: 194px;
  left: 4.5%;
  right: 4.5%;
  z-index: 4;
  height: 52px;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0 16px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
}
.search-hero:focus-within {
  border-color: var(--color-deep-teal);
}
.search-label,
.search-hint {
  flex: none;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  color: var(--color-sage-mist);
}
.search-hero input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 15px;
}
.search-hero input::placeholder {
  color: var(--color-sage-mist);
}
.calendar-controls {
  position: absolute;
  top: 112px;
  right: 4.5%;
  display: flex;
  align-items: center;
  gap: 4px;
  z-index: 4;
  color: var(--color-olive-press);
  font-family: var(--font-mono);
  font-size: 9px;
}
.calendar-controls strong {
  padding: 0 6px;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 400;
  letter-spacing: 0.04em;
}
.popover {
  position: absolute;
  z-index: 10;
  background: #fdfefb;
  border: 1px solid #e1e6df;
  border-radius: var(--radius-lg);
  padding: 10px;
  min-width: 220px;
}
.view-popover {
  top: 96px;
  left: 22px;
}
.fields-popover {
  top: 96px;
  right: 120px;
  width: 300px;
}
.filter-popover {
  top: 96px;
  right: 60px;
  width: 390px;
}
.sort-popover {
  top: 96px;
  right: 20px;
  width: 360px;
}
.popover-title {
  margin: 4px 6px 9px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #a5ac9f;
}
.popover button {
  border: 0;
  background: transparent;
  color: #2b390a;
  font: inherit;
  font-size: 12px;
  padding: 6px 7px;
  border-radius: var(--radius-md);
  width: 100%;
  text-align: left;
  cursor: pointer;
}
.popover button:hover {
  background: #eff2e8;
}
.popover button.danger {
  color: #991e4b;
}
.popover button.menu-line {
  display: flex;
  align-items: center;
  gap: 8px;
}
.popover button.clear-line {
  margin-top: 6px;
  padding-left: 7px;
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.03em;
}
.join-chip {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.05em;
}
.toast {
  position: absolute;
  left: 50%;
  bottom: 18px;
  transform: translateX(-50%);
  z-index: 12;
  padding: 8px 14px;
  border: 1px solid var(--color-mist);
  border-radius: 999px;
  background: var(--color-surface-glow);
  color: var(--color-forest-ink);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
  box-shadow: 0 8px 24px rgb(10 29 8 / 10%);
}
.record-panel {
  position: absolute;
  top: 88px;
  right: 0;
  bottom: 28px;
  width: min(360px, calc(100% - 24px));
  z-index: 11;
  padding: 18px;
  border-left: 1px solid var(--color-mist);
  background: var(--color-surface-glow);
  overflow-y: auto;
}
.record-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--color-mist);
}
.record-kicker {
  margin: 0 0 6px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
  color: var(--color-sage-mist);
}
.record-head h3 {
  margin: 0;
  font-family: var(--font-display);
  font-size: 24px;
  font-weight: 400;
  letter-spacing: -0.02em;
  color: var(--color-forest-ink);
}
.record-head .icon {
  width: 28px !important;
  height: 28px;
  display: grid;
  place-items: center;
}
.record-fields {
  list-style: none;
  margin: 0;
  padding: 8px 0;
}
.record-fields li {
  display: grid;
  gap: 5px;
  padding: 10px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--color-mist) 72%, transparent);
}
.record-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-mist);
}
.record-value {
  color: var(--color-forest-ink);
  font-size: 13px;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.record-value.empty {
  color: var(--color-sage-mist);
}
.popover hr {
  border: 0;
  border-top: 1px solid #e1e6df;
  margin: 8px 0;
}
.field-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #2b390a;
  padding: 5px 7px;
  border-radius: var(--radius-md);
}
.field-row:hover {
  background: #f8f9f5;
}
.field-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.field-main svg {
  flex: none;
  color: var(--color-sage-gray);
}
.field-row .icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.field-row small {
  margin-left: auto;
  color: #a5ac9f;
  font-size: 10px;
}
.required-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 9px;
  color: #a5ac9f;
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
  border: 1px solid #e1e6df;
  background: #fdfefb;
  border-radius: 999px;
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
  border: 1px solid #e1e6df;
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
  color: #6b7860;
  padding: 3px 4px;
}
.empty-note {
  font-size: 12px;
  color: #a5ac9f;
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
  color: #2b6b5e;
}
.popover-actions {
  display: flex;
  gap: 6px;
  border-top: 1px solid #e1e6df;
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
  border: 1px solid #e1e6df;
  border-radius: 999px;
  padding: 0 8px;
  margin: 4px 0;
  font: inherit;
  font-size: 12px;
}
</style>
