import type {
  DatabaseData,
  Field,
  FormulaField,
  LinkValue,
  PersonValue,
  Row,
} from "./schema.js";

/**
 * Formula values are display values, not persisted cells. Keeping evaluation
 * out of the row snapshot means collaborators never merge stale calculations.
 */
export type FormulaValue = string | number | boolean | null;

export interface FormulaContext {
  cache?: Map<string, FormulaValue>;
  visiting?: Set<string>;
}

type TokenType =
  | "number"
  | "string"
  | "identifier"
  | "field"
  | "operator"
  | "lparen"
  | "rparen"
  | "comma"
  | "eof";

interface Token {
  type: TokenType;
  value: string;
}

export type FormulaAst =
  | { kind: "literal"; value: FormulaValue }
  | { kind: "field"; fieldId: string }
  | { kind: "unary"; operator: "-" | "+" | "!"; operand: FormulaAst }
  | { kind: "binary"; operator: string; left: FormulaAst; right: FormulaAst }
  | { kind: "call"; name: string; args: FormulaAst[] };

interface FunctionSpec {
  minArgs: number;
  maxArgs: number;
}

const FUNCTIONS: Record<string, FunctionSpec> = {
  ABS: { minArgs: 1, maxArgs: 1 },
  AND: { minArgs: 1, maxArgs: 255 },
  AVERAGE: { minArgs: 1, maxArgs: 255 },
  CEILING: { minArgs: 1, maxArgs: 2 },
  CONCATENATE: { minArgs: 1, maxArgs: 255 },
  COUNT: { minArgs: 1, maxArgs: 255 },
  COUNTA: { minArgs: 1, maxArgs: 255 },
  DATE: { minArgs: 3, maxArgs: 3 },
  DATEDIF: { minArgs: 2, maxArgs: 3 },
  DAY: { minArgs: 1, maxArgs: 1 },
  FIND: { minArgs: 2, maxArgs: 3 },
  FLOOR: { minArgs: 1, maxArgs: 2 },
  IF: { minArgs: 2, maxArgs: 3 },
  IFERROR: { minArgs: 2, maxArgs: 2 },
  IFS: { minArgs: 2, maxArgs: 255 },
  INT: { minArgs: 1, maxArgs: 1 },
  ISBLANK: { minArgs: 1, maxArgs: 1 },
  LEFT: { minArgs: 1, maxArgs: 2 },
  LEN: { minArgs: 1, maxArgs: 1 },
  LOWER: { minArgs: 1, maxArgs: 1 },
  MAX: { minArgs: 1, maxArgs: 255 },
  MID: { minArgs: 3, maxArgs: 3 },
  MIN: { minArgs: 1, maxArgs: 255 },
  MOD: { minArgs: 2, maxArgs: 2 },
  MONTH: { minArgs: 1, maxArgs: 1 },
  NOT: { minArgs: 1, maxArgs: 1 },
  NOW: { minArgs: 0, maxArgs: 0 },
  OR: { minArgs: 1, maxArgs: 255 },
  POWER: { minArgs: 2, maxArgs: 2 },
  REPT: { minArgs: 2, maxArgs: 2 },
  RIGHT: { minArgs: 1, maxArgs: 2 },
  ROUND: { minArgs: 1, maxArgs: 2 },
  ROUNDDOWN: { minArgs: 1, maxArgs: 2 },
  ROUNDUP: { minArgs: 1, maxArgs: 2 },
  SEARCH: { minArgs: 2, maxArgs: 3 },
  SQRT: { minArgs: 1, maxArgs: 1 },
  SUBSTITUTE: { minArgs: 3, maxArgs: 4 },
  SUM: { minArgs: 1, maxArgs: 255 },
  TEXT: { minArgs: 1, maxArgs: 2 },
  TODAY: { minArgs: 0, maxArgs: 0 },
  TRIM: { minArgs: 1, maxArgs: 1 },
  UPPER: { minArgs: 1, maxArgs: 1 },
  VALUE: { minArgs: 1, maxArgs: 1 },
  WEEKDAY: { minArgs: 1, maxArgs: 1 },
  YEAR: { minArgs: 1, maxArgs: 1 },
};

