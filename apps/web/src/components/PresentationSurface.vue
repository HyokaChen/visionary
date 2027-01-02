<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, useTemplateRef, watch } from "vue";
import {
  AlignCenter,
  AlignCenterVertical,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartVertical,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bold,
  BringToFront,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clapperboard,
  Copy,
  CopyPlus,
  Crop,
  Group,
  Hand,
  Image as ImageIcon,
  Italic,
  Layers,
  Maximize,
  Minus,
  MoreHorizontal,
  MousePointer2,
  Music,
  NotebookPen,
  Pause,
  Play,
  Plus,
  Redo2,
  SendToBack,
  Square,
  Trash2,
  Triangle,
  Type,
  Underline,
  Undo2,
  Ungroup,
  Upload,
  X,
} from "@lucide/vue";
import type { LoroDoc } from "loro-crdt";
import type { CanvasShapeBlock, CanvasTextBlock, SlideTransition, Transform } from "@visionary/core";
import type { CollabSession, PeerPresence } from "@/collab/session";
import { uploadMedia } from "@/api/media";
import { createPixiStage, loadRenderFonts, type PixiStage } from "@/editor/pixi";
import {
  PresentationEditor,
  type PresentationUiState,
} from "@/editor/PresentationEditor";
import PromptDialog from "@/components/PromptDialog.vue";
import { restoreFocus } from "@/interaction/keyboard";

const props = defineProps<{
  doc: LoroDoc;
  documentId: string;
  session: CollabSession;
  peers: PeerPresence[];
}>();
const emit = defineEmits<{ "presenting-change": [boolean] }>();

const host = useTemplateRef<HTMLDivElement>("host");
const surface = useTemplateRef<HTMLDivElement>("surface");
const state = shallowReactive<PresentationUiState>({
  slides: [],
  activeSlideId: "",
  activeSlideIndex: 0,
  activeBackground: "#fdfefb",
  activeTransition: "fade",
  selectedIds: [],
  selectedKind: null,
  selectedVariant: null,
  selectedFontSize: 0,
  selectedFontFamily: null,
  selectedHorizontalAlign: null,
  selectedVerticalAlign: null,
  selectedBulletLevel: 0,
  selectedFill: "#0a1d08",
  selectedStroke: "#374151",
  selectedStrokeWidth: 2,
  selectedShapeKind: null,
  selectedImageFit: null,
  selectedTextOverflow: false,
  selectedImageCrop: null,
  imageCropping: false,
  imageCropAvailable: false,
  selectedTransform: null,
  selectedOpacity: 1,
  selectedTopLevel: false,
  selectedMediaKind: null,
  selectedMediaSrc: null,
  selectedMediaFit: null,
  selectedMediaLoop: false,
  selectedMediaAutoplay: false,
  selectedMediaMuted: true,
  selectedMediaControls: true,
  selectedMediaPoster: null,
  selectedMediaPlaying: false,
  activeNotes: "",
  canGroup: false,
  canUngroup: false,
  canDeleteSlide: false,
  activeTool: { kind: "select" },
  zoomPercent: 100,
  cursor: "default",
  contextMenu: null,
  selectionBar: null,
  selectedBold: false,
  selectedItalic: false,
  selectedUnderline: false,
  presenting: false,
});
let stage: PixiStage | null = null;
let editor: PresentationEditor | null = null;
const compact = ref(false);
const leftCollapsed = ref(false);
const rightCollapsed = ref(false);
const notesDockOpen = ref(true);
const notesDraft = ref("");
const notesDraftSlideId = ref("");
const notesDraftBase = ref("");
const notesFocused = ref(false);
const notesOpen = ref(false);
const laser = ref(false);
const laserPoint = ref({ x: 0, y: 0, visible: false });
const importInput = useTemplateRef<HTMLInputElement>("importInput");
const mediaFileInput = useTemplateRef<HTMLInputElement>("mediaFileInput");
const posterFileInput = useTemplateRef<HTMLInputElement>("posterFileInput");
const toolbarMenu = useTemplateRef<HTMLDivElement>("toolbarMenu");
const selectionMenuEl = useTemplateRef<HTMLDivElement>("selectionMenuEl");
const contextMenuEl = useTemplateRef<HTMLDivElement>("contextMenuEl");
const presentingControls = useTemplateRef<HTMLDivElement>("presentingControls");
const mediaUploadKind = ref<"video" | "audio">("video");
const uploadNotice = ref<string | null>(null);
let uploadNoticeTimer: number | null = null;
const lastShape = ref<CanvasShapeBlock["props"]["shapeKind"]>("rect");
const openMenuName = ref<"shape" | "media" | "image" | "more" | null>(null);
const menuTrigger = ref<HTMLElement | null>(null);
const selectionMenu = ref<"arrange" | "align" | null>(null);
const selectionMenuTrigger = ref<HTMLElement | null>(null);
const urlDialogOpen = ref(false);
const urlDialogValue = ref("");
const urlDialogTarget = ref<{ kind: "image" } | { kind: "media"; mediaKind: "video" | "audio" } | null>(null);
const urlDialogAnchor = ref<{ x: number; y: number } | undefined>(undefined);
const controlsVisible = ref(true);
let controlsTimer: number | null = null;
const CHROME_INSPECTOR = 292;
const NOTES_CHROME = 150;
const shapeOptions = [
  { kind: "rect" as const, label: "Rectangle", shortcut: "R", icon: Square },
  { kind: "ellipse" as const, label: "Ellipse", shortcut: "O", icon: Circle },
  { kind: "triangle" as const, label: "Triangle", shortcut: "", icon: Triangle },
  { kind: "line" as const, label: "Line", shortcut: "L", icon: Minus },
  { kind: "arrow" as const, label: "Arrow", shortcut: "", icon: ArrowRight },
];
const backgroundColors = ["#fdfefb", "#f8f9f5", "#eff2e8", "#c9d5c5", "#e3c9d0", "#2a332a", "#0a1d08"];
const currentShape = computed(
  () =>
    shapeOptions.find(
      (option) => state.activeTool.kind === "shape" && option.kind === state.activeTool.shapeKind,
    ) ?? shapeOptions.find((option) => option.kind === lastShape.value) ?? shapeOptions[0],
);
const urlDialogTitle = computed(() => {
  const target = urlDialogTarget.value;
  if (!target) return "Add image";
  if (target.kind === "image") return "Add image from URL";
  return target.mediaKind === "video" ? "Add video from URL" : "Add audio from URL";
});
const contextMenuStyle = computed(() => {
  const menu = state.contextMenu;
  if (!menu) return {};
  const width = 216;
  const height = menu.kind === "object" ? 530 : 130;
  const maxWidth = surface.value?.clientWidth ?? window.innerWidth;
  const maxHeight = surface.value?.clientHeight ?? window.innerHeight;
  return {
    left: `${Math.max(8, Math.min(menu.x, maxWidth - width - 8))}px`,
    top: `${Math.max(56, Math.min(menu.y, maxHeight - height - 8))}px`,
  };
});

function syncChrome(): void {
  editor?.setChrome(
    leftCollapsed.value,
    compact.value || rightCollapsed.value ? 0 : CHROME_INSPECTOR,
    compact.value ? 0 : notesDockOpen.value ? NOTES_CHROME : 0,
    compact.value,
  );
}

const preCompact = { left: false, right: false, notes: true };

function applyCompact(next: boolean, force = false): void {
  if (!force && compact.value === next) return;
  if (next) {
    preCompact.left = leftCollapsed.value;
    preCompact.right = rightCollapsed.value;
    preCompact.notes = notesDockOpen.value;
  }
  compact.value = next;
  if (next) {
    leftCollapsed.value = true;
    rightCollapsed.value = true;
    notesDockOpen.value = false;
  } else {
    leftCollapsed.value = preCompact.left;
    rightCollapsed.value = preCompact.right;
    notesDockOpen.value = preCompact.notes;
  }
  syncChrome();
}

watch([leftCollapsed, rightCollapsed, notesDockOpen, compact], syncChrome);

watch(
  () => state.presenting,
  (presenting) => {
    closeToolbarMenu(false);
    closeSelectionMenu(false);
    if (!presenting) {
      laser.value = false;
      notesOpen.value = false;
      laserPoint.value = { ...laserPoint.value, visible: false };
      controlsVisible.value = true;
      if (controlsTimer) {
        window.clearTimeout(controlsTimer);
        controlsTimer = null;
      }
    } else {
      revealPresenterControls();
    }
    emit("presenting-change", presenting);
  },
);

watch(
  () => state.activeNotes,
  (notes) => {
    if (!notesFocused.value) {
      notesDraft.value = notes;
      notesDraftBase.value = notes;
      notesDraftSlideId.value = state.activeSlideId;
    }
  },
  { immediate: true },
);

watch(
  () => state.contextMenu,
  (contextMenu) => {
    if (!contextMenu) return;
    closeToolbarMenu(false);
    closeSelectionMenu(false);
    void nextTick(() => contextMenuEl.value?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }));
  },
);

watch(
  () => state.selectedIds.join(","),
  () => closeSelectionMenu(false),
);

watch(
  () => state.activeTool,
  (tool) => {
    if (tool.kind === "shape") lastShape.value = tool.shapeKind;
  },
  { deep: true },
);

function revealPresenterControls(): void {
  if (!state.presenting) return;
  controlsVisible.value = true;
  schedulePresenterHide();
}

function schedulePresenterHide(): void {
  if (controlsTimer) window.clearTimeout(controlsTimer);
  controlsTimer = window.setTimeout(() => {
    controlsTimer = null;
    if (!state.presenting || notesOpen.value) return;
    if (presentingControls.value?.contains(document.activeElement)) return;
    controlsVisible.value = false;
  }, 2000);
}

function handleSurfacePointerMove(event: PointerEvent): void {
  trackLaser(event);
  if (state.presenting) revealPresenterControls();
}

function handleGlobalKeydown(event: KeyboardEvent): void {
  if (state.presenting) {
    revealPresenterControls();
    return;
  }
  if (event.key !== "Escape" || event.isComposing) return;
  if (state.contextMenu) {
    event.preventDefault();
    event.stopPropagation();
    closeContextMenu();
    return;
  }
  if (openMenuName.value) {
    event.preventDefault();
    event.stopPropagation();
    closeToolbarMenu(true);
    return;
  }
  if (selectionMenu.value) {
    event.preventDefault();
    event.stopPropagation();
    closeSelectionMenu(true);
  }
}

