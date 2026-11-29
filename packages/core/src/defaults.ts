import type {
  Attachment,
  CanvasBlock,
  CanvasGroupBlock,
  CanvasShapeBlock,
  CanvasTextBlock,
  CanvasImageBlock,
  CanvasMediaBlock,
  DatabaseData,
  DatabaseBlock,
  DeltaOp,
  Field,
  FlowBlock,
  Page,
  TextFlowBlock,
  View,
} from "./schema.js";
import { newBlockId } from "./ids.js";

export const SCHEMA_VERSION = 1 as const;
export const PRESENTATION_WIDTH = 1280;
export const PRESENTATION_HEIGHT = 720;

export interface BlockDefault {
  type: string;
  props?: Record<string, unknown>;
  text?: DeltaOp[];
}

export function emptyText(): DeltaOp[] {
  return [];
}

export function paragraphBlock(
  id: string = newBlockId(),
  text: DeltaOp[] = emptyText(),
): TextFlowBlock {
  return {
    id,
    type: "paragraph",
    v: 1,
    props: { align: "left" },
    text,
    children: [],
  };
}

export function flowBlockDefaults(type: string): BlockDefault {
  switch (type) {
    case "paragraph":
    case "heading1":
    case "heading2":
    case "heading3":
    case "bulleted":
    case "numbered":
    case "quote":
    case "code":
    case "todo":
      return { type, props: { align: "left" } };
    case "divider":
      return { type, props: {} };
    case "container":
      return { type, props: { role: "section" } };
    case "database":
      return { type, props: {} };
    default:
      return { type, props: {} };
  }
}

export function defaultDatabaseData(id: string = "main"): DatabaseData {
  return {
    id,
    name: "Untitled database",
    fields: [
      { id: "name", name: "Name", type: "text", config: {} },
      {
        id: "status",
        name: "Status",
        type: "singleSelect",
        config: {
          options: [
            { id: "todo", label: "Todo", color: "#9CA3AF" },
            { id: "in-progress", label: "In Progress", color: "#F59E0B" },
            { id: "done", label: "Done", color: "#10B981" },
          ],
        },
      },
    ],
    rows: [],
    views: [defaultGridView("grid")],
  };
}

export function defaultGridView(id: string = "grid"): View {
  return {
    id,
    name: "Grid",
    type: "grid",
    config: {
      visibleFieldIds: ["name", "status"],
      filters: { op: "and", rules: [] },
      sorts: [],
      searchText: "",
      fieldWidths: {},
    },
  };
}

export function defaultField(): Field {
  return { id: newBlockId(), name: "Field", type: "text", config: {} };
}

export function defaultView(fieldIds: string[]): View {
  return {
    id: newBlockId(),
    name: "Grid",
    type: "grid",
    config: {
      visibleFieldIds: [...fieldIds],
      filters: { op: "and", rules: [] },
      sorts: [],
      searchText: "",
      fieldWidths: {},
    },
  };
}

export function defaultDatabaseBlock(id: string = "block-default"): DatabaseBlock {
  return {
    id,
    type: "database",
    v: 1,
    props: defaultDatabaseData("main"),
    children: [],
  };
}

export function defaultPresentationPage(id: string = "slide-1"): Page {
  return {
    id,
    type: "page",
    v: 1,
    props: { background: "#fdfefb" },
    children: [],
  };
}

export function defaultCanvasTextBlock(): CanvasTextBlock {
  return {
    id: newBlockId(),
    type: "text",
    v: 1,
    transform: {
      x: 120,
      y: 120,
      width: 480,
      height: 160,
      rotation: 0,
      flipX: false,
      flipY: false,
    },
    style: { fill: "#0a1d08", opacity: 1 },
    props: {
      variant: "body",
      bulletLevel: 0,
      verticalAlign: "top",
      horizontalAlign: "left",
      fontSize: 24,
      fontFamily: "sans",
    },
    text: emptyText(),
    children: [],
  };
}