const FORMULA_ERRORS = new Set([
  "#ERROR!",
  "#CYCLE!",
  "#DIV/0!",
  "#N/A",
  "#VALUE!",
  "#NUM!",
]);
const MAX_AST_CACHE = 256;
const astCache = new Map<string, FormulaAst>();
const fieldAstCache = new WeakMap<
  readonly Field[],
  Map<string, { expression: string; ast: FormulaAst }>
>();
const fieldVolatileCache = new WeakMap<
  readonly Field[],
  Map<string, { expression: string; volatile: boolean }>
>();

function isFormulaError(value: FormulaValue): value is string {
  return typeof value === "string" && FORMULA_ERRORS.has(value);
}

function tokenize(expression: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < expression.length) {
    const char = expression[index];
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === "{") {
      const end = expression.indexOf("}", index + 1);
      if (end < 0) throw new Error("Field reference is missing }");
      const reference = expression.slice(index + 1, end).trim();
      if (reference.length === 0) throw new Error("Field reference is empty");
      tokens.push({ type: "field", value: reference });
      index = end + 1;
      continue;
    }
    if (char === '"' || char === "'") {
      const quote = char;
      let cursor = index + 1;
      let text = "";
      let closed = false;
      while (cursor < expression.length) {
        const current = expression[cursor];
        if (current === "\\" && cursor + 1 < expression.length) {
          const next = expression[cursor + 1];
          text += next === "n" ? "\n" : next === "t" ? "\t" : next;
          cursor += 2;
          continue;
        }
        if (current === quote) {
          if (expression[cursor + 1] === quote) {
            text += quote;
            cursor += 2;
            continue;
          }
          closed = true;
          cursor += 1;
          break;
        }
        text += current;
        cursor += 1;
      }
      if (!closed) throw new Error("String literal is not closed");
      tokens.push({ type: "string", value: text });
      index = cursor;
      continue;
    }
    if (/[0-9]/.test(char) || (char === "." && /[0-9]/.test(expression[index + 1] ?? ""))) {
      let cursor = index;
      let seenDot = false;
      while (cursor < expression.length) {
        const current = expression[cursor];
        if (current === ".") {
          if (seenDot) break;
          seenDot = true;
          cursor += 1;
          continue;
        }
        if (!/[0-9]/.test(current)) break;
        cursor += 1;
      }
      if (cursor < expression.length && /[eE]/.test(expression[cursor])) {
        let exponentEnd = cursor + 1;
        if (expression[exponentEnd] === "+" || expression[exponentEnd] === "-") exponentEnd += 1;
        while (exponentEnd < expression.length && /[0-9]/.test(expression[exponentEnd])) {
          exponentEnd += 1;
        }
        if (exponentEnd > cursor + 1) cursor = exponentEnd;
      }
      tokens.push({ type: "number", value: expression.slice(index, cursor) });
      index = cursor;
      continue;
    }
    if (/[A-Za-z_]/.test(char)) {
      let cursor = index + 1;
      while (cursor < expression.length && /[A-Za-z0-9_]/.test(expression[cursor])) {
        cursor += 1;
      }
      tokens.push({ type: "identifier", value: expression.slice(index, cursor) });
      index = cursor;
      continue;
    }
    if (char === "(") {
      tokens.push({ type: "lparen", value: char });
      index += 1;
      continue;
    }
    if (char === ")") {
      tokens.push({ type: "rparen", value: char });
      index += 1;
      continue;
    }
    if (char === ",") {
      tokens.push({ type: "comma", value: char });
      index += 1;
      continue;
    }
    const two = expression.slice(index, index + 2);
    if (
      two === "||" ||
      two === "&&" ||
      two === "!=" ||
      two === "<>" ||
      two === ">=" ||
      two === "<=" ||
      two === "=="
    ) {
      tokens.push({ type: "operator", value: two });
      index += 2;
      continue;
    }
    if ("+-*/%=!<>&".includes(char)) {
      tokens.push({ type: "operator", value: char });
      index += 1;
      continue;
    }
    throw new Error(`Invalid character ${char}`);
  }
  tokens.push({ type: "eof", value: "" });
  return tokens;
}

