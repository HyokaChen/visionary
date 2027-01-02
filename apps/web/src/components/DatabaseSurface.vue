<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowReactive, useTemplateRef, watch } from "vue";
import { AnimatePresence, motion } from "motion-v";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  ChartGantt,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Columns3,
  Copy,
  CopyPlus,
  Database as DatabaseIcon,
  EyeOff,
  FormInput,
  Grid3x3,
  GripVertical,
  Group,
  Hash,
  Images,
  Info,
  Kanban,
  Link2,
  ListFilter,
  MoreHorizontal,
  Paperclip,
  PanelRight,
  Pencil,
  Plus,
  RefreshCw,
  Rows3,
  Search,
  Settings2,
  SlidersHorizontal,
  Tags,
  Trash2,
  Type,
  Users,
  Sigma,
  Check,
  X,
} from "@lucide/vue";
import { springSnappy } from "@/motion";
import type { LoroDoc } from "loro-crdt";
import type {
  Attachment,
  CellValue,
  ConditionalColorRule,
  Field,
  FieldGroup,
  FilterGroup,
  FilterOperator,
  FilterRule,
  LinkValue,
  PersonValue,
  SortSpec,
  ViewConfigPatch,
  ViewType,
} from "@visionary/core";
import { createUuid, validateFormula } from "@visionary/core";
import type { CollabSession, PeerPresence } from "@/collab/session";
import { searchEnterpriseDirectory, syncEnterpriseDirectory } from "@/api/directory";
import { createPixiStage, loadRenderFonts, type PixiStage } from "@/editor/pixi";
import {
  DatabaseEditor,
  type CellMenuRequest,
  type DatabaseUiState,
  type FieldMenuRequest,
  type RowMenuRequest,
} from "@/editor/DatabaseEditor";
import PromptDialog from "@/components/PromptDialog.vue";
import {
  loadPeopleDirectory,
  mergePeople,
  rememberPeople,
  rememberPerson,
  type DirectoryPerson,
} from "@/people/directory";
import { restoreFocus, shouldUseGlobalShortcut } from "@/interaction/keyboard";

const props = defineProps<{
  doc: LoroDoc;
  documentId: string;
  session: CollabSession;
  peers: PeerPresence[];
}>();

type MenuName =
  | "filter"
  | "sort"
  | "group"
  | "fields"
  | "display"
  | "summary"
  | "view"
  | "viewSettings";
type PromptMode = "view" | "field" | "option";

const host = useTemplateRef<HTMLDivElement>("host");
const surface = useTemplateRef<HTMLDivElement>("surface");
const quickQueryInput = useTemplateRef<HTMLInputElement>("quickQueryInput");
const selectSearchInput = useTemplateRef<HTMLInputElement>("selectSearchInput");
const state = shallowReactive<DatabaseUiState>({
  databaseName: "",
  tableName: "",
  tables: [],
  activeDatabaseKey: "main",
  views: [],
  activeViewId: "",
  viewType: null,
  fields: [],
  rowCount: 0,
  rowHeight: 36,
  quickQuery: "",
  projectedRowCount: 0,
  canSaveQuery: false,
  filters: { op: "and", rules: [] },
  sorts: [],
  groupByFieldIds: [],
  conditionalColors: [],
  columnColors: {},
  frozenFieldId: null,
  fieldGroups: [],
  visibleFieldIds: [],
  formFieldIds: [],
  requiredFieldIds: [],
  coverFieldId: null,
  startFieldId: null,
  endFieldId: null,
  progressFieldId: null,
  kanbanGroupByFieldId: null,
  calendarDateFieldId: null,
  month: "",
  selectedRowId: null,
  selectedRowCells: {},
  selectedFieldId: null,
  selectedCellCount: 0,
  selectedRowCount: 0,
  recordOpen: false,
  draftDirtyCount: 0,
  draftConflictCount: 0,
  draftConflictLabels: [],
  draftViewIds: [],
  canUndo: false,
  canRedo: false,
  canDeleteView: false,
  canDeleteField: false,
  notice: null,
});
let stage: PixiStage | null = null;
let editor: DatabaseEditor | null = null;

const activeMenu = ref<MenuName | null>(null);
const menuTrigger = ref<Element | null>(null);
const recordMenuOpen = ref(false);
const addFieldOpen = ref(false);
const cellMenu = ref<CellMenuRequest | null>(null);
const selectQuery = ref("");
 const personQuery = ref("");
 const personSelection = ref<PersonValue[]>([]);
 const peopleDirectory = ref<DirectoryPerson[]>([]);
 const enterprisePeople = ref<DirectoryPerson[]>([]);
 const directoryNotice = ref("");
 const directorySyncing = ref(false);
 let directoryRequest = 0;
 let directoryTimer: number | null = null;
const linkText = ref("");
const linkUrl = ref("");
const cellError = ref("");
const fieldMenu = ref<FieldMenuRequest | null>(null);
const rowMenu = ref<RowMenuRequest | null>(null);
const multiSelection = ref<string[]>([]);
const dateValue = ref("");
const attachmentUrl = ref("");
const recordErrors = ref<Record<string, string>>({});
const toast = ref<string | null>(null);
let toastTimer: number | null = null;

const filterFieldId = ref("");
const filterOperator = ref<FilterOperator>("contains");
const filterValue = ref("");
const sortFieldId = ref("");
const sortDirection = ref<"asc" | "desc">("asc");
const newFieldType = ref<Field["type"]>("text");
const newFieldName = ref("");
const newFieldExpression = ref("");
const newFieldError = ref("");
const fieldGroupEditor = ref<{
  id: string | null;
  name: string;
  fieldIds: string[];
  error: string;
} | null>(null);
const fieldGroupDragId = ref<string | null>(null);
const insertFieldEditor = ref<{
  afterId: string | null;
  side: "left" | "right";
  name: string;
  type: Field["type"];
  expression: string;
  error: string;
} | null>(null);
const fieldGroupFields = computed(() =>
  state.fields.filter((field) =>
    state.visibleFieldIds.includes(field.id) ||
    fieldGroupEditor.value?.fieldIds.includes(field.id),
  ),
);
const colorFieldId = ref("");
const colorOperator = ref<FilterOperator>("eq");
const colorValue = ref("");
const colorTarget = ref<"row" | "cell">("row");
const colorHex = ref("#991e4b");
const columnColorFieldId = ref("");
const columnColorHex = ref("#729D92");
const fieldConfigId = ref<string | null>(null);
const fieldConfigError = ref("");
const viewportWidth = ref(window.innerWidth);
const viewportHeight = ref(window.innerHeight);
function syncViewport(): void {
  viewportWidth.value = window.innerWidth;
  viewportHeight.value = window.innerHeight;
}

const promptState = reactive({
  open: false,
  mode: "view" as PromptMode,
  title: "",
  label: "",
  description: "",
  value: "",
  confirmLabel: "Apply",
  danger: false,
  requiresValue: false,
  fieldId: "",
  optionId: "",
});

const activeView = computed(() =>
  state.views.find((view) => view.id === state.activeViewId) ?? null,
);
const hasContextSelection = computed(
  () => state.selectedCellCount > 1 || state.selectedRowCount > 1,
);
const hiddenFieldCount = computed(() =>
  state.viewType === "form"
    ? Math.max(0, state.fields.length - state.formFieldIds.length)
    : Math.max(0, state.fields.length - state.visibleFieldIds.length),
);
const shownFieldCount = computed(() =>
  state.viewType === "form" ? state.formFieldIds.length : state.visibleFieldIds.length,
);
const displayBadgeCount = computed(() => {
  if (state.viewType === "grid") {
    return (
      (state.rowHeight !== 36 ? 1 : 0) +
      (state.conditionalColors.length > 0 ? 1 : 0) +
      (Object.keys(state.columnColors).length > 0 ? 1 : 0)
    );
  }
  if (state.viewType === "gallery") return state.coverFieldId ? 1 : 0;
  if (state.viewType === "gantt") {
    return (
      (state.startFieldId ? 1 : 0) +
      (state.endFieldId ? 1 : 0) +
      (state.progressFieldId ? 1 : 0)
    );
  }
  if (state.viewType === "kanban") return state.kanbanGroupByFieldId ? 1 : 0;
  if (state.viewType === "calendar") return state.calendarDateFieldId ? 1 : 0;
  return 0;
});
const filterRuleCount = computed(() => countRules(state.filters));
const hasSummaryConditions = computed(
  () =>
    Boolean(state.quickQuery) ||
    filterRuleCount.value > 0 ||
    state.sorts.length > 0 ||
    state.groupByFieldIds.length > 0 ||
    Boolean(state.kanbanGroupByFieldId) ||
    state.conditionalColors.length > 0 ||
    Object.keys(state.columnColors).length > 0 ||
    (state.viewType === "grid" && state.rowHeight !== 36) ||
    hiddenFieldCount.value > 0,
);
function countRules(group: FilterGroup): number {
  return group.rules.reduce(
    (total, rule) => total + ("fieldId" in rule ? 1 : countRules(rule)),
    0,
  );
}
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
function operatorsFor(field: Field | null): FilterOperator[] {
  if (!field) return ["contains"];
  if (field.type === "text" || field.type === "url" || field.type === "person" || field.type === "link") {
    return ["contains", "notContains", "eq", "neq", "isEmpty", "isNotEmpty"];
  }
  if (field.type === "formula") {
    return [
      "eq",
      "neq",
      "gt",
      "gte",
      "lt",
      "lte",
      "contains",
      "notContains",
      "isEmpty",
      "isNotEmpty",
    ];
  }
  if (field.type === "number") return ["eq", "neq", "gt", "gte", "lt", "lte", "isEmpty", "isNotEmpty"];
  if (field.type === "checkbox") return ["eq"];
  if (field.type === "singleSelect") return ["eq", "neq", "isEmpty", "isNotEmpty"];
  if (field.type === "multiSelect") return ["eq", "neq", "isEmpty", "isNotEmpty"];
  if (field.type === "date") return ["eq", "neq", "before", "after", "isEmpty", "isNotEmpty"];
  return ["isEmpty", "isNotEmpty"];
}
const operators = computed<FilterOperator[]>(() => operatorsFor(filterField.value));
const colorField = computed(() =>
  state.fields.find((field) => field.id === colorFieldId.value) ?? null,
);
const colorOperators = computed<FilterOperator[]>(() => operatorsFor(colorField.value));
const colorOptions = computed(() => {
  const field = colorField.value;
  return field && (field.type === "singleSelect" || field.type === "multiSelect")
    ? field.config.options
    : [];
});
const fieldConfigOptions = computed(() => {
  const field = fieldConfigField.value;
  return field && (field.type === "singleSelect" || field.type === "multiSelect")
    ? field.config.options
    : [];
});
const groupFields = computed(() =>
  state.groupByFieldIds
    .map((id) => state.fields.find((field) => field.id === id))
    .filter((field): field is Field => Boolean(field)),
);
const groupableFields = computed(() =>
  state.fields.filter((field) => field.type === "singleSelect"),
);
const columnColorField = computed(
  () => state.fields.find((field) => field.id === columnColorFieldId.value) ?? null,
);
const fieldConfigField = computed(() =>
  state.fields.find((field) => field.id === fieldConfigId.value) ?? null,
);
const cellField = computed(() => {
  const request = cellMenu.value;
  if (!request) return null;
  return state.fields.find((field) => field.id === request.fieldId) ?? null;
});
const selectOptions = computed(() => {
  const field = cellField.value;
  if (!field || (field.type !== "singleSelect" && field.type !== "multiSelect")) return [];
  const needle = selectQuery.value.trim().toLowerCase();
  return needle
    ? field.config.options.filter((option) => option.label.toLowerCase().includes(needle))
    : field.config.options;
});
const selectActiveIndex = ref(0);
watch(selectOptions, (options) => {
  if (selectActiveIndex.value >= options.length) {
    selectActiveIndex.value = Math.max(0, options.length - 1);
  }
});
watch(selectQuery, () => {
  selectActiveIndex.value = 0;
});
function onSelectKeydown(event: KeyboardEvent): void {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (selectOptions.value.length === 0) return;
    const delta = event.key === "ArrowDown" ? 1 : -1;
    selectActiveIndex.value =
      (selectActiveIndex.value + delta + selectOptions.value.length) % selectOptions.value.length;
    void nextTick(() => {
      document
        .querySelector<HTMLElement>(".cell-popover .option-row.active")
        ?.scrollIntoView({ block: "nearest" });
    });
    return;
  }
  if (event.key !== "Enter") return;
  event.preventDefault();
  const option = selectOptions.value[selectActiveIndex.value];
  if (option) chooseSelect(option.id);
  else if (canCreateSelectOption.value) createSelectOption();
}
const personOptions = computed(() => {
  const needle = personQuery.value.trim().toLowerCase();
  const selectedIds = new Set(personSelection.value.map((person) => person.id));
  const selectedNames = new Set(
    personSelection.value.map((person) => person.name.toLowerCase()),
  );
  return peopleDirectory.value
    .filter(
      (person) =>
        !selectedIds.has(person.id) &&
        !selectedNames.has(person.name.toLowerCase()) &&
        (!needle || person.name.toLowerCase().includes(needle)),
    )
    .slice(0, 8);
});
const createSelectLabel = computed(() => selectQuery.value.trim().slice(0, 50));
const canCreateSelectOption = computed(() => {
  const field = cellField.value;
  const label = createSelectLabel.value.toLowerCase();
  if (!field || (field.type !== "singleSelect" && field.type !== "multiSelect")) return false;
  if (!label) return false;
  return !field.config.options.some((option) => option.label.toLowerCase() === label);
});
const fieldMenuField = computed(() => {
  const request = fieldMenu.value;
  if (!request) return null;
  return state.fields.find((field) => field.id === request.fieldId) ?? null;
});

onMounted(async () => {
  if (!host.value) return;
  await loadRenderFonts();
  stage = await createPixiStage(host.value);
  editor = new DatabaseEditor(
    stage,
    props.doc,
    (next) => Object.assign(state, next),
    (request) => openCellMenu(request),
    (request) => openFieldMenu(request),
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
  editor.setPeers(props.peers);
  editor.setRowMenuHandler((request) => openRowMenu(request));
  editor.setSearchFocusHandler(() => focusQuickQuery());
  filterFieldId.value = state.fields[0]?.id ?? "";
  sortFieldId.value = state.fields[0]?.id ?? "";
  colorFieldId.value = state.fields[0]?.id ?? "";
  columnColorFieldId.value = state.fields[0]?.id ?? "";
  window.addEventListener("keydown", onGlobalKeydown);
  window.addEventListener("resize", syncViewport);
});

watch(
  () => props.peers,
  (peers) => editor?.setPeers(peers),
);

onBeforeUnmount(() => {
   if (toastTimer) window.clearTimeout(toastTimer);
   if (directoryTimer !== null) window.clearTimeout(directoryTimer);
   window.removeEventListener("keydown", onGlobalKeydown);
  window.removeEventListener("resize", syncViewport);
  editor?.destroy();
  stage?.destroy();
  editor = null;
  stage = null;
});

function onGlobalKeydown(event: KeyboardEvent): void {
  if (!shouldUseGlobalShortcut(event)) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
    event.preventDefault();
    focusQuickQuery();
    return;
  }
  if (event.key !== "Escape") return;
  const overlayOpen = Boolean(
    activeMenu.value ||
      cellMenu.value ||
      fieldMenu.value ||
      fieldConfigId.value ||
      rowMenu.value ||
      fieldGroupEditor.value ||
      insertFieldEditor.value ||
      state.recordOpen,
  );
  if (overlayOpen) {
    event.preventDefault();
    if (state.recordOpen) closeRecord();
    closeMenus(false);
    fieldGroupEditor.value = null;
    insertFieldEditor.value = null;
    return;
  }
  if (state.quickQuery) {
    event.preventDefault();
    editor?.clearQuickQuery();
  }
}

