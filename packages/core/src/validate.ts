import type {
  Attachment,
  BlockId,
  CanvasBlock,
  CanvasCrop,
  CanvasGroupBlock,
  CanvasMediaBlock,
  CanvasStyle,
  CanvasTextBlock,
  CellValue,
  ConditionalColorRule,
  DatabaseBlock,
  DatabaseData,
  DeltaOp,
  DocumentKind,
  DocumentSnapshot,
  Field,
  FieldType,
  FilterGroup,
  FilterOperator,
  FilterRule,
  FlowBlock,
  Manifest,
  Page,
  PageTextVariant,
  RootBlock,
  SlideTransition,
  Row,
  SortSpec,
  TextFlowType,
  TextMarks,
  Transform,
  View,
  CanvasShapeBlock,
} from "./schema.js";
import { isSeedId, isUuid } from "./ids.js";

export class SchemaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaValidationError";
  }
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const URL_PATTERN = /^https?:\/\/.+/i;

function fail(message: string): never {
  throw new SchemaValidationError(message);
}

function checkString(value: unknown, path: string, required = true): string {
  if (typeof value !== "string" || (required && value.length === 0)) {
    fail(`${path} must be a non-empty string`);
  }
  return value;
}

function checkOptionalString(value: unknown, path: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") fail(`${path} must be a string`);
  return value;
}

function checkNumber(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(`${path} must be a finite number`);
  }
  return value;
}

function checkBool(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") fail(`${path} must be a boolean`);
  return value;
}

function checkId(value: unknown, path: string): BlockId {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    fail(`${path} must be a valid ID`);
  }
  return value;
}

function checkColor(value: unknown, path: string): string {
  if (typeof value !== "string" || !COLOR_PATTERN.test(value)) {
    fail(`${path} must be #RRGGBB`);
  }
  return value;
}

function checkVersion(value: unknown, path: string): 1 {
  if (value !== 1) fail(`${path} must equal 1`);
  return value;
}

function checkObject(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(`${path} must be an object`);
  }
  return value as Record<string, unknown>;
}

function checkArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(`${path} must be an array`);
  return value;
}

function requireKeys(obj: Record<string, unknown>, keys: readonly string[], path: string) {
  for (const key of keys) {
    if (!(key in obj)) fail(`${path}.${key} is required`);
  }
}

function forbidUnknownKeys(obj: Record<string, unknown>, keys: readonly string[], path: string) {
  for (const key of Object.keys(obj)) {
    if (!keys.includes(key)) fail(`${path}.${key} is unknown`);
  }
}

function checkTextMarks(value: unknown, path: string): TextMarks | undefined {
  if (value === undefined || value === null) return undefined;
  const marks = checkObject(value, path);
  const allowed = [
    "bold",
    "italic",
    "underline",
    "strike",
    "code",
    "link",
    "color",
    "fontSize",
  ] as const;
  for (const key of Object.keys(marks)) {
    if (!allowed.includes(key as (typeof allowed)[number])) {
      fail(`${path}.${key} is unknown`);
    }
  }
  const result: TextMarks = {};
  if (marks.bold !== undefined) {
    if (marks.bold !== true) fail(`${path}.bold must be true`);
    result.bold = true;
  }
  if (marks.italic !== undefined) {
    if (marks.italic !== true) fail(`${path}.italic must be true`);
    result.italic = true;
  }
  if (marks.underline !== undefined) {
    if (marks.underline !== true) fail(`${path}.underline must be true`);
    result.underline = true;
  }
  if (marks.strike !== undefined) {
    if (marks.strike !== true) fail(`${path}.strike must be true`);
    result.strike = true;
  }
  if (marks.code !== undefined) {
    if (marks.code !== true) fail(`${path}.code must be true`);
    result.code = true;
  }
  if (marks.link !== undefined) {
    if (typeof marks.link !== "string" || !URL_PATTERN.test(marks.link)) {
      fail(`${path}.link must be an http(s) URL`);
    }
    result.link = marks.link;
  }
  if (marks.color !== undefined) result.color = checkColor(marks.color, `${path}.color`);
  if (marks.fontSize !== undefined) {
    const size = marks.fontSize;
    if (typeof size !== "number" || !Number.isInteger(size) || size < 8 || size > 256) {
      fail(`${path}.fontSize must be an integer 8..256`);
    }
    result.fontSize = size;
  }
  return Object.keys(result).length === 0 ? undefined : result;
}

export function checkDelta(value: unknown, path: string): DeltaOp[] {
  const ops = checkArray(value, path);
  return ops.map((op, index) => {
    const item = checkObject(op, `${path}[${index}]`);
    requireKeys(item, ["insert"], `${path}[${index}]`);
    const insert = item.insert;
    if (typeof insert !== "string") fail(`${path}[${index}].insert must be a string`);
    const result: DeltaOp = { insert };
    if (item.attributes !== undefined) {
      result.attributes = checkTextMarks(item.attributes, `${path}[${index}].attributes`);
    }
    return result;
  });
}

function checkAlign(value: unknown, path: string): "left" | "center" | "right" {
  if (value !== "left" && value !== "center" && value !== "right") {
    fail(`${path} must be left, center, or right`);
  }
  return value;
}

function checkCanvasStyle(value: unknown, path: string): CanvasStyle {
  const style = checkObject(value, path);
  forbidUnknownKeys(style, ["fill", "stroke", "strokeWidth", "opacity"], path);
  const opacity = checkNumber(style.opacity, `${path}.opacity`);
  if (opacity < 0 || opacity > 1) {
    fail(`${path}.opacity must be between 0 and 1`);
  }
  const result: CanvasStyle = { opacity };
  if (style.fill !== undefined) result.fill = checkColor(style.fill, `${path}.fill`);
  if (style.stroke !== undefined) result.stroke = checkColor(style.stroke, `${path}.stroke`);
  if (style.strokeWidth !== undefined) {
    const width = checkNumber(style.strokeWidth, `${path}.strokeWidth`);
    if (width < 0) fail(`${path}.strokeWidth must be non-negative`);
    result.strokeWidth = width;
  }
  return result;
}