function handlePresentingFocus(): void {
  if (!state.presenting) return;
  controlsVisible.value = true;
  if (controlsTimer) {
    window.clearTimeout(controlsTimer);
    controlsTimer = null;
  }
}

function handlePresentingBlur(event: FocusEvent): void {
  const next = event.relatedTarget;
  if (next instanceof Node && presentingControls.value?.contains(next)) return;
  schedulePresenterHide();
}

function toggleNotes(): void {
  notesOpen.value = !notesOpen.value;
  revealPresenterControls();
}

function toggleFullscreen(): void {
  editor?.toggleFullscreen();
  revealPresenterControls();
}

function closeFloatingMenus(event: PointerEvent): void {
  const target = event.target;
  if (target instanceof Element && target.closest(".menu-control, .selection-bar")) return;
  closeToolbarMenu(false);
  closeSelectionMenu(false);
}

function toggleToolbarMenu(name: "shape" | "media" | "image" | "more", event: Event): void {
  const trigger = event.currentTarget;
  if (!(trigger instanceof HTMLElement)) return;
  if (openMenuName.value === name) {
    closeToolbarMenu(true);
    return;
  }
  openMenuName.value = name;
  menuTrigger.value = trigger;
  void nextTick(() => toolbarMenu.value?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }));
}

function closeToolbarMenu(restore = true): void {
  if (!openMenuName.value) return;
  openMenuName.value = null;
  const trigger = menuTrigger.value;
  menuTrigger.value = null;
  if (restore) restoreFocus(trigger);
}

function toggleSelectionMenu(name: "arrange" | "align", event: Event): void {
  const trigger = event.currentTarget;
  if (!(trigger instanceof HTMLElement)) return;
  if (selectionMenu.value === name) {
    closeSelectionMenu(true);
    return;
  }
  selectionMenu.value = name;
  selectionMenuTrigger.value = trigger;
  void nextTick(() => selectionMenuEl.value?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true }));
}

function closeSelectionMenu(restore = true): void {
  if (!selectionMenu.value) return;
  selectionMenu.value = null;
  const trigger = selectionMenuTrigger.value;
  selectionMenuTrigger.value = null;
  if (restore) restoreFocus(trigger);
}

function activateSelect(): void {
  closeToolbarMenu(false);
  editor?.setTool({ kind: "select" });
}

function activateHand(): void {
  closeToolbarMenu(false);
  editor?.setTool({ kind: "hand" });
}

function activateText(): void {
  closeToolbarMenu(false);
  editor?.setTool({ kind: "text" });
}

function armShape(kind: CanvasShapeBlock["props"]["shapeKind"]): void {
  lastShape.value = kind;
  editor?.setTool({ kind: "shape", shapeKind: kind });
  closeToolbarMenu(true);
}

function armCurrentShape(): void {
  lastShape.value = currentShape.value.kind;
  closeToolbarMenu(false);
  editor?.setTool({ kind: "shape", shapeKind: currentShape.value.kind });
}

function openImageUrl(event: Event): void {
  closeToolbarMenu(true);
  openUrlDialog({ kind: "image" }, event);
}

function triggerImageUpload(): void {
  closeToolbarMenu(true);
  importInput.value?.click();
}

function openMediaUrl(mediaKind: "video" | "audio", event: Event): void {
  closeToolbarMenu(true);
  openUrlDialog({ kind: "media", mediaKind }, event);
}

function triggerMediaUpload(mediaKind: "video" | "audio"): void {
  closeToolbarMenu(true);
  mediaUploadKind.value = mediaKind;
  mediaFileInput.value?.click();
}

function openUrlDialog(
  target: { kind: "image" } | { kind: "media"; mediaKind: "video" | "audio" },
  event: Event,
): void {
  const bounds =
    event instanceof MouseEvent
      ? { x: event.clientX + 12, y: event.clientY + 12 }
      : { x: window.innerWidth / 2 - 210, y: 120 };
  urlDialogAnchor.value = bounds;
  urlDialogValue.value = "";
  urlDialogTarget.value = target;
  urlDialogOpen.value = true;
}

function confirmUrlDialog(value: string): void {
  const target = urlDialogTarget.value;
  urlDialogTarget.value = null;
  if (!target) return;
  if (!/^https?:\/\//i.test(value)) {
    showUploadNotice("URL must start with http(s)://");
    return;
  }
  if (target.kind === "image") editor?.addImage(value);
  else editor?.addMedia(target.mediaKind, value);
}

function runContextAction(action: string): void {
  closeContextMenu();
  if (action === "duplicate") editor?.duplicateSelected();
  else if (action === "delete") editor?.deleteSelected();
  else if (action === "group") editor?.groupSelected();
  else if (action === "ungroup") editor?.ungroupSelected();
  else if (action === "align-left") editor?.alignSelected("left");
  else if (action === "align-center") editor?.alignSelected("center");
  else if (action === "align-right") editor?.alignSelected("right");
  else if (action === "align-top") editor?.alignSelected("top");
  else if (action === "align-middle") editor?.alignSelected("middle");
  else if (action === "align-bottom") editor?.alignSelected("bottom");
  else if (action === "distribute-horizontal") editor?.distributeSelected("horizontal");
  else if (action === "distribute-vertical") editor?.distributeSelected("vertical");
  else if (action === "front") editor?.arrangeSelection("front");
  else if (action === "back") editor?.arrangeSelection("back");
  else if (action === "forward") editor?.arrangeSelection("forward");
  else if (action === "backward") editor?.arrangeSelection("backward");
  else if (action === "duplicate-slide") editor?.duplicateSlide();
  else if (action === "delete-slide") editor?.deleteSlide();
}

function closeContextMenu(): void {
  editor?.closeContextMenu();
  void nextTick(() => editor?.focusCanvas());
}

function runArrange(action: "front" | "back" | "forward" | "backward"): void {
  closeSelectionMenu(true);
  editor?.arrangeSelection(action);
}

function runAlign(edge: "left" | "center" | "right" | "top" | "middle" | "bottom"): void {
  closeSelectionMenu(true);
  editor?.alignSelected(edge);
}

function runDistribute(axis: "horizontal" | "vertical"): void {
  closeSelectionMenu(true);
  editor?.distributeSelected(axis);
}

function commitNotes(): void {
  notesFocused.value = false;
  const slideId = notesDraftSlideId.value;
  const changed = Boolean(slideId) && notesDraft.value !== notesDraftBase.value;
  if (changed) {
    notesDraftBase.value = notesDraft.value;
    editor?.setSlideNotesForSlide(slideId, notesDraft.value);
  }
  if (slideId !== state.activeSlideId || !changed) {
    notesDraft.value = state.activeNotes;
    notesDraftBase.value = notesDraft.value;
    notesDraftSlideId.value = state.activeSlideId;
  }
}

function focusNotes(): void {
  notesFocused.value = true;
  notesDraftSlideId.value = state.activeSlideId;
  notesDraftBase.value = notesDraft.value;
}

function setNotesDock(open: boolean): void {
  notesDockOpen.value = open;
}

let compactQuery: MediaQueryList | null = null;
let compactListener: ((event: MediaQueryListEvent) => void) | null = null;

onMounted(async () => {
  if (!host.value) return;
  compactQuery = window.matchMedia("(max-width: 900px)");
  compactListener = (event) => applyCompact(event.matches, !event.matches);
  compactQuery.addEventListener("change", compactListener);
  applyCompact(compactQuery.matches, true);
  await loadRenderFonts();
  stage = await createPixiStage(host.value);
  editor = new PresentationEditor(
    stage,
    props.doc,
    props.documentId,
    (next) => Object.assign(state, next),
    (slideId, blockId) => {
      props.session.updatePresence({ kind: "canvas", slideId, blockId: blockId ?? undefined });
    },
    (action) => {
      if (action === "toggle-notes") toggleNotes();
      else {
        toggleLaser();
        revealPresenterControls();
      }
    },
  );
  editor.setPeers(props.peers);
  syncChrome();
  document.addEventListener("pointerdown", closeFloatingMenus);
  document.addEventListener("keydown", handleGlobalKeydown);
});

watch(
  () => props.peers,
  (peers) => editor?.setPeers(peers),
);

onBeforeUnmount(() => {
  if (compactQuery && compactListener) {
    compactQuery.removeEventListener("change", compactListener);
  }
  compactQuery = null;
  compactListener = null;
  if (notesFocused.value) commitNotes();
  if (uploadNoticeTimer) window.clearTimeout(uploadNoticeTimer);
  if (controlsTimer) window.clearTimeout(controlsTimer);
  document.removeEventListener("pointerdown", closeFloatingMenus);
  document.removeEventListener("keydown", handleGlobalKeydown);
  editor?.destroy();
  stage?.destroy();
  editor = null;
  stage = null;
});

function showUploadNotice(message: string) {
  uploadNotice.value = message;
  if (uploadNoticeTimer) window.clearTimeout(uploadNoticeTimer);
  uploadNoticeTimer = window.setTimeout(() => {
    uploadNotice.value = null;
    uploadNoticeTimer = null;
  }, 2400);
}

async function handleImageFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  showUploadNotice(`Uploading ${file.name}…`);
  try {
    const uploaded = await uploadMedia(file);
    editor?.addImage(uploaded.url);
    showUploadNotice(`${uploaded.name} added`);
  } catch (error) {
    showUploadNotice(error instanceof Error ? error.message : "Image upload failed");
  }
}

async function handleMediaFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  showUploadNotice(`Uploading ${file.name}…`);
  try {
    const uploaded = await uploadMedia(file);
    editor?.addMedia(mediaUploadKind.value, uploaded.url);
    showUploadNotice(`${uploaded.name} added`);
  } catch (error) {
    showUploadNotice(error instanceof Error ? error.message : "Media upload failed");
  }
}

function triggerPosterUpload() {
  posterFileInput.value?.click();
}

async function handlePosterFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  showUploadNotice(`Uploading poster ${file.name}…`);
  try {
    const uploaded = await uploadMedia(file);
    editor?.setMediaPoster(uploaded.url);
    showUploadNotice("Poster updated");
  } catch (error) {
    showUploadNotice(error instanceof Error ? error.message : "Poster upload failed");
  }
}

function clearPoster() {
  editor?.setMediaPoster("");
}

function setMediaFit(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  if (value === "contain" || value === "cover") editor?.setMediaFit(value);
}

function toggleMediaFit(): void {
  editor?.setMediaFit(state.selectedMediaFit === "cover" ? "contain" : "cover");
}

function toggleMark(mark: "bold" | "italic" | "underline"): void {
  editor?.toggleSelectedMark(mark);
}