watch(
  () => [state.recordOpen, state.selectedRowId] as const,
  ([open, rowId]) => {
    if (!open || !rowId) recordMenuOpen.value = false;
    editor?.setSidePanelWidth(open && rowId ? 360 : 0);
  },
);

watch(
  () => state.recordOpen,
  async (open) => {
    if (!open) return;
    recordErrors.value = {};
    await nextTick();
    window.setTimeout(() => {
      surface.value
        ?.querySelector<HTMLElement>(".record-panel")
        ?.querySelector<HTMLElement>(".record-input, .record-value-button, .record-check")
        ?.focus();
    }, 0);
  },
);

watch(
  () => state.selectedRowId,
  () => {
    recordErrors.value = {};
  },
);

function closeMenu(restore = false): void {
  const trigger = menuTrigger.value;
  activeMenu.value = null;
  recordMenuOpen.value = false;
  addFieldOpen.value = false;
  menuTrigger.value = null;
  if (restore) restoreFocus(trigger);
}

function closeMenus(restore = false): void {
  closeMenu(restore);
  cellMenu.value = null;
  fieldMenu.value = null;
  fieldConfigId.value = null;
  rowMenu.value = null;
}

function closeMenusAndRefocus(): void {
  const inRecord =
    document.activeElement instanceof HTMLElement &&
    Boolean(document.activeElement.closest(".record-panel"));
  closeMenus(true);
  if (!inRecord) editor?.refocus();
}

function focusMenu(name: MenuName): void {
  void nextTick(() => {
    const root = surface.value?.querySelector<HTMLElement>(`[data-menu="${name}"]`);
    root?.querySelector<HTMLElement>("input, select, button")?.focus();
  });
}

function activateMenu(name: MenuName, trigger: Element | null): void {
  if (activeMenu.value === name) {
    closeMenu(true);
    return;
  }
  closeMenus(false);
  activeMenu.value = name;
  menuTrigger.value = trigger;
  if (["filter", "sort", "group", "fields", "display", "summary"].includes(name)) {
    editor?.beginDraft();
  }
  if (name === "filter") {
    if (!state.fields.some((field) => field.id === filterFieldId.value)) {
      filterFieldId.value = state.fields[0]?.id ?? "";
    }
    filterOperator.value = operatorsFor(filterField.value)[0] ?? "contains";
  } else if (name === "sort") {
    if (!state.fields.some((field) => field.id === sortFieldId.value)) {
      sortFieldId.value = state.fields[0]?.id ?? "";
    }
  } else if (name === "display") {
    if (!state.fields.some((field) => field.id === colorFieldId.value)) {
      colorFieldId.value = state.fields[0]?.id ?? "";
    }
    if (!state.fields.some((field) => field.id === columnColorFieldId.value)) {
      columnColorFieldId.value = state.fields[0]?.id ?? "";
    }
    colorOperator.value = operatorsFor(colorField.value)[0] ?? "eq";
  }
  focusMenu(name);
}

function openMenu(name: MenuName, event: MouseEvent): void {
  activateMenu(name, event.currentTarget as Element | null);
}

function selectView(id: string): void {
  closeMenus();
  editor?.setActiveView(id);
  const view = state.views.find((item) => item.id === id);
  const table = state.tables.find((item) => item.key === state.activeDatabaseKey);
  if (view && view.type !== "grid") {
    props.session.updatePresence({
      kind: "view",
      databaseId: table?.id ?? state.activeDatabaseKey,
      viewId: id,
    });
  }
  requestAnimationFrame(() => {
    surface.value
      ?.querySelector<HTMLElement>(".view-tab.active")
      ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  });
}

function addView(type: ViewType): void {
  closeMenus();
  editor?.addView(type);
}

function startFieldFilter(fieldId: string): void {
  const field = state.fields.find((item) => item.id === fieldId) ?? null;
  closeMenus(false);
  editor?.beginDraft();
  filterFieldId.value = fieldId;
  filterOperator.value = operatorsFor(field)[0] ?? "contains";
  filterValue.value = "";
  activeMenu.value = "filter";
  focusMenu("filter");
}

function openRowMenu(request: RowMenuRequest): void {
  closeMenus(false);
  menuTrigger.value = document.activeElement instanceof Element ? document.activeElement : null;
  rowMenu.value = request;
  void nextTick(() => {
    surface.value
      ?.querySelector<HTMLElement>(".row-menu")
      ?.querySelector<HTMLButtonElement>("button")
      ?.focus();
  });
}

function toggleRecordMenu(): void {
  activeMenu.value = null;
  recordMenuOpen.value = !recordMenuOpen.value;
}

function duplicateRecord(): void {
  recordMenuOpen.value = false;
  editor?.duplicateSelectedRow();
  showToast("Record duplicated");
}

function deleteRecord(): void {
  recordMenuOpen.value = false;
  editor?.deleteSelectedRow();
  showToast("Record deleted");
}

function renameView(): void {
  if (!activeView.value) return;
  closeMenus();
  Object.assign(promptState, {
    open: true,
    mode: "view",
    title: "Rename view",
    label: "View name",
    description: "",
    value: activeView.value.name,
    confirmLabel: "Rename",
    danger: false,
    requiresValue: true,
    fieldId: "",
    optionId: "",
  });
}

function deleteView(): void {
  if (!state.canDeleteView) return;
  editor?.deleteActiveView();
  closeMenus();
}

function duplicateView(): void {
  closeMenus();
  editor?.duplicateActiveView();
}

function renameField(fieldId: string): void {
  const field = state.fields.find((item) => item.id === fieldId);
  if (!field) return;
  closeMenus();
  Object.assign(promptState, {
    open: true,
    mode: "field",
    title: "Rename field",
    label: "Field name",
    description: fieldTypeLabel(field.type),
    value: field.name,
    confirmLabel: "Rename",
    danger: false,
    requiresValue: true,
    fieldId: field.id,
    optionId: "",
  });
}

function confirmPrompt(value: string): void {
  if (promptState.mode === "view") editor?.renameView(value);
  else if (promptState.mode === "field") editor?.renameField(promptState.fieldId, value);
  else if (promptState.mode === "option") {
    editor?.removeSelectOption(promptState.fieldId, promptState.optionId);
  }
  promptState.open = false;
}

function showToast(message: string): void {
  toast.value = message;
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.value = null;
    toastTimer = null;
  }, 1800);
}

async function shareView(): Promise<void> {
  try {
    await navigator.clipboard.writeText(window.location.href);
    showToast("View link copied");
  } catch {
    showToast("Copy the address bar to share this view");
  }
}

function setQuickQuery(event: Event): void {
  editor?.setQuickQuery((event.target as HTMLInputElement).value);
}

function clearQuickQuery(): void {
  editor?.clearQuickQuery();
  quickQueryInput.value?.focus();
}

function focusQuickQuery(): void {
  quickQueryInput.value?.focus();
  quickQueryInput.value?.select();
}

function onQuickSearchKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  event.preventDefault();
  event.stopPropagation();
  editor?.clearQuickQuery();
}

function saveQuery(): void {
  const wasSavable = state.canSaveQuery;
  const saved = editor?.saveSearchQuery() ?? false;
  showToast(
    saved
      ? "Query saved to view"
      : wasSavable
        ? "Query could not be saved"
        : "Query is already saved",
  );
}

function applyViewDraft(force = false): void {
  if (editor?.applyDraft(force)) showToast("View updated");
}

function resetViewDraft(): void {
  editor?.resetDraftToSaved();
}

function discardViewDraft(): void {
  editor?.discardDraft();
}

function reloadSavedDraft(): void {
  editor?.reloadSavedDraft();
}

function setDraftConfig(key: keyof ViewConfigPatch, value: unknown): void {
  editor?.setDraft({ [key]: value } as ViewConfigPatch);
}

function clearFilters(): void {
  editor?.setFilters({ op: "and", rules: [] });
}

function clearSorts(): void {
  editor?.setSorts([]);
}

function clearViewState(): void {
  editor?.clearQuickQuery();
  editor?.setDraft({
    filters: { op: "and", rules: [] },
    sorts: [],
    groupByFieldIds: [],
    groupByFieldId: null,
    conditionalColors: [],
    columnColors: {},
    rowHeight: null,
  });
}

function setRowHeight(value: number): void {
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
    person: Users,
    link: Link2,
    formula: Sigma,
  };
  return icons[type];
}

function ruleValueFor(
  field: Field,
  operator: FilterOperator,
  raw: string,
): unknown | undefined {
  if (operator === "isEmpty" || operator === "isNotEmpty") return undefined;
  if (field.type === "number") return raw === "" ? Number.NaN : Number(raw);
  if (field.type === "checkbox") return raw === "true";
  if (field.type === "singleSelect") return raw;
  if (field.type === "multiSelect") return raw ? [raw] : [];
  return raw;
}

function hasRuleValue(field: Field, operator: FilterOperator, raw: string): boolean {
  if (operator === "isEmpty" || operator === "isNotEmpty") return true;
  if (field.type === "checkbox") return raw === "true" || raw === "false";
  return raw.trim().length > 0;
}

function toggleGroupField(fieldId: string): void {
  const current = state.groupByFieldIds;
  const next = current.includes(fieldId)
    ? current.filter((id) => id !== fieldId)
    : current.length >= 3
      ? current
      : [...current, fieldId];
  editor?.setGridGroupByFields(next);
}

function clearGrouping(): void {
  editor?.setGridGroupByFields([]);
}

function clearSummaryGrouping(): void {
  if (state.viewType === "kanban") setDraftConfig("groupByFieldId", null);
  else editor?.setGridGroupByFields([]);
}

function showAllFields(): void {
  const fieldIds = state.fields.map((field) => field.id);
  if (state.viewType === "form") {
    const formFieldIds = state.fields
      .filter((field) => field.type !== "formula")
      .map((field) => field.id);
    editor?.setDraft({
      formFieldIds,
      requiredFieldIds: state.requiredFieldIds.filter((id) => formFieldIds.includes(id)),
    });
  } else {
    editor?.setDraft({ visibleFieldIds: fieldIds });
  }
}

function setKanbanGroupField(event: Event): void {
  const fieldId = (event.target as HTMLSelectElement).value || null;
  setDraftConfig("groupByFieldId", fieldId);
}

function addColumnColor(): void {
  if (!columnColorFieldId.value) return;
  editor?.setColumnColor(columnColorFieldId.value, columnColorHex.value);
}

function removeColumnColor(fieldId: string): void {
  editor?.removeColumnColor(fieldId);
}

function addColorRule() {
  const field = colorField.value;
  if (!field || !colorFieldId.value) return;
  if (!hasRuleValue(field, colorOperator.value, colorValue.value)) return;
  const value = ruleValueFor(field, colorOperator.value, colorValue.value);
  if (typeof value === "number" && Number.isNaN(value)) return;
  const rule: ConditionalColorRule = {
    id: createUuid(),
    fieldId: colorFieldId.value,
    operator: colorOperator.value,
    ...(value === undefined ? {} : { value }),
    color: colorHex.value,
    target: colorTarget.value,
  };
  editor?.addConditionalColor(rule);
  colorValue.value = "";
}

function changeColorField(event: Event) {
  colorFieldId.value = (event.target as HTMLSelectElement).value;
  colorValue.value = "";
  colorOperator.value = operatorsFor(colorField.value)[0] ?? "eq";
}

function removeColorRule(ruleId: string) {
  editor?.removeConditionalColor(ruleId);
}

function openFieldConfig(fieldId: string) {
  closeMenus();
  fieldConfigError.value = "";
  fieldConfigId.value = fieldId;
}

function saveField(field: Field) {
  editor?.saveField(field);
}

function updateSelectOption(
  field: Field,
  optionId: string,
  patch: { label?: string; color?: string },
) {
  if (field.type !== "singleSelect" && field.type !== "multiSelect") return;
  saveField({
    ...field,
    config: {
      options: field.config.options.map((option) =>
        option.id === optionId ? { ...option, ...patch } : option,
      ),
    },
  });
}

function addSelectOption(field: Field) {
  if (field.type !== "singleSelect" && field.type !== "multiSelect") return;
  const palette = ["#9CA3AF", "#F59E0B", "#10B981", "#729D92", "#C27C93", "#80581C"];
  const index = field.config.options.length;
  saveField({
    ...field,
    config: {
      options: [
        ...field.config.options,
        {
          id: createUuid(),
          label: `Option ${index + 1}`,
          color: palette[index % palette.length],
        },
      ],
    },
  });
}

function deleteSelectOption(field: Field, optionId: string): void {
  if (field.type !== "singleSelect" && field.type !== "multiSelect") return;
  const option = field.config.options.find((item) => item.id === optionId);
  if (!option) return;
  Object.assign(promptState, {
    open: true,
    mode: "option",
    title: "Delete option",
    label: "",
    description: `Delete “${option.label}”? Matching cell values will be cleared.`,
    value: "",
    confirmLabel: "Delete option",
    danger: true,
    requiresValue: false,
    fieldId: field.id,
    optionId,
  });
}

function setPrecision(field: Field, event: Event) {
  if (field.type !== "number") return;
  const precision = Number((event.target as HTMLSelectElement).value) as 0 | 1 | 2 | 3 | 4 | 5 | 6;
  saveField({ ...field, config: { precision } });
}

function setPersonMultiple(field: Field, event: Event): void {
  if (field.type !== "person") return;
  saveField({ ...field, config: { multiple: (event.target as HTMLInputElement).checked } });
}

function saveFormulaExpression(field: Field, event: Event): void {
  if (field.type !== "formula") return;
  const expression = (event.target as HTMLTextAreaElement).value.trim();
  if (expression.length > 0) {
    const error = validateFormula(
      expression,
      state.fields,
      field.id,
      state.tableName,
      editor?.formulaTables(),
    );
    if (error) {
      fieldConfigError.value = error;
      return;
    }
  }
  fieldConfigError.value = "";
  saveField({ ...field, config: { expression } });
}

function freezeField(fieldId: string): void {
  if (
    state.frozenFieldId !== fieldId &&
    state.visibleFieldIds[state.visibleFieldIds.length - 1] === fieldId
  ) {
    return;
  }
  editor?.setFrozenField(fieldId);
  closeMenus();
}

function changeFilterField(event: Event): void {
  filterFieldId.value = (event.target as HTMLSelectElement).value;
  filterValue.value = "";
  filterOperator.value = operatorsFor(filterField.value)[0] ?? "contains";
}

function changeFilterOperator(event: Event): void {
  filterOperator.value = (event.target as HTMLSelectElement).value as FilterOperator;
  filterValue.value = "";
}

function changeColorOperator(event: Event): void {
  colorOperator.value = (event.target as HTMLSelectElement).value as FilterOperator;
  colorValue.value = "";
}