function checkTransform(value: unknown, path: string): Transform {
  const transform = checkObject(value, path);
  forbidUnknownKeys(
    transform,
    ["x", "y", "width", "height", "rotation", "flipX", "flipY"],
    path,
  );
  const width = checkNumber(transform.width, `${path}.width`);
  const height = checkNumber(transform.height, `${path}.height`);
  if (width < 0 || height < 0) fail(`${path} width and height must be non-negative`);
  const rotation = checkNumber(transform.rotation, `${path}.rotation`);
  if (rotation < 0 || rotation >= 360) fail(`${path}.rotation must be [0,360)`);
  return {
    x: checkNumber(transform.x, `${path}.x`),
    y: checkNumber(transform.y, `${path}.y`),
    width,
    height,
    rotation,
    flipX: checkBool(transform.flipX, `${path}.flipX`),
    flipY: checkBool(transform.flipY, `${path}.flipY`),
  };
}

function checkAttachment(value: unknown, path: string): Attachment {
  const attachment = checkObject(value, path);
  forbidUnknownKeys(attachment, ["id", "name", "url", "mimeType", "size"], path);
  return {
    id: checkId(attachment.id, `${path}.id`),
    name: checkString(attachment.name, `${path}.name`),
    url: checkString(attachment.url, `${path}.url`),
    mimeType: checkString(attachment.mimeType, `${path}.mimeType`),
    size: checkNumber(attachment.size, `${path}.size`),
  };
}

function checkPersonValue(value: unknown, path: string) {
  const person = checkObject(value, path);
  forbidUnknownKeys(person, ["id", "name"], path);
  return {
    id: checkId(person.id, `${path}.id`),
    name: checkString(person.name, `${path}.name`),
  };
}

function checkLinkValue(value: unknown, path: string) {
  const link = checkObject(value, path);
  forbidUnknownKeys(link, ["text", "url"], path);
  const url = checkString(link.url, `${path}.url`);
  if (!URL_PATTERN.test(url)) fail(`${path}.url must be an http(s) URL`);
  return {
    text: checkString(link.text, `${path}.text`),
    url,
  };
}

function checkSelectOptions(value: unknown, path: string): NonNullable<Field["config"]> {
  const config = checkObject(value, path);
  forbidUnknownKeys(config, ["options"], path);
  const options = checkArray(config.options, `${path}.options`).map((option, index) => {
    const item = checkObject(option, `${path}.options[${index}]`);
    forbidUnknownKeys(item, ["id", "label", "color"], `${path}.options[${index}]`);
    return {
      id: checkId(item.id, `${path}.options[${index}].id`),
      label: checkString(item.label, `${path}.options[${index}].label`),
      color: checkColor(item.color, `${path}.options[${index}].color`),
    };
  });
  const ids = new Set<string>();
  for (const option of options) {
    if (ids.has(option.id)) fail(`duplicate option id ${option.id}`);
    ids.add(option.id);
  }
  return { options };
}

function checkFieldConfig(fieldType: FieldType, value: unknown, path: string): Field["config"] {
  if (fieldType === "number") {
    const config = checkObject(value, path);
    forbidUnknownKeys(config, ["precision"], path);
    const precision = checkNumber(config.precision, `${path}.precision`);
    if (precision < 0 || precision > 6 || !Number.isInteger(precision)) {
      fail(`${path}.precision must be an integer in [0,6]`);
    }
    return { precision: precision as 0 | 1 | 2 | 3 | 4 | 5 | 6 };
  }
  if (fieldType === "singleSelect" || fieldType === "multiSelect") {
    return checkSelectOptions(value, path) as NonNullable<Field["config"]>;
  }
  if (fieldType === "person") {
    const config = checkObject(value, path);
    forbidUnknownKeys(config, ["multiple"], path);
    return { multiple: checkBool(config.multiple, `${path}.multiple`) };
  }
  if (fieldType === "formula") {
    const config = checkObject(value, path);
    forbidUnknownKeys(config, ["expression"], path);
    const expression = checkString(config.expression, `${path}.expression`, false);
    if (expression.length > 4000) fail(`${path}.expression must be at most 4000 characters`);
    return { expression };
  }
  const config = checkObject(value, path);
  if (Object.keys(config).length !== 0) fail(`${path} must be empty`);
  return {};
}

export function checkField(value: unknown, path: string): Field {
  const field = checkObject(value, path);
  forbidUnknownKeys(field, ["id", "name", "type", "config"], path);
  const type = field.type;
  if (
    type !== "text" &&
    type !== "number" &&
    type !== "checkbox" &&
    type !== "singleSelect" &&
    type !== "multiSelect" &&
    type !== "date" &&
    type !== "url" &&
    type !== "attachment" &&
    type !== "person" &&
    type !== "link" &&
    type !== "formula"
  ) {
    fail(`${path}.type is invalid`);
  }
  const id = checkId(field.id, `${path}.id`);
  const name = checkString(field.name, `${path}.name`);
  return {
    id,
    name,
    type,
    config: checkFieldConfig(type, field.config, `${path}.config`),
  } as Field;
}

function checkCellValue(value: unknown, field: Field, path: string): CellValue {
  if (value === null) return null;
  switch (field.type) {
    case "text":
    case "url": {
      if (typeof value !== "string") fail(`${path} must be a string or null`);
      return value;
    }
    case "number": {
      const number = checkNumber(value, path);
      return number;
    }
    case "checkbox":
      return checkBool(value, path);
    case "singleSelect": {
      const id = checkId(value, path);
      if (!field.config.options.some((option) => option.id === id)) {
        fail(`${path} option ${id} does not exist in field ${field.id}`);
      }
      return id;
    }
    case "multiSelect": {
      const values = checkArray(value, path);
      const result: string[] = [];
      for (const item of values) {
        const id = checkId(item, path);
        if (!field.config.options.some((option) => option.id === id)) {
          fail(`${path} option ${id} does not exist in field ${field.id}`);
        }
        result.push(id);
      }
      if (new Set(result).size !== result.length) fail(`${path} contains duplicate options`);
      return result;
    }
    case "date": {
      if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
        fail(`${path} must be YYYY-MM-DD or null`);
      }
      return value;
    }
    case "attachment": {
      const attachments = checkArray(value, path);
      return attachments.map((item, index) => checkAttachment(item, `${path}[${index}]`));
    }
    case "person": {
      if (field.config.multiple) {
        const values = checkArray(value, path);
        return values.map((item, index) => checkPersonValue(item, `${path}[${index}]`));
      }
      return checkPersonValue(value, path);
    }
    case "link":
      return checkLinkValue(value, path);
    case "formula":
      fail(`${path} is calculated and cannot be persisted`);
    default:
      fail(`${path} has invalid field type`);
  }
}