function stepFontSize(delta: number): void {
  editor?.adjustSelectedFontSize(delta);
}

function setMediaToggle(
  key: "loop" | "autoplay" | "muted" | "controls",
  event: Event,
) {
  const value = (event.target as HTMLInputElement).checked;
  if (key === "loop") editor?.setMediaLoop(value);
  else if (key === "autoplay") editor?.setMediaAutoplay(value);
  else if (key === "muted") editor?.setMediaMuted(value);
  else editor?.setMediaControls(value);
}

function toggleMediaPlayback() {
  if (state.selectedMediaPlaying) editor?.pauseSelectedMedia();
  else editor?.playSelectedMedia();
}

function setSlideTransition(event: Event) {
  editor?.setSlideTransition((event.target as HTMLSelectElement).value as SlideTransition);
}

function setSlideBackground(color: string) {
  editor?.setSlideBackground(color);
}

function numberField(event: Event, fallback: number): number | null {
  const input = event.target as HTMLInputElement;
  const raw = input.value.trim();
  const value = Number(raw);
  if (raw === "" || !Number.isFinite(value)) {
    input.value = String(fallback);
    return null;
  }
  return value;
}

function commitInspectorNumber(event: KeyboardEvent): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || input.type !== "number") return;
  event.preventDefault();
  input.blur();
}

function setTransformField(field: "x" | "y" | "width" | "height" | "rotation", event: Event) {
  const current = state.selectedTransform;
  if (!current) return;
  const value = numberField(event, current[field]);
  if (value !== null) editor?.setTransform({ [field]: value });
}

function setOpacity(event: Event) {
  const value = numberField(event, Math.round(state.selectedOpacity * 100));
  if (value !== null) editor?.setOpacity(value / 100);
}

function toggleLaser() {
  laser.value = !laser.value;
  laserPoint.value = { ...laserPoint.value, visible: false };
  revealPresenterControls();
}

function trackLaser(event: PointerEvent) {
  if (!laser.value) return;
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  laserPoint.value = {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
    visible: true,
  };
}

function setVariant(event: Event) {
  const value = (event.target as HTMLSelectElement).value as CanvasTextBlock["props"]["variant"];
  editor?.setVariant(value);
}

function setFontSize(event: Event) {
  const value = numberField(event, state.selectedFontSize ?? 24);
  if (value !== null) editor?.setFontSize(value);
}

function setFill(event: Event) {
  editor?.setFill((event.target as HTMLInputElement).value);
}

function setShape(event: Event) {
  editor?.setShapeKind((event.target as HTMLSelectElement).value);
}

function setFontFamily(event: Event) {
  const value = (event.target as HTMLSelectElement).value as CanvasTextBlock["props"]["fontFamily"];
  editor?.setFontFamily(value);
}

function setTextAlign(axis: "horizontal" | "vertical", value: string) {
  if (axis === "horizontal") {
    editor?.setHorizontalAlign(value as CanvasTextBlock["props"]["horizontalAlign"]);
  } else {
    editor?.setVerticalAlign(value as CanvasTextBlock["props"]["verticalAlign"]);
  }
}

function setBulletLevel(event: Event) {
  const value = numberField(event, state.selectedBulletLevel ?? 0);
  if (value !== null) editor?.setBulletLevel(value);
}

function setStroke(event: Event) {
  editor?.setStroke((event.target as HTMLInputElement).value);
}

function setStrokeWidth(event: Event) {
  const value = numberField(event, state.selectedStrokeWidth ?? 1);
  if (value !== null) editor?.setStrokeWidth(value);
}

function setImageFit(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  if (value === "contain" || value === "cover") editor?.setImageFit(value);
}

function startImageCrop() {
  editor?.startImageCrop();
}

function commitImageCrop() {
  editor?.commitImageCrop();
}

function cancelImageCrop() {
  editor?.cancelImageCrop();
}

function resetImageCrop() {
  editor?.resetImageCrop();
}

const fontFamilies: { value: CanvasTextBlock["props"]["fontFamily"]; label: string }[] = [
  { value: "sans", label: "Sans" },
  { value: "serif", label: "Serif" },
  { value: "mono", label: "Mono" },
];

const variants: { value: CanvasTextBlock["props"]["variant"]; label: string }[] = [
  { value: "title", label: "Title" },
  { value: "subtitle", label: "Subtitle" },
  { value: "body", label: "Body" },
  { value: "bullet", label: "Bullet" },
  { value: "quote", label: "Quote" },
  { value: "code", label: "Code" },
];
const shapes = ["rect", "ellipse", "triangle", "line", "arrow"];
</script>