function addFilter() {
  const field = filterField.value;
  if (!field) return;
  if (!hasRuleValue(field, filterOperator.value, filterValue.value)) return;
  const value = ruleValueFor(field, filterOperator.value, filterValue.value);
  const rule: FilterRule = {
    fieldId: field.id,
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
  if (field.type === "person") {
    const people = Array.isArray(value) ? (value as PersonValue[]) : [value as PersonValue];
    return people.map((person) => person.name).filter(Boolean).join(", ") || "—";
  }
  if (field.type === "link") {
    const link = value as LinkValue;
    return link.text || link.url || "—";
  }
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

function toggleField(fieldId: string): void {
  if (state.viewType === "form") {
    const field = state.fields.find((item) => item.id === fieldId);
    if (field?.type !== "formula") editor?.toggleFormField(fieldId);
    return;
  }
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
  const expression = newFieldExpression.value.trim();
  if (type === "formula" && expression.length > 0) {
    const error = validateFormula(
      expression,
      state.fields,
      undefined,
      state.tableName,
      editor?.formulaTables(),
    );
    if (error) {
      newFieldError.value = error;
      return;
    }
  }
  editor?.addFieldOfType(type, name, expression);
  newFieldName.value = "";
  newFieldExpression.value = "";
  newFieldError.value = "";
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
    person: "People",
    link: "Link",
    formula: "Formula",
  };
  return labels[type];
}

function openCellMenu(request: CellMenuRequest): void {
  closeMenus();
  menuTrigger.value = document.activeElement instanceof Element ? document.activeElement : null;
  cellMenu.value = request;
  selectQuery.value = "";
  cellError.value = "";
  if (request.kind === "select" || request.kind === "form-select") {
    multiSelection.value = Array.isArray(request.value) ? [...request.value] : [];
    const selected = request.multi
      ? multiSelection.value[0]
      : typeof request.value === "string"
        ? request.value
        : null;
    selectActiveIndex.value = Math.max(
      0,
      selectOptions.value.findIndex((option) => option.id === selected),
    );
    if (!window.matchMedia("(pointer: coarse)").matches) {
      void nextTick(() => selectSearchInput.value?.focus({ preventScroll: true }));
    }
  } else if (request.kind === "attachment" || request.kind === "form-attachment") {
    attachmentUrl.value = "";
   } else if (request.kind === "person" || request.kind === "form-person") {
     personSelection.value = [...request.value];
     personQuery.value = "";
     refreshPeopleDirectory();
     directoryNotice.value = "";
     void loadEnterprisePeople("");
   } else if (request.kind === "link" || request.kind === "form-link") {
    linkText.value = request.value?.text ?? "";
    linkUrl.value = request.value?.url ?? "";
  } else {
    dateValue.value = request.value ?? "";
  }
}

 function refreshPeopleDirectory(): void {
   const live = props.session.directory();
   const database = editor?.peopleDirectory() ?? [];
   const stored = loadPeopleDirectory();
   peopleDirectory.value = mergePeople(
     live,
     database,
     stored,
     enterprisePeople.value,
     personSelection.value,
   );
   rememberPeople([...live, ...database]);
 }

 async function loadEnterprisePeople(query: string): Promise<void> {
   const request = ++directoryRequest;
   try {
     const result = await searchEnterpriseDirectory(query);
     if (request !== directoryRequest) return;
     enterprisePeople.value = result.users.map((user) => ({
       id: user.id,
       name: user.name,
     }));
     refreshPeopleDirectory();
   } catch {
     if (request !== directoryRequest) return;
     enterprisePeople.value = [];
     refreshPeopleDirectory();
   }
 }

 watch(personQuery, (value) => {
   const kind = cellMenu.value?.kind;
   if (kind !== "person" && kind !== "form-person") return;
   if (directoryTimer !== null) window.clearTimeout(directoryTimer);
   directoryTimer = window.setTimeout(() => {
     directoryTimer = null;
     void loadEnterprisePeople(value);
   }, 180);
 });

 async function syncPeopleDirectory(): Promise<void> {
   if (directorySyncing.value) return;
   directorySyncing.value = true;
   directoryNotice.value = "";
   try {
     const result = await syncEnterpriseDirectory();
     await loadEnterprisePeople(personQuery.value);
     directoryNotice.value = `Synced ${result.userCount} people`;
   } catch (error) {
     directoryNotice.value =
       error instanceof Error && error.message.length > 0
         ? error.message.slice(0, 160)
         : "Directory sync failed";
   } finally {
     directorySyncing.value = false;
   }
 }

function openFieldMenu(request: FieldMenuRequest): void {
  closeMenus();
  menuTrigger.value = document.activeElement instanceof Element ? document.activeElement : null;
  fieldMenu.value = request;
}

function sortField(fieldId: string, direction: "asc" | "desc"): void {
  editor?.sortField(fieldId, direction);
  closeMenus();
  showToast(`Sorted ${direction === "asc" ? "ascending" : "descending"}`);
}

function hideField(fieldId: string): void {
  if (!state.visibleFieldIds.includes(fieldId)) return;
  editor?.hideField(fieldId);
  closeMenus();
  showToast("Field hidden");
}

function duplicateField(fieldId: string): void {
  editor?.duplicateField(fieldId);
  closeMenus();
  showToast("Field duplicated");
}

function openFieldGroupEditor(group?: FieldGroup): void {
  fieldGroupEditor.value = {
    id: group?.id ?? null,
    name: group?.name ?? "Field group",
    fieldIds: group ? [...group.fieldIds] : [],
    error: "",
  };
}

function toggleFieldGroupField(fieldId: string): void {
  const draft = fieldGroupEditor.value;
  if (!draft) return;
  draft.fieldIds = draft.fieldIds.includes(fieldId)
    ? draft.fieldIds.filter((id) => id !== fieldId)
    : [...draft.fieldIds, fieldId];
  draft.error = "";
}

function saveFieldGroup(): void {
  const draft = fieldGroupEditor.value;
  if (!draft) return;
  const name = draft.name.trim();
  if (name.length === 0 || name.length > 40) {
    draft.error = "Name must be 1-40 characters.";
    return;
  }
  if (draft.fieldIds.length === 0) {
    draft.error = "Choose at least one field.";
    return;
  }
  const claimed = new Set(
    state.fieldGroups
      .filter((group) => group.id !== draft.id)
      .flatMap((group) => group.fieldIds),
  );
  if (draft.fieldIds.some((fieldId) => claimed.has(fieldId))) {
    draft.error = "A field can belong to only one group.";
    return;
  }
  const next = draft.id
    ? state.fieldGroups.map((group) =>
        group.id === draft.id
          ? { ...group, name, fieldIds: [...draft.fieldIds] }
          : group,
      )
    : [
        ...state.fieldGroups,
        { id: createUuid(), name, fieldIds: [...draft.fieldIds] },
      ];
  editor?.setFieldGroups(next);
  fieldGroupEditor.value = null;
  closeMenus();
}

function removeFieldGroup(groupId: string): void {
  editor?.setFieldGroups(state.fieldGroups.filter((group) => group.id !== groupId));
}

function toggleFieldGroupCollapsed(group: FieldGroup): void {
  editor?.toggleFieldGroupCollapse(group.id);
}

function startFieldGroupDrag(groupId: string, event: DragEvent): void {
  fieldGroupDragId.value = groupId;
  event.dataTransfer?.setData("text/plain", groupId);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
}

function dropFieldGroup(targetId: string): void {
  const sourceId = fieldGroupDragId.value;
  fieldGroupDragId.value = null;
  if (!sourceId || sourceId === targetId) return;
  const from = state.fieldGroups.findIndex((group) => group.id === sourceId);
  const to = state.fieldGroups.findIndex((group) => group.id === targetId);
  if (from < 0 || to < 0) return;
  const next = [...state.fieldGroups];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  editor?.reorderFieldGroups(next);
}

function moveFieldGroup(groupId: string, offset: -1 | 1): void {
  const from = state.fieldGroups.findIndex((group) => group.id === groupId);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= state.fieldGroups.length) return;
  const next = [...state.fieldGroups];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  editor?.reorderFieldGroups(next);
}

function deleteFieldGroupFromEditor(): void {
  const groupId = fieldGroupEditor.value?.id;
  if (!groupId) return;
  removeFieldGroup(groupId);
  fieldGroupEditor.value = null;
}

function fieldGroupSummary(group: FieldGroup): string {
  return group.fieldIds
    .map((fieldId) => state.fields.find((field) => field.id === fieldId)?.name)
    .filter((name): name is string => Boolean(name))
    .join(" · ");
}

function openInsertFieldEditor(fieldId: string, side: "left" | "right"): void {
  const fields = state.visibleFieldIds;
  const index = fields.indexOf(fieldId);
  const afterId = side === "left"
    ? (index <= 0 ? null : fields[index - 1])
    : fieldId;
  insertFieldEditor.value = {
    afterId,
    side,
    name: "",
    type: "text",
    expression: "",
    error: "",
  };
  closeMenus();
}

function saveInsertField(): void {
  const draft = insertFieldEditor.value;
  if (!draft) return;
  const expression = draft.expression.trim();
  if (draft.type === "formula" && expression.length > 0) {
    const error = validateFormula(
      expression,
      state.fields,
      undefined,
      state.tableName,
      editor?.formulaTables(),
    );
    if (error) {
      draft.error = error;
      return;
    }
  }
  const name = draft.name.trim() || fieldTypeLabel(draft.type);
  editor?.addFieldOfType(draft.type, name, expression, draft.afterId);
  insertFieldEditor.value = null;
}

function deleteFieldFromMenu(fieldId: string): void {
  if (!state.canDeleteField) return;
  editor?.deleteField(fieldId);
  closeMenus();
}

function createSelectOption() {
  if (!editor || !cellField.value || !canCreateSelectOption.value) return;
  const field = cellField.value;
  if (field.type !== "singleSelect" && field.type !== "multiSelect") return;
  const palette = ["#9CA3AF", "#F59E0B", "#10B981", "#729D92", "#C27C93", "#80581C"];
  const option = {
    id: createUuid(),
    label: createSelectLabel.value,
    color: palette[field.config.options.length % palette.length],
  };
  editor.saveField({
    ...field,
    config: { options: [...field.config.options, option] },
  });
  selectQuery.value = "";
  const request = cellMenu.value;
  if (!request || (request.kind !== "select" && request.kind !== "form-select")) return;
  if (request.multi) {
    multiSelection.value = [...multiSelection.value, option.id];
    if (!window.matchMedia("(pointer: coarse)").matches) {
      void nextTick(() => selectSearchInput.value?.focus({ preventScroll: true }));
    }
    return;
  }
  if (request.kind === "form-select") editor.approveFormSelect(request.fieldId, option.id);
  else editor.approveSelect(request.rowId, request.fieldId, option.id);
  closeMenus();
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

function switchDatabase(event: Event): void {
  const key = (event.target as HTMLSelectElement).value;
  closeMenus();
  editor?.openDatabase(key);
}

function createTable(): void {
  if (!editor) return;
  editor.createDatabaseTable();
  showToast("Table added");
}

function calendarMove(delta: number) {
  editor?.shiftMonth(delta);
}

function goToday() {
  editor?.goToday();
}

function recordTextValue(field: Field): string {
  const value = state.selectedRowCells[field.id] ?? null;
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "";
  return "";
}

function clearRecordError(fieldId: string): void {
  if (!(fieldId in recordErrors.value)) return;
  const next = { ...recordErrors.value };
  delete next[fieldId];
  recordErrors.value = next;
}

function commitRecordText(field: Field, event: Event): void {
  const rowId = state.selectedRowId;
  if (!rowId) return;
  const input = event.target as HTMLInputElement;
  const raw = input.value;
  if (field.type === "number") {
    if (raw.trim().length === 0) {
      clearRecordError(field.id);
      editor?.setCellValue(rowId, field.id, null);
      return;
    }
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      recordErrors.value = {
        ...recordErrors.value,
        [field.id]: `${field.name} must be a number`,
      };
      input.value = recordTextValue(field);
      return;
    }
    clearRecordError(field.id);
    editor?.setCellValue(rowId, field.id, value);
    return;
  }
  clearRecordError(field.id);
  editor?.setCellValue(rowId, field.id, raw.length > 0 ? raw : null);
}

function toggleRecordCheckbox(field: Field, event: Event): void {
  const rowId = state.selectedRowId;
  if (!rowId) return;
  editor?.setCellValue(rowId, field.id, (event.target as HTMLInputElement).checked);
}

function openRecordFieldMenu(field: Field, event: MouseEvent): void {
  const rowId = state.selectedRowId;
  if (!rowId) return;
  const value = state.selectedRowCells[field.id] ?? null;
  if (field.type === "singleSelect" || field.type === "multiSelect") {
    openCellMenu({
      kind: "select",
      rowId,
      fieldId: field.id,
      multi: field.type === "multiSelect",
      value:
        field.type === "multiSelect"
          ? Array.isArray(value)
            ? (value as string[])
            : []
          : typeof value === "string"
            ? value
            : null,
      x: event.clientX,
      y: event.clientY,
    });
    return;
  }
  if (field.type === "date") {
    openCellMenu({
      kind: "date",
      rowId,
      fieldId: field.id,
      value: typeof value === "string" ? value : null,
      x: event.clientX,
      y: event.clientY,
    });
    return;
  }
  if (field.type === "attachment") {
    openCellMenu({
      kind: "attachment",
      rowId,
      fieldId: field.id,
      value: Array.isArray(value) ? (value as Attachment[]) : [],
      x: event.clientX,
      y: event.clientY,
    });
    return;
  }
  if (field.type === "person") {
    openCellMenu({
      kind: "person",
      rowId,
      fieldId: field.id,
      value: Array.isArray(value)
        ? (value as PersonValue[])
        : value && typeof value === "object"
          ? [value as PersonValue]
          : [],
      x: event.clientX,
      y: event.clientY,
    });
    return;
  }
  if (field.type === "link") {
    openCellMenu({
      kind: "link",
      rowId,
      fieldId: field.id,
      value: value && typeof value === "object" ? (value as LinkValue) : null,
      x: event.clientX,
      y: event.clientY,
    });
  }
}

function attachmentFiles(value: CellValue | undefined): Attachment[] {
  return Array.isArray(value) ? (value as Attachment[]) : [];
}

function addAttachmentUrl(rowId: string, fieldId: string): void {
  const url = attachmentUrl.value.trim();
  if (!url) return;
  if (!editor?.addAttachment(rowId, fieldId, url)) {
    showToast("Enter a valid http(s) URL");
    return;
  }
  attachmentUrl.value = "";
  closeMenus(false);
  showToast("File attached");
}

function removeAttachmentFromMenu(attachmentId: string): void {
  const request = cellMenu.value;
  if (!request) return;
  if (request.kind === "attachment") {
    request.value = request.value.filter((file) => file.id !== attachmentId);
    editor?.removeAttachment(request.rowId, request.fieldId, attachmentId);
  } else if (request.kind === "form-attachment") {
    request.value = request.value.filter((file) => file.id !== attachmentId);
    editor?.removeFormAttachment(request.fieldId, attachmentId);
  }
}

function addAttachmentFromMenu(): void {
  const request = cellMenu.value;
  if (!request) return;
  const url = attachmentUrl.value.trim();
  if (!url) return;
  if (request.kind === "attachment") {
    addAttachmentUrl(request.rowId, request.fieldId);
    return;
  }
  if (request.kind !== "form-attachment") return;
  const attachment = editor?.addFormAttachment(request.fieldId, url);
  if (!attachment) {
    showToast("Enter a valid http(s) URL");
    return;
  }
  request.value = [...request.value, attachment];
  attachmentUrl.value = "";
  closeMenus(false);
  showToast("File attached");
}

function addPerson(person: DirectoryPerson): void {
  const field = cellField.value;
  if (!field || field.type !== "person") return;
  if (
    personSelection.value.some(
      (selected) =>
        selected.id === person.id ||
        selected.name.toLowerCase() === person.name.toLowerCase(),
    )
  ) {
    personQuery.value = "";
    return;
  }
  const value: PersonValue = { id: person.id, name: person.name };
  personSelection.value = field.config.multiple
    ? [...personSelection.value, value].slice(0, 50)
    : [value];
  personQuery.value = "";
  if (!peopleDirectory.value.some((candidate) => candidate.id === person.id)) {
    peopleDirectory.value = mergePeople(peopleDirectory.value, [person]);
  }
}

function addPersonFromQuery(): void {
  const request = cellMenu.value;
  const field = cellField.value;
  if (request?.kind !== "person" || field?.type !== "person") return;
  const name = personQuery.value.trim();
  if (!name) return;
  const existing = peopleDirectory.value.find(
    (person) => person.name.toLowerCase() === name.toLowerCase(),
  );
  const person = existing ?? rememberPerson(name);
  if (person) addPerson(person);
}