export function checkRow(value: unknown, fields: Field[], path: string): Row {
  const row = checkObject(value, path);
  forbidUnknownKeys(row, ["id", "createdAt", "cells"], path);
  const rawCells = checkObject(row.cells, `${path}.cells`);
  const cells: Record<string, CellValue> = {};
  for (const field of fields) {
    if (field.id in rawCells) {
      cells[field.id] = checkCellValue(
        rawCells[field.id],
        field,
        `${path}.cells.${field.id}`,
      );
    }
  }
  for (const [key, value] of Object.entries(rawCells)) {
    if (fields.some((field) => field.id === key)) continue;
    if (
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      Array.isArray(value)
    ) {
      cells[key] = value as CellValue;
    } else {
      fail(`${path}.cells.${key} has an invalid orphan value`);
    }
  }
  return {
    id: checkId(row.id, `${path}.id`),
    createdAt: checkNumber(row.createdAt, `${path}.createdAt`),
    cells,
  };
}

function checkFilterOperator(value: unknown, path: string): FilterOperator {
  const allowed = [
    "isEmpty",
    "isNotEmpty",
    "eq",
    "neq",
    "contains",
    "notContains",
    "gt",
    "gte",
    "lt",
    "lte",
    "before",
    "after",
  ] as const;
  if (typeof value !== "string" || !allowed.includes(value as (typeof allowed)[number])) {
    fail(`${path} is invalid`);
  }
  return value as FilterOperator;
}

function checkFilterRule(
  value: unknown,
  field: Field | undefined,
  path: string,
  depth: number,
): FilterRule {
  if (depth > 3) fail(`${path} exceeds maximum nesting depth 3`);
  const rule = checkObject(value, path);
  forbidUnknownKeys(rule, ["fieldId", "operator", "value"], path);
  const fieldId = checkId(rule.fieldId, `${path}.fieldId`);
  const operator = checkFilterOperator(rule.operator, `${path}.operator`);
  if (!field) return { fieldId, operator };

  const valuePath = `${path}.value`;
  if (operator === "isEmpty" || operator === "isNotEmpty") {
    if (rule.value !== undefined) fail(`${valuePath} must not be present`);
    return { fieldId, operator };
  }

  if (operator === "contains" || operator === "notContains") {
    if (
      field.type !== "text" &&
      field.type !== "url" &&
      field.type !== "person" &&
      field.type !== "link" &&
      field.type !== "formula"
    ) {
      fail(`${path} operator is not applicable to ${field.type}`);
    }
    if (typeof rule.value !== "string") fail(`${valuePath} must be a string`);
    return { fieldId, operator, value: rule.value };
  }

  if (operator === "eq" || operator === "neq") {
    if (field.type === "text" || field.type === "url") {
      if (typeof rule.value !== "string") fail(`${valuePath} must be a string`);
    } else if (field.type === "checkbox") {
      checkBool(rule.value, valuePath);
    } else if (field.type === "singleSelect") {
      checkId(rule.value, valuePath);
    } else if (field.type === "multiSelect") {
      const values = checkArray(rule.value, valuePath);
      for (const item of values) checkId(item, valuePath);
    } else if (field.type === "number") {
      checkNumber(rule.value, valuePath);
    } else if (field.type === "date") {
      if (typeof rule.value !== "string" || !DATE_PATTERN.test(rule.value)) {
        fail(`${valuePath} must be YYYY-MM-DD`);
      }
    } else if (field.type === "person" || field.type === "link") {
      if (typeof rule.value !== "string") fail(`${valuePath} must be a string`);
    } else if (field.type === "formula") {
      if (
        typeof rule.value !== "string" &&
        typeof rule.value !== "number" &&
        typeof rule.value !== "boolean"
      ) {
        fail(`${valuePath} must be a string, number or boolean`);
      }
    } else {
      fail(`${path} operator is not applicable to ${field.type}`);
    }
    return { fieldId, operator, value: rule.value };
  }

  if (operator === "gt" || operator === "gte" || operator === "lt" || operator === "lte") {
    if (field.type !== "number" && field.type !== "formula") {
      fail(`${path} operator is only applicable to number`);
    }
    if (field.type === "number") {
      checkNumber(rule.value, valuePath);
    } else if (typeof rule.value !== "string" && typeof rule.value !== "number") {
      fail(`${valuePath} must be a string or number`);
    }
    return { fieldId, operator, value: rule.value };
  }

  if (operator === "before" || operator === "after") {
    if (field.type !== "date") fail(`${path} operator is only applicable to date`);
    if (typeof rule.value !== "string" || !DATE_PATTERN.test(rule.value)) {
      fail(`${valuePath} must be YYYY-MM-DD`);
    }
    return { fieldId, operator, value: rule.value };
  }

  fail(`${path} operator is invalid`);
}

export function checkFilterGroup(
  value: unknown,
  fields: Field[],
  path: string,
  depth = 0,
): FilterGroup {
  if (depth > 3) fail(`${path} exceeds maximum nesting depth 3`);
  const group = checkObject(value, path);
  forbidUnknownKeys(group, ["op", "rules"], path);
  if (group.op !== "and" && group.op !== "or") fail(`${path}.op must be and or or`);
  const rules = checkArray(group.rules, `${path}.rules`);
  const fieldById = new Map(fields.map((field) => [field.id, field]));
  const result: (FilterGroup | FilterRule)[] = [];
  for (const rule of rules) {
    if (typeof rule !== "object" || rule === null || Array.isArray(rule)) {
      fail(`${path}.rules[${result.length}] must be an object`);
    }
    const record = rule as Record<string, unknown>;
    if ("fieldId" in record) {
      const fieldId = String(record.fieldId);
      const field = fieldById.get(fieldId);
      if (!field) fail(`${path} references unknown field ${fieldId}`);
      result.push(checkFilterRule(record, field, `${path}.rules[${result.length}]`, depth + 1));
    } else {
      result.push(checkFilterGroup(record, fields, `${path}.rules[${result.length}]`, depth + 1));
    }
  }
  return { op: group.op, rules: result };
}