<template>
  <div
    ref="surface"
    class="presentation-surface"
    :class="{
      presenting: state.presenting,
      laser: state.presenting && laser,
      'rail-collapsed': leftCollapsed,
      'inspector-collapsed': rightCollapsed,
      'notes-open': notesDockOpen,
    }"
    @pointermove="handleSurfacePointerMove"
    @pointerleave="laserPoint.visible = false"
  >
    <div ref="host" class="pixi-host" />
    <input
      ref="importInput"
      class="file-input"
      type="file"
      accept="image/*"
      @change="handleImageFile"
    />
    <input
      ref="mediaFileInput"
      class="file-input"
      type="file"
      :accept="mediaUploadKind === 'video' ? 'video/*' : 'audio/*'"
      @change="handleMediaFile"
    />
    <input
      ref="posterFileInput"
      class="file-input"
      type="file"
      accept="image/*"
      @change="handlePosterFile"
    />
    <div v-if="uploadNotice" class="media-upload-notice" role="status">{{ uploadNotice }}</div>

    <button
      v-if="!state.presenting"
      type="button"
      class="rail-toggle"
      :aria-label="leftCollapsed ? 'Open slide rail' : 'Collapse slide rail'"
      :title="leftCollapsed ? 'Open slide rail' : 'Collapse slide rail'"
      @click="leftCollapsed = !leftCollapsed"
    >
      <ChevronRight v-if="leftCollapsed" :size="15" :stroke-width="1.8" />
      <ChevronLeft v-else :size="15" :stroke-width="1.8" />
    </button>

    <button
      v-if="!state.presenting && leftCollapsed === compact"
      type="button"
      class="rail-add"
      aria-label="Add slide"
      title="Add slide"
      @click="editor?.addSlide()"
    >
      <Plus :size="14" :stroke-width="1.8" />
      Add slide
    </button>

    <div
      v-if="!state.presenting"
      v-toolbar
      class="presentation-bar"
      role="toolbar"
      aria-label="Presentation tools"
    >
      <div class="group" role="group" aria-label="Move tools">
        <button
          type="button"
          class="icon-tool"
          :class="{ active: state.activeTool.kind === 'select' }"
          :aria-pressed="state.activeTool.kind === 'select'"
          aria-label="Select tool"
          title="Select (V)"
          @click="activateSelect"
        >
          <MousePointer2 :size="16" :stroke-width="1.8" />
        </button>
        <button
          type="button"
          class="icon-tool"
          :class="{ active: state.activeTool.kind === 'hand' }"
          :aria-pressed="state.activeTool.kind === 'hand'"
          aria-label="Hand tool"
          title="Hand (H or hold Space)"
          @click="activateHand"
        >
          <Hand :size="16" :stroke-width="1.8" />
        </button>
      </div>
      <span class="divider" />
      <div class="group" role="group" aria-label="Insert tools">
        <button
          type="button"
          class="icon-tool"
          :class="{ active: state.activeTool.kind === 'text' }"
          :aria-pressed="state.activeTool.kind === 'text'"
          aria-label="Text tool"
          title="Text (T) · click or drag on the slide"
          @click="activateText"
        >
          <Type :size="16" :stroke-width="1.8" />
        </button>
        <div class="menu-control split">
          <button
            type="button"
            class="icon-tool"
            :class="{ active: state.activeTool.kind === 'shape' }"
            :aria-pressed="state.activeTool.kind === 'shape'"
            :aria-label="`Shape tool: ${currentShape.label}`"
            :title="`${currentShape.label} (${currentShape.shortcut || 'shape menu'}) · click or drag on the slide`"
            @click="armCurrentShape"
          >
            <component :is="currentShape.icon" :size="16" :stroke-width="1.8" />
          </button>
          <button
            type="button"
            class="split-caret"
            aria-label="Shape options"
            aria-haspopup="menu"
            :aria-expanded="openMenuName === 'shape'"
            title="Shape options"
            @click.stop="toggleToolbarMenu('shape', $event)"
          >
            <ChevronDown :size="11" :stroke-width="1.8" />
          </button>
          <div
            v-if="openMenuName === 'shape'"
            ref="toolbarMenu"
            v-menu
            class="inline-menu"
            role="menu"
            aria-label="Shape options"
            @keydown.esc.stop.prevent="closeToolbarMenu(true)"
            @keydown.tab.stop.prevent="closeToolbarMenu(true)"
          >
            <button
              v-for="shape in shapeOptions"
              :key="shape.kind"
              type="button"
              role="menuitem"
              @click="armShape(shape.kind)"
            >
              <component :is="shape.icon" :size="14" :stroke-width="1.8" aria-hidden="true" />
              <span>{{ shape.label }}</span>
              <kbd v-if="shape.shortcut">{{ shape.shortcut }}</kbd>
            </button>
          </div>
        </div>
        <div class="menu-control">
          <button
            type="button"
            class="icon-tool"
            aria-label="Image"
            aria-haspopup="menu"
            :aria-expanded="openMenuName === 'image'"
            title="Image"
            @click.stop="toggleToolbarMenu('image', $event)"
          >
            <ImageIcon :size="16" :stroke-width="1.8" />
          </button>
          <div
            v-if="openMenuName === 'image'"
            ref="toolbarMenu"
            v-menu
            class="inline-menu"
            role="menu"
            aria-label="Image source"
            @keydown.esc.stop.prevent="closeToolbarMenu(true)"
            @keydown.tab.stop.prevent="closeToolbarMenu(true)"
          >
            <button type="button" role="menuitem" @click="triggerImageUpload">
              <Upload :size="14" :stroke-width="1.8" aria-hidden="true" />
              Upload image…
            </button>
            <button type="button" role="menuitem" @click="openImageUrl($event)">
              <ImageIcon :size="14" :stroke-width="1.8" aria-hidden="true" />
              Image URL…
            </button>
          </div>
        </div>
        <div class="menu-control">
          <button
            type="button"
            class="icon-tool"
            aria-label="Media"
            aria-haspopup="menu"
            :aria-expanded="openMenuName === 'media'"
            title="Media"
            @click.stop="toggleToolbarMenu('media', $event)"
          >
            <Clapperboard :size="16" :stroke-width="1.8" />
          </button>
          <div
            v-if="openMenuName === 'media'"
            ref="toolbarMenu"
            v-menu
            class="inline-menu"
            role="menu"
            aria-label="Media source"
            @keydown.esc.stop.prevent="closeToolbarMenu(true)"
            @keydown.tab.stop.prevent="closeToolbarMenu(true)"
          >
            <button type="button" role="menuitem" @click="triggerMediaUpload('video')">
              <Upload :size="14" :stroke-width="1.8" aria-hidden="true" />
              Upload video…
            </button>
            <button type="button" role="menuitem" @click="triggerMediaUpload('audio')">
              <Upload :size="14" :stroke-width="1.8" aria-hidden="true" />
              Upload audio…
            </button>
            <button type="button" role="menuitem" @click="openMediaUrl('video', $event)">
              <Clapperboard :size="14" :stroke-width="1.8" aria-hidden="true" />
              Video URL…
            </button>
            <button type="button" role="menuitem" @click="openMediaUrl('audio', $event)">
              <Music :size="14" :stroke-width="1.8" aria-hidden="true" />
              Audio URL…
            </button>
          </div>
        </div>
      </div>
      <span class="divider" />
      <div class="group" role="group" aria-label="History">
        <button type="button" class="icon-tool" aria-label="Undo" title="Undo (⌘Z)" @click="editor?.undo()">
          <Undo2 :size="15" :stroke-width="1.8" />
        </button>
        <button type="button" class="icon-tool" aria-label="Redo" title="Redo (⇧⌘Z)" @click="editor?.redo()">
          <Redo2 :size="15" :stroke-width="1.8" />
        </button>
      </div>
      <div class="menu-control more-control">
        <button
          type="button"
          class="icon-tool"
          aria-label="More presentation actions"
          aria-haspopup="menu"
          :aria-expanded="openMenuName === 'more'"
          title="More"
          @click.stop="toggleToolbarMenu('more', $event)"
        >
          <MoreHorizontal :size="16" :stroke-width="1.8" />
        </button>
        <div
          v-if="openMenuName === 'more'"
          ref="toolbarMenu"
          v-menu
          class="inline-menu align-right"
          role="menu"
          aria-label="Slide actions"
          @keydown.esc.stop.prevent="closeToolbarMenu(true)"
          @keydown.tab.stop.prevent="closeToolbarMenu(true)"
        >
          <button type="button" role="menuitem" @click="closeToolbarMenu(true); editor?.duplicateSlide()">
            <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
            Duplicate slide
          </button>
          <button
            type="button"
            role="menuitem"
            class="danger"
            :disabled="!state.canDeleteSlide"
            @click="closeToolbarMenu(true); editor?.deleteSlide()"
          >
            <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
            Delete slide
          </button>
        </div>
      </div>
      <button type="button" class="present" @click="editor?.startPresentation()">
        <Play :size="14" :stroke-width="2" />
        Present
      </button>
    </div>

    <div
      v-if="!state.presenting && state.selectionBar && state.selectedIds.length && !state.contextMenu"
      v-toolbar
      class="selection-bar"
      role="toolbar"
      aria-label="Selection actions"
      :style="{ left: `${state.selectionBar.x}px`, top: `${state.selectionBar.y}px` }"
      @mousedown.prevent
    >
      <span class="selection-count">
        <MousePointer2 :size="13" :stroke-width="1.8" aria-hidden="true" />
        {{ state.selectedIds.length }}
      </span>
      <span class="mini-divider" />
      <div class="menu-control">
        <button
          type="button"
          class="selection-button"
          aria-label="Arrange"
          aria-haspopup="menu"
          :aria-expanded="selectionMenu === 'arrange'"
          title="Arrange"
          @click.stop="toggleSelectionMenu('arrange', $event)"
        >
          <Layers :size="14" :stroke-width="1.8" />
          Arrange
          <ChevronDown :size="10" :stroke-width="1.8" />
        </button>
        <div
          v-if="selectionMenu === 'arrange'"
          ref="selectionMenuEl"
          v-menu
          class="inline-menu selection-menu"
          role="menu"
          aria-label="Arrange"
          @keydown.esc.stop.prevent="closeSelectionMenu(true)"
          @keydown.tab.stop.prevent="closeSelectionMenu(true)"
        >
          <button type="button" role="menuitem" @click="runArrange('front')">
            <BringToFront :size="14" :stroke-width="1.8" aria-hidden="true" />
            Bring to front
          </button>
          <button type="button" role="menuitem" @click="runArrange('forward')" :disabled="state.selectedIds.length > 1">
            <ArrowUp :size="14" :stroke-width="1.8" aria-hidden="true" />
            Bring forward
          </button>
          <button type="button" role="menuitem" @click="runArrange('backward')" :disabled="state.selectedIds.length > 1">
            <ArrowDown :size="14" :stroke-width="1.8" aria-hidden="true" />
            Send backward
          </button>
          <button type="button" role="menuitem" @click="runArrange('back')">
            <SendToBack :size="14" :stroke-width="1.8" aria-hidden="true" />
            Send to back
          </button>
        </div>
      </div>
      <div class="menu-control">
        <button
          type="button"
          class="selection-button"
          :aria-label="state.selectedIds.length > 1 ? 'Align to selection' : 'Align to slide'"
          aria-haspopup="menu"
          :aria-expanded="selectionMenu === 'align'"
          :title="state.selectedIds.length > 1 ? 'Align to selection' : 'Align to slide'"
          @click.stop="toggleSelectionMenu('align', $event)"
        >
          <AlignLeft :size="14" :stroke-width="1.8" />
          Align
          <ChevronDown :size="10" :stroke-width="1.8" />
        </button>
        <div
          v-if="selectionMenu === 'align'"
          ref="selectionMenuEl"
          v-menu
          class="inline-menu selection-menu"
          role="menu"
          :aria-label="state.selectedIds.length > 1 ? 'Align to selection' : 'Align to slide'"
          @keydown.esc.stop.prevent="closeSelectionMenu(true)"
          @keydown.tab.stop.prevent="closeSelectionMenu(true)"
        >
          <p class="menu-caption">{{ state.selectedIds.length > 1 ? "ALIGN TO SELECTION" : "ALIGN TO SLIDE" }}</p>
          <button type="button" role="menuitem" @click="runAlign('left')">
            <AlignLeft :size="14" :stroke-width="1.8" aria-hidden="true" /> Left
          </button>
          <button type="button" role="menuitem" @click="runAlign('center')">
            <AlignCenter :size="14" :stroke-width="1.8" aria-hidden="true" /> Center
          </button>
          <button type="button" role="menuitem" @click="runAlign('right')">
            <AlignRight :size="14" :stroke-width="1.8" aria-hidden="true" /> Right
          </button>
          <button type="button" role="menuitem" @click="runAlign('top')">
            <AlignStartVertical :size="14" :stroke-width="1.8" aria-hidden="true" /> Top
          </button>
          <button type="button" role="menuitem" @click="runAlign('middle')">
            <AlignCenterVertical :size="14" :stroke-width="1.8" aria-hidden="true" /> Middle
          </button>
          <button type="button" role="menuitem" @click="runAlign('bottom')">
            <AlignEndVertical :size="14" :stroke-width="1.8" aria-hidden="true" /> Bottom
          </button>
          <template v-if="state.selectedIds.length > 2">
            <hr />
            <button type="button" role="menuitem" @click="runDistribute('horizontal')">
              Distribute horizontally
            </button>
            <button type="button" role="menuitem" @click="runDistribute('vertical')">
              Distribute vertically
            </button>
          </template>
        </div>
      </div>
      <template v-if="state.selectedIds.length === 1 && state.selectedKind === 'text'">
        <span class="mini-divider" />
        <button
          type="button"
          class="compact-button"
          :class="{ active: state.selectedBold }"
          :aria-pressed="state.selectedBold"
          aria-label="Bold"
          title="Bold selection or block (⌘B)"
          @click="toggleMark('bold')"
        >
          <Bold :size="14" :stroke-width="2" />
        </button>
        <button
          type="button"
          class="compact-button"
          :class="{ active: state.selectedItalic }"
          :aria-pressed="state.selectedItalic"
          aria-label="Italic"
          title="Italic selection or block (⌘I)"
          @click="toggleMark('italic')"
        >
          <Italic :size="14" :stroke-width="2" />
        </button>
        <button
          type="button"
          class="compact-button"
          :class="{ active: state.selectedUnderline }"
          :aria-pressed="state.selectedUnderline"
          aria-label="Underline"
          title="Underline selection or block (⌘U)"
          @click="toggleMark('underline')"
        >
          <Underline :size="14" :stroke-width="2" />
        </button>
        <div class="font-size-control" role="group" aria-label="Font size">
          <button type="button" aria-label="Decrease font size" @click="stepFontSize(-2)"><Minus :size="11" :stroke-width="2" /></button>
          <span>{{ state.selectedFontSize }}</span>
          <button type="button" aria-label="Increase font size" @click="stepFontSize(2)"><Plus :size="11" :stroke-width="2" /></button>
        </div>
      </template>
      <template v-else-if="state.selectedKind === 'shape'">
        <span class="mini-divider" />
        <label class="color-field" title="Fill color">
          <span>Fill</span>
          <input type="color" :value="state.selectedFill" aria-label="Shape fill color" @change="setFill" />
        </label>
        <label class="color-field" title="Stroke color">
          <span>Stroke</span>
          <input type="color" :value="state.selectedStroke" aria-label="Shape stroke color" @change="setStroke" />
        </label>
      </template>
      <template v-else-if="state.selectedKind === 'media'">
        <span class="mini-divider" />
        <button type="button" class="compact-button" :aria-label="state.selectedMediaPlaying ? 'Pause media' : 'Play media'" :title="state.selectedMediaPlaying ? 'Pause' : 'Play'" @click="toggleMediaPlayback">
          <Pause v-if="state.selectedMediaPlaying" :size="14" :stroke-width="1.8" />
          <Play v-else :size="14" :stroke-width="1.8" />
        </button>
        <button type="button" class="selection-button" :aria-label="`Media fit: ${state.selectedMediaFit ?? 'contain'}`" title="Toggle media fit" @click="toggleMediaFit">
          {{ state.selectedMediaFit === "cover" ? "Cover" : "Contain" }}
        </button>
      </template>
      <span class="mini-divider" />
      <button v-if="state.canGroup" type="button" class="compact-button" aria-label="Group selection" title="Group (⌘G)" @click="editor?.groupSelected()">
        <Group :size="14" :stroke-width="1.8" />
      </button>
      <button v-if="state.canUngroup" type="button" class="compact-button" aria-label="Ungroup selection" title="Ungroup (⇧⌘G)" @click="editor?.ungroupSelected()">
        <Ungroup :size="14" :stroke-width="1.8" />
      </button>
      <button type="button" class="compact-button" aria-label="Duplicate selection" title="Duplicate (⌘D)" @click="editor?.duplicateSelected()">
        <CopyPlus :size="14" :stroke-width="1.8" />
      </button>
      <button type="button" class="compact-button danger" aria-label="Delete selection" title="Delete" @click="editor?.deleteSelected()">
        <Trash2 :size="14" :stroke-width="1.8" />
      </button>
    </div>

    <button
      v-if="!state.presenting && rightCollapsed"
      type="button"
      class="inspector-open"
      aria-label="Open inspector"
      title="Open inspector"
      @click="rightCollapsed = false"
    >
      <ChevronLeft :size="15" :stroke-width="1.8" />
    </button>

    <aside
      v-if="!state.presenting && !rightCollapsed"
      class="inspector-panel"
      aria-label="Selection inspector"
      @keydown.enter="commitInspectorNumber"
    >
      <header class="inspector-head">
        <span>INSPECTOR</span>
        <button type="button" aria-label="Collapse inspector" title="Collapse inspector" @click="rightCollapsed = true">
          <ChevronRight :size="15" :stroke-width="1.8" />
        </button>
      </header>

      <template v-if="state.selectedIds.length === 0">
        <section class="inspector-section">
          <p class="inspector-kicker">SLIDE</p>
          <h3>Slide {{ state.activeSlideIndex + 1 }}</h3>
          <div class="inspector-field">
            <span>Background</span>
            <div class="swatch-grid">
              <button
                v-for="color in backgroundColors"
                :key="color"
                type="button"
                class="background-swatch"
                :class="{ active: state.activeBackground.toLowerCase() === color.toLowerCase() }"
                :style="{ background: color }"
                :aria-label="`Background ${color}`"
                :title="color"
                @click="setSlideBackground(color)"
              >
                <Check v-if="state.activeBackground.toLowerCase() === color.toLowerCase()" :size="12" :stroke-width="2.2" />
              </button>
            </div>
          </div>
          <label class="inspector-field">
            <span>Transition</span>
            <select :value="state.activeTransition" @change="setSlideTransition">
              <option value="none">None</option>
              <option value="fade">Fade</option>
              <option value="slide">Slide</option>
              <option value="zoom">Zoom</option>
              <option value="rise">Rise</option>
              <option value="wipe">Wipe</option>
            </select>
          </label>
          <div class="inspector-meta">1280 × 720 · 16:9</div>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">DECK</p>
          <div class="inspector-meta">{{ state.slides.length }} {{ state.slides.length === 1 ? "slide" : "slides" }} · select an element to inspect it.</div>
        </section>
      </template>

      <template v-else-if="state.selectedKind === 'text' && state.selectedTransform">
        <section class="inspector-section">
          <p class="inspector-kicker">TEXT</p>
          <h3>{{ state.selectedIds.length === 1 ? "Text object" : `${state.selectedIds.length} objects` }}</h3>
          <div v-if="state.selectedTextOverflow" class="inspector-warning" role="status">
            Text is clipped by the frame. Increase H to reveal it.
          </div>
          <label class="inspector-field">
            <span>Variant</span>
            <select :value="state.selectedVariant ?? 'body'" @change="setVariant">
              <option v-for="variant in variants" :key="variant.value" :value="variant.value">{{ variant.label }}</option>
            </select>
          </label>
          <label class="inspector-field">
            <span>Size</span>
            <input :value="state.selectedFontSize" type="number" min="8" max="256" @change="setFontSize" />
          </label>
          <label class="inspector-field">
            <span>Font</span>
            <select :value="state.selectedFontFamily ?? 'sans'" @change="setFontFamily">
              <option v-for="font in fontFamilies" :key="font.value" :value="font.value">{{ font.label }}</option>
            </select>
          </label>
          <label class="inspector-field">
            <span>Color</span>
            <input :value="state.selectedFill" type="color" @input="setFill" />
          </label>
          <label v-if="state.selectedVariant === 'bullet'" class="inspector-field">
            <span>Level</span>
            <input :value="state.selectedBulletLevel" type="number" min="0" max="8" @change="setBulletLevel" />
          </label>
          <div class="inspector-field">
            <span>Text align</span>
            <div class="segmented" role="group" aria-label="Horizontal text alignment">
              <button type="button" :class="{ active: state.selectedHorizontalAlign === 'left' }" aria-label="Align text left" title="Align text left" @click="setTextAlign('horizontal', 'left')">
                <AlignLeft :size="14" :stroke-width="1.8" />
              </button>
              <button type="button" :class="{ active: state.selectedHorizontalAlign === 'center' }" aria-label="Align text center" title="Align text center" @click="setTextAlign('horizontal', 'center')">
                <AlignCenter :size="14" :stroke-width="1.8" />
              </button>
              <button type="button" :class="{ active: state.selectedHorizontalAlign === 'right' }" aria-label="Align text right" title="Align text right" @click="setTextAlign('horizontal', 'right')">
                <AlignRight :size="14" :stroke-width="1.8" />
              </button>
            </div>
          </div>
          <div class="inspector-field">
            <span>Vertical</span>
            <div class="segmented" role="group" aria-label="Vertical text alignment">
              <button type="button" :class="{ active: state.selectedVerticalAlign === 'top' }" aria-label="Align text top" title="Align text top" @click="setTextAlign('vertical', 'top')">
                <AlignStartVertical :size="14" :stroke-width="1.8" />
              </button>
              <button type="button" :class="{ active: state.selectedVerticalAlign === 'middle' }" aria-label="Align text middle" title="Align text middle" @click="setTextAlign('vertical', 'middle')">
                <AlignCenterVertical :size="14" :stroke-width="1.8" />
              </button>
              <button type="button" :class="{ active: state.selectedVerticalAlign === 'bottom' }" aria-label="Align text bottom" title="Align text bottom" @click="setTextAlign('vertical', 'bottom')">
                <AlignEndVertical :size="14" :stroke-width="1.8" />
              </button>
            </div>
          </div>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">LAYOUT</p>
          <div class="inspector-pair">
            <label><span>X</span><input :value="state.selectedTransform.x" type="number" step="1" @change="setTransformField('x', $event)" /></label>
            <label><span>Y</span><input :value="state.selectedTransform.y" type="number" step="1" @change="setTransformField('y', $event)" /></label>
          </div>
          <div class="inspector-pair">
            <label><span>W</span><input :value="state.selectedTransform.width" type="number" min="1" step="1" @change="setTransformField('width', $event)" /></label>
            <label><span>H</span><input :value="state.selectedTransform.height" type="number" min="1" step="1" @change="setTransformField('height', $event)" /></label>
          </div>
          <label class="inspector-field">
            <span>Rotation</span>
            <input :value="state.selectedTransform.rotation" type="number" step="1" @change="setTransformField('rotation', $event)" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">APPEARANCE</p>
          <label class="inspector-field">
            <span>Opacity</span>
            <input :value="Math.round(state.selectedOpacity * 100)" type="number" min="0" max="100" step="1" @change="setOpacity" />
          </label>
        </section>
      </template>

      <template v-else-if="state.selectedKind === 'shape' && state.selectedTransform">
        <section class="inspector-section">
          <p class="inspector-kicker">SHAPE</p>
          <h3>{{ state.selectedIds.length === 1 ? "Shape" : `${state.selectedIds.length} objects` }}</h3>
          <label class="inspector-field">
            <span>Kind</span>
            <select :value="state.selectedShapeKind ?? 'rect'" @change="setShape">
              <option v-for="shape in shapes" :key="shape" :value="shape">{{ shape }}</option>
            </select>
          </label>
          <label class="inspector-field">
            <span>Fill</span>
            <input :value="state.selectedFill" type="color" @input="setFill" />
          </label>
          <label class="inspector-field">
            <span>Stroke</span>
            <input :value="state.selectedStroke" type="color" @input="setStroke" />
          </label>
          <label class="inspector-field">
            <span>Weight</span>
            <input :value="state.selectedStrokeWidth" type="number" min="0" max="100" step="1" @change="setStrokeWidth" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">LAYOUT</p>
          <div class="inspector-pair">
            <label><span>X</span><input :value="state.selectedTransform.x" type="number" step="1" @change="setTransformField('x', $event)" /></label>
            <label><span>Y</span><input :value="state.selectedTransform.y" type="number" step="1" @change="setTransformField('y', $event)" /></label>
          </div>
          <div class="inspector-pair">
            <label><span>W</span><input :value="state.selectedTransform.width" type="number" min="1" step="1" @change="setTransformField('width', $event)" /></label>
            <label><span>H</span><input :value="state.selectedTransform.height" type="number" min="1" step="1" @change="setTransformField('height', $event)" /></label>
          </div>
          <label class="inspector-field">
            <span>Rotation</span>
            <input :value="state.selectedTransform.rotation" type="number" step="1" @change="setTransformField('rotation', $event)" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">APPEARANCE</p>
          <label class="inspector-field">
            <span>Opacity</span>
            <input :value="Math.round(state.selectedOpacity * 100)" type="number" min="0" max="100" step="1" @change="setOpacity" />
          </label>
        </section>
      </template>

      <template v-else-if="state.selectedKind === 'group' && state.selectedTransform">
        <section class="inspector-section">
          <p class="inspector-kicker">GROUP</p>
          <h3>{{ state.selectedIds.length === 1 ? "Group" : `${state.selectedIds.length} objects` }}</h3>
          <div class="inspector-meta">Uniform scale only</div>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">LAYOUT</p>
          <div class="inspector-pair">
            <label><span>X</span><input :value="state.selectedTransform.x" type="number" step="1" @change="setTransformField('x', $event)" /></label>
            <label><span>Y</span><input :value="state.selectedTransform.y" type="number" step="1" @change="setTransformField('y', $event)" /></label>
          </div>
          <div class="inspector-pair">
            <label><span>W</span><input :value="state.selectedTransform.width" type="number" min="1" step="1" @change="setTransformField('width', $event)" /></label>
            <label><span>H</span><input :value="state.selectedTransform.height" type="number" min="1" step="1" @change="setTransformField('height', $event)" /></label>
          </div>
          <label class="inspector-field">
            <span>Rotation</span>
            <input :value="state.selectedTransform.rotation" type="number" step="1" @change="setTransformField('rotation', $event)" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">APPEARANCE</p>
          <label class="inspector-field">
            <span>Opacity</span>
            <input :value="Math.round(state.selectedOpacity * 100)" type="number" min="0" max="100" step="1" @change="setOpacity" />
          </label>
        </section>
      </template>

      <template v-else-if="state.selectedKind === 'image' && state.selectedTransform">
        <section class="inspector-section">
          <p class="inspector-kicker">IMAGE</p>
          <h3>{{ state.selectedIds.length === 1 ? "Image" : `${state.selectedIds.length} objects` }}</h3>
          <label class="inspector-field">
            <span>Fit</span>
            <select
              :value="state.selectedImageFit ?? 'contain'"
              :disabled="state.imageCropping || Boolean(state.selectedImageCrop)"
              @change="setImageFit"
            >
              <option value="contain">Contain</option>
              <option value="cover">Cover</option>
            </select>
          </label>
          <div v-if="state.imageCropping" class="inspector-button-row">
            <button type="button" class="inspector-button" @click="commitImageCrop">Done</button>
            <button type="button" class="inspector-button" @click="cancelImageCrop">Cancel</button>
          </div>
          <template v-else>
            <button
              type="button"
              class="inspector-button"
              :disabled="!state.imageCropAvailable"
              @click="startImageCrop"
            >
              <Crop :size="13" :stroke-width="1.8" aria-hidden="true" />
              Crop image
            </button>
            <button
              v-if="state.selectedImageCrop"
              type="button"
              class="inspector-button"
              @click="resetImageCrop"
            >
              Reset crop
            </button>
          </template>
          <div class="inspector-meta">
            {{ state.imageCropping ? "Drag the corners or the crop area. Enter applies, Escape cancels." : state.selectedImageCrop ? "Cropped" : "Full image" }}
          </div>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">LAYOUT</p>
          <div class="inspector-pair">
            <label><span>X</span><input :value="state.selectedTransform.x" type="number" step="1" @change="setTransformField('x', $event)" /></label>
            <label><span>Y</span><input :value="state.selectedTransform.y" type="number" step="1" @change="setTransformField('y', $event)" /></label>
          </div>
          <div class="inspector-pair">
            <label><span>W</span><input :value="state.selectedTransform.width" type="number" min="1" step="1" @change="setTransformField('width', $event)" /></label>
            <label><span>H</span><input :value="state.selectedTransform.height" type="number" min="1" step="1" @change="setTransformField('height', $event)" /></label>
          </div>
          <label class="inspector-field">
            <span>Rotation</span>
            <input :value="state.selectedTransform.rotation" type="number" step="1" @change="setTransformField('rotation', $event)" />
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">APPEARANCE</p>
          <label class="inspector-field">
            <span>Opacity</span>
            <input :value="Math.round(state.selectedOpacity * 100)" type="number" min="0" max="100" step="1" @change="setOpacity" />
          </label>
        </section>
      </template>

      <template v-else-if="state.selectedKind === 'media' && state.selectedTransform">
        <section class="inspector-section">
          <p class="inspector-kicker">MEDIA</p>
          <h3>{{ state.selectedMediaKind === "audio" ? "Audio" : "Video" }}</h3>
          <div class="inspector-meta media-source">{{ state.selectedMediaSrc }}</div>
          <button v-if="state.selectedMediaControls" type="button" class="inspector-button" @click="toggleMediaPlayback">
            <Pause v-if="state.selectedMediaPlaying" :size="14" :stroke-width="1.8" />
            <Play v-else :size="14" :stroke-width="1.8" />
            {{ state.selectedMediaPlaying ? "Pause" : "Play" }}
          </button>
          <label v-if="state.selectedMediaKind === 'video'" class="inspector-field">
            <span>Fit</span>
            <select :value="state.selectedMediaFit ?? 'contain'" @change="setMediaFit">
              <option value="contain">Contain</option>
              <option value="cover">Cover</option>
            </select>
          </label>
          <template v-if="state.selectedMediaKind === 'video'">
            <button type="button" class="inspector-button" @click="triggerPosterUpload">
              <Upload :size="14" :stroke-width="1.8" />
              Upload poster
            </button>
            <button v-if="state.selectedMediaPoster" type="button" class="inspector-button" @click="clearPoster">
              <X :size="14" :stroke-width="1.8" />
              Clear poster
            </button>
          </template>
          <label class="check-field">
            <input type="checkbox" :checked="state.selectedMediaLoop" @change="setMediaToggle('loop', $event)" />
            Loop playback
          </label>
          <label class="check-field">
            <input type="checkbox" :checked="state.selectedMediaAutoplay" @change="setMediaToggle('autoplay', $event)" />
            Autoplay while presenting
          </label>
          <label class="check-field">
            <input type="checkbox" :checked="state.selectedMediaMuted" @change="setMediaToggle('muted', $event)" />
            Muted
          </label>
          <label class="check-field">
            <input type="checkbox" :checked="state.selectedMediaControls" @change="setMediaToggle('controls', $event)" />
            Show playback controls
          </label>
        </section>
        <section class="inspector-section">
          <p class="inspector-kicker">LAYOUT</p>
          <div class="inspector-pair">
            <label><span>X</span><input :value="state.selectedTransform.x" type="number" step="1" @change="setTransformField('x', $event)" /></label>
            <label><span>Y</span><input :value="state.selectedTransform.y" type="number" step="1" @change="setTransformField('y', $event)" /></label>
          </div>
          <div class="inspector-pair">
            <label><span>W</span><input :value="state.selectedTransform.width" type="number" min="1" step="1" @change="setTransformField('width', $event)" /></label>
            <label><span>H</span><input :value="state.selectedTransform.height" type="number" min="1" step="1" @change="setTransformField('height', $event)" /></label>
          </div>
          <label class="inspector-field">
            <span>Rotation</span>
            <input :value="state.selectedTransform.rotation" type="number" step="1" @change="setTransformField('rotation', $event)" />
          </label>
        </section>
      </template>

      <template v-else>
        <section class="inspector-section">
          <p class="inspector-kicker">SELECTION</p>
          <h3>{{ state.selectedIds.length }} objects</h3>
          <div class="inspector-meta">Use the selection toolbar or right-click menu for arrange, align, duplicate and delete.</div>
        </section>
      </template>
    </aside>

    <div v-if="!state.presenting" class="notes-shell">
      <button v-if="!notesDockOpen" type="button" class="notes-reopen" aria-label="Open speaker notes" title="Open speaker notes" @click="setNotesDock(true)">
        <NotebookPen :size="13" :stroke-width="1.8" />
        Notes
      </button>
      <section v-else class="notes-dock" aria-label="Speaker notes">
        <header class="notes-head">
          <span>SPEAKER NOTES</span>
          <span class="notes-slide">Slide {{ state.activeSlideIndex + 1 }}</span>
          <button type="button" aria-label="Collapse speaker notes" title="Collapse speaker notes" @click="setNotesDock(false)">
            <ChevronDown :size="14" :stroke-width="1.8" />
          </button>
        </header>
        <textarea
          v-model="notesDraft"
          class="notes-input"
          placeholder="Write the talk track for this slide..."
          @focus="focusNotes"
          @blur="commitNotes"
        />
      </section>
    </div>

    <div v-if="!state.presenting" class="zoom-controls" role="group" aria-label="Zoom">
      <button type="button" aria-label="Zoom out" title="Zoom out" @click="editor?.zoomBy(0.8)">
        <Minus :size="13" :stroke-width="2" />
      </button>
      <span class="zoom-value" aria-live="polite">{{ state.zoomPercent }}%</span>
      <button type="button" aria-label="Zoom in" title="Zoom in" @click="editor?.zoomBy(1.25)">
        <Plus :size="13" :stroke-width="2" />
      </button>
      <button type="button" class="zoom-fit" aria-label="Fit slide" title="Fit slide (⌘0)" @click="editor?.fitView()">Fit</button>
    </div>

    <div
      v-if="state.contextMenu && !state.presenting"
      class="context-backdrop"
      @pointerdown="closeContextMenu"
    />
    <div
      v-if="state.contextMenu && !state.presenting"
      ref="contextMenuEl"
      v-menu
      class="presentation-context-menu"
      role="menu"
      :aria-label="state.contextMenu.kind === 'object' ? 'Object actions' : 'Slide actions'"
      :style="contextMenuStyle"
      @keydown.esc.stop.prevent="closeContextMenu"
      @keydown.tab.stop.prevent="closeContextMenu"
    >
      <template v-if="state.contextMenu.kind === 'object' && state.selectedIds.length > 0">
        <button type="button" role="menuitem" @click="runContextAction('duplicate')">
          <CopyPlus :size="14" :stroke-width="1.8" aria-hidden="true" />
          Duplicate
          <kbd>⌘D</kbd>
        </button>
        <button v-if="state.canGroup" type="button" role="menuitem" @click="runContextAction('group')">
          <Group :size="14" :stroke-width="1.8" aria-hidden="true" />
          Group
          <kbd>⌘G</kbd>
        </button>
        <button v-if="state.canUngroup" type="button" role="menuitem" @click="runContextAction('ungroup')">
          <Ungroup :size="14" :stroke-width="1.8" aria-hidden="true" />
          Ungroup
          <kbd>⇧⌘G</kbd>
        </button>
        <hr />
        <p class="menu-caption">
          {{ state.selectedIds.length > 1 ? "ALIGN TO SELECTION" : "ALIGN TO SLIDE" }}
        </p>
        <div class="context-align-grid" role="group" :aria-label="state.selectedIds.length > 1 ? 'Align to selection' : 'Align to slide'">
          <button type="button" role="menuitem" aria-label="Align left" title="Align left" @click="runContextAction('align-left')">
            <AlignLeft :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
          <button type="button" role="menuitem" aria-label="Align center" title="Align center" @click="runContextAction('align-center')">
            <AlignCenter :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
          <button type="button" role="menuitem" aria-label="Align right" title="Align right" @click="runContextAction('align-right')">
            <AlignRight :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
          <button type="button" role="menuitem" aria-label="Align top" title="Align top" @click="runContextAction('align-top')">
            <AlignStartVertical :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
          <button type="button" role="menuitem" aria-label="Align middle" title="Align middle" @click="runContextAction('align-middle')">
            <AlignCenterVertical :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
          <button type="button" role="menuitem" aria-label="Align bottom" title="Align bottom" @click="runContextAction('align-bottom')">
            <AlignEndVertical :size="14" :stroke-width="1.8" aria-hidden="true" />
          </button>
        </div>
        <template v-if="state.selectedIds.length > 2">
          <button type="button" role="menuitem" @click="runContextAction('distribute-horizontal')">
            Distribute horizontally
          </button>
          <button type="button" role="menuitem" @click="runContextAction('distribute-vertical')">
            Distribute vertically
          </button>
        </template>
        <hr />
        <button type="button" role="menuitem" @click="runContextAction('front')">
          <BringToFront :size="14" :stroke-width="1.8" aria-hidden="true" />
          Bring to front
        </button>
        <button type="button" role="menuitem" :disabled="state.selectedIds.length > 1" @click="runContextAction('forward')">
          <ArrowUp :size="14" :stroke-width="1.8" aria-hidden="true" />
          Bring forward
        </button>
        <button type="button" role="menuitem" :disabled="state.selectedIds.length > 1" @click="runContextAction('backward')">
          <ArrowDown :size="14" :stroke-width="1.8" aria-hidden="true" />
          Send backward
        </button>
        <button type="button" role="menuitem" @click="runContextAction('back')">
          <SendToBack :size="14" :stroke-width="1.8" aria-hidden="true" />
          Send to back
        </button>
        <hr />
        <button type="button" role="menuitem" class="danger" @click="runContextAction('delete')">
          <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
          Delete
          <kbd>⌫</kbd>
        </button>
      </template>
      <template v-else>
        <button type="button" role="menuitem" @click="runContextAction('duplicate-slide')">
          <Copy :size="14" :stroke-width="1.8" aria-hidden="true" />
          Duplicate slide
        </button>
        <button type="button" role="menuitem" class="danger" :disabled="!state.canDeleteSlide" @click="runContextAction('delete-slide')">
          <Trash2 :size="14" :stroke-width="1.8" aria-hidden="true" />
          Delete slide
        </button>
      </template>
    </div>

    <div v-if="!state.presenting" class="slide-status">
      {{ state.activeSlideIndex + 1 }} / {{ state.slides.length }} · {{ state.selectedIds.length }} selected · drag to move · double-click text to edit
    </div>

    <div v-if="state.presenting && controlsVisible" class="presenting-hint" @click="editor?.stopPresentation()">
      ← → / Space navigate · S notes · L laser · F fullscreen · Esc exit
    </div>

    <div
      v-if="state.presenting"
      ref="presentingControls"
      class="presenting-controls"
      :class="{ 'controls-hidden': !controlsVisible && !notesOpen }"
      :inert="!controlsVisible && !notesOpen"
      role="toolbar"
      aria-label="Presentation controls"
      @pointerenter="handlePresentingFocus"
      @pointerleave="schedulePresenterHide"
      @focusin="handlePresentingFocus"
      @focusout="handlePresentingBlur"
    >
      <button type="button" aria-label="Previous slide" title="Previous slide" @click="editor?.previousSlide()">
        <ChevronLeft :size="17" :stroke-width="1.8" />
      </button>
      <span class="presenting-count">{{ state.activeSlideIndex + 1 }} / {{ state.slides.length }}</span>
      <button type="button" aria-label="Next slide" title="Next slide" @click="editor?.nextSlide()">
        <ChevronRight :size="17" :stroke-width="1.8" />
      </button>
      <button type="button" :class="{ active: laser }" :aria-pressed="laser" aria-label="Laser pointer" title="Laser pointer (L)" @click="toggleLaser">
        <MousePointer2 :size="16" :stroke-width="1.8" />
      </button>
      <button type="button" :class="{ active: notesOpen }" :aria-pressed="notesOpen" aria-label="Speaker notes" title="Speaker notes (S)" @click="toggleNotes">
        <NotebookPen :size="16" :stroke-width="1.8" />
      </button>
      <button type="button" aria-label="Toggle fullscreen" title="Fullscreen (F)" @click="toggleFullscreen">
        <Maximize :size="16" :stroke-width="1.8" />
      </button>
      <button type="button" aria-label="Exit presentation" title="Exit presentation" @click="editor?.stopPresentation()">
        <X :size="17" :stroke-width="1.8" />
      </button>
    </div>

    <aside v-if="state.presenting && notesOpen" class="presenter-notes" aria-label="Speaker notes">
      <p>SPEAKER NOTES</p>
      <div>{{ state.activeNotes || "No notes for this slide." }}</div>
    </aside>

    <div
      v-if="state.presenting && laser && laserPoint.visible"
      class="laser-dot"
      :style="{ left: `${laserPoint.x}px`, top: `${laserPoint.y}px` }"
    />

    <PromptDialog
      v-model:open="urlDialogOpen"
      v-model:value="urlDialogValue"
      :title="urlDialogTitle"
      label="URL"
      placeholder="https://…"
      confirm-label="Add"
      :anchor="urlDialogAnchor"
      requires-value
      @confirm="confirmUrlDialog"
    />
  </div>