function removePerson(personId: string): void {
  personSelection.value = personSelection.value.filter((person) => person.id !== personId);
}

function clearPeople(): void {
  personSelection.value = [];
  applyPeople();
}

function applyPeople(): void {
  const request = cellMenu.value;
  const field = cellField.value;
  if ((request?.kind !== "person" && request?.kind !== "form-person") || field?.type !== "person") {
    return;
  }
  const value = field.config.multiple
    ? personSelection.value
    : (personSelection.value[0] ?? null);
  rememberPeople(personSelection.value);
  if (request.kind === "person") {
    editor?.setCellValue(request.rowId, request.fieldId, value);
  } else {
    editor?.setFormValue(request.fieldId, value);
  }
  closeMenus();
}

function clearLink(): void {
  const request = cellMenu.value;
  if (request?.kind !== "link" && request?.kind !== "form-link") return;
  if (request.kind === "link") editor?.setCellValue(request.rowId, request.fieldId, null);
  else editor?.setFormValue(request.fieldId, null);
  linkText.value = "";
  linkUrl.value = "";
  cellError.value = "";
  closeMenus();
}

function applyLink(): void {
  const request = cellMenu.value;
  if (request?.kind !== "link" && request?.kind !== "form-link") return;
  const text = linkText.value.trim();
  const url = linkUrl.value.trim();
  if (!url) {
    cellError.value = "Link URL is required";
    return;
  }
  if (!/^https?:\/\/\S+$/i.test(url)) {
    cellError.value = "Enter a valid http(s) URL";
    return;
  }
  const value = { text: text || url, url };
  if (request.kind === "link") editor?.setCellValue(request.rowId, request.fieldId, value);
  else editor?.setFormValue(request.fieldId, value);
  cellError.value = "";
  closeMenus();
}

function openRecord(rowId: string | null = state.selectedRowId): void {
  if (rowId) editor?.openRecordPeek(rowId);
}

function closeRecord(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.closest(".record-panel")) active.blur();
  editor?.closeRecordPeek();
}

function runRowMenu(action: "above" | "below" | "expand" | "duplicate" | "delete"): void {
  const request = rowMenu.value;
  if (!request) return;
  rowMenu.value = null;
  if (action === "above" || action === "below") {
    editor?.insertRowRelative(request.rowId, action);
  } else if (action === "expand") {
    editor?.openRecordPeek(request.rowId);
  } else if (action === "duplicate") {
    editor?.duplicateRow(request.rowId);
  } else {
    editor?.deleteRowById(request.rowId);
  }
}

function clearContextSelection(): void {
  editor?.clearSelectedCells();
}

function duplicateContextRows(): void {
  editor?.duplicateSelectedRows();
}

function deleteContextRows(): void {
  editor?.deleteSelectedRows();
}

function closeContextSelection(): void {
  editor?.clearSelection();
}