export function checkSorts(value: unknown, fields: Field[], path: string): SortSpec[] {
  const sorts = checkArray(value, path);
  if (sorts.length > 3) fail(`${path} allows at most 3 sorts`);
  const fieldById = new Map(fields.map((field) => [field.id, field]));
  const seen = new Set<string>();
  return sorts.map((sort, index) => {
    const item = checkObject(sort, `${path}[${index}]`);
    forbidUnknownKeys(item, ["fieldId", "direction"], `${path}[${index}]`);
    const fieldId = checkId(item.fieldId, `${path}[${index}].fieldId`);
    if (!fieldById.has(fieldId)) fail(`${path}[${index}] references unknown field ${fieldId}`);
    if (seen.has(fieldId)) fail(`${path} sorts field ${fieldId} more than once`);
    seen.add(fieldId);
    if (item.direction !== "asc" && item.direction !== "desc") {
      fail(`${path}[${index}].direction must be asc or desc`);
    }
    return { fieldId, direction: item.direction };
  });
}

function checkConditionalColors(
  value: unknown,
  fields: Field[],
  path: string,
): ConditionalColorRule[] {
  const rules = checkArray(value, path);
  if (rules.length > 50) fail(`${path} allows at most 50 rules`);
  const fieldById = new Map(fields.map((field) => [field.id, field]));
  const seen = new Set<string>();
  return rules.map((value, index) => {
    const rulePath = `${path}[${index}]`;
    const rule = checkObject(value, rulePath);
    forbidUnknownKeys(rule, ["id", "fieldId", "operator", "value", "color", "target"], rulePath);
    const id = checkId(rule.id, `${rulePath}.id`);
    if (seen.has(id)) fail(`${path} contains duplicate rule id ${id}`);
    seen.add(id);
    const fieldId = checkId(rule.fieldId, `${rulePath}.fieldId`);
    const field = fieldById.get(fieldId);
    if (!field) fail(`${rulePath} references unknown field ${fieldId}`);
    const base = checkFilterRule(
      {
        fieldId: rule.fieldId,
        operator: rule.operator,
        ...(rule.value !== undefined ? { value: rule.value } : {}),
      },
      field,
      rulePath,
      0,
    );
    if (rule.target !== "row" && rule.target !== "cell") {
      fail(`${rulePath}.target must be row or cell`);
    }
    return {
      id,
      ...base,
      color: checkColor(rule.color, `${rulePath}.color`),
      target: rule.target,
    };
  });
}

