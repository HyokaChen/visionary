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

export type FormulaTables = ReadonlyMap<string, DatabaseData>;

export interface FormulaContext {
  cache?: Map<string, FormulaValue>;
  visiting?: Set<string>;
  tables?: FormulaTables;
}

interface EvalContext {
  cache: Map<string, FormulaValue>;
  visiting: Set<string>;
  cursorRow?: Row;
  cursorField?: Field;
  cursorValue?: FormulaValue;
  cursorDatabase?: DatabaseData;
  tables?: FormulaTables;
}

type TokenType =
  | "number"
  | "string"
  | "identifier"
  | "field"
  | "bracket"
  | "operator"
  | "lparen"
  | "rparen"
  | "comma"
  | "dot"
  | "colon"
  | "eof";

interface Token {
  type: TokenType;
  value: string;
}

export type FormulaAst =
  | { kind: "literal"; value: FormulaValue }
  | { kind: "field"; fieldId: string }
  | { kind: "fieldRange"; fieldIds: string[] }
  | { kind: "tableField"; tableName: string; fieldId: string }
  | { kind: "tableFieldRange"; tableName: string; fieldIds: string[] }
  | { kind: "table"; tableName: string }
  | { kind: "currentValue" }
  | { kind: "currentValueField"; fieldName: string; fieldId?: string }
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
  SUMIF: { minArgs: 2, maxArgs: 3 },
  COUNTIF: { minArgs: 2, maxArgs: 2 },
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
  "#REF!",
  "#VALUE!",
  "#NUM!",
]);
const MAX_AST_CACHE = 256;
const astCache = new Map<string, FormulaAst>();
const tablesSignatureCache = new WeakMap<object, string>();

export function formulaTableKey(name: string): string {
  return name.trim().toLowerCase();
}

export function createFormulaTables(databases: Iterable<DatabaseData>): Map<string, DatabaseData> {
  const tables = new Map<string, DatabaseData>();
  for (const database of databases) {
    const key = formulaTableKey(database.name);
    if (!tables.has(key)) tables.set(key, database);
  }
  return tables;
}

function tablesSignature(tables?: FormulaTables): string {
  if (!tables) return "";
  let signature = tablesSignatureCache.get(tables);
  if (signature !== undefined) return signature;
  signature = [...tables.values()]
    .map((database) => `${database.id}\u0000${database.name}\u0000${fieldsSignature(database.fields)}`)
    .sort()
    .join("\u0001");
  tablesSignatureCache.set(tables, signature);
  return signature;
}