class Parser {
  private index = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly fields: readonly Field[],
  ) {}

  parse(): FormulaAst {
    const ast = this.parseOr();
    if (this.peek().type !== "eof") throw new Error("Unexpected trailing expression");
    return ast;
  }

  private peek(): Token {
    return this.tokens[this.index];
  }

  private consume(): Token {
    return this.tokens[this.index++];
  }

  private matchOperator(operators: string[]): Token | null {
    const token = this.peek();
    if (token.type === "operator" && operators.includes(token.value)) {
      this.index += 1;
      return token;
    }
    return null;
  }

  private parseOr(): FormulaAst {
    let left = this.parseAnd();
    let operator = this.matchOperator(["||"]);
    while (operator) {
      left = { kind: "binary", operator: operator.value, left, right: this.parseAnd() };
      operator = this.matchOperator(["||"]);
    }
    return left;
  }

  private parseAnd(): FormulaAst {
    let left = this.parseComparison();
    let operator = this.matchOperator(["&&"]);
    while (operator) {
      left = { kind: "binary", operator: operator.value, left, right: this.parseComparison() };
      operator = this.matchOperator(["&&"]);
    }
    return left;
  }

  private parseComparison(): FormulaAst {
    let left = this.parseConcat();
    let operator = this.matchOperator(["=", "==", "!=", "<>", ">", ">=", "<", "<="]);
    while (operator) {
      left = { kind: "binary", operator: operator.value, left, right: this.parseConcat() };
      operator = this.matchOperator(["=", "==", "!=", "<>", ">", ">=", "<", "<="]);
    }
    return left;
  }

  private parseConcat(): FormulaAst {
    let left = this.parseAdditive();
    let operator = this.matchOperator(["&"]);
    while (operator) {
      left = { kind: "binary", operator: operator.value, left, right: this.parseAdditive() };
      operator = this.matchOperator(["&"]);
    }
    return left;
  }

  private parseAdditive(): FormulaAst {
    let left = this.parseMultiplicative();
    let operator = this.matchOperator(["+", "-"]);
    while (operator) {
      left = { kind: "binary", operator: operator.value, left, right: this.parseMultiplicative() };
      operator = this.matchOperator(["+", "-"]);
    }
    return left;
  }

  private parseMultiplicative(): FormulaAst {
    let left = this.parseUnary();
    let operator = this.matchOperator(["*", "/", "%"]);
    while (operator) {
      left = { kind: "binary", operator: operator.value, left, right: this.parseUnary() };
      operator = this.matchOperator(["*", "/", "%"]);
    }
    return left;
  }

  private parseUnary(): FormulaAst {
    const operator = this.matchOperator(["-", "+", "!"]);
    if (operator) {
      return {
        kind: "unary",
        operator: operator.value as "-" | "+" | "!",
        operand: this.parseUnary(),
      };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): FormulaAst {
    const token = this.consume();
    switch (token.type) {
      case "number":
        return { kind: "literal", value: Number(token.value) };
      case "string":
        return { kind: "literal", value: token.value };
      case "field": {
        const field =
          this.fields.find((candidate) => candidate.id === token.value) ??
          this.fields.find((candidate) => candidate.name === token.value);
        if (!field) throw new Error(`Unknown field ${token.value}`);
        return { kind: "field", fieldId: field.id };
      }
      case "identifier": {
        const name = token.value.toUpperCase();
        if (name === "TRUE") return { kind: "literal", value: true };
        if (name === "FALSE") return { kind: "literal", value: false };
        if (name === "NULL") return { kind: "literal", value: null };
        const spec = FUNCTIONS[name];
        if (!spec) throw new Error(`Unknown function ${token.value}`);
        if (this.peek().type !== "lparen") throw new Error(`Unknown identifier ${token.value}`);
        this.consume();
        const args: FormulaAst[] = [];
        if (this.peek().type !== "rparen") {
          while (true) {
            args.push(this.parseOr());
            if (this.peek().type === "comma") {
              this.consume();
              continue;
            }
            break;
          }
        }
        if (this.peek().type !== "rparen") throw new Error(`Function ${name} is missing )`);
        this.consume();
        if (args.length < spec.minArgs || args.length > spec.maxArgs) {
          throw new Error(`${name} expects ${spec.minArgs}..${spec.maxArgs} arguments`);
        }
        if (name === "IFS" && args.length % 2 !== 0) {
          throw new Error("IFS requires condition/result pairs");
        }
        return { kind: "call", name, args };
      }
      case "lparen": {
        const inner = this.parseOr();
        if (this.peek().type !== "rparen") throw new Error("Parenthesis is not closed");
        this.consume();
        return inner;
      }
      default:
        throw new Error("Expression syntax is invalid");
    }
  }
}