function checkViewConfig(
  view: { type: View["type"]; config: unknown },
  fields: Field[],
  path: string,
): View["config"] {
  const config = checkObject(view.config, `${path}.config`);
  const baseKeys = ["visibleFieldIds", "filters", "sorts", "searchText"];
  switch (view.type) {
    case "grid":
      forbidUnknownKeys(
        config,
        [
          ...baseKeys,
          "fieldWidths",
          "rowHeight",
          "groupByFieldId",
          "groupByFieldIds",
          "collapsedGroupIds",
          "conditionalColors",
          "columnColors",
          "frozenFieldId",
          "fieldGroups",
        ],
        `${path}.config`,
      );
      requireKeys(config, ["fieldWidths"], `${path}.config`);
      {
        const widths = checkObject(config.fieldWidths, `${path}.config.fieldWidths`);
        const fieldById = new Map(fields.map((field) => [field.id, field]));
        for (const [id, width] of Object.entries(widths)) {
          if (!fieldById.has(id)) fail(`${path} field width references unknown field ${id}`);
          const value = checkNumber(width, `${path}.config.fieldWidths.${id}`);
          if (value < 40 || value > 2000) fail(`${path} field width must be [40,2000]`);
        }
        if (config.rowHeight !== undefined) {
          const rowHeight = checkNumber(config.rowHeight, `${path}.config.rowHeight`);
          if (rowHeight < 28 || rowHeight > 96) fail(`${path} row height must be [28,96]`);
        }
        if (config.groupByFieldId !== undefined && config.groupByFieldId !== null) {
          const groupByFieldId = checkId(config.groupByFieldId, `${path}.config.groupByFieldId`);
          if (fieldById.get(groupByFieldId)?.type !== "singleSelect") {
            fail(`${path} group field must be singleSelect`);
          }
        }
        if (config.groupByFieldIds !== undefined) {
          const ids = checkArray(config.groupByFieldIds, `${path}.config.groupByFieldIds`);
          if (ids.length > 3) fail(`${path}.config.groupByFieldIds allows at most 3 fields`);
          const seen = new Set<string>();
          for (const value of ids) {
            const id = checkId(value, `${path}.config.groupByFieldIds`);
            if (seen.has(id)) fail(`${path}.config.groupByFieldIds contains duplicates`);
            seen.add(id);
            if (fieldById.get(id)?.type !== "singleSelect") {
              fail(`${path} group field must be singleSelect`);
            }
          }
        }
        if (config.frozenFieldId !== undefined && config.frozenFieldId !== null) {
          const frozenFieldId = checkId(config.frozenFieldId, `${path}.config.frozenFieldId`);
          if (!fieldById.has(frozenFieldId)) {
            fail(`${path}.config.frozenFieldId references unknown field ${frozenFieldId}`);
          }
        }
        if (config.columnColors !== undefined) {
          const colors = checkObject(config.columnColors, `${path}.config.columnColors`);
          for (const [id, color] of Object.entries(colors)) {
            if (!fieldById.has(id)) {
              fail(`${path}.config.columnColors references unknown field ${id}`);
            }
            checkColor(color, `${path}.config.columnColors.${id}`);
          }
        }
        if (config.fieldGroups !== undefined) {
          const groups = checkArray(config.fieldGroups, `${path}.config.fieldGroups`);
          const groupIds = new Set<string>();
          const groupedFields = new Set<string>();
          for (const [index, value] of groups.entries()) {
            const group = checkObject(value, `${path}.config.fieldGroups[${index}]`);
            const id = checkId(group.id, `${path}.config.fieldGroups[${index}].id`);
            if (groupIds.has(id)) {
              fail(`${path}.config.fieldGroups contains duplicate group ${id}`);
            }
            groupIds.add(id);
            const name = checkString(group.name, `${path}.config.fieldGroups[${index}].name`);
            if (name.length === 0 || name.length > 40) {
              fail(`${path}.config.fieldGroups[${index}].name must be 1-40 characters`);
            }
            if (group.collapsed !== undefined && typeof group.collapsed !== "boolean") {
              fail(`${path}.config.fieldGroups[${index}].collapsed must be a boolean`);
            }
            const fieldIds = checkArray(
              group.fieldIds,
              `${path}.config.fieldGroups[${index}].fieldIds`,
            );
            if (fieldIds.length === 0) {
              fail(`${path}.config.fieldGroups[${index}] needs at least one field`);
            }
            const seen = new Set<string>();
            for (const fieldValue of fieldIds) {
              const fieldId = checkId(
                fieldValue,
                `${path}.config.fieldGroups[${index}].fieldIds`,
              );
              if (seen.has(fieldId)) {
                fail(`${path}.config.fieldGroups[${index}] contains duplicate fields`);
              }
              seen.add(fieldId);
              if (!fieldById.has(fieldId)) {
                fail(`${path}.config.fieldGroups[${index}] references unknown field ${fieldId}`);
              }
              if (groupedFields.has(fieldId)) {
                fail(`${path}.config.fieldGroups contains field ${fieldId} more than once`);
              }
              groupedFields.add(fieldId);
            }
          }
        }
        if (config.collapsedGroupIds !== undefined) {
          const ids = checkArray(config.collapsedGroupIds, `${path}.config.collapsedGroupIds`);
          const seen = new Set<string>();
          for (const value of ids) {
            if (typeof value !== "string") {
              fail(`${path}.config.collapsedGroupIds must contain strings`);
            }
            if (value.length === 0 || value.length > 2048) {
              fail(`${path}.config.collapsedGroupIds contains an invalid group key`);
            }
            if (seen.has(value)) {
              fail(`${path}.config.collapsedGroupIds contains duplicates`);
            }
            seen.add(value);
          }
        }
        if (config.conditionalColors !== undefined) {
          checkConditionalColors(config.conditionalColors, fields, `${path}.config.conditionalColors`);
        }
      }
      break;
    case "gallery":
      forbidUnknownKeys(config, [...baseKeys, "coverFieldId"], `${path}.config`);
      requireKeys(config, ["coverFieldId"], `${path}.config`);
      if (config.coverFieldId !== null) {
        const coverFieldId = checkId(config.coverFieldId, `${path}.config.coverFieldId`);
        if (fields.find((field) => field.id === coverFieldId)?.type !== "attachment") {
          fail(`${path} cover field must be attachment`);
        }
      }
      break;
    case "form":
      forbidUnknownKeys(
        config,
        [...baseKeys, "formFieldIds", "requiredFieldIds"],
        `${path}.config`,
      );
      requireKeys(config, ["formFieldIds", "requiredFieldIds"], `${path}.config`);
      break;
    case "gantt":
      forbidUnknownKeys(
        config,
        [...baseKeys, "startFieldId", "endFieldId", "progressFieldId"],
        `${path}.config`,
      );
      requireKeys(config, ["startFieldId", "endFieldId", "progressFieldId"], `${path}.config`);
      break;
    case "kanban":
      forbidUnknownKeys(config, [...baseKeys, "groupByFieldId"], `${path}.config`);
      requireKeys(config, ["groupByFieldId"], `${path}.config`);
      break;
    case "search":
      forbidUnknownKeys(config, baseKeys, `${path}.config`);
      break;
    case "calendar":
      forbidUnknownKeys(config, [...baseKeys, "dateFieldId"], `${path}.config`);
      requireKeys(config, ["dateFieldId"], `${path}.config`);
      break;
  }

  const fieldById = new Map(fields.map((field) => [field.id, field]));
  const visibleFieldIds = checkArray(config.visibleFieldIds, `${path}.config.visibleFieldIds`).map(
    (id) => checkId(id, `${path}.config.visibleFieldIds`),
  );
  if (new Set(visibleFieldIds).size !== visibleFieldIds.length) {
    fail(`${path}.config.visibleFieldIds contains duplicates`);
  }
  for (const id of visibleFieldIds) {
    if (!fieldById.has(id)) fail(`${path}.config.visibleFieldIds references unknown field ${id}`);
  }

  const sorts = checkSorts(config.sorts, fields, `${path}.config.sorts`);
  const filters = checkFilterGroup(config.filters, fields, `${path}.config.filters`);
  if (typeof config.searchText !== "string") {
    fail(`${path}.config.searchText must be a string`);
  }

  if (view.type === "form") {
    const formFieldIds = checkArray(config.formFieldIds, `${path}.config.formFieldIds`).map((id) =>
      checkId(id, `${path}.config.formFieldIds`),
    );
    if (new Set(formFieldIds).size !== formFieldIds.length) {
      fail(`${path}.config.formFieldIds contains duplicates`);
    }
    const requiredFieldIds = checkArray(config.requiredFieldIds, `${path}.config.requiredFieldIds`)
      .map((id) => checkId(id, `${path}.config.requiredFieldIds`));
    for (const id of requiredFieldIds) {
      if (!formFieldIds.includes(id)) fail(`${path} required field is not in form fields`);
    }
  }

  if (view.type === "gantt") {
    const startFieldId =
      config.startFieldId === null
        ? null
        : checkId(config.startFieldId, `${path}.config.startFieldId`);
    const endFieldId =
      config.endFieldId === null
        ? null
        : checkId(config.endFieldId, `${path}.config.endFieldId`);
    const progressFieldId =
      config.progressFieldId === null
        ? null
        : checkId(config.progressFieldId, `${path}.config.progressFieldId`);
    if (startFieldId !== null && fieldById.get(startFieldId)?.type !== "date") {
      fail(`${path} start field must be date`);
    }
    if (endFieldId !== null && fieldById.get(endFieldId)?.type !== "date") {
      fail(`${path} end field must be date`);
    }
    if (progressFieldId !== null && fieldById.get(progressFieldId)?.type !== "number") {
      fail(`${path} progress field must be number`);
    }
  }

  if (view.type === "kanban" && config.groupByFieldId !== null) {
    const groupByFieldId = checkId(config.groupByFieldId, `${path}.config.groupByFieldId`);
    if (fieldById.get(groupByFieldId)?.type !== "singleSelect") {
      fail(`${path} group field must be singleSelect`);
    }
  }

  if (view.type === "calendar" && config.dateFieldId !== null) {
    const dateFieldId = checkId(config.dateFieldId, `${path}.config.dateFieldId`);
    if (fieldById.get(dateFieldId)?.type !== "date") {
      fail(`${path} date field must be date`);
    }
  }

  const result: Record<string, unknown> = {
    visibleFieldIds,
    filters,
    sorts,
    searchText: config.searchText,
  };
  if (view.type === "grid") {
    result.fieldWidths = config.fieldWidths;
    if (config.rowHeight !== undefined) result.rowHeight = config.rowHeight;
    if (config.groupByFieldId !== undefined) result.groupByFieldId = config.groupByFieldId;
    if (config.groupByFieldIds !== undefined) result.groupByFieldIds = config.groupByFieldIds;
    if (config.columnColors !== undefined) result.columnColors = config.columnColors;
    if (config.frozenFieldId !== undefined) result.frozenFieldId = config.frozenFieldId;
    if (config.collapsedGroupIds !== undefined) {
      result.collapsedGroupIds = config.collapsedGroupIds;
    }
    if (config.conditionalColors !== undefined) {
      result.conditionalColors = config.conditionalColors;
    }
  }
  if (view.type === "gallery") result.coverFieldId = config.coverFieldId;
  if (view.type === "form") {
    result.formFieldIds = config.formFieldIds;
    result.requiredFieldIds = config.requiredFieldIds;
  }
  if (view.type === "gantt") {
    result.startFieldId = config.startFieldId;
    result.endFieldId = config.endFieldId;
    result.progressFieldId = config.progressFieldId;
  }
  if (view.type === "kanban") result.groupByFieldId = config.groupByFieldId;
  if (view.type === "calendar") result.dateFieldId = config.dateFieldId;
  return result as unknown as View["config"];
}