function tableForName(
  name: string,
  fields: readonly Field[],
  currentTable: string | undefined,
  tables?: FormulaTables,
): { name: string; fields: readonly Field[] } | null {
  const normalized = formulaTableKey(name);
  if (
    (currentTable && normalized === formulaTableKey(currentTable)) ||
    normalized === "table" ||
    normalized === "数据表"
  ) {
    return { name: currentTable ?? name, fields };
  }
  const other = tables?.get(normalized);
  return other ? { name: other.name, fields: other.fields } : null;
}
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
    if (char === "[") {
      let cursor = index + 1;
      let reference = "";
      let closed = false;
      while (cursor < expression.length) {
        const current = expression[cursor];
        if (current === "\\" && expression[cursor + 1] === "]") {
          reference += "]";
          cursor += 2;
          continue;
        }
        if (current === "]") {
          closed = true;
          cursor += 1;
          break;
        }
        reference += current;
        cursor += 1;
      }
      if (!closed) throw new Error("Field reference is missing ]");
      if (reference.trim().length === 0) throw new Error("Field reference is empty");
      tokens.push({ type: "bracket", value: reference.trim() });
      index = cursor;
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
    if (char === "@") {
      index += 1;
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
    if (char === ".") {
      tokens.push({ type: "dot", value: char });
      index += 1;
      continue;
    }
    if (char === ":") {
      tokens.push({ type: "colon", value: char });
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

const METHOD_NAMES = new Set([
  "SUM",
  "AVERAGE",
  "COUNT",
  "COUNTA",
  "MIN",
  "MAX",
  "SUMIF",
  "COUNTIF",
]);

class Parser {
  private index = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly fields: readonly Field[],
    private readonly tableName?: string,
    private readonly tables?: FormulaTables,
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

  private fieldIn(fields: readonly Field[], name: string): Field | null {
    return (
      fields.find((candidate) => candidate.id === name) ??
      fields.find((candidate) => candidate.name === name) ??
      null
    );
  }

  private fieldByName(name: string): Field {
    const field = this.fieldIn(this.fields, name);
    if (!field) throw new Error(`Unknown field ${name}`);
    return field;
  }

  private tableReference(name: string): { name: string; fields: readonly Field[] } | null {
    return tableForName(name, this.fields, this.tableName, this.tables);
  }

  private bracketReference(name: string): FormulaAst {
    if (/^@?currentvalue$/i.test(name.trim())) return { kind: "currentValue" };
    const field = this.fieldIn(this.fields, name);
    if (field) return { kind: "field", fieldId: field.id };
    const table = this.tableReference(name);
    if (table) return { kind: "table", tableName: table.name };
    throw new Error(`Unknown field ${name}`);
  }

  private rangeFieldIds(fields: readonly Field[], leftId: string, rightId: string): string[] {
    const left = fields.findIndex((candidate) => candidate.id === leftId);
    const right = fields.findIndex((candidate) => candidate.id === rightId);
    if (left < 0 || right < 0) throw new Error("Range references an unknown field");
    const start = Math.min(left, right);
    const end = Math.max(left, right);
    return fields.slice(start, end + 1).map((field) => field.id);
  }

  private parsePostfix(initial: FormulaAst): FormulaAst {
    let node = initial;
    while (true) {
      if (this.peek().type === "colon") {
        const right = this.tokens[this.index + 1];
        if (!right || right.type !== "bracket") {
          throw new Error("Range must end with a field reference");
        }
        this.index += 2;
        if (node.kind === "field") {
          const rightField = this.fieldByName(right.value);
          node = {
            kind: "fieldRange",
            fieldIds: this.rangeFieldIds(this.fields, node.fieldId, rightField.id),
          };
          continue;
        }
        if (node.kind === "tableField") {
          const table = this.tableReference(node.tableName);
          const fields = table?.fields ?? this.fields;
          const rightField = this.fieldIn(fields, right.value);
          if (table && !rightField) throw new Error(`Unknown field ${right.value}`);
          node = {
            kind: "tableFieldRange",
            tableName: table?.name ?? node.tableName,
            fieldIds: rightField
              ? this.rangeFieldIds(fields, node.fieldId, rightField.id)
              : [node.fieldId, right.value],
          };
          continue;
        }
        throw new Error("Range must start with a field reference");
      }
      if (this.peek().type !== "dot") break;
      this.consume();
      const next = this.peek();
      if (next.type === "bracket") {
        this.consume();
        if (node.kind === "currentValue") {
          const local = this.fieldIn(this.fields, next.value);
          node = {
            kind: "currentValueField",
            fieldName: next.value,
            ...(local ? { fieldId: local.id } : {}),
          };
          continue;
        }
        if (node.kind === "table") {
          const table = this.tableReference(node.tableName);
          const field = this.fieldIn(table?.fields ?? this.fields, next.value);
          if (table && !field) throw new Error(`Unknown field ${next.value}`);
          node = {
            kind: "tableField",
            tableName: table?.name ?? node.tableName,
            fieldId: field?.id ?? next.value,
          };
          continue;
        }
        throw new Error("Dot access requires a table or CurrentValue");
      }
      if (next.type === "identifier") {
        this.consume();
        const method = next.value.toUpperCase();
        if (!METHOD_NAMES.has(method)) throw new Error(`Unknown method ${next.value}`);
        const spec = FUNCTIONS[method];
        if (!spec) throw new Error(`Unknown method ${next.value}`);
        if (this.peek().type !== "lparen") throw new Error(`Method ${method} is missing (`);
        const args = this.parseArguments(method, spec, 1);
        node = { kind: "call", name: method, args: [node, ...args] };
        continue;
      }
      throw new Error("Dot access requires a field or method");
    }
    return node;
  }

  private parseArguments(name: string, spec: FunctionSpec, prefix = 0): FormulaAst[] {
    if (this.peek().type !== "lparen") throw new Error(`Function ${name} is missing (`);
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
    const total = args.length + prefix;
    if (total < spec.minArgs || total > spec.maxArgs) {
      throw new Error(`${name} expects ${spec.minArgs}..${spec.maxArgs} arguments`);
    }
    if (name === "IFS" && total % 2 !== 0) {
      throw new Error("IFS requires condition/result pairs");
    }
    return args;
  }

  private parsePrimary(): FormulaAst {
    const token = this.consume();
    switch (token.type) {
      case "number":
        return { kind: "literal", value: Number(token.value) };
      case "string":
        return { kind: "literal", value: token.value };
      case "field":
        return this.parsePostfix({ kind: "field", fieldId: this.fieldByName(token.value).id });
      case "bracket": {
        const next = this.tokens[this.index + 1];
        if (this.peek().type === "dot" && next?.type === "bracket") {
          this.consume();
          const fieldToken = this.consume();
          if (fieldToken.type !== "bracket") throw new Error("Table field is missing");
          const table = this.tableReference(token.value);
          const field = this.fieldIn(table?.fields ?? this.fields, fieldToken.value);
          if (table && !field) throw new Error(`Unknown field ${fieldToken.value}`);
          return this.parsePostfix({
            kind: "tableField",
            tableName: table?.name ?? token.value,
            fieldId: field?.id ?? fieldToken.value,
          });
        }
        return this.parsePostfix(this.bracketReference(token.value));
      }
      case "identifier": {
        const name = token.value.toUpperCase();
        if (name === "TRUE") return { kind: "literal", value: true };
        if (name === "FALSE") return { kind: "literal", value: false };
        if (name === "NULL") return { kind: "literal", value: null };
        if (name === "CURRENTVALUE") return this.parsePostfix({ kind: "currentValue" });
        const spec = FUNCTIONS[name];
        if (!spec) throw new Error(`Unknown function ${token.value}`);
        const args = this.parseArguments(name, spec);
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

export function parseFormula(
  expression: string,
  fields: readonly Field[],
  tableName?: string,
  tables?: FormulaTables,
): FormulaAst {
  const source = expression.trim().replace(/^=/, "").trim();
  if (source.length === 0) throw new Error("Formula is empty");
  return new Parser(tokenize(source), fields, tableName, tables).parse();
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

export function compileFormula(
  expression: string,
  fields: readonly Field[],
  tableName?: string,
  tables?: FormulaTables,
): FormulaAst {
  const key = `${fieldsSignature(fields)}\u0001${tableName ?? ""}\u0001${tablesSignature(tables)}\u0001${expression}`;
  const cached = astCache.get(key);
  if (cached) {
    astCache.delete(key);
    astCache.set(key, cached);
    return cached;
  }
  const ast = parseFormula(expression, fields, tableName, tables);
  astCache.set(key, ast);
  if (astCache.size > MAX_AST_CACHE) {
    const oldest = astCache.keys().next().value;
    if (oldest !== undefined) astCache.delete(oldest);
  }
  return ast;
}

export function formulaReferences(
  expression: string,
  fields: readonly Field[],
  tableName?: string,
  tables?: FormulaTables,
): string[] {
  try {
    const refs = new Set<string>();
    collectFieldRefs(parseFormula(expression, fields, tableName, tables), refs);
    return [...refs];
  } catch {
    return [];
  }
}

function collectDependencyRefs(ast: FormulaAst, refs: Set<string>): void {
  switch (ast.kind) {
    case "field":
      refs.add(ast.fieldId);
      return;
    case "currentValueField":
      if (ast.fieldId) refs.add(ast.fieldId);
      return;
    case "fieldRange":
      for (const fieldId of ast.fieldIds) refs.add(fieldId);
      return;
    case "unary":
      collectDependencyRefs(ast.operand, refs);
      return;
    case "binary":
      collectDependencyRefs(ast.left, refs);
      collectDependencyRefs(ast.right, refs);
      return;
    case "call":
      for (const arg of ast.args) collectDependencyRefs(arg, refs);
      return;
    default:
      return;
  }
}

function collectFieldRefs(ast: FormulaAst, refs: Set<string>): void {
  switch (ast.kind) {
    case "field":
    case "tableField":
      refs.add(ast.fieldId);
      return;
    case "currentValueField":
      if (ast.fieldId) refs.add(ast.fieldId);
      return;
    case "fieldRange":
    case "tableFieldRange":
      for (const fieldId of ast.fieldIds) refs.add(fieldId);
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

function validateTableRefs(
  ast: FormulaAst,
  fields: readonly Field[],
  tableName?: string,
  tables?: FormulaTables,
): string | null {
  switch (ast.kind) {
    case "table":
    case "tableField":
    case "tableFieldRange": {
      const table = tableForName(ast.tableName, fields, tableName, tables);
      if (!table) return `Unknown table ${ast.tableName}`;
      if (ast.kind === "table") return null;
      const fieldIds = ast.kind === "tableField" ? [ast.fieldId] : ast.fieldIds;
      const missing = fieldIds.find(
        (fieldId) => !table.fields.some((field) => field.id === fieldId),
      );
      return missing ? `Unknown field ${missing}` : null;
    }
    case "unary":
      return validateTableRefs(ast.operand, fields, tableName, tables);
    case "binary":
      return (
        validateTableRefs(ast.left, fields, tableName, tables) ??
        validateTableRefs(ast.right, fields, tableName, tables)
      );
    case "call":
      for (const arg of ast.args) {
        const error = validateTableRefs(arg, fields, tableName, tables);
        if (error) return error;
      }
      return null;
    default:
      return null;
  }
}

export function validateFormula(
  expression: string,
  fields: readonly Field[],
  fieldId?: string,
  tableName?: string,
  tables?: FormulaTables,
): string | null {
  let ast: FormulaAst;
  try {
    ast = parseFormula(expression, fields, tableName, tables);
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid formula";
  }
  const tableError = validateTableRefs(ast, fields, tableName, tables);
  if (tableError) return tableError;
  const refs = new Set<string>();
  collectDependencyRefs(ast, refs);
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
      targetAst = parseFormula(field.config.expression, fields, tableName, tables);
    } catch (error) {
      visiting.delete(target);
      return error instanceof Error ? error.message : "Invalid formula";
    }
    const targetRefs = new Set<string>();
    collectDependencyRefs(targetAst, targetRefs);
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
  context: EvalContext,
): FormulaValue {
  if (field.type === "formula") {
    return formulaValueOf(
      database,
      row,
      field.id,
      context.cache,
      context.visiting,
      context.tables,
    );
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

interface FormulaScope {
  calls: Map<FormulaAst, FormulaValue>;
  lists: Map<string, FormulaValue[]>;
  dependencies: WeakMap<FormulaAst, boolean>;
}

const scopeByCache = new WeakMap<Map<string, FormulaValue>, FormulaScope>();

function scopeFor(cache: Map<string, FormulaValue>): FormulaScope {
  let scope = scopeByCache.get(cache);
  if (!scope) {
    scope = {
      calls: new Map(),
      lists: new Map(),
      dependencies: new WeakMap(),
    };
    scopeByCache.set(cache, scope);
  }
  return scope;
}

function isColumnRef(ast: FormulaAst): boolean {
  return (
    ast.kind === "field" ||
    ast.kind === "tableField" ||
    ast.kind === "tableFieldRange" ||
    ast.kind === "table"
  );
}

function dependsOnCurrentRow(ast: FormulaAst, scope: FormulaScope): boolean {
  const cached = scope.dependencies.get(ast);
  if (cached !== undefined) return cached;
  let result: boolean;
  switch (ast.kind) {
    case "field":
    case "fieldRange":
      result = true;
      break;
    case "tableField":
    case "tableFieldRange":
    case "table":
    case "currentValue":
    case "currentValueField":
    case "literal":
      result = false;
      break;
    case "unary":
      result = dependsOnCurrentRow(ast.operand, scope);
      break;
    case "binary":
      result =
        dependsOnCurrentRow(ast.left, scope) ||
        dependsOnCurrentRow(ast.right, scope);
      break;
    case "call": {
      if (ast.name === "TODAY" || ast.name === "NOW") {
        result = true;
        break;
      }
      const columnTarget =
        (ast.name === "SUMIF" || ast.name === "COUNTIF") &&
        ast.args.length > 0 &&
        isColumnRef(ast.args[0]);
      result = ast.args.some(
        (arg, index) =>
          !(columnTarget && index === 0) && dependsOnCurrentRow(arg, scope),
      );
      break;
    }
  }
  scope.dependencies.set(ast, result);
  return result;
}

function hasInvalidTableRef(
  ast: FormulaAst,
  database: DatabaseData,
  tables?: FormulaTables,
): boolean {
  switch (ast.kind) {
    case "table":
    case "tableField":
    case "tableFieldRange":
      return !resolveTable(database, ast.tableName, tables);
    case "unary":
      return hasInvalidTableRef(ast.operand, database, tables);
    case "binary":
      return (
        hasInvalidTableRef(ast.left, database, tables) ||
        hasInvalidTableRef(ast.right, database, tables)
      );
    case "call":
      return ast.args.some((arg) => hasInvalidTableRef(arg, database, tables));
    default:
      return false;
  }
}

function resolveTable(
  database: DatabaseData,
  tableName: string,
  tables?: FormulaTables,
): DatabaseData | null {
  const normalized = formulaTableKey(tableName);
  if (
    normalized === formulaTableKey(database.name) ||
    normalized === "table" ||
    normalized === "数据表"
  ) {
    return database;
  }
  return tables?.get(normalized) ?? null;
}

function resolveTableField(
  database: DatabaseData,
  tableName: string,
  fieldId: string,
  tables?: FormulaTables,
): Field | null {
  const table = resolveTable(database, tableName, tables);
  return table?.fields.find((field) => field.id === fieldId) ?? null;
}

function fieldColumnValues(
  database: DatabaseData,
  field: Field,
  context: EvalContext,
): FormulaValue[] {
  const key = `field\u0000${database.id}\u0000${field.id}`;
  const scope = scopeFor(context.cache);
  const cached = scope.lists.get(key);
  if (cached) return cached;
  const values: FormulaValue[] = [];
  for (const row of database.rows) {
    values.push(readFieldValue(database, row, field, context));
  }
  scope.lists.set(key, values);
  return values;
}

function tableFieldValues(
  database: DatabaseData,
  field: Field,
  context: EvalContext,
): FormulaValue[] {
  const key = `table\u0000${database.id}\u0000${field.id}`;
  const scope = scopeFor(context.cache);
  const cached = scope.lists.get(key);
  if (cached) return cached;
  const values: FormulaValue[] = [];
  for (const row of database.rows) {
    values.push(readFieldValue(database, row, field, context));
  }
  scope.lists.set(key, values);
  return values;
}

interface AggregateRange {
  values: FormulaValue[];
  rows: (Row | undefined)[];
  fields: (Field | undefined)[];
  database: DatabaseData;
}

function aggregateRange(
  database: DatabaseData,
  row: Row,
  ast: FormulaAst,
  context: EvalContext,
): AggregateRange | null {
  if (ast.kind === "field") {
    const field = database.fields.find((candidate) => candidate.id === ast.fieldId);
    if (!field) return null;
    const values = fieldColumnValues(database, field, context);
    return {
      values,
      rows: database.rows,
      fields: values.map(() => field),
      database,
    };
  }
  if (ast.kind === "fieldRange") {
    const fields = ast.fieldIds
      .map((fieldId) => database.fields.find((candidate) => candidate.id === fieldId))
      .filter((field): field is Field => Boolean(field));
    return {
      values: fields.map((field) => readFieldValue(database, row, field, context)),
      rows: fields.map(() => row),
      fields,
      database,
    };
  }
  if (ast.kind === "tableField") {
    const table = resolveTable(database, ast.tableName, context.tables);
    const field = table?.fields.find((candidate) => candidate.id === ast.fieldId);
    if (!table || !field) return null;
    const values = tableFieldValues(table, field, context);
    return {
      values,
      rows: table.rows,
      fields: values.map(() => field),
      database: table,
    };
  }
  if (ast.kind === "tableFieldRange") {
    const table = resolveTable(database, ast.tableName, context.tables);
    if (!table) return null;
    const fields = ast.fieldIds
      .map((fieldId) => table.fields.find((candidate) => candidate.id === fieldId))
      .filter((field): field is Field => Boolean(field));
    if (fields.length === 0) return null;
    const values: FormulaValue[] = [];
    const rows: Row[] = [];
    const rowFields: Field[] = [];
    for (const target of table.rows) {
      for (const field of fields) {
        values.push(readFieldValue(table, target, field, context));
        rows.push(target);
        rowFields.push(field);
      }
    }
    return { values, rows, fields: rowFields, database: table };
  }
  if (ast.kind === "table") {
    const table = resolveTable(database, ast.tableName, context.tables);
    if (!table) return null;
    return {
      values: table.rows.map(() => null),
      rows: table.rows,
      fields: table.rows.map(() => undefined),
      database: table,
    };
  }
  return null;
}

function operandValues(
  database: DatabaseData,
  row: Row,
  ast: FormulaAst,
  context: EvalContext,
): FormulaValue[] | null {
  if (
    ast.kind === "fieldRange" ||
    ast.kind === "tableField" ||
    ast.kind === "tableFieldRange"
  ) {
    return aggregateRange(database, row, ast, context)?.values ?? null;
  }
  if (ast.kind === "table") return null;
  return [evaluateAst(database, row, ast, context)];
}

function evaluateAggregate(
  name: string,
  ast: Extract<FormulaAst, { kind: "call" }>,
  database: DatabaseData,
  row: Row,
  context: EvalContext,
): FormulaValue {
  const values: FormulaValue[] = [];
  for (const arg of ast.args) {
    const list = operandValues(database, row, arg, context);
    if (!list) {
      return hasInvalidTableRef(arg, database, context.tables) ? "#REF!" : "#VALUE!";
    }
    for (const value of list) {
      if (isFormulaError(value)) return value;
      values.push(value);
    }
  }
  return applyFunction(name, values);
}

function evaluateConditionalAggregate(
  name: "SUMIF" | "COUNTIF",
  ast: Extract<FormulaAst, { kind: "call" }>,
  database: DatabaseData,
  row: Row,
  context: EvalContext,
): FormulaValue {
  const target = aggregateRange(database, row, ast.args[0], context);
  if (!target) {
    return hasInvalidTableRef(ast.args[0], database, context.tables) ? "#REF!" : "#VALUE!";
  }
  if (name === "SUMIF" && target.fields.every((field) => !field)) {
    return "#VALUE!";
  }
  const criteria = ast.args[1];
  const sumValues =
    name === "SUMIF" && ast.args.length === 3
      ? aggregateRange(database, row, ast.args[2], context)?.values ?? null
      : null;
  if (name === "SUMIF" && ast.args.length === 3 && !sumValues) return "#VALUE!";
  let total = 0;
  let count = 0;
  for (let index = 0; index < target.values.length; index += 1) {
    const value = target.values[index] ?? null;
    const cursorContext: EvalContext = {
      ...context,
      cursorRow: target.rows[index],
      cursorField: target.fields[index],
      cursorValue: value,
      cursorDatabase: target.database,
    };
    const condition = evaluateAst(database, row, criteria, cursorContext);
    if (isFormulaError(condition)) return condition;
    const direct =
      criteria.kind === "literal" ||
      criteria.kind === "field" ||
      criteria.kind === "currentValue" ||
      criteria.kind === "currentValueField";
    const matches = direct
      ? isTruthy(evaluateBinary("=", value, condition))
      : isTruthy(condition);
    if (!matches) continue;
    if (name === "COUNTIF") {
      count += 1;
      continue;
    }
    const sumValue = sumValues ? (sumValues[index] ?? null) : value;
    const number = toNumber(sumValue);
    if (number !== null) total += number;
  }
  return name === "COUNTIF" ? count : total;
}

function evaluateCall(
  ast: Extract<FormulaAst, { kind: "call" }>,
  database: DatabaseData,
  row: Row,
  context: EvalContext,
): FormulaValue {
  if (ast.name === "IF") {
    const condition = evaluateAst(database, row, ast.args[0], context);
    if (isFormulaError(condition)) return condition;
    const branch = isTruthy(condition) ? ast.args[1] : ast.args[2];
    if (!branch) return isTruthy(condition);
    return evaluateAst(database, row, branch, context);
  }
  if (ast.name === "IFERROR") {
    const value = evaluateAst(database, row, ast.args[0], context);
    return isFormulaError(value)
      ? evaluateAst(database, row, ast.args[1], context)
      : value;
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
  if (ast.name === "SUMIF" || ast.name === "COUNTIF") {
    return evaluateConditionalAggregate(ast.name, ast, database, row, context);
  }
  if (
    ast.name === "SUM" ||
    ast.name === "AVERAGE" ||
    ast.name === "MIN" ||
    ast.name === "MAX" ||
    ast.name === "COUNT" ||
    ast.name === "COUNTA"
  ) {
    return evaluateAggregate(ast.name, ast, database, row, context);
  }
  const args = ast.args.map((arg) =>
    evaluateAst(database, row, arg, context),
  );
  const error = args.find(isFormulaError);
  if (error) return error;
  const result = applyFunction(ast.name, args);
  return typeof result === "number" && !Number.isFinite(result) ? "#NUM!" : result;
}

function applyFunction(name: string, args: FormulaValue[]): FormulaValue {
  switch (name) {
    case "SUM": {
      let total = 0;
      for (const value of args) {
        const number = toNumber(value);
        if (number !== null) total += number;
      }
      return total;
    }
    case "AVERAGE": {
      let total = 0;
      let count = 0;
      for (const value of args) {
        const number = toNumber(value);
        if (number !== null) {
          total += number;
          count += 1;
        }
      }
      return count === 0 ? "#DIV/0!" : total / count;
    }
    case "MIN": {
      let result: number | null = null;
      for (const value of args) {
        const number = toNumber(value);
        if (number !== null && (result === null || number < result)) result = number;
      }
      return result ?? 0;
    }
    case "MAX": {
      let result: number | null = null;
      for (const value of args) {
        const number = toNumber(value);
        if (number !== null && (result === null || number > result)) result = number;
      }
      return result ?? 0;
    }
    case "COUNT": {
      let count = 0;
      for (const value of args) {
        if (toNumber(value) !== null) count += 1;
      }
      return count;
    }
    case "COUNTA": {
      let count = 0;
      for (const value of args) {
        if (value !== null && value !== "") count += 1;
      }
      return count;
    }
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
  context: EvalContext,
): FormulaValue {
  switch (ast.kind) {
    case "literal":
      return ast.value;
    case "field": {
      const field = database.fields.find((candidate) => candidate.id === ast.fieldId);
      return field ? readFieldValue(database, row, field, context) : "#N/A";
    }
    case "currentValue":
      return context.cursorValue ?? null;
    case "currentValueField": {
      if (!context.cursorRow) return "#VALUE!";
      const cursorDatabase = context.cursorDatabase ?? database;
      const field =
        cursorDatabase.fields.find((candidate) => candidate.name === ast.fieldName) ??
        (ast.fieldId
          ? cursorDatabase.fields.find((candidate) => candidate.id === ast.fieldId)
          : undefined) ??
        database.fields.find((candidate) => candidate.name === ast.fieldName) ??
        (ast.fieldId
          ? database.fields.find((candidate) => candidate.id === ast.fieldId)
          : undefined);
      return field
        ? readFieldValue(cursorDatabase, context.cursorRow, field, context)
        : "#N/A";
    }
    case "fieldRange":
    case "tableField":
    case "tableFieldRange":
      return hasInvalidTableRef(ast, database, context.tables) ? "#REF!" : "#VALUE!";
    case "table":
      return resolveTable(database, ast.tableName, context.tables) ? "#VALUE!" : "#REF!";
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
      const scope = scopeFor(context.cache);
      const cacheable =
        context.cursorRow === undefined && !dependsOnCurrentRow(ast, scope);
      if (cacheable && scope.calls.has(ast)) {
        return scope.calls.get(ast) ?? null;
      }
      const result = evaluateCall(ast, database, row, context);
      if (cacheable && !isFormulaError(result)) scope.calls.set(ast, result);
      return result;
    }
  }
}

function astIsVolatile(
  ast: FormulaAst,
  fields: readonly Field[],
  seen: Set<string>,
  tableName?: string,
  tables?: FormulaTables,
): boolean {
  switch (ast.kind) {
    case "call":
      if (ast.name === "TODAY" || ast.name === "NOW") return true;
      return ast.args.some((arg) => astIsVolatile(arg, fields, seen, tableName, tables));
    case "field":
      return fieldIsVolatile(ast.fieldId, fields, seen, tableName, tables);
    case "tableField": {
      const table = tableForName(ast.tableName, fields, tableName, tables);
      return table
        ? fieldIsVolatile(ast.fieldId, table.fields, seen, table.name, tables)
        : false;
    }
    case "currentValueField":
      return false;
    case "fieldRange":
      return ast.fieldIds.some((fieldId) =>
        fieldIsVolatile(fieldId, fields, seen, tableName, tables),
      );
    case "tableFieldRange": {
      const table = tableForName(ast.tableName, fields, tableName, tables);
      if (!table) return false;
      return ast.fieldIds.some((fieldId) =>
        fieldIsVolatile(fieldId, table.fields, seen, table.name, tables),
      );
    }
    case "unary":
      return astIsVolatile(ast.operand, fields, seen, tableName, tables);
    case "binary":
      return (
        astIsVolatile(ast.left, fields, seen, tableName, tables) ||
        astIsVolatile(ast.right, fields, seen, tableName, tables)
      );
    default:
      return false;
  }
}

function fieldIsVolatile(
  fieldId: string,
  fields: readonly Field[],
  seen: Set<string>,
  tableName: string | undefined,
  tables?: FormulaTables,
): boolean {
  const key = `${tableName ?? ""}\u0000${fieldId}`;
  if (seen.has(key)) return false;
  seen.add(key);
  const field = fields.find((candidate) => candidate.id === fieldId);
  if (!field || field.type !== "formula") return false;
  try {
    return astIsVolatile(
      compiledFieldAst(field, fields, tableName, tables),
      fields,
      seen,
      tableName,
      tables,
    );
  } catch {
    return false;
  }
}

function compiledFieldAst(
  field: FormulaField,
  fields: readonly Field[],
  tableName?: string,
  tables?: FormulaTables,
): FormulaAst {
  let cache = fieldAstCache.get(fields);
  if (!cache) {
    cache = new Map();
    fieldAstCache.set(fields, cache);
  }
  const key = `${field.id}\u0000${tableName ?? ""}\u0000${tablesSignature(tables)}`;
  const cached = cache.get(key);
  if (cached && cached.expression === field.config.expression) return cached.ast;
  const ast = parseFormula(field.config.expression, fields, tableName, tables);
  cache.set(key, { expression: field.config.expression, ast });
  return ast;
}

function formulaIsVolatile(
  field: FormulaField,
  fields: readonly Field[],
  tableName?: string,
  tables?: FormulaTables,
): boolean {
  let cache = fieldVolatileCache.get(fields);
  if (!cache) {
    cache = new Map();
    fieldVolatileCache.set(fields, cache);
  }
  const key = `${field.id}\u0000${tableName ?? ""}\u0000${tablesSignature(tables)}`;
  const cached = cache.get(key);
  if (cached && cached.expression === field.config.expression) return cached.volatile;
  let volatile = false;
  try {
    volatile = astIsVolatile(
      compiledFieldAst(field, fields, tableName, tables),
      fields,
      new Set(),
      tableName,
      tables,
    );
  } catch {
    volatile = false;
  }
  cache.set(key, { expression: field.config.expression, volatile });
  return volatile;
}

export function formulaValueOf(
  database: DatabaseData,
  row: Row,
  fieldId: string,
  cache: Map<string, FormulaValue> = new Map(),
  visiting: Set<string> = new Set(),
  tables?: FormulaTables,
): FormulaValue {
  const field = database.fields.find((candidate) => candidate.id === fieldId);
  if (!field || field.type !== "formula") return null;
  const key = `${database.id}\u0000${row.id}\u0000${fieldId}`;
  const visitKey = `${database.id}\u0000${fieldId}`;
  const volatile = formulaIsVolatile(field, database.fields, database.name, tables);
  const cached = cache.get(key);
  if (!volatile && cached !== undefined) return cached;
  if (visiting.has(visitKey)) {
    cache.set(key, "#CYCLE!");
    return "#CYCLE!";
  }
  const expression = field.config.expression.trim();
  if (expression.length === 0) {
    cache.set(key, null);
    return null;
  }
  visiting.add(visitKey);
  let result: FormulaValue;
  try {
    const ast = compiledFieldAst(field, database.fields, database.name, tables);
    result = evaluateAst(database, row, ast, { cache, visiting, tables });
  } catch {
    result = "#ERROR!";
  }
  visiting.delete(visitKey);
  if (!volatile) cache.set(key, result);
  return result;
}

export function formulaFieldOf(database: DatabaseData, fieldId: string): FormulaField | null {
  const field = database.fields.find((candidate) => candidate.id === fieldId);
  return field?.type === "formula" ? field : null;
}