export function parseFormula(expression: string, fields: readonly Field[]): FormulaAst {
  const source = expression.trim().replace(/^=/, "").trim();
  if (source.length === 0) throw new Error("Formula is empty");
  return new Parser(tokenize(source), fields).parse();
}

function fieldsSignature(fields: readonly Field[]): string {
  return fields
    .map((field) =>
      `${field.id}:${field.type}:${field.name}:${
        field.type === "formula" ? field.config.expression : ""
      }`,
    )
    .sort()
    .join("|");
}

export function compileFormula(expression: string, fields: readonly Field[]): FormulaAst {
  const key = `${fieldsSignature(fields)}\u0001${expression}`;
  const cached = astCache.get(key);
  if (cached) {
    astCache.delete(key);
    astCache.set(key, cached);
    return cached;
  }
  const ast = parseFormula(expression, fields);
  astCache.set(key, ast);
  if (astCache.size > MAX_AST_CACHE) {
    const oldest = astCache.keys().next().value;
    if (oldest !== undefined) astCache.delete(oldest);
  }
  return ast;
}

export function formulaReferences(expression: string, fields: readonly Field[]): string[] {
  try {
    const refs = new Set<string>();
    collectFieldRefs(parseFormula(expression, fields), refs);
    return [...refs];
  } catch {
    return [];
  }
}

function collectFieldRefs(ast: FormulaAst, refs: Set<string>): void {
  switch (ast.kind) {
    case "field":
      refs.add(ast.fieldId);
      return;
    case "unary":
      collectFieldRefs(ast.operand, refs);
      return;
    case "binary":
      collectFieldRefs(ast.left, refs);
      collectFieldRefs(ast.right, refs);
      return;
    case "call":
      for (const arg of ast.args) collectFieldRefs(arg, refs);
      return;
    default:
      return;
  }
}

export function validateFormula(
  expression: string,
  fields: readonly Field[],
  fieldId?: string,
): string | null {
  let ast: FormulaAst;
  try {
    ast = parseFormula(expression, fields);
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid formula";
  }
  const refs = new Set<string>();
  collectFieldRefs(ast, refs);
  if (fieldId && refs.has(fieldId)) return "Formula cannot reference itself";
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (target: string): string | null => {
    if (visiting.has(target)) return "Formula cycle detected";
    if (visited.has(target)) return null;
    const field = fields.find((candidate) => candidate.id === target);
    if (!field) return "Formula references an unknown field";
    if (field.type !== "formula") {
      visited.add(target);
      return null;
    }
    visiting.add(target);
    let targetAst: FormulaAst;
    try {
      targetAst = parseFormula(field.config.expression, fields);
    } catch (error) {
      visiting.delete(target);
      return error instanceof Error ? error.message : "Invalid formula";
    }
    const targetRefs = new Set<string>();
    collectFieldRefs(targetAst, targetRefs);
    for (const ref of targetRefs) {
      const result = visit(ref);
      if (result) {
        visiting.delete(target);
        return result;
      }
    }
    visiting.delete(target);
    visited.add(target);
    return null;
  };
  for (const ref of refs) {
    const result = visit(ref);
    if (result) return result;
  }
  return null;
}

function personNames(value: PersonValue | PersonValue[]): string {
  if (Array.isArray(value)) return value.map((person) => person.name).join(", ");
  return value.name;
}

function cellTextValue(field: Field, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (field.type === "singleSelect" && typeof value === "string") {
    return field.config.options.find((option) => option.id === value)?.label ?? "";
  }
  if (field.type === "multiSelect" && Array.isArray(value)) {
    return (value as string[])
      .map((id) => field.config.options.find((option) => option.id === id)?.label ?? id)
      .join(", ");
  }
  if (field.type === "person" && (typeof value === "object" || Array.isArray(value))) {
    return personNames(value as PersonValue | PersonValue[]);
  }
  if (field.type === "link" && typeof value === "object" && !Array.isArray(value)) {
    const link = value as LinkValue;
    return link.text || link.url;
  }
  if (field.type === "attachment" && Array.isArray(value)) {
    return (value as { name?: string }[]).map((item) => item.name ?? "").filter(Boolean).join(", ");
  }
  if (Array.isArray(value)) return value.map(String).join(", ");
  return String(value);
}