export function checkView(value: unknown, fields: Field[], path: string): View {
  const view = checkObject(value, path);
  forbidUnknownKeys(view, ["id", "name", "type", "config"], path);
  const type = view.type;
  if (
    type !== "grid" &&
    type !== "gallery" &&
    type !== "form" &&
    type !== "gantt" &&
    type !== "kanban" &&
    type !== "search" &&
    type !== "calendar"
  ) {
    fail(`${path}.type is invalid`);
  }
  const checked: View = {
    id: checkId(view.id, `${path}.id`),
    name: checkString(view.name, `${path}.name`),
    type,
    config: checkViewConfig(
      { type: type as View["type"], config: view.config },
      fields,
      path,
    ),
  } as View;
  return checked;
}

export function checkDatabaseData(value: unknown, path: string): DatabaseData {
  const data = checkObject(value, path);
  forbidUnknownKeys(data, ["id", "name", "fields", "rows", "views"], path);
  const fields = checkArray(data.fields, `${path}.fields`).map((field, index) =>
    checkField(field, `${path}.fields[${index}]`),
  );
  const fieldIds = new Set<string>();
  for (const field of fields) {
    if (fieldIds.has(field.id)) fail(`duplicate field id ${field.id}`);
    fieldIds.add(field.id);
  }
  const rows = checkArray(data.rows, `${path}.rows`).map((row, index) =>
    checkRow(row, fields, `${path}.rows[${index}]`),
  );
  const rowIds = new Set<string>();
  for (const row of rows) {
    if (rowIds.has(row.id)) fail(`duplicate row id ${row.id}`);
    rowIds.add(row.id);
  }
  const views = checkArray(data.views, `${path}.views`).map((view, index) =>
    checkView(view, fields, `${path}.views[${index}]`),
  );
  const viewIds = new Set<string>();
  for (const view of views) {
    if (viewIds.has(view.id)) fail(`duplicate view id ${view.id}`);
    viewIds.add(view.id);
  }
  if (views.length === 0) fail(`${path}.views requires at least one view`);
  return {
    id: checkId(data.id, `${path}.id`),
    name: checkString(data.name, `${path}.name`),
    fields,
    rows,
    views,
  };
}

function checkFlowBlock(value: unknown, depth: number, seenIds: Set<string>, path: string): FlowBlock {
  if (depth > 8) fail(`${path} exceeds maximum nesting depth 8`);
  const block = checkObject(value, path);
  forbidUnknownKeys(block, ["id", "type", "v", "props", "text", "children"], path);
  const type = block.type;
  if (
    type !== "paragraph" &&
    type !== "heading1" &&
    type !== "heading2" &&
    type !== "heading3" &&
    type !== "bulleted" &&
    type !== "numbered" &&
    type !== "quote" &&
    type !== "code" &&
    type !== "todo" &&
    type !== "divider" &&
    type !== "container" &&
    type !== "database"
  ) {
    fail(`${path}.type is invalid`);
  }
  const id = checkId(block.id, `${path}.id`);
  if (seenIds.has(id)) fail(`duplicate block id ${id}`);
  seenIds.add(id);

  if (block.type === "database") {
    const props = checkObject(block.props, `${path}.props`);
    const database = checkDatabaseData(props, `${path}.props`);
    return {
      id,
      type: "database",
      v: checkVersion(block.v, `${path}.v`),
      props: database,
      children: [],
    };
  }

  if (block.type === "divider") {
    const props = checkObject(block.props, `${path}.props`);
    if (Object.keys(props).length !== 0) fail(`${path}.props must be empty`);
    return {
      id,
      type: "divider",
      v: checkVersion(block.v, `${path}.v`),
      props: {},
      children: [],
    };
  }

  if (block.type === "container") {
    const props = checkObject(block.props, `${path}.props`);
    forbidUnknownKeys(props, ["role"], `${path}.props`);
    if (props.role !== "section" && props.role !== "footer") {
      fail(`${path}.props.role is invalid`);
    }
    const children = checkArray(block.children, `${path}.children`).map((child, index) =>
      checkFlowBlock(child, depth + 1, seenIds, `${path}.children[${index}]`),
    );
    return {
      id,
      type: "container",
      v: checkVersion(block.v, `${path}.v`),
      props: { role: props.role },
      children,
    };
  }

  const props = checkObject(block.props, `${path}.props`);
  forbidUnknownKeys(props, ["align", "checked"], `${path}.props`);
  const text = checkDelta(block.text, `${path}.text`);
  const children = checkArray(block.children, `${path}.children`).map((child, index) =>
    checkFlowBlock(child, depth + 1, seenIds, `${path}.children[${index}]`),
  );
  const align = checkAlign(props.align, `${path}.props.align`);
  if (type === "todo") {
    return {
      id,
      type: "todo",
      v: checkVersion(block.v, `${path}.v`),
      props: { align, checked: checkBool(props.checked, `${path}.props.checked`) },
      text,
      children,
    };
  }
  return {
    id,
    type: type as TextFlowType,
    v: checkVersion(block.v, `${path}.v`),
    props: { align },
    text,
    children,
  };
}