</template>

<style scoped>
.presentation-surface {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: var(--color-linen);
}
.presentation-surface.presenting {
  background: var(--color-slate-hollow);
}
.pixi-host {
  position: absolute;
  inset: 0;
}
.file-input {
  display: none;
}
.media-upload-notice {
  position: absolute;
  left: 50%;
  bottom: calc(52px + var(--safe-area-bottom));
  transform: translateX(-50%);
  z-index: 10;
  max-width: min(520px, calc(100% - 40px));
  padding: 8px 14px;
  border: 1px solid var(--color-mist);
  border-radius: 999px;
  background: var(--color-surface-glow);
  color: var(--color-forest-ink);
  font-family: var(--font-mono);
  font-size: 9px;
  box-shadow: 0 8px 24px rgb(10 29 8 / 10%);
}
.presentation-bar {
  position: absolute;
  top: 14px;
  left: 188px;
  right: 304px;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 5px 8px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-bone);
  z-index: 4;
}
.presentation-surface.rail-collapsed .presentation-bar {
  left: 58px;
}
.presentation-surface.inspector-collapsed .presentation-bar {
  right: 58px;
}
.presentation-bar .icon-tool.active {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.presentation-bar .present {
  margin-left: auto;
}
.split {
  display: flex;
  align-items: center;
  gap: 0;
}
.split > .icon-tool {
  width: 26px;
  border-radius: 999px 4px 4px 999px;
}
.split-caret {
  width: 15px;
  padding: 0;
  height: 28px;
  display: grid;
  place-items: center;
  border-radius: 4px 999px 999px 4px;
  color: var(--color-sage-gray);
}
.split-caret:hover {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.rail-toggle {
  position: absolute;
  top: 16px;
  left: 144px;
  z-index: 6;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--color-mist);
  background: var(--color-bone);
  color: var(--color-sage-gray);
}
.presentation-surface.rail-collapsed .rail-toggle {
  left: 20px;
}
.rail-add {
  position: absolute;
  left: 20px;
  bottom: calc(42px + var(--safe-area-bottom));
  z-index: 6;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--color-mist);
  background: var(--color-bone);
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.03em;
}
.rail-add:hover {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.group {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
.icon-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 28px;
  padding: 0;
}
.menu-control {
  position: relative;
  flex: none;
}
.inline-menu {
  position: absolute;
  top: 36px;
  left: 0;
  z-index: 8;
  min-width: 176px;
  padding: 6px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
  box-shadow: 0 10px 28px rgb(10 29 8 / 12%);
}
.inline-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  text-align: left;
  border-radius: var(--radius-md);
  padding: 0 8px;
}
.inline-menu button:hover {
  background: var(--color-bone);
}
.inline-menu button.danger,
.presentation-context-menu button.danger {
  color: var(--color-crimson-specimen);
}
.inline-menu button kbd,
.presentation-context-menu button kbd {
  margin-left: auto;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
}
.inline-menu.align-right {
  left: auto;
  right: 0;
}
.menu-caption {
  margin: 4px 8px 6px;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 8px;
  letter-spacing: 0.08em;
}
.inline-menu hr,
.presentation-context-menu hr {
  height: 1px;
  margin: 5px 6px;
  border: 0;
  background: var(--color-mist);
}
.selection-bar {
  position: absolute;
  z-index: 7;
  display: flex;
  align-items: center;
  gap: 3px;
  max-width: calc(100% - 16px);
  padding: 4px 6px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
  box-shadow: 0 10px 28px rgb(10 29 8 / 12%);
}
.selection-count {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 4px;
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
}
.mini-divider {
  width: 1px;
  height: 18px;
  margin: 0 2px;
  background: var(--color-mist);
  flex: none;
}
.selection-button,
.compact-button {
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0 7px;
  border-radius: var(--radius-md);
  color: var(--color-olive-press);
  font-size: 10px;
}
.compact-button {
  width: 26px;
  padding: 0;
}
.selection-button:hover,
.compact-button:hover {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.compact-button.active {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.compact-button.danger {
  color: var(--color-crimson-specimen);
}
.selection-menu {
  top: 32px;
}
.font-size-control {
  display: inline-flex;
  align-items: center;
  height: 26px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  overflow: hidden;
}
.font-size-control button {
  width: 22px;
  height: 24px;
  padding: 0;
  border-radius: 0;
  display: grid;
  place-items: center;
  color: var(--color-sage-gray);
}
.font-size-control span {
  min-width: 24px;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 9px;
  color: var(--color-forest-ink);
}
.color-field {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 8px;
  text-transform: uppercase;
}
.color-field input {
  width: 22px;
  height: 22px;
  padding: 1px;
  border: 1px solid var(--color-mist);
  border-radius: 4px;
  background: var(--color-linen);
}
.context-backdrop {
  position: absolute;
  inset: 0;
  z-index: 9;
}
.presentation-context-menu {
  position: absolute;
  z-index: 10;
  width: 216px;
  max-height: calc(100% - 72px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 6px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-surface-glow);
  box-shadow: 0 14px 36px rgb(10 29 8 / 16%);
}
.presentation-context-menu button {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border-radius: var(--radius-md);
  text-align: left;
  color: var(--color-forest-ink);
  font-size: 11px;
}
.presentation-context-menu button:hover {
  background: var(--color-eucalyptus);
}
.context-align-grid {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 2px;
  padding: 0 2px 4px;
}
.presentation-context-menu .context-align-grid button {
  justify-content: center;
  padding: 0;
}
.background-swatch {
  width: 19px;
  height: 19px;
  padding: 0 !important;
  display: grid;
  place-items: center;
  border: 1px solid rgb(10 29 8 / 18%) !important;
  border-radius: 50%;
  color: var(--color-linen);
}
.background-swatch:hover {
  transform: scale(1.08);
}
.background-swatch.active {
  outline: 2px solid var(--color-deep-teal);
  outline-offset: 1px;
}
button.present {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  background: var(--color-forest-ink);
  color: var(--color-linen);
  padding: 0 16px;
}
button {
  border: 1px solid transparent;
  background: transparent;
  color: var(--color-olive-press);
  font: inherit;
  font-size: 11px;
  height: 28px;
  border-radius: 999px;
  padding: 0 9px;
  cursor: pointer;
  white-space: nowrap;
}
button:hover {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
button:disabled {
  opacity: 0.35;
  cursor: default;
}
button.present:hover {
  background: var(--color-olive-press);
}
.divider {
  width: 1px;
  height: 20px;
  background: var(--color-mist);
  flex: none;
}
.inspector-panel {
  position: absolute;
  top: 14px;
  right: 14px;
  bottom: 44px;
  width: 278px;
  z-index: 5;
  display: block;
  overflow-y: auto;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-bone);
}
.inspector-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 40px;
  padding: 0 12px;
  border-bottom: 1px solid var(--color-mist);
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
}
.inspector-head button {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 50%;
  color: var(--color-sage-gray);
}
.inspector-head button:hover {
  background: var(--color-eucalyptus);
}
.inspector-section {
  display: grid;
  gap: 9px;
  padding: 14px;
  border-bottom: 1px solid var(--color-mist);
}
.inspector-kicker {
  margin: 0;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
}
.inspector-section h3 {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 18px;
  font-weight: 500;
  letter-spacing: -0.01em;
  color: var(--color-forest-ink);
}
.inspector-meta {
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.03em;
}
.inspector-field {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}
.inspector-field input,
.inspector-field select,
.inspector-pair input {
  width: 100%;
  height: 30px;
  padding: 0 7px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 11px;
  text-transform: none;
}
.inspector-field input[type="color"] {
  width: 40px;
  padding: 2px;
}
.inspector-pair {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.inspector-pair label {
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr);
  align-items: center;
  gap: 4px;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 9px;
}
.swatch-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.inspector-warning {
  padding: 7px 9px;
  border: 1px solid color-mix(in srgb, var(--color-crimson-specimen) 35%, transparent);
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-crimson-specimen) 7%, transparent);
  color: var(--color-crimson-specimen);
  font-size: 11px;
  line-height: 1.45;
}
.inspector-button {
  width: 100%;
  height: 30px;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px solid var(--color-mist) !important;
  border-radius: var(--radius-md) !important;
  background: var(--color-linen) !important;
  color: var(--color-forest-ink);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.03em;
}
.inspector-button:hover {
  background: var(--color-eucalyptus) !important;
}
.inspector-button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.inspector-button-row {
  display: flex;
  gap: 6px;
}
.inspector-button.danger {
  color: var(--color-crimson-specimen) !important;
}
.segmented {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
}
.segmented button {
  width: 28px;
  height: 24px;
  padding: 0;
  display: grid;
  place-items: center;
  border-radius: calc(var(--radius-md) - 1px);
  color: var(--color-sage-gray);
}
.segmented button:hover {
  background: var(--color-bone);
  color: var(--color-forest-ink);
}
.segmented button.active {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.notes-shell {
  position: absolute;
  left: 188px;
  right: 304px;
  bottom: calc(38px + var(--safe-area-bottom));
  z-index: 4;
}
.presentation-surface.rail-collapsed .notes-shell {
  left: 20px;
}
.presentation-surface.inspector-collapsed .notes-shell {
  right: 58px;
}
.notes-dock {
  display: grid;
  gap: 4px;
  height: 112px;
  padding: 8px 10px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-lg);
  background: var(--color-bone);
  box-shadow: 0 8px 24px rgb(10 29 8 / 8%);
}
.notes-head {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--color-sage-mist);
  font-family: var(--font-mono);
  font-size: 8px;
  letter-spacing: 0.07em;
}
.notes-head button {
  margin-left: auto;
  width: 24px;
  height: 22px;
  padding: 0;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: var(--color-sage-gray);
}
.notes-slide {
  color: var(--color-sage-mist);
  letter-spacing: 0.02em;
}
.notes-reopen {
  height: 28px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border: 1px solid var(--color-mist);
  border-radius: 999px;
  background: var(--color-bone);
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
}
.notes-input {
  width: 100%;
  min-height: 62px;
  max-height: 70px;
  resize: none;
  padding: 6px 8px;
  border: 1px solid var(--color-mist);
  border-radius: var(--radius-md);
  background: var(--color-linen);
  color: var(--color-forest-ink);
  font: inherit;
  font-size: 12px;
  line-height: 1.45;
}
.zoom-controls {
  position: absolute;
  right: 14px;
  bottom: calc(8px + var(--safe-area-bottom));
  z-index: 6;
  display: flex;
  align-items: center;
  gap: 1px;
  height: 28px;
  padding: 0 4px;
  border: 1px solid var(--color-mist);
  border-radius: 999px;
  background: var(--color-bone);
}
.zoom-controls button {
  min-width: 24px;
  height: 24px;
  padding: 0 6px;
  display: grid;
  place-items: center;
  border-radius: 999px;
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
}
.zoom-controls button:hover {
  background: var(--color-eucalyptus);
  color: var(--color-forest-ink);
}
.zoom-value {
  min-width: 38px;
  text-align: center;
  font-family: var(--font-mono);
  font-size: 9px;
  color: var(--color-forest-ink);
}
.zoom-fit {
  width: auto !important;
}
.media-source {
  word-break: break-all;
  line-height: 1.45;
}
.check-field {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--color-sage-gray);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.02em;
  text-transform: uppercase;
}
.check-field input {
  accent-color: var(--color-deep-teal);
}
.presenter-notes {
  position: absolute;
  left: 22px;
  bottom: calc(clamp(82px, 12vh, 128px) + var(--safe-area-bottom));
  z-index: 8;
  width: min(420px, calc(100% - 44px));
  max-height: min(38vh, 320px);
  overflow-y: auto;
  padding: 12px 14px;
  border: 1px solid rgb(201 213 197 / 35%);
  border-radius: var(--radius-lg);
  background: rgb(42 51 42 / 92%);
  color: var(--color-linen);
  box-shadow: 0 16px 40px rgb(10 29 8 / 28%);
}
.presenter-notes p {
  margin: 0 0 6px;
  color: var(--color-eucalyptus);
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.08em;
}
.presenter-notes div {
  white-space: pre-wrap;
  font-size: 13px;
  line-height: 1.5;
}
.inspector-open {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 6;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid var(--color-mist);
  background: var(--color-bone);
  color: var(--color-sage-gray);
}
.slide-status {
  position: absolute;
  bottom: calc(10px + var(--safe-area-bottom));
  left: 190px;
  font-family: var(--font-mono);
  font-size: 9px;
  color: var(--color-sage-mist);
  letter-spacing: 0.03em;
  text-transform: uppercase;
  pointer-events: none;
}
.presentation-surface.rail-collapsed .slide-status {
  left: 20px;
}
.presenting-hint {
  position: absolute;
  bottom: calc(clamp(24px, 8vh, 88px) + var(--safe-area-bottom));
  left: 50%;
  transform: translateX(-50%);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--color-sage-mist);
  z-index: 4;
  cursor: pointer;
  white-space: nowrap;
}
.presentation-surface.laser {
  cursor: crosshair;
}
.presentation-surface.laser :deep(canvas) {
  cursor: crosshair !important;
}
.presenting-controls {
  position: absolute;
  right: 22px;
  bottom: calc(clamp(18px, 4.5vh, 42px) + var(--safe-area-bottom));
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 5px;
  border: 1px solid rgb(248 249 245 / 15%);
  border-radius: 999px;
  background: rgb(10 29 8 / 72%);
  z-index: 5;
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
  transition: opacity 160ms ease;
}
.presenting-controls.controls-hidden {
  opacity: 0;
  pointer-events: none;
}
.presenting-controls button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  color: var(--color-linen);
  border-radius: 50%;
}
.presenting-controls button:hover,
.presenting-controls button.active {
  background: rgb(201 213 197 / 24%);
  color: var(--color-surface-glow);
}
.presenting-count {
  padding: 0 7px;
  font-family: var(--font-mono);
  font-size: 9px;
  letter-spacing: 0.06em;
  color: var(--color-sage-mist);
}
.laser-dot {
  position: absolute;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: #e11d48;
  box-shadow:
    0 0 0 3px rgb(225 29 72 / 18%),
    0 0 22px 6px rgb(225 29 72 / 55%);
  transform: translate(-50%, -50%);
  pointer-events: none;
  z-index: 6;
}
@media (max-width: 900px) {
  .presentation-bar {
    left: 14px;
    right: 14px;
    flex-wrap: wrap;
    overflow: visible;
  }
  .presentation-bar > * {
    flex: none;
  }
  .presentation-bar .present {
    margin-left: auto;
  }
  .presentation-surface.rail-collapsed .presentation-bar {
    left: 14px;
  }
  .presentation-surface.inspector-collapsed .presentation-bar {
    right: 14px;
  }
  .rail-toggle {
    top: 60px;
    left: 14px;
  }
  .presentation-surface.rail-collapsed .rail-toggle {
    left: 14px;
  }
  .rail-add {
    top: auto;
    bottom: calc(72px + var(--safe-area-bottom));
    left: 14px;
    z-index: 7;
  }
  .presentation-surface.notes-open .rail-add {
    bottom: calc(148px + var(--safe-area-bottom));
  }
  .inspector-panel {
    top: 60px;
    right: 12px;
    bottom: calc(48px + var(--safe-area-bottom));
    left: 12px;
    width: auto;
    z-index: 8;
  }
  .inspector-open {
    top: 60px;
    right: 12px;
  }
  .notes-shell {
    left: 12px;
    right: 12px;
    bottom: calc(36px + var(--safe-area-bottom));
    z-index: 6;
  }
  .notes-dock {
    height: 96px;
  }
  .slide-status {
    left: 16px;
    bottom: calc(8px + var(--safe-area-bottom));
    max-width: calc(100% - 170px);
    overflow: hidden;
    font-size: 8px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .presentation-surface.rail-collapsed .slide-status {
    left: 16px;
  }
  .presenting-controls {
    right: 12px;
    bottom: calc(16px + var(--safe-area-bottom));
  }
}
</style>