function formatChip(rule: FilterRule): string {
  const field = state.fields.find((item) => item.id === rule.fieldId);
  const raw = rule.value;
  let value = raw === undefined || raw === null ? "" : Array.isArray(raw) ? raw.join(", ") : String(raw);
  if (field && (field.type === "singleSelect" || field.type === "multiSelect")) {
    const ids = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? [raw] : [];
    value = ids
      .map((id) => field.config.options.find((option) => option.id === id)?.label ?? id)
      .join(", ");
  }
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
const fieldTypes: Field["type"][] = ["text", "number", "checkbox", "singleSelect", "multiSelect", "date", "url", "attachment", "person", "link", "formula"];
</script>

<template>
  <div ref="surface" class="database-surface">
    <div ref="host" class="pixi-host" />

    <div class="view-rail">
      <div class="view-tabs" role="tablist" aria-label="Database views">
        <button
          v-for="view in state.views"
          :key="view.id"
          type="button"
          role="tab"
          class="view-tab"
          :class="{ active: view.id === state.activeViewId }"
          :aria-selected="view.id === state.activeViewId"
          @click="selectView(view.id)"
          @dblclick="renameView"
        >
          <component :is="viewIcons[view.type]" :size="14" :stroke-width="1.8" aria-hidden="true" />
          {{ view.name }}
          <span
            v-if="state.draftViewIds.includes(view.id)"
            class="draft-badge"
            title="Unsaved view changes"
            aria-label="Unsaved view changes"
          />
        </button>
        <button
          class="view-tab add"
          type="button"
          aria-label="New view"
          title="New view"
          aria-haspopup="menu"
          :aria-expanded="activeMenu === 'view'"
          @click.stop="openMenu('view', $event)"
        >
          <Plus :size="15" :stroke-width="1.8" />
        </button>
        <button
          class="view-tab add"
          type="button"
          aria-label="View settings"
          title="View settings"
          aria-haspopup="menu"
          :aria-expanded="activeMenu === 'viewSettings'"
          @click.stop="openMenu('viewSettings', $event)"
        >
          <Settings2 :size="15" :stroke-width="1.8" />
        </button>
        <button
          class="view-tab add"
          type="button"
          aria-label="View summary"
          title="View summary"
          aria-haspopup="menu"
          :aria-expanded="activeMenu === 'summary'"
          @click.stop="openMenu('summary', $event)"
        >
          <Info :size="15" :stroke-width="1.8" />
        </button>
      </div>
    </div>

    <div v-toolbar class="view-commandbar" role="toolbar" aria-label="View tools">
      <div class="toolbar-actions command-primary">
        <label class="table-switch" title="Data table">
          <DatabaseIcon :size="14" :stroke-width="1.8" aria-hidden="true" />
          <select
            :value="state.activeDatabaseKey"
            aria-label="Data table"
            @change="switchDatabase"
          >
            <option v-for="table in state.tables" :key="table.key" :value="table.key">
              {{ table.name }}
            </option>
          </select>
        </label>
        <button
          type="button"
          class="table-add"
          aria-label="New table"
          title="New table"
          @click="createTable"
        >
          <Plus :size="14" :stroke-width="1.8" aria-hidden="true" />
        </button>
        <label v-if="state.viewType !== 'form'" class="quick-search">
          <Search :size="14" :stroke-width="1.8" aria-hidden="true" />
          <input
            ref="quickQueryInput"
            :value="state.quickQuery"
            type="search"
            placeholder="Search records"
            aria-label="Search records"
            autocomplete="off"
            @input="setQuickQuery"
            @keydown="onQuickSearchKeydown"
          />
          <span v-if="state.quickQuery" class="search-count" aria-live="polite">
            {{ state.projectedRowCount }}/{{ state.rowCount }}
          </span>
          <kbd v-else aria-hidden="true">⌘F</kbd>
        </label>
        <button
          v-if="state.viewType === 'search'"
          type="button"
          class="save-query"
          aria-label="Save query"
          title="Save query"
          :disabled="!state.canSaveQuery"
          @click="saveQuery"
        >
          <Check :size="13" :stroke-width="2" aria-hidden="true" />
          Save query
        </button>
        <button
          v-if="state.viewType !== 'form'"
          type="button"
          aria-label="Filter records"
          title="Filter"
          aria-haspopup="menu"
          :aria-expanded="activeMenu === 'filter'"
          @click.stop="openMenu('filter', $event)"
        >
          <ListFilter :size="15" :stroke-width="1.8" />
          Filter<span v-if="filterRuleCount" class="badge">{{ filterRuleCount }}</span>
        </button>
        <button
          v-if="state.viewType !== 'form'"
          type="button"
          aria-label="Sort records"
          title="Sort"
          aria-haspopup="menu"
          :aria-expanded="activeMenu === 'sort'"
          @click.stop="openMenu('sort', $event)"
        >
          <ArrowUpDown :size="15" :stroke-width="1.8" />
          Sort<span v-if="state.sorts.length" class="badge">{{ state.sorts.length }}</span>
        </button>
        <button
          v-if="state.viewType === 'grid' || state.viewType === 'kanban'"
          type="button"
          :class="{ active: state.viewType === 'grid' ? state.groupByFieldIds.length > 0 : Boolean(state.kanbanGroupByFieldId) }"
          aria-label="Group records"
          title="Group"
          aria-haspopup="menu"
          :aria-expanded="activeMenu === 'group'"
          @click.stop="openMenu('group', $event)"
        >
          <Group :size="15" :stroke-width="1.8" />
          Group<span v-if="state.viewType === 'grid' ? state.groupByFieldIds.length : state.kanbanGroupByFieldId ? 1 : 0" class="badge">{{ state.viewType === "grid" ? state.groupByFieldIds.length : state.kanbanGroupByFieldId ? 1 : 0 }}</span>
        </button>
        <button
          type="button"
          aria-label="Show and hide fields"
          title="Fields"
          aria-haspopup="menu"
          :aria-expanded="activeMenu === 'fields'"
          @click.stop="openMenu('fields', $event)"
        >
          <Columns3 :size="15" :stroke-width="1.8" />
          Fields<span v-if="hiddenFieldCount" class="badge">{{ hiddenFieldCount }}</span>
        </button>
      </div>
      <div class="toolbar-actions command-secondary">
        <button
          type="button"
          aria-label="Display settings"
          title="Display"
          aria-haspopup="menu"
          :aria-expanded="activeMenu === 'display'"
          @click.stop="openMenu('display', $event)"
        >
          <SlidersHorizontal :size="15" :stroke-width="1.8" />
          Display<span v-if="displayBadgeCount" class="badge">{{ displayBadgeCount }}</span>
        </button>
        <button
          v-if="state.selectedRowId && state.viewType !== 'form'"
          type="button"
          class="record-button"
          aria-label="Open record details"
          title="Record details"
          :aria-expanded="state.recordOpen"
          @click="state.recordOpen ? closeRecord() : openRecord()"
        >
          <PanelRight :size="15" :stroke-width="1.8" />
          Record
        </button>
        <button
          v-if="state.viewType !== 'form'"
          type="button"
          class="primary"
          aria-label="New record"
          title="New record"
          @click="addRow"
        >
          <Plus :size="15" :stroke-width="1.9" />
          New record
        </button>
      </div>
    </div>

    <AnimatePresence>
      <motion.div
        v-if="activeMenu === 'group'"
        key="group-menu"
        data-menu="group"
        class="popover group-popover"
        role="dialog"
        aria-label="Group records"
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="closeMenu(true)"
      >
        <p class="popover-title">Group</p>
        <template v-if="state.viewType === 'grid'">
          <p class="panel-note">Up to three single-select fields.</p>
          <button type="button" class="menu-line" @click="clearGrouping">
            <Rows3 :size="14" :stroke-width="1.8" aria-hidden="true" />
            No grouping
            <Check v-if="state.groupByFieldIds.length === 0" :size="13" :stroke-width="2.2" class="menu-check" />
          </button>
          <button
            v-for="field in groupableFields"
            :key="field.id"
            type="button"
            class="menu-line"
            @click="toggleGroupField(field.id)"
          >
            <CircleDot :size="14" :stroke-width="1.8" aria-hidden="true" />
            {{ field.name }}
            <Check v-if="state.groupByFieldIds.includes(field.id)" :size="13" :stroke-width="2.2" class="menu-check" />
          </button>
          <p v-if="groupableFields.length === 0" class="empty-note">Add a single-select field to group records.</p>
          <p v-else class="empty-note">Groups follow the order fields are selected.</p>
        </template>
        <template v-else-if="state.viewType === 'kanban'">
          <label class="config-row">
            <span>Group by</span>
            <select :value="state.kanbanGroupByFieldId ?? ''" @change="setKanbanGroupField">
              <option value="">No grouping</option>
              <option v-for="field in groupableFields" :key="field.id" :value="field.id">{{ field.name }}</option>
            </select>
          </label>
        </template>
        <div v-if="state.draftConflictCount" class="draft-conflict" role="alert">
          <span>Saved view changed: {{ state.draftConflictLabels.join(", ") }}</span>
          <button type="button" @click="reloadSavedDraft">Reload saved</button>
          <button type="button" @click="applyViewDraft(true)">Apply anyway</button>
        </div>
        <footer class="view-config-footer">
          <button type="button" :disabled="!state.draftDirtyCount" @click="resetViewDraft">Reset</button>
          <button type="button" :disabled="!state.draftDirtyCount && !state.draftConflictCount" @click="discardViewDraft">Discard</button>
          <button type="button" class="primary" :disabled="!state.draftDirtyCount || state.draftConflictCount > 0" @click="applyViewDraft()">Apply to view</button>
        </footer>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="activeMenu === 'display'"
        key="display-menu"
        data-menu="display"
        class="popover display-popover"
        role="dialog"
        aria-label="Display settings"
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="closeMenu(true)"
      >
        <p class="popover-title">Display · {{ state.viewType ? viewTypeLabel[state.viewType] : "" }}</p>
        <template v-if="state.viewType === 'grid'">
          <section class="display-section">
            <p class="section-label">Row height</p>
            <div class="rowheight-options">
              <button
                v-for="option in rowHeightOptions"
                :key="option.value"
                type="button"
                class="menu-line"
                :class="{ selected: state.rowHeight === option.value }"
                @click="setRowHeight(option.value)"
              >
                <Check v-if="state.rowHeight === option.value" :size="13" :stroke-width="2.2" aria-hidden="true" />
                <span v-else class="menu-icon-space" aria-hidden="true" />
                {{ option.label }}
              </button>
            </div>
          </section>
          <hr />
          <section class="display-section">
            <p class="section-label">Conditional colors</p>
            <div class="color-form">
              <select v-model="colorFieldId" aria-label="Color condition field" @change="changeColorField">
                <option v-for="field in state.fields" :key="field.id" :value="field.id">{{ field.name }}</option>
              </select>
              <select v-model="colorOperator" aria-label="Color condition operator" @change="changeColorOperator">
                <option v-for="operator in colorOperators" :key="operator" :value="operator">{{ operator }}</option>
              </select>
              <select v-if="colorField?.type === 'singleSelect' || colorField?.type === 'multiSelect'" v-model="colorValue" aria-label="Color condition value">
                <option value="">Choose…</option>
                <option v-for="option in colorOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
              </select>
              <select v-else-if="colorField?.type === 'checkbox'" v-model="colorValue" aria-label="Color condition value">
                <option value="true">Checked</option>
                <option value="false">Unchecked</option>
              </select>
              <input v-else-if="colorField?.type === 'date'" v-model="colorValue" type="date" aria-label="Color condition value" />
              <input v-else v-model="colorValue" :type="colorField?.type === 'number' ? 'number' : 'text'" placeholder="Value" aria-label="Color condition value" />
              <select v-model="colorTarget" aria-label="Color target">
                <option value="row">Whole row</option>
                <option value="cell">Condition cell</option>
              </select>
              <div class="color-pick-row">
                <input v-model="colorHex" type="color" aria-label="Condition color" />
                <button type="button" class="primary" @click="addColorRule"><Plus :size="13" :stroke-width="1.8" aria-hidden="true" /> Add</button>
              </div>
            </div>
            <ul v-if="state.conditionalColors.length" class="color-rule-list">
              <li v-for="rule in state.conditionalColors" :key="rule.id">
                <span class="rule-color" :style="{ background: rule.color }" />
                <span>{{ formatChip(rule) }} · {{ rule.target }}</span>
                <button type="button" class="icon" aria-label="Remove color rule" @click="removeColorRule(rule.id)">
                  <X :size="13" :stroke-width="1.8" />
                </button>
              </li>
            </ul>
            <p v-else class="empty-note">No color rules yet.</p>
            <button v-if="state.conditionalColors.length" type="button" class="clear-line" @click="editor?.clearConditionalColors()">
              <X :size="12" :stroke-width="1.8" aria-hidden="true" /> Clear all
            </button>
          </section>
          <hr />
          <section class="display-section">
            <p class="section-label">Column fill</p>
            <div class="color-form">
              <select v-model="columnColorFieldId" aria-label="Column fill field">
                <option v-for="field in state.fields" :key="field.id" :value="field.id">{{ field.name }}</option>
              </select>
              <div class="color-pick-row">
                <input v-model="columnColorHex" type="color" aria-label="Column fill color" />
                <button type="button" class="primary" @click="addColumnColor"><Plus :size="13" :stroke-width="1.8" aria-hidden="true" /> Fill column</button>
              </div>
            </div>
            <ul v-if="Object.keys(state.columnColors).length" class="color-rule-list">
              <li v-for="(color, fieldId) in state.columnColors" :key="`column-${fieldId}`">
                <span class="rule-color" :style="{ background: color }" />
                <span>{{ fieldName(String(fieldId)) }} · whole column</span>
                <button type="button" class="icon" aria-label="Remove column fill" @click="removeColumnColor(String(fieldId))">
                  <X :size="13" :stroke-width="1.8" />
                </button>
              </li>
            </ul>
            <p v-else class="empty-note">No column fills yet.</p>
            <button v-if="Object.keys(state.columnColors).length" type="button" class="clear-line" @click="editor?.clearColumnColors()">
              <X :size="12" :stroke-width="1.8" aria-hidden="true" /> Clear column fills
            </button>
          </section>
          <hr />
          <section class="display-section">
            <p class="section-label">Field groups</p>
            <ul v-if="state.fieldGroups.length" class="field-group-list">
              <li
                v-for="(group, index) in state.fieldGroups"
                :key="group.id"
                :data-group-id="group.id"
                :class="{ dragging: fieldGroupDragId === group.id }"
                draggable="true"
                @dragstart="startFieldGroupDrag(group.id, $event)"
                @dragover.prevent
                @drop.prevent="dropFieldGroup(group.id)"
                @dragend="fieldGroupDragId = null"
              >
                <span class="field-group-drag" aria-hidden="true">
                  <GripVertical :size="13" :stroke-width="1.8" />
                </span>
                <button
                  type="button"
                  class="icon"
                  :aria-label="group.collapsed ? 'Expand field group' : 'Collapse field group'"
                  :title="group.collapsed ? 'Expand field group' : 'Collapse field group'"
                  :aria-expanded="!group.collapsed"
                  @click="toggleFieldGroupCollapsed(group)"
                >
                  <ChevronRight v-if="group.collapsed" :size="13" :stroke-width="1.8" />
                  <ChevronDown v-else :size="13" :stroke-width="1.8" />
                </button>
                <span class="field-group-copy">
                  <strong>{{ group.name }}</strong>
                  <small>{{ fieldGroupSummary(group) }}</small>
                </span>
                <button type="button" class="icon" aria-label="Move field group up" title="Move field group up" :disabled="index === 0" @click="moveFieldGroup(group.id, -1)">
                  <ArrowUp :size="13" :stroke-width="1.8" />
                </button>
                <button type="button" class="icon" aria-label="Move field group down" title="Move field group down" :disabled="index === state.fieldGroups.length - 1" @click="moveFieldGroup(group.id, 1)">
                  <ArrowDown :size="13" :stroke-width="1.8" />
                </button>
                <button type="button" class="icon" aria-label="Edit field group" title="Edit field group" @click="openFieldGroupEditor(group)">
                  <Pencil :size="13" :stroke-width="1.8" />
                </button>
                <button type="button" class="icon danger" aria-label="Remove field group" title="Remove field group" @click="removeFieldGroup(group.id)">
                  <X :size="13" :stroke-width="1.8" />
                </button>
              </li>
            </ul>
            <p v-else class="empty-note">No field groups yet.</p>
            <button type="button" class="clear-line" @click="openFieldGroupEditor()">
              <Plus :size="12" :stroke-width="1.8" aria-hidden="true" /> New field group
            </button>
          </section>
        </template>
        <template v-else-if="state.viewType === 'gallery'">
          <label class="config-row">
            <span>Cover field</span>
            <select :value="state.coverFieldId ?? ''" @change="setDraftConfig('coverFieldId', ($event.target as HTMLSelectElement).value || null)">
              <option value="">No cover</option>
              <option v-for="field in state.fields.filter((item) => item.type === 'attachment')" :key="field.id" :value="field.id">{{ field.name }}</option>
            </select>
          </label>
        </template>
        <template v-else-if="state.viewType === 'gantt'">
          <label class="config-row">
            <span>Start date</span>
            <select :value="state.startFieldId ?? ''" @change="setDraftConfig('startFieldId', ($event.target as HTMLSelectElement).value || null)">
              <option value="">None</option>
              <option v-for="field in state.fields.filter((item) => item.type === 'date')" :key="field.id" :value="field.id">{{ field.name }}</option>
            </select>
          </label>
          <label class="config-row">
            <span>End date</span>
            <select :value="state.endFieldId ?? ''" @change="setDraftConfig('endFieldId', ($event.target as HTMLSelectElement).value || null)">
              <option value="">None</option>
              <option v-for="field in state.fields.filter((item) => item.type === 'date')" :key="field.id" :value="field.id">{{ field.name }}</option>
            </select>
          </label>
          <label class="config-row">
            <span>Progress</span>
            <select :value="state.progressFieldId ?? ''" @change="setDraftConfig('progressFieldId', ($event.target as HTMLSelectElement).value || null)">
              <option value="">None</option>
              <option v-for="field in state.fields.filter((item) => item.type === 'number')" :key="field.id" :value="field.id">{{ field.name }}</option>
            </select>
          </label>
        </template>
        <template v-else-if="state.viewType === 'kanban'">
          <label class="config-row">
            <span>Group by</span>
            <select :value="state.kanbanGroupByFieldId ?? ''" @change="setKanbanGroupField">
              <option value="">No grouping</option>
              <option v-for="field in groupableFields" :key="field.id" :value="field.id">{{ field.name }}</option>
            </select>
          </label>
        </template>
        <template v-else-if="state.viewType === 'calendar'">
          <label class="config-row">
            <span>Date field</span>
            <select :value="state.calendarDateFieldId ?? ''" @change="setDraftConfig('dateFieldId', ($event.target as HTMLSelectElement).value || null)">
              <option value="">None</option>
              <option v-for="field in state.fields.filter((item) => item.type === 'date')" :key="field.id" :value="field.id">{{ field.name }}</option>
            </select>
          </label>
        </template>
        <p v-else-if="state.viewType === 'form'" class="empty-note">Form fields and required flags live in Fields.</p>
        <p v-else class="empty-note">Search results are ordered by relevance unless sorts are set.</p>
        <div v-if="state.draftConflictCount" class="draft-conflict" role="alert">
          <span>Saved view changed: {{ state.draftConflictLabels.join(", ") }}</span>
          <button type="button" @click="reloadSavedDraft">Reload saved</button>
          <button type="button" @click="applyViewDraft(true)">Apply anyway</button>
        </div>
        <footer class="view-config-footer">
          <button type="button" :disabled="!state.draftDirtyCount" @click="resetViewDraft">Reset</button>
          <button type="button" :disabled="!state.draftDirtyCount && !state.draftConflictCount" @click="discardViewDraft">Discard</button>
          <button type="button" class="primary" :disabled="!state.draftDirtyCount || state.draftConflictCount > 0" @click="applyViewDraft()">Apply to view</button>
        </footer>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="activeMenu === 'summary'"
        key="summary-menu"
        data-menu="summary"
        class="popover summary-popover"
        v-menu
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="closeMenu(true)"
      >
        <p class="popover-title">View summary</p>
        <p class="panel-note">Active conditions for {{ activeView?.name ?? "this view" }}.</p>
        <div v-if="hasSummaryConditions" class="summary-chips">
          <button v-if="state.quickQuery" type="button" class="state-chip" title="Clear search" @click="clearQuickQuery">
            <Search :size="12" :stroke-width="1.8" aria-hidden="true" />
            “{{ state.quickQuery }}” · {{ state.projectedRowCount }} results
            <X :size="11" :stroke-width="2" aria-hidden="true" />
          </button>
          <button
            v-for="(rule, index) in state.filters.rules"
            :key="`filter-${index}`"
            type="button"
            class="state-chip"
            title="Remove filter"
            @click="removeRule(index)"
          >
            <ListFilter :size="12" :stroke-width="1.8" aria-hidden="true" />
            {{ "fieldId" in rule ? formatChip(rule) : "Filter group" }}
            <X :size="11" :stroke-width="2" aria-hidden="true" />
          </button>
          <button
            v-for="sort in state.sorts"
            :key="`sort-${sort.fieldId}`"
            type="button"
            class="state-chip"
            title="Remove sort"
            @click="removeSort(sort.fieldId)"
          >
            <ArrowUpDown :size="12" :stroke-width="1.8" aria-hidden="true" />
            {{ fieldName(sort.fieldId) }} · {{ sort.direction }}
            <X :size="11" :stroke-width="2" aria-hidden="true" />
          </button>
          <button v-if="state.groupByFieldIds.length" type="button" class="state-chip" title="Clear grouping" @click="clearSummaryGrouping">
            <Group :size="12" :stroke-width="1.8" aria-hidden="true" />
            Grouped by {{ groupFields.map((field) => field.name).join(" › ") }}
            <X :size="11" :stroke-width="2" aria-hidden="true" />
          </button>
          <button v-else-if="state.kanbanGroupByFieldId" type="button" class="state-chip" title="Clear grouping" @click="clearSummaryGrouping">
            <Group :size="12" :stroke-width="1.8" aria-hidden="true" />
            Grouped by {{ fieldName(state.kanbanGroupByFieldId) }}
            <X :size="11" :stroke-width="2" aria-hidden="true" />
          </button>
          <button
            v-for="(color, fieldId) in state.columnColors"
            :key="`column-${fieldId}`"
            type="button"
            class="state-chip"
            title="Remove column fill"
            @click="removeColumnColor(String(fieldId))"
          >
            <span class="state-dot" :style="{ background: color }" />
            {{ fieldName(String(fieldId)) }} column
            <X :size="11" :stroke-width="2" aria-hidden="true" />
          </button>
          <button
            v-for="rule in state.conditionalColors"
            :key="`color-${rule.id}`"
            type="button"
            class="state-chip"
            title="Remove color rule"
            @click="removeColorRule(rule.id)"
          >
            <span class="state-dot" :style="{ background: rule.color }" />
            {{ formatChip(rule) }}
            <X :size="11" :stroke-width="2" aria-hidden="true" />
          </button>
          <button v-if="state.viewType === 'grid' && state.rowHeight !== 36" type="button" class="state-chip" title="Reset row height" @click="setRowHeight(36)">
            <Rows3 :size="12" :stroke-width="1.8" aria-hidden="true" />
            {{ state.rowHeight }}px rows
            <X :size="11" :stroke-width="2" aria-hidden="true" />
          </button>
          <button v-if="hiddenFieldCount" type="button" class="state-chip" title="Show all fields" @click="showAllFields">
            <Columns3 :size="12" :stroke-width="1.8" aria-hidden="true" />
            {{ hiddenFieldCount }} hidden {{ hiddenFieldCount === 1 ? "field" : "fields" }}
            <X :size="11" :stroke-width="2" aria-hidden="true" />
          </button>
        </div>
        <p v-else class="empty-note">No active conditions.</p>
        <button v-if="hasSummaryConditions" type="button" class="clear-line" @click="clearViewState">
          <X :size="12" :stroke-width="1.8" aria-hidden="true" />
          Clear all conditions
        </button>
        <div v-if="state.draftConflictCount" class="draft-conflict" role="alert">
          <span>Saved view changed: {{ state.draftConflictLabels.join(", ") }}</span>
          <button type="button" @click="reloadSavedDraft">Reload saved</button>
          <button type="button" @click="applyViewDraft(true)">Apply anyway</button>
        </div>
        <footer class="view-config-footer">
          <button type="button" :disabled="!state.draftDirtyCount" @click="resetViewDraft">Reset</button>
          <button type="button" :disabled="!state.draftDirtyCount && !state.draftConflictCount" @click="discardViewDraft">Discard</button>
          <button type="button" class="primary" :disabled="!state.draftDirtyCount || state.draftConflictCount > 0" @click="applyViewDraft()">Apply to view</button>
        </footer>
      </motion.div>
    </AnimatePresence>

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
      <motion.div
        v-if="activeMenu === 'view'"
        key="view-menu"
        data-menu="view"
        class="popover view-popover"
        v-menu
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="closeMenu(true)"
      >
        <p class="popover-title">New view</p>
        <button v-for="type in viewTypes" :key="type" type="button" class="menu-line" @click="addView(type)">
          <component :is="viewIcons[type]" :size="14" :stroke-width="1.8" aria-hidden="true" />
          {{ viewTypeLabel[type] }}
        </button>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="activeMenu === 'viewSettings' && activeView"
        key="view-settings"
        data-menu="viewSettings"
        class="popover view-popover view-settings-popover"
        v-menu
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="closeMenu(true)"
      >
        <p class="popover-title">View settings</p>
        <div class="view-setting-summary">
          <component :is="viewIcons[activeView.type]" :size="18" :stroke-width="1.7" aria-hidden="true" />
          <div>
            <strong>{{ activeView.name }}</strong>
            <small>{{ viewTypeLabel[activeView.type] }} · {{ state.rowHeight }}px rows</small>
          </div>
        </div>
        <hr />
        <button type="button" class="menu-line" @click="renameView">
          <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
          Rename view
        </button>
        <button type="button" class="menu-line" @click="duplicateView">
          <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
          Duplicate view
        </button>
        <button type="button" class="menu-line" @click="shareView">
          <Link2 :size="14" :stroke-width="1.8" aria-hidden="true" />
          Copy view link
        </button>
        <button type="button" class="menu-line danger" :disabled="!state.canDeleteView" @click="deleteView">
          <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
          Delete view
        </button>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="activeMenu === 'fields'"
        key="fields-menu"
        data-menu="fields"
        class="popover fields-popover"
        role="dialog"
        aria-label="Visible fields"
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="closeMenu(true)"
      >
        <p class="popover-title">Visible fields</p>
        <div v-for="field in state.fields" :key="field.id" class="field-row">
          <label class="field-main">
            <input
              type="checkbox"
              :checked="state.viewType === 'form' ? state.formFieldIds.includes(field.id) : state.visibleFieldIds.includes(field.id)"
              @change="toggleField(field.id)"
            />
            <component :is="fieldIcon(field.type)" :size="13" :stroke-width="1.8" aria-hidden="true" />
            <span>{{ field.name }}</span>
          </label>
          <small>{{ fieldTypeLabel(field.type) }}</small>
          <label v-if="state.viewType === 'form' && state.formFieldIds.includes(field.id)" class="required-toggle" @click.stop>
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
          <select v-model="newFieldType" @change="newFieldError = ''">
            <option v-for="type in fieldTypes" :key="type" :value="type">{{ fieldTypeLabel(type) }}</option>
          </select>
          <input v-model="newFieldName" placeholder="Field name" />
          <textarea
            v-if="newFieldType === 'formula'"
            v-model="newFieldExpression"
            class="formula-input"
            rows="2"
            placeholder="SUMIF([Amount], CurrentValue > 50)"
            aria-label="Formula expression"
            spellcheck="false"
          />
          <p v-if="newFieldError" class="control-error" role="alert">{{ newFieldError }}</p>
          <button type="button" class="primary" @click="addField"><Plus :size="13" :stroke-width="1.8" aria-hidden="true" /> Add</button>
        </div>
        <div v-if="state.draftConflictCount" class="draft-conflict" role="alert">
          <span>Saved view changed: {{ state.draftConflictLabels.join(", ") }}</span>
          <button type="button" @click="reloadSavedDraft">Reload saved</button>
          <button type="button" @click="applyViewDraft(true)">Apply anyway</button>
        </div>
        <footer class="view-config-footer">
          <button type="button" :disabled="!state.draftDirtyCount" @click="resetViewDraft">Reset</button>
          <button type="button" :disabled="!state.draftDirtyCount && !state.draftConflictCount" @click="discardViewDraft">Discard</button>
          <button type="button" class="primary" :disabled="!state.draftDirtyCount || state.draftConflictCount > 0" @click="applyViewDraft()">Apply to view</button>
        </footer>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="activeMenu === 'filter'"
        key="filter-menu"
        data-menu="filter"
        class="popover filter-popover"
        role="dialog"
        aria-label="Filters"
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="closeMenu(true)"
      >
        <p class="popover-title">Filters · match {{ state.filters.op }}</p>
        <button
          v-if="state.filters.rules.length"
          type="button"
          :aria-label="`Join filters with ${state.filters.op.toUpperCase()}`"
          :title="`Join filters with ${state.filters.op.toUpperCase()}`"
          @click="toggleFilterJoin"
        >
          <span class="join-chip">Join with {{ state.filters.op.toUpperCase() }}</span>
        </button>
        <div class="form-row">
          <select v-model="filterFieldId" @change="changeFilterField">
            <option v-for="field in currentFieldOptions" :key="field.id" :value="field.id">{{ field.name }}</option>
          </select>
          <select v-model="filterOperator" @change="changeFilterOperator">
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
          <button type="button" @click="addFilter"><Plus :size="13" :stroke-width="1.8" aria-hidden="true" /> Add</button>
        </div>
        <button v-else-if="filterField" type="button" class="primary" @click="addFilter"><Plus :size="13" :stroke-width="1.8" aria-hidden="true" /> Add rule</button>
        <ul v-if="state.filters.rules.length" class="rule-list">
          <li v-for="(rule, index) in state.filters.rules" :key="index">
            <span>{{ "fieldId" in rule ? formatChip(rule) : "Group" }}</span>
            <button type="button" class="icon" aria-label="Remove filter" @click="removeRule(index)">
              <Trash2 :size="13" :stroke-width="1.8" />
            </button>
          </li>
        </ul>
        <p v-else class="empty-note">No filters yet.</p>
        <button v-if="state.filters.rules.length" type="button" class="clear-line" @click="clearFilters"><X :size="12" :stroke-width="1.8" aria-hidden="true" /> Clear all</button>
        <div v-if="state.draftConflictCount" class="draft-conflict" role="alert">
          <span>Saved view changed: {{ state.draftConflictLabels.join(", ") }}</span>
          <button type="button" @click="reloadSavedDraft">Reload saved</button>
          <button type="button" @click="applyViewDraft(true)">Apply anyway</button>
        </div>
        <footer class="view-config-footer">
          <button type="button" :disabled="!state.draftDirtyCount" @click="resetViewDraft">Reset</button>
          <button type="button" :disabled="!state.draftDirtyCount && !state.draftConflictCount" @click="discardViewDraft">Discard</button>
          <button type="button" class="primary" :disabled="!state.draftDirtyCount || state.draftConflictCount > 0" @click="applyViewDraft()">Apply to view</button>
        </footer>
      </motion.div>
    </AnimatePresence>

    <AnimatePresence>
      <motion.div
        v-if="activeMenu === 'sort'"
        key="sort-menu"
        data-menu="sort"
        class="popover sort-popover"
        role="dialog"
        aria-label="Sorts"
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="closeMenu(true)"
      >
        <p class="popover-title">Sorts</p>
        <div class="form-row">
          <select v-model="sortFieldId">
            <option v-for="field in currentFieldOptions" :key="field.id" :value="field.id">{{ field.name }}</option>
          </select>
          <select v-model="sortDirection">
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
          <button type="button" @click="addSort"><Plus :size="13" :stroke-width="1.8" aria-hidden="true" /> Add</button>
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
        <button v-if="state.sorts.length" type="button" class="clear-line" @click="clearSorts"><X :size="12" :stroke-width="1.8" aria-hidden="true" /> Clear all</button>
        <div v-if="state.draftConflictCount" class="draft-conflict" role="alert">
          <span>Saved view changed: {{ state.draftConflictLabels.join(", ") }}</span>
          <button type="button" @click="reloadSavedDraft">Reload saved</button>
          <button type="button" @click="applyViewDraft(true)">Apply anyway</button>
        </div>
        <footer class="view-config-footer">
          <button type="button" :disabled="!state.draftDirtyCount" @click="resetViewDraft">Reset</button>
          <button type="button" :disabled="!state.draftDirtyCount && !state.draftConflictCount" @click="discardViewDraft">Discard</button>
          <button type="button" class="primary" :disabled="!state.draftDirtyCount || state.draftConflictCount > 0" @click="applyViewDraft()">Apply to view</button>
        </footer>
      </motion.div>
    </AnimatePresence>

    <div v-if="fieldMenu" class="cell-backdrop" @click="closeMenusAndRefocus" />
    <AnimatePresence>
      <motion.div
        v-if="fieldMenu && fieldMenuField"
        key="field-menu"
        class="popover field-popover"
        role="menu"
        :style="{ left: `${Math.min(fieldMenu.x, viewportWidth - 260)}px`, top: `${Math.min(fieldMenu.y, viewportHeight - 280)}px` }"
        v-bind="popoverMotion"
        v-menu
        @keydown.esc.stop.prevent="closeMenusAndRefocus"
      >
        <p class="popover-title">
          {{ fieldMenuField.name }}
          <small>{{ fieldTypeLabel(fieldMenuField.type) }}</small>
        </p>
        <button type="button" class="menu-line" @click="openFieldConfig(fieldMenuField.id)">
          <Settings2 :size="14" :stroke-width="1.8" aria-hidden="true" />
          Edit field
        </button>
        <button type="button" class="menu-line" @click="renameField(fieldMenuField.id)">
          <Pencil :size="14" :stroke-width="1.8" aria-hidden="true" />
          Rename field
        </button>
        <button type="button" class="menu-line" @click="openInsertFieldEditor(fieldMenuField.id, 'left')">
          <Columns3 :size="14" :stroke-width="1.8" aria-hidden="true" />
          Insert column left
        </button>
        <button type="button" class="menu-line" @click="openInsertFieldEditor(fieldMenuField.id, 'right')">
          <Columns3 :size="14" :stroke-width="1.8" aria-hidden="true" />
          Insert column right
        </button>
        <button type="button" class="menu-line" @click="duplicateField(fieldMenuField.id)">
          <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
          Duplicate field
        </button>
        <button type="button" class="menu-line" @click="startFieldFilter(fieldMenuField.id)">
          <ListFilter :size="14" :stroke-width="1.8" aria-hidden="true" />
          Filter
        </button>
        <button type="button" class="menu-line" @click="sortField(fieldMenuField.id, 'asc')">
          <ArrowUp :size="14" :stroke-width="1.8" aria-hidden="true" />
          Sort ascending
        </button>
        <button type="button" class="menu-line" @click="sortField(fieldMenuField.id, 'desc')">
          <ArrowDown :size="14" :stroke-width="1.8" aria-hidden="true" />
          Sort descending
        </button>
        <button
          type="button"
          class="menu-line"
          :disabled="state.frozenFieldId !== fieldMenuField.id && state.visibleFieldIds[state.visibleFieldIds.length - 1] === fieldMenuField.id"
          :title="state.frozenFieldId !== fieldMenuField.id && state.visibleFieldIds[state.visibleFieldIds.length - 1] === fieldMenuField.id ? 'Keep the last column scrollable' : undefined"
          @click="freezeField(fieldMenuField.id)"
        >
          <Columns3 :size="14" :stroke-width="1.8" aria-hidden="true" />
          {{ state.frozenFieldId === fieldMenuField.id ? "Unfreeze columns" : "Freeze up to this column" }}
        </button>
         <button type="button" class="menu-line" @click="hideField(fieldMenuField.id)">
          <EyeOff :size="14" :stroke-width="1.8" aria-hidden="true" />
          Hide field
        </button>
        <hr />
        <button type="button" class="menu-line danger" :disabled="!state.canDeleteField" @click="deleteFieldFromMenu(fieldMenuField.id)">
          <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
          Delete field
        </button>
      </motion.div>
    </AnimatePresence>

    <div v-if="fieldGroupEditor" class="cell-backdrop" @click="fieldGroupEditor = null" />
    <AnimatePresence>
      <motion.div
        v-if="fieldGroupEditor"
        key="field-group"
        class="popover field-group-popover"
        role="dialog"
        aria-label="Field group"
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="fieldGroupEditor = null"
      >
        <p class="popover-title">{{ fieldGroupEditor.id ? "Edit field group" : "New field group" }}</p>
        <label class="config-row">
          <span>Name</span>
          <input
            v-model="fieldGroupEditor.name"
            type="text"
            maxlength="40"
            aria-label="Field group name"
            @input="fieldGroupEditor.error = ''"
          />
        </label>
        <div class="field-group-options">
          <p class="section-label">Columns</p>
          <label v-for="field in fieldGroupFields" :key="field.id" class="field-group-option">
            <input
              type="checkbox"
              :checked="fieldGroupEditor.fieldIds.includes(field.id)"
              @change="toggleFieldGroupField(field.id)"
            />
            <component :is="fieldIcon(field.type)" :size="13" :stroke-width="1.8" aria-hidden="true" />
            <span>{{ field.name }}</span>
          </label>
          <p v-if="fieldGroupFields.length === 0" class="empty-note">No visible fields.</p>
        </div>
        <p v-if="fieldGroupEditor.error" class="control-error" role="alert">{{ fieldGroupEditor.error }}</p>
        <footer class="field-group-actions">
          <button v-if="fieldGroupEditor.id" type="button" class="danger" @click="deleteFieldGroupFromEditor">
            <Trash2 :size="13" :stroke-width="1.8" /> Delete
          </button>
          <button type="button" @click="fieldGroupEditor = null">Cancel</button>
          <button type="button" class="primary" @click="saveFieldGroup">Save</button>
        </footer>
      </motion.div>
    </AnimatePresence>

    <div v-if="insertFieldEditor" class="cell-backdrop" @click="insertFieldEditor = null" />
    <AnimatePresence>
      <motion.div
        v-if="insertFieldEditor"
        key="insert-field"
        class="popover field-group-popover"
        role="dialog"
        aria-label="Insert column"
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="insertFieldEditor = null"
      >
        <p class="popover-title">Insert column {{ insertFieldEditor.side }}</p>
        <label class="config-row">
          <span>Type</span>
          <select v-model="insertFieldEditor.type" @change="insertFieldEditor.error = ''">
            <option v-for="type in fieldTypes" :key="type" :value="type">{{ fieldTypeLabel(type) }}</option>
          </select>
        </label>
        <label class="config-row">
          <span>Name</span>
          <input
            v-model="insertFieldEditor.name"
            type="text"
            maxlength="80"
            aria-label="Column name"
            @input="insertFieldEditor.error = ''"
          />
        </label>
        <textarea
          v-if="insertFieldEditor.type === 'formula'"
          v-model="insertFieldEditor.expression"
          class="formula-input"
          rows="2"
          placeholder="SUMIF([Amount], CurrentValue > 50)"
          aria-label="Column formula"
          spellcheck="false"
        />
        <p v-if="insertFieldEditor.error" class="control-error" role="alert">{{ insertFieldEditor.error }}</p>
        <footer class="field-group-actions">
          <button type="button" @click="insertFieldEditor = null">Cancel</button>
          <button type="button" class="primary" @click="saveInsertField">Insert</button>
        </footer>
      </motion.div>
    </AnimatePresence>

    <div v-if="fieldConfigField" class="cell-backdrop" @click="fieldConfigId = null" />
    <AnimatePresence>
      <motion.div
        v-if="fieldConfigField"
        key="field-config"
        class="popover field-config-popover"
        role="dialog"
        aria-label="Field configuration"
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="fieldConfigId = null"
      >
        <header class="field-config-head">
          <div>
            <p class="popover-title">Field configuration</p>
            <h3>{{ fieldConfigField.name }}</h3>
          </div>
          <button type="button" class="icon" aria-label="Close field configuration" title="Close" @click="fieldConfigId = null">
            <X :size="15" :stroke-width="1.8" />
          </button>
        </header>
        <div v-if="fieldConfigField.type === 'number'" class="field-config-section">
          <label class="config-row">
            <span>Decimal precision</span>
            <select :value="fieldConfigField.config.precision" @change="setPrecision(fieldConfigField, $event)">
              <option v-for="precision in 7" :key="precision - 1" :value="precision - 1">{{ precision - 1 }}</option>
            </select>
          </label>
        </div>
        <div v-else-if="fieldConfigField.type === 'singleSelect' || fieldConfigField.type === 'multiSelect'" class="field-config-section">
          <p class="config-note">Options define the values available in this field.</p>
          <div v-for="option in fieldConfigOptions" :key="option.id" class="option-config-row">
            <input
              type="color"
              :value="option.color"
              aria-label="Option color"
              @change="updateSelectOption(fieldConfigField, option.id, { color: ($event.target as HTMLInputElement).value })"
            />
            <input
              type="text"
              :value="option.label"
              aria-label="Option label"
              @change="updateSelectOption(fieldConfigField, option.id, { label: ($event.target as HTMLInputElement).value })"
            />
            <button type="button" class="icon danger" aria-label="Delete option" title="Delete option" @click="deleteSelectOption(fieldConfigField, option.id)">
              <Trash2 :size="13" :stroke-width="1.8" />
            </button>
          </div>
          <button type="button" class="config-add" @click="addSelectOption(fieldConfigField)">
            <Plus :size="13" :stroke-width="1.8" aria-hidden="true" />
            Add option
          </button>
        </div>
        <div v-else-if="fieldConfigField.type === 'person'" class="field-config-section">
          <label class="config-row">
            <span>Allow multiple people</span>
            <input
              type="checkbox"
              :checked="fieldConfigField.config.multiple"
              @change="setPersonMultiple(fieldConfigField, $event)"
            />
          </label>
        </div>
        <div v-else-if="fieldConfigField.type === 'formula'" class="field-config-section">
          <p class="config-note">
            Use <code>[Field]</code> for this row, <code>[Start]:[End]</code> for a field range,
            and <code>[数据表].[Field]</code> for a whole column. <code>SUMIF</code> /
            <code>COUNTIF</code> read each range item through <code>CurrentValue</code>.
          </p>
          <p v-if="state.tables.length > 1" class="config-note">
            Other tables:
            <code v-for="table in state.tables.filter((item) => item.key !== state.activeDatabaseKey)" :key="table.key">[{{ table.name }}]</code>
          </p>
          <textarea
            class="formula-input"
            rows="4"
            spellcheck="false"
            :value="fieldConfigField.config.expression"
            aria-label="Formula expression"
            @change="saveFormulaExpression(fieldConfigField, $event)"
          />
          <p v-if="fieldConfigError" class="control-error" role="alert">{{ fieldConfigError }}</p>
        </div>
        <div v-else class="field-config-section">
          <p class="config-note">This field has no additional configuration.</p>
        </div>
      </motion.div>
    </AnimatePresence>

    <div v-if="cellMenu" class="cell-backdrop" @click="closeMenusAndRefocus" />
    <AnimatePresence>
    <motion.div
      v-if="cellMenu && cellField"
      key="cell-menu"
      class="popover cell-popover"
      role="dialog"
      aria-label="Cell value"
      :style="{ left: `${Math.max(8, Math.min(cellMenu.x, viewportWidth - 260))}px`, top: `${Math.max(8, Math.min(cellMenu.y, viewportHeight - 380))}px` }"
      v-bind="popoverMotion"
      @keydown.esc.stop.prevent="closeMenusAndRefocus"
    >
      <p class="popover-title">
        {{ cellField.name }}
        <small v-if="(cellMenu.kind === 'select' || cellMenu.kind === 'form-select') && cellMenu.multi">multi-select</small>
      </p>
      <template v-if="(cellMenu.kind === 'select' || cellMenu.kind === 'form-select') && (cellField.type === 'singleSelect' || cellField.type === 'multiSelect')">
        <input
          ref="selectSearchInput"
          v-model="selectQuery"
          type="search"
          class="select-search"
          placeholder="Search or create option"
          aria-label="Search options"
          autocomplete="off"
          @keydown="onSelectKeydown"
        />
        <button
          v-for="(option, index) in selectOptions"
          :key="option.id"
          type="button"
          class="option-row"
          :class="{
            selected: cellMenu.multi ? multiSelection.includes(option.id) : cellMenu.value === option.id,
            active: index === selectActiveIndex,
          }"
          @mouseenter="selectActiveIndex = index"
          @click="chooseSelect(option.id)"
        >
          <span class="option-dot" :style="{ background: option.color }" />
          {{ option.label }}
          <span
            v-if="cellMenu.multi ? multiSelection.includes(option.id) : cellMenu.value === option.id"
            class="check"
          >
            <Check :size="13" :stroke-width="2.2" />
          </span>
        </button>
        <button
          v-if="canCreateSelectOption"
          type="button"
          class="option-row create-option"
          @click="createSelectOption"
        >
          <Plus :size="13" :stroke-width="2" aria-hidden="true" />
          Create “{{ createSelectLabel }}”
        </button>
        <div class="popover-actions">
          <button type="button" @click="clearSelect"><X :size="13" :stroke-width="1.8" aria-hidden="true" /> Clear</button>
          <button v-if="cellMenu.multi" type="button" class="primary" @click="applyMulti"><Check :size="13" :stroke-width="2.2" aria-hidden="true" /> Apply</button>
        </div>
      </template>
      <template v-else-if="cellMenu.kind === 'date' || cellMenu.kind === 'form-date'">
        <input v-model="dateValue" type="date" class="date-input" />
        <div class="popover-actions">
          <button type="button" @click="clearDate"><X :size="13" :stroke-width="1.8" aria-hidden="true" /> Clear</button>
          <button type="button" class="primary" @click="applyDate"><Check :size="13" :stroke-width="2.2" aria-hidden="true" /> Apply</button>
        </div>
      </template>
      <template v-else-if="cellMenu.kind === 'attachment' || cellMenu.kind === 'form-attachment'">
        <p class="panel-note">Files stay as http(s) links.</p>
        <ul v-if="attachmentFiles(cellMenu.value).length" class="attachment-list">
          <li v-for="file in attachmentFiles(cellMenu.value)" :key="file.id">
            <Paperclip :size="12" :stroke-width="1.8" aria-hidden="true" />
            <span>{{ file.name }}</span>
            <button
              type="button"
              class="icon"
              aria-label="Remove attachment"
              @click="removeAttachmentFromMenu(file.id)"
            >
              <X :size="13" :stroke-width="1.8" />
            </button>
          </li>
        </ul>
        <p v-else class="empty-note">No files attached.</p>
       <div class="attachment-add">
          <input v-model="attachmentUrl" type="url" placeholder="https://…" aria-label="Attachment URL" @keydown.enter.prevent="addAttachmentFromMenu" />
          <button type="button" class="primary" @click="addAttachmentFromMenu">
            <Plus :size="13" :stroke-width="1.8" aria-hidden="true" /> Add
          </button>
        </div>
      </template>
      <template v-else-if="(cellMenu.kind === 'person' || cellMenu.kind === 'form-person') && cellField.type === 'person'">
        <ul v-if="personSelection.length" class="person-list">
          <li v-for="person in personSelection" :key="person.id">
            <span class="person-avatar">{{ person.name.slice(0, 1).toUpperCase() }}</span>
            <span>{{ person.name }}</span>
            <button type="button" class="icon" aria-label="Remove person" @click="removePerson(person.id)">
              <X :size="13" :stroke-width="1.8" />
            </button>
          </li>
        </ul>
        <p v-else class="empty-note">No people assigned.</p>
        <div class="attachment-add">
          <input
            v-model="personQuery"
            type="text"
            placeholder="Search directory or add a name"
            aria-label="Person name"
            @keydown.enter.prevent="addPersonFromQuery"
          />
          <button type="button" class="primary" :disabled="!personQuery.trim()" @click="addPersonFromQuery">
            <Plus :size="13" :stroke-width="1.8" aria-hidden="true" /> Add
          </button>
        </div>
        <div v-if="personOptions.length" class="person-suggestions">
          <button
            v-for="person in personOptions"
            :key="person.id"
            type="button"
            class="option-row person-option"
            @click="addPerson(person)"
          >
            <span
              class="person-avatar"
              :style="person.color ? { background: person.color, color: '#fff' } : undefined"
            >{{ person.name.slice(0, 1).toUpperCase() }}</span>
            <span>{{ person.name }}</span>
          </button>
        </div>
        <div class="directory-sync-row">
          <button
            type="button"
            :disabled="directorySyncing"
            @click="syncPeopleDirectory"
          >
            <RefreshCw :size="12" :stroke-width="1.8" aria-hidden="true" />
            {{ directorySyncing ? "Syncing…" : "Refresh directory" }}
          </button>
          <span v-if="directoryNotice" class="directory-notice">{{ directoryNotice }}</span>
        </div>
        <div class="popover-actions">
          <button type="button" @click="clearPeople"><X :size="13" :stroke-width="1.8" aria-hidden="true" /> Clear</button>
          <button type="button" class="primary" @click="applyPeople"><Check :size="13" :stroke-width="2.2" aria-hidden="true" /> Apply</button>
        </div>
      </template>
      <template v-else-if="(cellMenu.kind === 'link' || cellMenu.kind === 'form-link') && cellField.type === 'link'">
        <label class="config-row">
          <span>Label</span>
          <input v-model="linkText" type="text" placeholder="Open specification" aria-label="Link label" />
        </label>
        <label class="config-row">
          <span>URL</span>
          <input v-model="linkUrl" type="url" placeholder="https://…" aria-label="Link URL" @keydown.enter.prevent="applyLink" />
        </label>
        <p v-if="cellError" class="control-error" role="alert">{{ cellError }}</p>
        <div class="popover-actions">
          <button type="button" @click="clearLink"><X :size="13" :stroke-width="1.8" aria-hidden="true" /> Clear</button>
          <button type="button" class="primary" @click="applyLink"><Check :size="13" :stroke-width="2.2" aria-hidden="true" /> Apply</button>
        </div>
      </template>
    </motion.div>
    </AnimatePresence>

    <div v-if="state.notice" class="notice" role="alert">{{ state.notice }}</div>
    <div v-if="toast" class="toast" role="status">{{ toast }}</div>

    <AnimatePresence>
      <motion.aside
        v-if="state.recordOpen && state.selectedRowId"
        key="record-panel"
        class="record-panel"
        aria-label="Record details"
        tabindex="-1"
        :initial="{ opacity: 0, x: 14 }"
        :animate="{ opacity: 1, x: 0 }"
        :exit="{ opacity: 0, x: 10 }"
        :transition="springSnappy"
        @keydown.esc.stop.prevent="closeRecord"
      >
        <header class="record-head">
          <div>
            <p class="record-kicker">RECORD DETAILS</p>
            <h3>{{ recordTitle }}</h3>
          </div>
          <div class="record-head-actions">
            <div class="record-menu-wrap">
              <button
                type="button"
                class="icon"
                aria-label="Record actions"
                title="Record actions"
                aria-haspopup="menu"
                :aria-expanded="recordMenuOpen"
                @click="toggleRecordMenu"
              >
                <MoreHorizontal :size="15" :stroke-width="1.8" />
              </button>
              <AnimatePresence>
                <motion.div
                  v-if="recordMenuOpen"
                  class="record-menu"
                  role="menu"
                  v-menu
                  v-bind="popoverMotion"
                  @keydown.esc.stop.prevent="recordMenuOpen = false"
                >
                  <button type="button" @click="duplicateRecord">
                    <CopyPlus :size="14" :stroke-width="1.8" aria-hidden="true" />
                    Duplicate record
                  </button>
                  <button type="button" class="danger" @click="deleteRecord">
                    <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
                    Delete record
                  </button>
                </motion.div>
              </AnimatePresence>
            </div>
            <button type="button" class="icon" aria-label="Close record details" title="Close" @click="closeRecord">
              <X :size="15" :stroke-width="1.8" />
            </button>
          </div>
        </header>
        <ul class="record-fields">
          <li v-for="field in state.fields" :key="field.id">
            <span class="record-label">
              <component :is="fieldIcon(field.type)" :size="12" :stroke-width="1.8" aria-hidden="true" />
              {{ field.name }}
            </span>
            <template v-if="field.type === 'text' || field.type === 'url'">
              <input
                class="record-input"
                :type="field.type === 'url' ? 'url' : 'text'"
                :value="recordTextValue(field)"
                :aria-label="field.name"
                @change="commitRecordText(field, $event)"
                @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
              />
            </template>
            <template v-else-if="field.type === 'number'">
              <input
                class="record-input"
                type="number"
                step="any"
                :value="recordTextValue(field)"
                :aria-label="field.name"
                @change="commitRecordText(field, $event)"
                @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
              />
            </template>
            <label v-else-if="field.type === 'checkbox'" class="record-check-wrap">
              <input
                class="record-check"
                type="checkbox"
                :checked="state.selectedRowCells[field.id] === true"
                :aria-label="field.name"
                @change="toggleRecordCheckbox(field, $event)"
              />
              <span>{{ state.selectedRowCells[field.id] === true ? "Checked" : "Unchecked" }}</span>
            </label>
            <span v-else-if="field.type === 'formula'" class="record-formula">
              {{ displayValue(field, state.selectedRowCells[field.id]) }}
            </span>
            <button
              v-else
              type="button"
              class="record-value-button"
              :class="{ empty: !state.selectedRowCells[field.id] }"
              :aria-label="`Edit ${field.name}`"
              @click="openRecordFieldMenu(field, $event)"
            >
              <span>{{ displayValue(field, state.selectedRowCells[field.id]) }}</span>
              <span class="record-edit-hint">Edit</span>
            </button>
            <span v-if="recordErrors[field.id]" class="record-error" role="alert">
              {{ recordErrors[field.id] }}
            </span>
          </li>
        </ul>
      </motion.aside>
    </AnimatePresence>

    <div v-if="rowMenu" class="cell-backdrop" @click="closeMenusAndRefocus" />
    <AnimatePresence>
      <motion.div
        v-if="rowMenu"
        key="row-menu"
        class="popover row-menu"
        role="menu"
        :style="{ left: `${Math.min(rowMenu.x, viewportWidth - 230)}px`, top: `${Math.min(rowMenu.y, viewportHeight - 300)}px` }"
        v-menu
        v-bind="popoverMotion"
        @keydown.esc.stop.prevent="closeMenusAndRefocus"
      >
        <p class="popover-title">Record</p>
        <button type="button" class="menu-line" @click="runRowMenu('above')">
          <ArrowUp :size="14" :stroke-width="1.8" aria-hidden="true" />
          Insert above
        </button>
        <button type="button" class="menu-line" @click="runRowMenu('below')">
          <ArrowDown :size="14" :stroke-width="1.8" aria-hidden="true" />
          Insert below
        </button>
        <button type="button" class="menu-line" @click="runRowMenu('expand')">
          <PanelRight :size="14" :stroke-width="1.8" aria-hidden="true" />
          Expand
        </button>
        <button type="button" class="menu-line" @click="runRowMenu('duplicate')">
          <CopyPlus :size="14" :stroke-width="1.8" aria-hidden="true" />
          Duplicate
        </button>
        <hr />
        <button type="button" class="menu-line danger" @click="runRowMenu('delete')">
          <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
          Delete
        </button>
      </motion.div>
    </AnimatePresence>

    <div v-if="hasContextSelection" class="context-bar" role="toolbar" aria-label="Selection actions" v-toolbar>
      <span class="context-count">
        {{ state.selectedCellCount }} {{ state.selectedCellCount === 1 ? "cell" : "cells" }} ·
        {{ state.selectedRowCount }} {{ state.selectedRowCount === 1 ? "row" : "rows" }}
      </span>
      <button type="button" @click="clearContextSelection">Clear</button>
      <button type="button" @click="duplicateContextRows">Duplicate</button>
      <button type="button" class="danger" @click="deleteContextRows">Delete</button>
      <button type="button" @click="closeContextSelection">Close</button>
    </div>

    <footer class="database-status" aria-live="off">
      <span>
        {{ state.projectedRowCount === state.rowCount ? `${state.rowCount} ${state.rowCount === 1 ? "record" : "records"}` : `${state.projectedRowCount} of ${state.rowCount} records` }}
      </span>
      <span>{{ shownFieldCount }} fields</span>
      <span v-if="filterRuleCount">{{ filterRuleCount }} filters</span>
      <span v-if="state.sorts.length">{{ state.sorts.length }} sorts</span>
      <span class="database-status-spacer" />
      <span>{{ activeView?.name ?? viewTypeLabel[state.viewType ?? "grid"] }} · {{ state.rowHeight }}px rows</span>
    </footer>

    <div v-if="activeMenu || recordMenuOpen" class="menu-backdrop" @click="closeMenus()" />

    <PromptDialog
      v-model:open="promptState.open"
      v-model:value="promptState.value"
      :title="promptState.title"
      :label="promptState.label"
      :description="promptState.description"
      :confirm-label="promptState.confirmLabel"
      :danger="promptState.danger"
      :requires-value="promptState.requiresValue"
      @confirm="confirmPrompt"
      @cancel="promptState.open = false"
    />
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
.quick-search {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  min-width: 190px;
  max-width: 280px;
  padding: 0 10px;
  border: 1px solid var(--color-mist);
  border-radius: 999px;
  background: var(--color-surface-glow);
  color: var(--color-sage-gray);
  flex: 1 1 220px;
}
.quick-search:focus-within {
  border-color: var(--color-deep-teal);
}
.quick-search input {
  min-width: 0;
  flex: 1;
  height: 100%;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-forest-ink);
  font-size: 12px;
}
.quick-search input::placeholder {
  color: var(--color-sage-mist);
}
 .table-switch {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--color-mist);
  border-radius: 8px;
  background: var(--color-surface-glow);
  color: var(--color-sage-gray);
  flex: none;
}
.table-switch select {
  max-width: 132px;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-forest-ink);
  font-size: 12px;
  font-weight: 500;
}
.table-add {
  width: 30px;
  height: 30px;
  padding: 0;
  justify-content: center;
  border: 1px solid var(--color-mist) !important;
  border-radius: 8px;
  background: var(--color-surface-glow);
  color: var(--color-deep-teal);
}
.quick-search kbd,
.search-count {
  flex: none;
  font-family: var(--font-mono);
  font-size: 9px;
  color: var(--color-sage-mist);
  letter-spacing: 0.03em;
}
.save-query {
  border: 1px solid var(--color-mist) !important;
  color: var(--color-deep-teal) !important;
  background: var(--color-surface-glow) !important;
}
.state-chip {
  flex: none;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--color-mist);
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--color-surface-glow);
  color: var(--color-olive-press);
  font-family: var(--font-mono);
  font-size: 9px;
  cursor: pointer;
  white-space: nowrap;
}
.state-chip:hover {
  border-color: var(--color-lichen);
  background: var(--color-bone);
}
.summary-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 2px 2px 8px;
}
.draft-badge {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 50%;
  background: var(--color-amber-pin);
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
  overflow-x: auto;
  scrollbar-width: none;
}
.toolbar-actions.command-primary::-webkit-scrollbar {
  display: none;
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
.toolbar-actions button.active {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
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
.panel-note {
  margin: 0 6px 9px;
  color: var(--color-sage-gray);
  font-size: 11px;
  line-height: 1.45;
}
.section-label {
  margin: 4px 6px 8px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--color-sage-mist);
}
.display-section {
  display: grid;
  gap: 2px;
}
.rowheight-options {
  display: flex;
  gap: 4px;
  padding: 0 4px;
}
.rowheight-options button {
  width: auto;
  flex: 1;
  justify-content: center;
  border: 1px solid transparent;
}
.rowheight-options button.selected {
  border-color: var(--color-lichen);
  background: var(--color-bone);
}
.view-config-footer {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  margin-top: 9px;
  padding-top: 9px;
  border-top: 1px solid var(--color-mist);
}
.view-config-footer button {
  width: auto;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.02em;
}
.view-config-footer button.primary {
  border-color: var(--color-forest-ink);
  background: var(--color-forest-ink);
  color: var(--color-linen);
}
.draft-conflict {
  display: grid;
  gap: 6px;
  margin-top: 8px;
  padding: 8px;
  border: 1px solid var(--color-blush);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-blush) 18%, var(--color-surface-glow));
  color: var(--color-crimson-specimen);
  font-family: var(--font-mono);
  font-size: 9px;
  line-height: 1.4;
}
.draft-conflict button {
  width: auto;
  padding: 4px 8px;
  border: 1px solid currentColor;
  border-radius: var(--radius-md);
  font-size: 9px;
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
.view-settings-popover {
  top: 46px;
  left: 60px;
  width: 260px;
}
.group-popover {
  top: 96px;
  left: 190px;
  width: 250px;
}
.display-popover {
  top: 96px;
  right: 22px;
  width: 420px;
  max-height: min(660px, calc(100vh - 120px));
  overflow-y: auto;
}
.summary-popover {
  top: 46px;
  right: 22px;
  width: 390px;
  max-height: min(560px, calc(100vh - 120px));
  overflow-y: auto;
}
.menu-check {
  margin-left: auto;
  color: var(--color-deep-teal);
}
.color-form {
  display: grid;
  gap: 6px;
}
.color-form select,
.color-form input[type="text"],
.color-form input[type="number"],
.color-form input[type="date"] {
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 11px;
}
.color-pick-row {
  display: flex;
  gap: 6px;
  align-items: center;
}
.color-pick-row input[type="color"] {
  width: 38px;
  height: 30px;
  padding: 2px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
}
.color-pick-row button {
  flex: 1;
}
.color-rule-list {
  list-style: none;
  display: grid;
  gap: 4px;
  margin: 8px 0 0;
  padding: 0;
}
.color-rule-list li {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 26px;
  padding: 3px 4px 3px 7px;
  border-bottom: 1px solid var(--color-mist);
  color: var(--color-olive-press);
  font-family: var(--font-mono);
  font-size: 9px;
}
.color-rule-list li > span:nth-child(2) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.rule-color,
.state-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 50%;
  border: 1px solid rgb(10 29 8 / 20%);
}
.color-rule-list .icon {
  margin-left: auto;
}
.field-config-popover {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 22;
  width: min(420px, calc(100% - 40px));
  max-height: min(600px, calc(100vh - 80px));
  max-height: min(600px, calc(var(--visual-viewport-height) - 80px));
  overflow-y: auto;
  transform: translate(-50%, -50%);
  padding: 16px;
  box-shadow: 0 22px 60px rgb(10 29 8 / 20%);
}
.field-group-list {
  list-style: none;
  display: grid;
  gap: 3px;
  margin: 6px 0;
  padding: 0;
}
.field-group-list li {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 3px 0;
  border-bottom: 1px solid var(--color-mist);
}
.field-group-list li.dragging {
  opacity: 0.45;
}
.field-group-drag {
  display: inline-flex;
  flex: none;
  color: var(--color-sage-mist);
  cursor: grab;
}
.field-group-list li .icon:disabled {
  opacity: 0.3;
  cursor: default;
}
.field-group-copy {
  display: grid;
  min-width: 0;
  flex: 1;
  gap: 1px;
}
.field-group-copy strong,
.field-group-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.field-group-copy strong {
  color: var(--color-olive-press);
  font-size: 11px;
}
.field-group-copy small {
  color: var(--color-sage-gray);
  font-size: 9px;
}
.field-group-popover {
  position: fixed;
  top: 50%;
  left: 50%;
  z-index: 22;
  display: grid;
  gap: 10px;
  width: min(420px, calc(100% - 40px));
  max-height: min(600px, calc(100vh - 80px));
  max-height: min(600px, calc(var(--visual-viewport-height) - 80px));
  overflow-y: auto;
  transform: translate(-50%, -50%);
  padding: 16px;
  box-shadow: 0 22px 60px rgb(10 29 8 / 20%);
}
.field-group-options {
  display: grid;
  gap: 3px;
  max-height: 240px;
  overflow-y: auto;
}
.field-group-option {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 28px;
  color: var(--color-olive-press);
  font-size: 11px;
}
.field-group-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
  padding-top: 4px;
}
.field-group-actions .danger {
  margin-right: auto;
}
.field-config-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.field-config-head .popover-title {
  margin: 0 0 5px;
}
.field-config-head h3 {
  margin: 0;
  font-family: var(--font-display);
  font-size: 24px;
  font-weight: 400;
  color: var(--color-forest-ink);
}
.field-config-head .icon {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
}
.field-config-section {
  display: grid;
  gap: 8px;
}
.config-note {
  margin: 0 0 2px;
  color: var(--color-sage-gray);
  font-size: 11px;
  line-height: 1.45;
}
.config-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 10px;
  text-transform: uppercase;
}
 .config-row input:not([type="checkbox"]),
 .config-row select {
  width: 90px;
  height: 30px;
  padding: 0 7px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 11px;
}
.option-config-row {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) 28px;
  align-items: center;
  gap: 7px;
}
.option-config-row input[type="color"] {
  width: 34px;
  height: 30px;
  padding: 2px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
}
.option-config-row input[type="text"] {
  min-width: 0;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 12px;
}
.option-config-row .icon {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
}
.config-add {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  width: 100%;
  height: 30px;
  margin-top: 3px;
  border: 1px dashed var(--color-lichen);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-deep-teal);
  font-family: var(--font-mono);
  font-size: 10px;
}
.config-add:hover {
  background: var(--color-bone);
}
.view-setting-summary {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 7px 10px;
  color: var(--color-deep-teal);
}
.view-setting-summary div {
  display: grid;
  gap: 2px;
}
.view-setting-summary strong {
  color: var(--color-forest-ink);
  font-size: 13px;
  font-weight: 500;
}
.view-setting-summary small {
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.02em;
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
.popover .view-config-footer button {
  width: auto;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  font-family: var(--font-mono);
  font-size: 10px;
}
.popover .view-config-footer button.primary {
  border-color: var(--color-forest-ink);
  background: var(--color-forest-ink);
  color: var(--color-linen);
}
.popover .rowheight-options button {
  width: auto;
  border: 1px solid transparent;
}
.popover .rowheight-options button.selected {
  border-color: var(--color-lichen);
  background: var(--color-bone);
}
.popover .draft-conflict button {
  width: auto;
  border: 1px solid currentColor;
}
.popover .state-chip {
  width: auto;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--color-mist);
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--color-surface-glow);
  font-family: var(--font-mono);
  font-size: 9px;
  color: var(--color-olive-press);
}
.popover .state-chip:hover {
  border-color: var(--color-lichen);
  background: var(--color-bone);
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
.record-head-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}
.record-menu-wrap {
  position: relative;
}
.record-menu {
  position: absolute;
  top: 34px;
  right: 0;
  z-index: 2;
  width: 188px;
  padding: 6px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-surface-glow);
  box-shadow: 0 12px 30px rgb(10 29 8 / 12%);
}
.record-menu button {
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-md);
  display: flex;
  align-items: center;
  gap: 8px;
  background: transparent;
  color: var(--color-olive-press);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.record-menu button:hover {
  background: var(--color-bone);
}
.record-menu button.danger {
  color: var(--color-crimson-specimen);
}
.record-panel:focus {
  outline: none;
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
.record-input {
  width: 100%;
  min-height: 32px;
  padding: 5px 9px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 13px;
}
.record-input:focus {
  border-color: var(--color-deep-teal);
  outline: none;
}
.record-check-wrap {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  color: var(--color-forest-ink);
}
.record-check-wrap input {
  width: 16px;
  height: 16px;
  margin: 0;
}
.record-value-button {
  width: 100%;
  min-height: 32px;
  padding: 5px 9px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  background: var(--color-linen);
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.record-value-button.empty {
  color: var(--color-sage-mist);
}
.record-edit-hint {
  flex: none;
  font-family: var(--font-mono);
  font-size: 8px;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--color-sage-mist);
}
.record-error {
  color: var(--color-crimson-specimen);
  font-family: var(--font-mono);
  font-size: 9px;
  line-height: 1.4;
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
  max-height: min(360px, calc(100vh - 80px));
  max-height: min(360px, calc(var(--visual-viewport-height) - 80px));
  overflow-y: auto;
}
.field-popover {
  max-height: min(360px, calc(100vh - 80px));
  max-height: min(360px, calc(var(--visual-viewport-height) - 80px));
  overflow-y: auto;
}
.select-search {
  width: 100%;
  height: 30px;
  margin: 2px 0 4px;
  padding: 0 9px;
  border: 1px solid #e1e6df;
  border-radius: 999px;
  background: #fdfefb;
  color: #2b390a;
  font: inherit;
  font-size: 12px;
}
.select-search:focus {
  border-color: #2b6b5e;
  outline: 2px solid #c9d5c5;
}
.create-option {
  color: #2b6b5e;
  font-weight: 500;
}
.field-popover {
  position: fixed;
  z-index: 21;
  width: 250px;
}
.option-row {
  display: flex !important;
  align-items: center;
  gap: 8px;
}
.option-row.selected {
  background: #f0fdfa !important;
}
.option-row.active:not(.selected) {
  background: #f4f6f1 !important;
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
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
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
.row-menu {
  position: fixed;
  z-index: 21;
  width: 210px;
}
.attachment-list {
  list-style: none;
  display: grid;
  gap: 3px;
  margin: 4px 0 8px;
  padding: 0;
}
.attachment-list li {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 11px;
  color: var(--color-olive-press);
}
.attachment-list li span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.attachment-list .icon {
  margin-left: auto;
}
.attachment-add {
  display: flex;
  gap: 5px;
  padding: 4px 0 0;
}
.attachment-add input {
  min-width: 0;
  flex: 1;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 11px;
}
 .attachment-add button {
   width: auto;
   flex: none;
   padding: 0 10px;
 }
 .formula-input {
   width: 100%;
   min-height: 56px;
   padding: 8px 9px;
   border: 1px solid var(--color-mist);
   border-radius: var(--radius-md);
   background: var(--color-linen);
   color: var(--color-forest-ink);
   font-family: var(--font-mono);
   font-size: 11px;
   line-height: 1.45;
   resize: vertical;
 }
 .add-field .formula-input {
   flex-basis: 100%;
 }
 .control-error {
   margin: 2px 0 0;
   color: var(--color-danger);
   font-size: 11px;
   line-height: 1.4;
 }
 .person-list {
   list-style: none;
   display: grid;
   gap: 4px;
   margin: 4px 0 8px;
   padding: 0;
 }
 .person-list li {
   display: flex;
   align-items: center;
   gap: 7px;
   min-width: 0;
   font-size: 12px;
   color: var(--color-olive-press);
 }
 .person-avatar {
   display: grid;
   place-items: center;
   width: 20px;
   height: 20px;
   flex: none;
   border-radius: 50%;
   background: #c9d5c5;
   color: #2b6b5e;
   font-family: var(--font-mono);
   font-size: 9px;
 }
 .person-list li > span:nth-child(2) {
   min-width: 0;
   overflow: hidden;
   text-overflow: ellipsis;
   white-space: nowrap;
 }
 .person-list .icon {
   margin-left: auto;
 }
.person-suggestions {
  display: grid;
  gap: 2px;
  margin: 4px 0;
}
.person-suggestions .person-option {
  width: 100%;
  text-align: left;
}
.person-suggestions .person-avatar {
  width: 18px;
  height: 18px;
  font-size: 8px;
}
.directory-sync-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 4px 0;
}
.directory-sync-row button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  width: auto;
  padding: 0 8px;
  font-size: 11px;
}
.directory-notice {
  min-width: 0;
  color: var(--color-sage-gray);
  font-size: 10px;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
}
 .record-formula {
   display: block;
   padding: 5px 0;
   color: var(--color-olive-press);
   font-family: var(--font-mono);
   font-size: 12px;
   overflow-wrap: anywhere;
 }