function checkCanvasBlock(
  value: unknown,
  depth: number,
  seenIds: Set<string>,
  path: string,
): CanvasBlock {
  if (depth > 8) fail(`${path} exceeds maximum nesting depth 8`);
  const block = checkObject(value, path);
  forbidUnknownKeys(block, ["id", "type", "v", "props", "transform", "style", "text", "children"], path);
  const type = block.type;
  if (type !== "text" && type !== "shape" && type !== "image" && type !== "media" && type !== "group") {
    fail(`${path}.type is invalid`);
  }
  const id = checkId(block.id, `${path}.id`);
  if (seenIds.has(id)) fail(`duplicate block id ${id}`);
  seenIds.add(id);
  const transform = checkTransform(block.transform, `${path}.transform`);
  const style = checkCanvasStyle(block.style, `${path}.style`);

  if (type === "text") {
    const props = checkObject(block.props, `${path}.props`);
    forbidUnknownKeys(
      props,
      ["variant", "bulletLevel", "verticalAlign", "horizontalAlign", "fontSize", "fontFamily"],
      `${path}.props`,
    );
    if (
      props.variant !== "title" &&
      props.variant !== "subtitle" &&
      props.variant !== "body" &&
      props.variant !== "bullet" &&
      props.variant !== "quote" &&
      props.variant !== "code"
    ) {
      fail(`${path}.props.variant is invalid`);
    }
    const fontSize = checkNumber(props.fontSize, `${path}.props.fontSize`);
    if (fontSize < 8 || fontSize > 256) fail(`${path}.props.fontSize must be [8,256]`);
    const bulletLevel = checkNumber(props.bulletLevel, `${path}.props.bulletLevel`);
    if (!Number.isInteger(bulletLevel) || bulletLevel < 0 || bulletLevel > 8) {
      fail(`${path}.props.bulletLevel must be an integer in [0,8]`);
    }
    const text = checkDelta(block.text, `${path}.text`);
    return {
      id,
      type: "text",
      v: checkVersion(block.v, `${path}.v`),
      props: {
        variant: props.variant as PageTextVariant,
        bulletLevel: bulletLevel as CanvasTextBlock["props"]["bulletLevel"],
        verticalAlign:
          props.verticalAlign === "middle" ||
          props.verticalAlign === "bottom" ||
          props.verticalAlign === "top"
            ? props.verticalAlign
            : fail(`${path}.props.verticalAlign is invalid`),
        horizontalAlign:
          props.horizontalAlign === "center" ||
          props.horizontalAlign === "right" ||
          props.horizontalAlign === "left"
            ? props.horizontalAlign
            : fail(`${path}.props.horizontalAlign is invalid`),
        fontSize,
        fontFamily:
          props.fontFamily === "serif" ||
          props.fontFamily === "mono" ||
          props.fontFamily === "sans"
            ? props.fontFamily
            : fail(`${path}.props.fontFamily is invalid`),
      },
      transform,
      style,
      text,
      children: [],
    };
  }

  if (type === "shape") {
    const props = checkObject(block.props, `${path}.props`);
    forbidUnknownKeys(props, ["shapeKind"], `${path}.props`);
    if (
      props.shapeKind !== "rect" &&
      props.shapeKind !== "ellipse" &&
      props.shapeKind !== "triangle" &&
      props.shapeKind !== "line" &&
      props.shapeKind !== "arrow"
    ) {
      fail(`${path}.props.shapeKind is invalid`);
    }
    return {
      id,
      type: "shape",
      v: checkVersion(block.v, `${path}.v`),
      props: { shapeKind: props.shapeKind as CanvasShapeBlock["props"]["shapeKind"] },
      transform,
      style,
      children: [],
    };
  }

  if (type === "image") {
    const props = checkObject(block.props, `${path}.props`);
    forbidUnknownKeys(props, ["src", "fit", "crop"], `${path}.props`);
    if (typeof props.src !== "string" || (props.src.length > 0 && !URL_PATTERN.test(props.src))) {
      fail(`${path}.props.src must be an http(s) URL or empty`);
    }
    if (props.fit !== "contain" && props.fit !== "cover") {
      fail(`${path}.props.fit is invalid`);
    }
    const crop =
      props.crop === undefined ? undefined : checkCrop(props.crop, `${path}.props.crop`);
    return {
      id,
      type: "image",
      v: checkVersion(block.v, `${path}.v`),
      props: { src: props.src, fit: props.fit, ...(crop ? { crop } : {}) },
      transform,
      style,
      children: [],
    };
  }

  if (type === "media") {
    const props = checkObject(block.props, `${path}.props`);
    forbidUnknownKeys(
      props,
      ["src", "mediaKind", "fit", "loop", "autoplay", "muted", "controls", "poster"],
      `${path}.props`,
    );
    if (typeof props.src !== "string" || !URL_PATTERN.test(props.src)) {
      fail(`${path}.props.src must be an http(s) URL`);
    }
    if (
      props.poster !== undefined &&
      props.poster !== null &&
      props.poster !== "" &&
      (typeof props.poster !== "string" || !URL_PATTERN.test(props.poster))
    ) {
      fail(`${path}.props.poster must be an http(s) URL or empty`);
    }
    if (props.mediaKind !== "video" && props.mediaKind !== "audio") {
      fail(`${path}.props.mediaKind is invalid`);
    }
    if (props.fit !== "contain" && props.fit !== "cover") {
      fail(`${path}.props.fit is invalid`);
    }
    return {
      id,
      type: "media",
      v: checkVersion(block.v, `${path}.v`),
      props: {
        src: props.src,
        mediaKind: props.mediaKind,
        fit: props.fit,
        loop: checkBool(props.loop, `${path}.props.loop`),
        autoplay: checkBool(props.autoplay, `${path}.props.autoplay`),
        muted: checkBool(props.muted, `${path}.props.muted`),
        controls: checkBool(props.controls, `${path}.props.controls`),
        poster:
          props.poster === undefined || props.poster === null
            ? ""
            : (props.poster as string),
      },
      transform,
      style,
      children: [],
    } satisfies CanvasMediaBlock;
  }

  const props = checkObject(block.props, `${path}.props`);
  forbidUnknownKeys(props, ["naturalWidth", "naturalHeight"], `${path}.props`);
  const naturalWidth = checkNumber(props.naturalWidth, `${path}.props.naturalWidth`);
  const naturalHeight = checkNumber(props.naturalHeight, `${path}.props.naturalHeight`);
  if (naturalWidth <= 0 || naturalHeight <= 0) fail(`${path} natural size must be positive`);
  if (transform.flipX || transform.flipY) {
    fail(`${path} group flip must be false`);
  }
  const scaleX = transform.width / naturalWidth;
  const scaleY = transform.height / naturalHeight;
  if (Math.abs(scaleX - scaleY) > 1e-6) fail(`${path} group resize must be uniform`);
  if (scaleX < 0.01 || scaleX > 100) fail(`${path} group scale must be [0.01,100]`);
  const children = checkArray(block.children, `${path}.children`).map((child, index) =>
    checkCanvasBlock(child, depth + 1, seenIds, `${path}.children[${index}]`),
  );
  return {
    id,
    type: "group",
    v: checkVersion(block.v, `${path}.v`),
    props: { naturalWidth, naturalHeight },
    transform,
    style,
    children,
  };
}