export function defaultCanvasShapeBlock(): CanvasShapeBlock {
  return {
    id: newBlockId(),
    type: "shape",
    v: 1,
    transform: {
      x: 320,
      y: 180,
      width: 320,
      height: 180,
      rotation: 0,
      flipX: false,
      flipY: false,
    },
    style: {
      fill: "#eff2e8",
      stroke: "#6b7860",
      strokeWidth: 2,
      opacity: 1,
    },
    props: { shapeKind: "rect" },
    children: [],
  };
}

export function defaultCanvasImageBlock(): CanvasImageBlock {
  return {
    id: newBlockId(),
    type: "image",
    v: 1,
    transform: {
      x: 240,
      y: 120,
      width: 640,
      height: 360,
      rotation: 0,
      flipX: false,
      flipY: false,
    },
    style: { opacity: 1 },
    props: { src: "", fit: "contain" },
    children: [],
  };
}

export function defaultCanvasMediaBlock(
  mediaKind: "video" | "audio",
  src: string,
): CanvasMediaBlock {
  const audio = mediaKind === "audio";
  return {
    id: newBlockId(),
    type: "media",
    v: 1,
    transform: {
      x: audio ? 260 : 240,
      y: audio ? 520 : 120,
      width: audio ? 560 : 640,
      height: audio ? 120 : 360,
      rotation: 0,
      flipX: false,
      flipY: false,
    },
    style: { fill: "#eff2e8", stroke: "#c5ccb6", strokeWidth: 1, opacity: 1 },
    props: {
      src,
      mediaKind,
      fit: "contain",
      loop: false,
      autoplay: false,
      muted: true,
      controls: true,
      poster: "",
    },
    children: [],
  };
}

export function defaultCanvasGroupBlock(
  transform: CanvasBlock["transform"],
  naturalWidth: number,
  naturalHeight: number,
): CanvasGroupBlock {
  return {
    id: newBlockId(),
    type: "group",
    v: 1,
    transform,
    style: { opacity: 1 },
    props: { naturalWidth, naturalHeight },
    children: [],
  };
}

export function seedOptions(): { todo: string[]; inProgress: string[]; done: string[] } {
  return {
    todo: ["todo", "in-progress", "done"],
    inProgress: ["todo", "in-progress", "done"],
    done: ["todo", "in-progress", "done"],
  };
}

export function createSeedDatabase(id: string = "block-default"): DatabaseBlock {
  return defaultDatabaseBlock(id);
}

export function createSeedDocument(): FlowBlock[] {
  return [paragraphBlock("block-default")];
}

export function createSeedPresentation(): Page[] {
  return [defaultPresentationPage("slide-1")];
}

export function cloneCanvasBlock(block: CanvasBlock, offset = { x: 16, y: 16 }): CanvasBlock {
  if (block.type === "group") {
    return {
      ...cloneCanvasGroup(block, offset),
    };
  }
  if (block.type === "text") {
    return {
      ...block,
      id: newBlockId(),
      transform: { ...block.transform, x: block.transform.x + offset.x, y: block.transform.y + offset.y },
      text: block.text.map((op) => ({ ...op, attributes: op.attributes ? { ...op.attributes } : undefined })),
    };
  }
  if (block.type === "shape") {
    return {
      ...block,
      id: newBlockId(),
      transform: { ...block.transform, x: block.transform.x + offset.x, y: block.transform.y + offset.y },
    };
  }
  return {
    ...block,
    id: newBlockId(),
    transform: { ...block.transform, x: block.transform.x + offset.x, y: block.transform.y + offset.y },
  };
}

function cloneCanvasGroup(
  group: CanvasGroupBlock,
  offset: { x: number; y: number },
): CanvasGroupBlock {
  return {
    ...group,
    id: newBlockId(),
    transform: {
      ...group.transform,
      x: group.transform.x + offset.x,
      y: group.transform.y + offset.y,
    },
    children: group.children.map((child) => cloneCanvasBlock(child, { x: 0, y: 0 })),
  };
}

export type { Attachment };