.context-bar {
  position: absolute;
  left: 50%;
  bottom: 38px;
  transform: translateX(-50%);
  z-index: 12;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: 1px solid var(--color-mist);
  border-radius: 999px;
  background: var(--color-surface-glow);
  box-shadow: 0 10px 30px rgb(10 29 8 / 12%);
}
.context-count {
  padding: 0 7px;
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.02em;
  white-space: nowrap;
}
.context-bar button {
  width: auto;
  height: 26px;
  padding: 0 9px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--color-olive-press);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.context-bar button:hover {
  background: var(--color-bone);
}
.context-bar button.danger {
  color: var(--color-crimson-specimen);
}
@media (max-width: 640px) {
  .view-rail {
    padding: 0 10px;
  }
  .view-tab {
    padding: 0 8px;
  }
  .view-commandbar {
    gap: 6px;
    padding: 0 10px;
  }
  .quick-search {
    min-width: 0;
    max-width: none;
    height: 28px;
    padding: 0 8px;
  }
  .table-switch {
    max-width: 116px;
    height: 28px;
  }
  .table-switch select {
    max-width: 84px;
  }
  .table-add {
    width: 28px;
    height: 28px;
  }
  .quick-search kbd {
    display: none;
  }
  .toolbar-actions {
    gap: 2px;
  }
  .toolbar-actions button {
    gap: 0;
    padding: 0 7px;
    font-size: 0;
  }
  .toolbar-actions button .badge {
    margin-left: 2px;
    font-size: 9px;
  }
  .toolbar-actions .primary {
    padding: 0 9px;
  }
  .database-status {
    gap: 8px;
    height: calc(28px + var(--safe-area-bottom));
    padding: 0 10px var(--safe-area-bottom);
    font-size: 8px;
  }
}
@media (max-width: 640px), (max-height: 500px) and (pointer: coarse) {
  .cell-popover,
  .field-popover,
  .row-menu {
    position: fixed !important;
    left: calc(8px + var(--safe-area-left)) !important;
    right: calc(8px + var(--safe-area-right)) !important;
    top: auto !important;
    bottom: calc(8px + var(--safe-area-bottom) + var(--keyboard-inset)) !important;
    width: auto !important;
    max-height: min(70vh, 560px);
    max-height: min(
      70dvh,
      calc(var(--visual-viewport-height) - 88px),
      560px
    );
    border-radius: 16px;
  }
  .popover:not(.cell-popover):not(.field-popover):not(.row-menu) {
    max-width: calc(100vw - 16px - var(--safe-area-left) - var(--safe-area-right));
    max-height: calc(100vh - 120px);
    max-height: calc(var(--visual-viewport-height) - 120px);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .cell-backdrop {
    background: rgb(10 29 8 / 10%);
  }
  .view-tabs {
    scroll-snap-type: x proximity;
  }
  .view-tab {
    scroll-snap-align: start;
  }
}
@media (pointer: coarse) {
  .view-tab,
  .toolbar-actions button,
  .table-add,
  .table-switch {
    min-height: 36px;
  }
  .table-add {
    width: 36px;
  }
  .popover button,
  .popover-actions button,
  .person-list .icon {
    min-height: 40px;
  }
  .popover input,
  .popover select,
  .popover textarea,
  .quick-search input {
    font-size: 16px;
  }
  .select-search,
  .attachment-add input {
    min-height: 40px;
    font-size: 16px;
  }
  .popover {
    overscroll-behavior: contain;
  }
}
</style>