function readFieldValue(
  database: DatabaseData,
  row: Row,
  field: Field,
  context: Required<FormulaContext>,
): FormulaValue {
  if (field.type === "formula") {
    return formulaValueOf(database, row, field.id, context.cache, context.visiting);
  }
  const value = row.cells[field.id] ?? null;
  if (value === null) return null;
  if (field.type === "number") {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (field.type === "checkbox") return value === true;
  if (field.type === "person" || field.type === "link" || field.type === "attachment") {
    return cellTextValue(field, value);
  }
  if (field.type === "singleSelect" || field.type === "multiSelect" || field.type === "date") {
    return cellTextValue(field, value);
  }
  return cellTextValue(field, value);
}

function toNumber(value: FormulaValue): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const text = value.trim().replace(/,/g, "");
    if (text.length === 0) return null;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isTruthy(value: FormulaValue): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return value.length > 0;
  return false;
}

function textOf(value: FormulaValue): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return value;
}

function dateOf(value: FormulaValue): Date | null {
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value);
  if (typeof value === "string" && value.trim().length > 0) {
    const text = value.trim();
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    const date = dateOnly
      ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
      : new Date(text);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function dateIso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function roundTo(value: number, precision: number, mode: "round" | "up" | "down"): number {
  const factor = 10 ** precision;
  const scaled = value * factor;
  const rounded =
    mode === "up" ? Math.ceil(scaled) : mode === "down" ? Math.floor(scaled) : Math.round(scaled);
  return rounded / factor;
}

function numberArgs(values: FormulaValue[]): number[] {
  const result: number[] = [];
  for (const value of values) {
    const number = toNumber(value);
    if (number !== null) result.push(number);
  }
  return result;
}

function applyFunction(name: string, args: FormulaValue[]): FormulaValue {
  switch (name) {
    case "SUM": {
      const values = numberArgs(args);
      return values.reduce((sum, value) => sum + value, 0);
    }
    case "AVERAGE": {
      const values = numberArgs(args);
      return values.length === 0 ? "#DIV/0!" : values.reduce((sum, value) => sum + value, 0) / values.length;
    }
    case "MIN": {
      const values = numberArgs(args);
      return values.length === 0 ? 0 : Math.min(...values);
    }
    case "MAX": {
      const values = numberArgs(args);
      return values.length === 0 ? 0 : Math.max(...values);
    }
    case "COUNT":
      return numberArgs(args).length;
    case "COUNTA":
      return args.filter((value) => value !== null && value !== "").length;
    case "ABS":
      return Math.abs(toNumber(args[0]) ?? 0);
    case "CEILING": {
      const precision = toNumber(args[1] ?? 0) ?? 0;
      return roundTo(toNumber(args[0]) ?? 0, precision, "up");
    }
    case "FLOOR": {
      const precision = toNumber(args[1] ?? 0) ?? 0;
      return roundTo(toNumber(args[0]) ?? 0, precision, "down");
    }
    case "INT":
      return Math.floor(toNumber(args[0]) ?? 0);
    case "MOD": {
      const divisor = toNumber(args[1]) ?? 0;
      return divisor === 0 ? "#DIV/0!" : (toNumber(args[0]) ?? 0) % divisor;
    }
    case "POWER":
      return (toNumber(args[0]) ?? 0) ** (toNumber(args[1]) ?? 0);
    case "ROUND":
    case "ROUNDUP":
    case "ROUNDDOWN": {
      const precision = toNumber(args[1] ?? 0) ?? 0;
      return roundTo(
        toNumber(args[0]) ?? 0,
        precision,
        name === "ROUND" ? "round" : name === "ROUNDUP" ? "up" : "down",
      );
    }
    case "SQRT": {
      const value = toNumber(args[0]) ?? 0;
      return value < 0 ? "#N/A" : Math.sqrt(value);
    }
    case "AND":
      return args.every(isTruthy);
    case "OR":
      return args.some(isTruthy);
    case "NOT":
      return !isTruthy(args[0] ?? null);
    case "IF":
      return isTruthy(args[0] ?? null) ? (args[1] ?? true) : (args[2] ?? false);
    case "ISBLANK":
      return args[0] === null || args[0] === "";
    case "CONCATENATE":
      return args.map(textOf).join("");
    case "LEN":
      return textOf(args[0] ?? null).length;
    case "LEFT": {
      const count = Math.max(0, Math.trunc(toNumber(args[1] ?? 1) ?? 1));
      return textOf(args[0] ?? null).slice(0, count);
    }
    case "RIGHT": {
      const text = textOf(args[0] ?? null);
      const count = Math.max(0, Math.trunc(toNumber(args[1] ?? 1) ?? 1));
      return count === 0 ? "" : text.slice(-count);
    }
    case "MID": {
      const text = textOf(args[0] ?? null);
      const start = Math.max(0, Math.trunc(toNumber(args[1] ?? 1) ?? 1) - 1);
      const count = Math.max(0, Math.trunc(toNumber(args[2] ?? 0) ?? 0));
      return text.slice(start, start + count);
    }
    case "LOWER":
      return textOf(args[0] ?? null).toLowerCase();
    case "UPPER":
      return textOf(args[0] ?? null).toUpperCase();
    case "TRIM":
      return textOf(args[0] ?? null).trim().replace(/\s+/g, " ");
    case "SUBSTITUTE": {
      const text = textOf(args[0] ?? null);
      const search = textOf(args[1] ?? null);
      const replacement = textOf(args[2] ?? null);
      if (search.length === 0) return text;
      const instance = toNumber(args[3] ?? 0);
      if (instance === null || instance <= 0) return text.split(search).join(replacement);
      let found = 0;
      let cursor = 0;
      let result = "";
      while (cursor <= text.length) {
        const index = text.indexOf(search, cursor);
        if (index < 0) {
          result += text.slice(cursor);
          break;
        }
        found += 1;
        result += text.slice(cursor, index);
        result += found === Math.trunc(instance) ? replacement : search;
        cursor = index + search.length;
      }
      return result;
    }
    case "REPT":
      return textOf(args[0] ?? null).repeat(Math.max(0, Math.trunc(toNumber(args[1] ?? 0) ?? 0)));
    case "FIND":
    case "SEARCH": {
      const needle = textOf(args[0] ?? null);
      const haystack = textOf(args[1] ?? null);
      const start = Math.max(1, Math.trunc(toNumber(args[2] ?? 1) ?? 1));
      if (start > haystack.length + 1) return "#N/A";
      const slice = haystack.slice(start - 1);
      const index =
        name === "FIND"
          ? slice.indexOf(needle)
          : slice.toLowerCase().indexOf(needle.toLowerCase());
      return index < 0 ? "#N/A" : index + start;
    }
    case "VALUE": {
      const number = toNumber(args[0] ?? null);
      return number === null ? "#VALUE!" : number;
    }
    case "TEXT": {
      const value = args[0] ?? null;
      const format = textOf(args[1] ?? "");
      if (typeof value === "number" && Number.isFinite(value)) {
        const percent = format.includes("%");
        const decimals = Math.max(0, Math.min(20, (format.split(".")[1] ?? "").replace(/[^0#]/g, "").length));
        const number = percent ? value * 100 : value;
        return `${number.toFixed(decimals)}${percent ? "%" : ""}`;
      }
      const date = dateOf(value);
      if (date && /[ymd]/i.test(format)) {
        if (/yyyy-mm-dd/i.test(format)) return dateIso(date);
        if (/yyyy/i.test(format)) return String(date.getFullYear());
        if (/mm/i.test(format)) return String(date.getMonth() + 1).padStart(2, "0");
        if (/dd/i.test(format)) return String(date.getDate()).padStart(2, "0");
      }
      return textOf(value);
    }
    case "TODAY":
      return dateIso(new Date());
    case "NOW":
      return new Date().toISOString();
    case "DATE": {
      const date = new Date(
        Math.trunc(toNumber(args[0]) ?? 1970),
        Math.trunc(toNumber(args[1]) ?? 1) - 1,
        Math.trunc(toNumber(args[2]) ?? 1),
      );
      return Number.isNaN(date.getTime()) ? "#VALUE!" : dateIso(date);
    }
    case "YEAR":
      return dateOf(args[0] ?? null)?.getFullYear() ?? "#VALUE!";
    case "MONTH": {
      const date = dateOf(args[0] ?? null);
      return date ? date.getMonth() + 1 : "#VALUE!";
    }
    case "DAY": {
      const date = dateOf(args[0] ?? null);
      return date ? date.getDate() : "#VALUE!";
    }
    case "WEEKDAY": {
      const date = dateOf(args[0] ?? null);
      return date ? date.getDay() : "#VALUE!";
    }
    case "DATEDIF": {
      const start = dateOf(args[0] ?? null);
      const end = dateOf(args[1] ?? null);
      if (!start || !end) return "#VALUE!";
      const unit = textOf(args[2] ?? "d").toLowerCase();
      const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
      if (unit === "d") return days;
      if (unit === "m") {
        return (end.getFullYear() - start.getFullYear()) * 12 + end.getMonth() - start.getMonth();
      }
      if (unit === "y") return end.getFullYear() - start.getFullYear();
      return "#VALUE!";
    }
    default:
      return "#ERROR!";
  }
}

function evaluateBinary(operator: string, left: FormulaValue, right: FormulaValue): FormulaValue {
  if (operator === "&") return textOf(left) + textOf(right);
  if (operator === "=" || operator === "==") {
    const leftNumber = toNumber(left);
    const rightNumber = toNumber(right);
    if (leftNumber !== null && rightNumber !== null) return leftNumber === rightNumber;
    return textOf(left) === textOf(right);
  }
  if (operator === "!=" || operator === "<>") {
    const leftNumber = toNumber(left);
    const rightNumber = toNumber(right);
    if (leftNumber !== null && rightNumber !== null) return leftNumber !== rightNumber;
    return textOf(left) !== textOf(right);
  }
  if (operator === "&&") return isTruthy(left) && isTruthy(right);
  if (operator === "||") return isTruthy(left) || isTruthy(right);
  if (operator === ">" || operator === ">=" || operator === "<" || operator === "<=") {
    const leftNumber = toNumber(left);
    const rightNumber = toNumber(right);
    const comparison =
      leftNumber !== null && rightNumber !== null
        ? leftNumber - rightNumber
        : textOf(left).localeCompare(textOf(right));
    if (operator === ">") return comparison > 0;
    if (operator === ">=") return comparison >= 0;
    if (operator === "<") return comparison < 0;
    return comparison <= 0;
  }
  const leftNumber = toNumber(left);
  const rightNumber = toNumber(right);
  if (leftNumber === null || rightNumber === null) return "#VALUE!";
  let result: number;
  if (operator === "+") result = leftNumber + rightNumber;
  else if (operator === "-") result = leftNumber - rightNumber;
  else if (operator === "*") result = leftNumber * rightNumber;
  else if (operator === "/") return rightNumber === 0 ? "#DIV/0!" : leftNumber / rightNumber;
  else if (operator === "%") return rightNumber === 0 ? "#DIV/0!" : leftNumber % rightNumber;
  else return "#ERROR!";
  return Number.isFinite(result) ? result : "#NUM!";
}

function evaluateAst(
  database: DatabaseData,
  row: Row,
  ast: FormulaAst,
  context: Required<FormulaContext>,
): FormulaValue {
  switch (ast.kind) {
    case "literal":
      return ast.value;
    case "field": {
      const field = database.fields.find((candidate) => candidate.id === ast.fieldId);
      return field ? readFieldValue(database, row, field, context) : "#N/A";
    }
    case "unary": {
      const value = evaluateAst(database, row, ast.operand, context);
      if (ast.operator === "!") return !isTruthy(value);
      const number = toNumber(value);
      if (number === null) return "#VALUE!";
      return ast.operator === "-" ? -number : number;
    }
    case "binary": {
      const left = evaluateAst(database, row, ast.left, context);
      if (isFormulaError(left)) return left;
      if (ast.operator === "&&") {
        if (!isTruthy(left)) return false;
        const right = evaluateAst(database, row, ast.right, context);
        return isFormulaError(right) ? right : isTruthy(right);
      }
      if (ast.operator === "||") {
        if (isTruthy(left)) return true;
        const right = evaluateAst(database, row, ast.right, context);
        return isFormulaError(right) ? right : isTruthy(right);
      }
      const right = evaluateAst(database, row, ast.right, context);
      if (isFormulaError(right)) return right;
      return evaluateBinary(ast.operator, left, right);
    }
    case "call": {
      if (ast.name === "IF") {
        const condition = evaluateAst(database, row, ast.args[0], context);
        if (isFormulaError(condition)) return condition;
        const branch = isTruthy(condition) ? ast.args[1] : ast.args[2];
        if (!branch) return isTruthy(condition);
        return evaluateAst(database, row, branch, context);
      }
      if (ast.name === "IFERROR") {
        const value = evaluateAst(database, row, ast.args[0], context);
        return isFormulaError(value) ? evaluateAst(database, row, ast.args[1], context) : value;
      }
      if (ast.name === "AND" || ast.name === "OR") {
        const isAnd = ast.name === "AND";
        for (const arg of ast.args) {
          const value = evaluateAst(database, row, arg, context);
          if (isFormulaError(value)) return value;
          if (isAnd && !isTruthy(value)) return false;
          if (!isAnd && isTruthy(value)) return true;
        }
        return isAnd;
      }
      if (ast.name === "IFS") {
        for (let index = 0; index + 1 < ast.args.length; index += 2) {
          const condition = evaluateAst(database, row, ast.args[index], context);
          if (isFormulaError(condition)) return condition;
          if (isTruthy(condition)) {
            return evaluateAst(database, row, ast.args[index + 1], context);
          }
        }
        return "#N/A";
      }
      const args = ast.args.map((arg) => evaluateAst(database, row, arg, context));
      const error = args.find(isFormulaError);
      if (error) return error;
      const result = applyFunction(ast.name, args);
      return typeof result === "number" && !Number.isFinite(result) ? "#NUM!" : result;
    }
  }
}

function astIsVolatile(ast: FormulaAst, fields: Field[], seen: Set<string>): boolean {
  switch (ast.kind) {
    case "call":
      if (ast.name === "TODAY" || ast.name === "NOW") return true;
      return ast.args.some((arg) => astIsVolatile(arg, fields, seen));
    case "field": {
      if (seen.has(ast.fieldId)) return false;
      seen.add(ast.fieldId);
      const field = fields.find((candidate) => candidate.id === ast.fieldId);
      if (!field || field.type !== "formula") return false;
      try {
        return astIsVolatile(compiledFieldAst(field, fields), fields, seen);
      } catch {
        return false;
      }
    }
    case "unary":
      return astIsVolatile(ast.operand, fields, seen);
    case "binary":
      return astIsVolatile(ast.left, fields, seen) || astIsVolatile(ast.right, fields, seen);
    default:
      return false;
  }
}

function compiledFieldAst(field: FormulaField, fields: readonly Field[]): FormulaAst {
  let cache = fieldAstCache.get(fields);
  if (!cache) {
    cache = new Map();
    fieldAstCache.set(fields, cache);
  }
  const cached = cache.get(field.id);
  if (cached && cached.expression === field.config.expression) return cached.ast;
  const ast = parseFormula(field.config.expression, fields);
  cache.set(field.id, { expression: field.config.expression, ast });
  return ast;
}

function formulaIsVolatile(field: FormulaField, fields: Field[]): boolean {
  let cache = fieldVolatileCache.get(fields);
  if (!cache) {
    cache = new Map();
    fieldVolatileCache.set(fields, cache);
  }
  const cached = cache.get(field.id);
  if (cached && cached.expression === field.config.expression) return cached.volatile;
  let volatile = false;
  try {
    volatile = astIsVolatile(compiledFieldAst(field, fields), fields, new Set());
  } catch {
    volatile = false;
  }
  cache.set(field.id, { expression: field.config.expression, volatile });
  return volatile;
}

export function formulaValueOf(
  database: DatabaseData,
  row: Row,
  fieldId: string,
  cache: Map<string, FormulaValue> = new Map(),
  visiting: Set<string> = new Set(),
): FormulaValue {
  const field = database.fields.find((candidate) => candidate.id === fieldId);
  if (!field || field.type !== "formula") return null;
  const key = `${row.id}\u0000${fieldId}`;
  const volatile = formulaIsVolatile(field, database.fields);
  const cached = cache.get(key);
  if (!volatile && cached !== undefined) return cached;
  if (visiting.has(fieldId)) {
    cache.set(key, "#CYCLE!");
    return "#CYCLE!";
  }
  const expression = field.config.expression.trim();
  if (expression.length === 0) {
    cache.set(key, null);
    return null;
  }
  visiting.add(fieldId);
  let result: FormulaValue;
  try {
    const ast = compiledFieldAst(field, database.fields);
    result = evaluateAst(database, row, ast, { cache, visiting });
  } catch {
    result = "#ERROR!";
  }
  visiting.delete(fieldId);
  if (!volatile) cache.set(key, result);
  return result;
}

export function formulaFieldOf(database: DatabaseData, fieldId: string): FormulaField | null {
  const field = database.fields.find((candidate) => candidate.id === fieldId);
  return field?.type === "formula" ? field : null;
}