export function checkFlowBlocks(value: unknown, path: string): FlowBlock[] {
  const seenIds = new Set<string>();
  return checkArray(value, path).map((block, index) =>
    checkFlowBlock(block, 0, seenIds, `${path}[${index}]`),
  );
}

export function checkCanvasBlocks(value: unknown, path: string): CanvasBlock[] {
  const seenIds = new Set<string>();
  return checkArray(value, path).map((block, index) =>
    checkCanvasBlock(block, 0, seenIds, `${path}[${index}]`),
  );
}

export function checkRootBlocks(value: unknown, path: string): RootBlock[] {
  return checkArray(value, path).map((block, index) => {
    if (block && typeof block === "object" && "type" in block) {
      const type = (block as Record<string, unknown>).type;
      if (type === "page") return checkPage(block, index, `${path}[${index}]`);
      return checkFlowBlock(block, 0, new Set(), `${path}[${index}]`);
    }
    fail(`${path}[${index}] is not a block`);
  });
}

function checkSlideTransition(value: unknown, path: string): SlideTransition {
  if (
    value !== "none" &&
    value !== "fade" &&
    value !== "slide" &&
    value !== "zoom" &&
    value !== "rise" &&
    value !== "wipe"
  ) {
    fail(`${path} must be none, fade, slide, zoom, rise, or wipe`);
  }
  return value;
}

function checkCrop(value: unknown, path: string): CanvasCrop {
  const crop = checkObject(value, path);
  forbidUnknownKeys(crop, ["x", "y", "width", "height"], path);
  const x = checkNumber(crop.x, `${path}.x`);
  const y = checkNumber(crop.y, `${path}.y`);
  const width = checkNumber(crop.width, `${path}.width`);
  const height = checkNumber(crop.height, `${path}.height`);
  const epsilon = 1e-6;
  if (x < 0 || y < 0 || width <= 0 || height <= 0) {
    fail(`${path} must be a positive normalized rectangle`);
  }
  if (x + width > 1 + epsilon || y + height > 1 + epsilon) {
    fail(`${path} must stay inside the source image`);
  }
  return { x, y, width, height };
}

function checkPage(value: unknown, index: number, path: string): Page {
  const page = checkObject(value, path);
  forbidUnknownKeys(page, ["id", "type", "v", "props", "children"], path);
  if (page.type !== "page") fail(`${path}.type must be page`);
  const props = checkObject(page.props, `${path}.props`);
  forbidUnknownKeys(props, ["background", "notes", "transition"], `${path}.props`);
  const background = checkColor(props.background, `${path}.props.background`);
  const notes = props.notes === undefined ? undefined : checkString(props.notes, `${path}.props.notes`, false);
  const transition =
    props.transition === undefined ? undefined : checkSlideTransition(props.transition, `${path}.props.transition`);
  const children = checkCanvasBlocks(page.children, `${path}.children`);
  return {
    id: checkId(page.id, `${path}.id`),
    type: "page",
    v: checkVersion(page.v, `${path}.v`),
    props: {
      background,
      ...(notes !== undefined ? { notes } : {}),
      ...(transition !== undefined ? { transition } : {}),
    },
    children,
  };
}

export function checkManifest(value: unknown, path = "manifest"): Manifest {
  const manifest = checkObject(value, path);
  forbidUnknownKeys(manifest, ["documentId", "kind", "title", "schemaVersion"], path);
  const kind = manifest.kind;
  if (kind !== "document" && kind !== "database" && kind !== "presentation") {
    fail(`${path}.kind is invalid`);
  }
  return {
    documentId: checkId(manifest.documentId, `${path}.documentId`),
    kind: kind as DocumentKind,
    title: checkString(manifest.title, `${path}.title`),
    schemaVersion: checkVersion(manifest.schemaVersion, `${path}.schemaVersion`),
  };
}

function checkSnapshotIds(blocks: RootBlock[]): void {
  const ids = new Set<string>();
  const walk = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    const id = record.id;
    if (typeof id === "string") {
      if (ids.has(id)) fail(`duplicate block id ${id}`);
      ids.add(id);
    }
    const children = record.children;
    if (Array.isArray(children)) {
      for (const child of children) walk(child);
    }
  };
  for (const block of blocks) walk(block);
}

export function checkSnapshot(value: unknown): DocumentSnapshot {
  const snapshot = checkObject(value, "snapshot");
  forbidUnknownKeys(snapshot, ["manifest", "blocks"], "snapshot");
  const manifest = checkManifest(snapshot.manifest);
  const blocks = checkRootBlocks(snapshot.blocks, "snapshot.blocks");
  checkSnapshotIds(blocks);
  if (manifest.kind === "document" && blocks.some((block) => block.type === "page")) {
    fail("document snapshot contains a presentation page");
  }
  if (manifest.kind === "presentation" && blocks.some((block) => block.type !== "page")) {
    fail("presentation snapshot contains a non-page block");
  }
  if (manifest.kind === "database") {
    const databases = blocks.filter((block) => block.type === "database");
    if (databases.length === 0 || databases.length !== blocks.length) {
      fail("database snapshot must contain only database blocks");
    }
    if (!databases.some((block) => block.props.id === "main")) {
      fail("database snapshot must contain the main database block");
    }
    for (const database of databases as DatabaseBlock[]) {
      if (database.children.length !== 0) fail("database block children must be empty");
    }
  }
  return { manifest, blocks };
}

export function assertSnapshot(value: unknown): asserts value is DocumentSnapshot {
  checkSnapshot(value);
}

export function assertId(value: unknown): asserts value is BlockId {
  checkId(value, "id");
}

export function isUuidId(value: unknown): value is string {
  return isUuid(value) || isSeedId(value);
}
