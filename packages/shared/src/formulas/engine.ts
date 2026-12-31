import { ColumnDataType, ColumnSchemaMetadata, isMissingValue } from '../schema/inference';

export const FORMULA_LIMITS = {
  MAX_FORMULA_LENGTH: 500,
  MAX_AST_NODES: 100,
  MAX_AST_DEPTH: 20,
  MAX_METRICS: 20,
  MAX_DEPENDENCY_DEPTH: 10,
  MAX_FUNCTION_ARGS: 20,
} as const;

export const ALLOWED_FUNCTIONS = new Set([
  'ABS',
  'ROUND',
  'MIN',
  'MAX',
  'SUM',
  'IF',
]);

export interface FormulaMetricDefinition {
  id: string;
  name: string;
  expression: string;
  resultType?: ColumnDataType;
  description?: string;
}

export interface FormulaValidationIssue {
  metricId?: string;
  metricName?: string;
  code: string;
  message: string;
}

export interface FormulaRowError {
  rowNumber: number;
  metricId: string;
  metricName: string;
  reason: string;
}

export interface FormulaEvaluationSummary {
  totalEvaluated: number;
  errorCount: number;
  errorsByMetric: Record<string, number>;
  sampleErrors: FormulaRowError[];
}

export interface CompiledFormula {
  metric: FormulaMetricDefinition;
  ast: AstNode;
  references: string[]; // resolved reference keys (column id or metric id)
  inferredType: ColumnDataType;
}

export interface FormulaResolutionResult {
  valid: boolean;
  issues: FormulaValidationIssue[];
  ordered: CompiledFormula[];
  derivedColumns: ColumnSchemaMetadata[];
}

type TokenType =
  | 'NUMBER'
  | 'STRING'
  | 'BOOLEAN'
  | 'IDENT'
  | 'BRACKET_REF'
  | 'OP'
  | 'LPAREN'
  | 'RPAREN'
  | 'COMMA'
  | 'QUESTION'
  | 'COLON'
  | 'EOF';

interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

type AstNode =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'ref'; raw: string }
  | { kind: 'unary'; op: '+' | '-'; operand: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode }
  | { kind: 'ternary'; condition: AstNode; consequent: AstNode; alternate: AstNode }
  | { kind: 'call'; name: string; args: AstNode[] };

export class FormulaError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'FormulaError';
    this.code = code;
  }
}

const FORBIDDEN_IDENTIFIERS = new Set([
  'process',
  'require',
  'module',
  'exports',
  'global',
  'globalthis',
  'window',
  'document',
  'eval',
  'function',
  'constructor',
  'prototype',
  '__proto__',
  'import',
  'fetch',
]);

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Bracketed column reference: [Column Name]
    if (ch === '[') {
      const start = i;
      i++;
      let ref = '';
      while (i < input.length && input[i] !== ']') {
        ref += input[i++];
      }
      if (i >= input.length || input[i] !== ']') {
        throw new FormulaError('INVALID_SYNTAX', `Unclosed column reference starting at position ${start}`);
      }
      i++;
      if (ref.trim().length === 0) {
        throw new FormulaError('INVALID_SYNTAX', `Empty column reference [] at position ${start}`);
      }
      tokens.push({ type: 'BRACKET_REF', value: ref, pos: start });
      continue;
    }

    // String literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      let str = '';
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < input.length) {
          str += input[i + 1];
          i += 2;
        } else {
          str += input[i++];
        }
      }
      if (i >= input.length) {
        throw new FormulaError('INVALID_SYNTAX', `Unclosed string literal at position ${start}`);
      }
      i++;
      tokens.push({ type: 'STRING', value: str, pos: start });
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(input[i + 1] || ''))) {
      const start = i;
      let numStr = '';
      let sawDot = false;
      while (i < input.length && (/[0-9]/.test(input[i]) || (input[i] === '.' && !sawDot))) {
        if (input[i] === '.') sawDot = true;
        numStr += input[i++];
      }
      tokens.push({ type: 'NUMBER', value: numStr, pos: start });
      continue;
    }

    // Multi-char operators
    const twoChar = input.slice(i, i + 2);
    if (twoChar === '>=' || twoChar === '<=' || twoChar === '==' || twoChar === '!=') {
      tokens.push({ type: 'OP', value: twoChar, pos: i });
      i += 2;
      continue;
    }

    // Single-char operators & punctuation
    if ('+-*/%><'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch, pos: i });
      i++;
      continue;
    }
    if (ch === '=') {
      throw new FormulaError('UNSUPPORTED_OPERATOR', `Use "==" for equality comparison at position ${i}`);
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: ch, pos: i++ });
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ch, pos: i++ });
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ch, pos: i++ });
      continue;
    }
    if (ch === '?') {
      tokens.push({ type: 'QUESTION', value: ch, pos: i++ });
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'COLON', value: ch, pos: i++ });
      continue;
    }

    // Identifier / function / boolean
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      let ident = '';
      while (i < input.length && /[A-Za-z0-9_]/.test(input[i])) {
        ident += input[i++];
      }
      const lower = ident.toLowerCase();
      if (lower === 'true' || lower === 'false') {
        tokens.push({ type: 'BOOLEAN', value: lower, pos: start });
      } else {
        tokens.push({ type: 'IDENT', value: ident, pos: start });
      }
      continue;
    }

    throw new FormulaError('UNSUPPORTED_CHARACTER', `Unsupported character "${ch}" at position ${i}`);
  }

  tokens.push({ type: 'EOF', value: '', pos: i });
  return tokens;
}

class Parser {
  private pos = 0;
  private nodeCount = 0;
  private readonly tokens: Token[];
  public readonly refs: string[] = [];

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(): Token {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    return this.tokens[this.pos++];
  }

  private countNode(depth: number): void {
    this.nodeCount++;
    if (this.nodeCount > FORMULA_LIMITS.MAX_AST_NODES) {
      throw new FormulaError(
        'EXPRESSION_TOO_COMPLEX',
        `Expression exceeds maximum complexity limit (${FORMULA_LIMITS.MAX_AST_NODES} nodes)`
      );
    }
    if (depth > FORMULA_LIMITS.MAX_AST_DEPTH) {
      throw new FormulaError(
        'EXPRESSION_TOO_COMPLEX',
        `Expression exceeds maximum nesting depth (${FORMULA_LIMITS.MAX_AST_DEPTH})`
      );
    }
  }

  public parse(): AstNode {
    if (this.peek().type === 'EOF') {
      throw new FormulaError('INVALID_SYNTAX', 'Formula cannot be empty');
    }
    const node = this.parseTernary(1);
    if (this.peek().type !== 'EOF') {
      throw new FormulaError(
        'INVALID_SYNTAX',
        `Unexpected token "${this.peek().value}" at position ${this.peek().pos}`
      );
    }
    return node;
  }

  private parseTernary(depth: number): AstNode {
    const cond = this.parseComparison(depth);
    if (this.peek().type === 'QUESTION') {
      this.consume();
      const cons = this.parseTernary(depth + 1);
      if (this.peek().type !== 'COLON') {
        throw new FormulaError('INVALID_SYNTAX', 'Expected ":" in conditional expression');
      }
      this.consume();
      const alt = this.parseTernary(depth + 1);
      this.countNode(depth);
      return { kind: 'ternary', condition: cond, consequent: cons, alternate: alt };
    }
    return cond;
  }

  private parseComparison(depth: number): AstNode {
    let left = this.parseAdditive(depth);
    while (
      this.peek().type === 'OP' &&
      ['>', '<', '>=', '<=', '==', '!='].includes(this.peek().value)
    ) {
      const op = this.consume().value;
      const right = this.parseAdditive(depth + 1);
      this.countNode(depth);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAdditive(depth: number): AstNode {
    let left = this.parseMultiplicative(depth);
    while (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMultiplicative(depth + 1);
      this.countNode(depth);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(depth: number): AstNode {
    let left = this.parseUnary(depth);
    while (
      this.peek().type === 'OP' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const op = this.consume().value;
      const right = this.parseUnary(depth + 1);
      this.countNode(depth);
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(depth: number): AstNode {
    if (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value as '+' | '-';
      const operand = this.parseUnary(depth + 1);
      this.countNode(depth);
      return { kind: 'unary', op, operand };
    }
    return this.parsePrimary(depth);
  }

  private parsePrimary(depth: number): AstNode {
    const tok = this.peek();
    this.countNode(depth);

    if (tok.type === 'NUMBER') {
      this.consume();
      const val = Number(tok.value);
      if (!Number.isFinite(val)) {
        throw new FormulaError('INVALID_NUMBER', `Invalid number "${tok.value}"`);
      }
      return { kind: 'number', value: val };
    }

    if (tok.type === 'STRING') {
      this.consume();
      return { kind: 'string', value: tok.value };
    }

    if (tok.type === 'BOOLEAN') {
      this.consume();
      return { kind: 'boolean', value: tok.value === 'true' };
    }

    if (tok.type === 'BRACKET_REF') {
      this.consume();
      this.refs.push(tok.value);
      return { kind: 'ref', raw: tok.value };
    }

    if (tok.type === 'IDENT') {
      this.consume();
      if (this.peek().type === 'LPAREN') {
        const fnName = tok.value.toUpperCase();
        if (!ALLOWED_FUNCTIONS.has(fnName)) {
          throw new FormulaError(
            'UNSUPPORTED_FUNCTION',
            `Function "${tok.value}" is not allowed. Supported: ${Array.from(ALLOWED_FUNCTIONS).join(', ')}`
          );
        }
        this.consume(); // '('
        const args: AstNode[] = [];
        if (this.peek().type !== 'RPAREN') {
          while (true) {
            if (args.length >= FORMULA_LIMITS.MAX_FUNCTION_ARGS) {
              throw new FormulaError(
                'INVALID_FUNCTION_ARGS',
                `Function "${fnName}" exceeds maximum argument count (${FORMULA_LIMITS.MAX_FUNCTION_ARGS})`
              );
            }
            args.push(this.parseTernary(depth + 1));
            if (this.peek().type === 'COMMA') {
              this.consume();
            } else {
              break;
            }
          }
        }
        if (this.peek().type !== 'RPAREN') {
          throw new FormulaError('INVALID_SYNTAX', `Expected ")" to close function "${fnName}"`);
        }
        this.consume();
        validateFunctionArity(fnName, args.length);
        return { kind: 'call', name: fnName, args };
      }

      if (FORBIDDEN_IDENTIFIERS.has(tok.value.toLowerCase())) {
        throw new FormulaError(
          'FORBIDDEN_REFERENCE',
          `Identifier "${tok.value}" is reserved and cannot be used in formulas`
        );
      }

      this.refs.push(tok.value);
      return { kind: 'ref', raw: tok.value };
    }

    if (tok.type === 'LPAREN') {
      this.consume();
      const expr = this.parseTernary(depth + 1);
      if (this.peek().type !== 'RPAREN') {
        throw new FormulaError('INVALID_SYNTAX', `Unclosed parenthesis at position ${tok.pos}`);
      }
      this.consume();
      return expr;
    }

    throw new FormulaError(
      'INVALID_SYNTAX',
      `Unexpected token "${tok.value || tok.type}" at position ${tok.pos}`
    );
  }
}

function validateFunctionArity(name: string, argCount: number): void {
  switch (name) {
    case 'ABS':
      if (argCount !== 1) throw new FormulaError('INVALID_FUNCTION_ARGS', 'ABS() requires exactly 1 argument');
      break;
    case 'ROUND':
      if (argCount < 1 || argCount > 2) throw new FormulaError('INVALID_FUNCTION_ARGS', 'ROUND() requires 1 or 2 arguments');
      break;
    case 'MIN':
    case 'MAX':
      if (argCount < 2) throw new FormulaError('INVALID_FUNCTION_ARGS', `${name}() requires at least 2 arguments`);
      break;
    case 'SUM':
      if (argCount < 1) throw new FormulaError('INVALID_FUNCTION_ARGS', 'SUM() requires at least 1 argument');
      break;
    case 'IF':
      if (argCount !== 3) throw new FormulaError('INVALID_FUNCTION_ARGS', 'IF() requires exactly 3 arguments');
      break;
  }
}

export function parseFormulaExpression(expression: string): { ast: AstNode; refs: string[] } {
  if (typeof expression !== 'string') {
    throw new FormulaError('INVALID_SYNTAX', 'Formula expression must be a string');
  }
  const trimmed = expression.trim();
  if (trimmed.length === 0) {
    throw new FormulaError('INVALID_SYNTAX', 'Formula expression cannot be empty');
  }
  if (trimmed.length > FORMULA_LIMITS.MAX_FORMULA_LENGTH) {
    throw new FormulaError(
      'EXPRESSION_TOO_LONG',
      `Formula exceeds maximum length of ${FORMULA_LIMITS.MAX_FORMULA_LENGTH} characters`
    );
  }
  const tokens = tokenize(trimmed);
  const parser = new Parser(tokens);
  const ast = parser.parse();
  return { ast, refs: parser.refs };
}

interface RefTarget {
  kind: 'column' | 'metric';
  id: string;
  headerKey: string;
  name: string;
  dataType: ColumnDataType;
}

function buildReferenceLookup(
  columns: ColumnSchemaMetadata[],
  metrics: FormulaMetricDefinition[]
): Map<string, RefTarget[]> {
  const map = new Map<string, RefTarget[]>();
  const add = (key: string, target: RefTarget) => {
    const existing = map.get(key) || [];
    if (!existing.some((t) => t.kind === target.kind && t.id === target.id)) {
      existing.push(target);
      map.set(key, existing);
    }
  };

  for (const col of columns) {
    const target: RefTarget = {
      kind: 'column',
      id: col.id,
      headerKey: col.headerKey,
      name: col.originalName,
      dataType: col.selectedType,
    };
    add(col.headerKey, target);
    add(col.headerKey.toLowerCase(), target);
    if (col.originalName !== col.headerKey) {
      add(col.originalName, target);
      add(col.originalName.toLowerCase(), target);
    }
    add(col.id, target);
  }

  for (const m of metrics) {
    const target: RefTarget = {
      kind: 'metric',
      id: m.id,
      headerKey: `__calc_${m.name}`,
      name: m.name,
      dataType: m.resultType || 'Decimal',
    };
    add(m.name, target);
    add(m.name.toLowerCase(), target);
  }

  return map;
}

function resolveRef(rawRef: string, lookup: Map<string, RefTarget[]>): RefTarget {
  // Exact match first: prioritize exact headerKey match (so [dup] resolves to headerKey "dup",
  // distinct from [dup_2] whose originalName is also "dup")
  const exact = lookup.get(rawRef);
  if (exact && exact.length === 1) return exact[0];
  if (exact && exact.length > 1) {
    const exactHeaderKey = exact.find((t) => t.kind === 'column' && t.headerKey === rawRef);
    if (exactHeaderKey) return exactHeaderKey;
    const metricHit = exact.find((t) => t.kind === 'metric' && t.name === rawRef);
    if (metricHit) return metricHit;
    const keys = exact.map((t) => `[${t.headerKey}]`).join(', ');
    throw new FormulaError(
      'AMBIGUOUS_COLUMN',
      `Ambiguous column reference "${rawRef}". Use one of: ${keys}`
    );
  }

  const lower = lookup.get(rawRef.toLowerCase());
  if (lower && lower.length === 1) return lower[0];
  if (lower && lower.length > 1) {
    const metricHit = lower.find((t) => t.kind === 'metric');
    if (metricHit) return metricHit;
    const keys = lower.map((t) => `[${t.headerKey}]`).join(', ');
    throw new FormulaError(
      'AMBIGUOUS_COLUMN',
      `Ambiguous column reference "${rawRef}". Use one of: ${keys}`
    );
  }

  throw new FormulaError('UNKNOWN_COLUMN', `Unknown column or metric reference "${rawRef}"`);
}

function inferAstType(node: AstNode, lookup: Map<string, RefTarget[]>): ColumnDataType {
  switch (node.kind) {
    case 'number':
      return Number.isInteger(node.value) ? 'Integer' : 'Decimal';
    case 'string':
      return 'String';
    case 'boolean':
      return 'Boolean';
    case 'ref': {
      const target = resolveRef(node.raw, lookup);
      return target.dataType;
    }
    case 'unary':
      return inferAstType(node.operand, lookup) === 'Integer' ? 'Integer' : 'Decimal';
    case 'binary': {
      if (['>', '<', '>=', '<=', '==', '!='].includes(node.op)) return 'Boolean';
      const lt = inferAstType(node.left, lookup);
      const rt = inferAstType(node.right, lookup);
      if (node.op === '/') return 'Decimal';
      if (lt === 'Decimal' || rt === 'Decimal') return 'Decimal';
      if (lt === 'Integer' && rt === 'Integer') return 'Integer';
      return 'Decimal';
    }
    case 'ternary': {
      const ct = inferAstType(node.consequent, lookup);
      const at = inferAstType(node.alternate, lookup);
      if (ct === at) return ct;
      if (
        (ct === 'Integer' || ct === 'Decimal') &&
        (at === 'Integer' || at === 'Decimal')
      ) {
        return 'Decimal';
      }
      return 'String';
    }
    case 'call': {
      if (node.name === 'IF') {
        const ct = inferAstType(node.args[1], lookup);
        const at = inferAstType(node.args[2], lookup);
        if (ct === at) return ct;
        if (
          (ct === 'Integer' || ct === 'Decimal') &&
          (at === 'Integer' || at === 'Decimal')
        ) {
          return 'Decimal';
        }
        return 'String';
      }
      if (node.name === 'ROUND' && node.args.length === 1) return 'Integer';
      return 'Decimal';
    }
  }
}

/**
 * Validates all formula definitions, resolves column/metric references,
 * detects circular dependencies and excessive depth, and returns a deterministic evaluation order.
 */
export function resolveAndValidateFormulas(
  columns: ColumnSchemaMetadata[],
  metrics: FormulaMetricDefinition[]
): FormulaResolutionResult {
  const issues: FormulaValidationIssue[] = [];

  if (metrics.length > FORMULA_LIMITS.MAX_METRICS) {
    issues.push({
      code: 'TOO_MANY_METRICS',
      message: `Maximum of ${FORMULA_LIMITS.MAX_METRICS} calculated metrics allowed per dataset`,
    });
    return { valid: false, issues, ordered: [], derivedColumns: [] };
  }

  // Validate metric names uniqueness and collisions with source columns
  const seenNames = new Set<string>();
  const sourceHeaderSet = new Set(columns.map((c) => c.headerKey.toLowerCase()));
  for (const m of metrics) {
    const trimmedName = (m.name || '').trim();
    if (!trimmedName) {
      issues.push({ metricId: m.id, code: 'INVALID_NAME', message: 'Metric name is required' });
      continue;
    }
    if (trimmedName.length > 64) {
      issues.push({
        metricId: m.id,
        metricName: trimmedName,
        code: 'INVALID_NAME',
        message: `Metric name "${trimmedName}" exceeds 64 characters`,
      });
    }
    if (FORBIDDEN_IDENTIFIERS.has(trimmedName.toLowerCase())) {
      issues.push({
        metricId: m.id,
        metricName: trimmedName,
        code: 'FORBIDDEN_NAME',
        message: `Metric name "${trimmedName}" is reserved`,
      });
    }
    if (seenNames.has(trimmedName.toLowerCase())) {
      issues.push({
        metricId: m.id,
        metricName: trimmedName,
        code: 'DUPLICATE_NAME',
        message: `Duplicate calculated metric name "${trimmedName}"`,
      });
    }
    if (sourceHeaderSet.has(trimmedName.toLowerCase())) {
      issues.push({
        metricId: m.id,
        metricName: trimmedName,
        code: 'NAME_COLLISION',
        message: `Metric name "${trimmedName}" collides with an existing CSV column`,
      });
    }
    seenNames.add(trimmedName.toLowerCase());
  }

  if (issues.length > 0) {
    return { valid: false, issues, ordered: [], derivedColumns: [] };
  }

  const lookup = buildReferenceLookup(columns, metrics);
  const parsedMap = new Map<string, { metric: FormulaMetricDefinition; ast: AstNode; refs: RefTarget[]; inferredType: ColumnDataType }>();

  for (const m of metrics) {
    try {
      const { ast, refs } = parseFormulaExpression(m.expression);
      const resolvedRefs: RefTarget[] = [];
      for (const rawRef of refs) {
        const target = resolveRef(rawRef, lookup);
        resolvedRefs.push(target);
      }
      const inferredType = inferAstType(ast, lookup);
      parsedMap.set(m.id, { metric: m, ast, refs: resolvedRefs, inferredType });
    } catch (err: any) {
      issues.push({
        metricId: m.id,
        metricName: m.name,
        code: err instanceof FormulaError ? err.code : 'INVALID_FORMULA',
        message: err?.message || 'Invalid formula',
      });
    }
  }

  if (issues.length > 0) {
    return { valid: false, issues, ordered: [], derivedColumns: [] };
  }

  // Topological sort + cycle detection + depth check
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: CompiledFormula[] = [];
  const depthMap = new Map<string, number>();

  const visit = (id: string, stack: string[]): number => {
    if (visiting.has(id)) {
      const cycleNames = [...stack, id]
        .map((mid) => parsedMap.get(mid)?.metric.name || mid)
        .join(' → ');
      throw new FormulaError('CIRCULAR_DEPENDENCY', `Circular dependency detected: ${cycleNames}`);
    }
    if (visited.has(id)) {
      return depthMap.get(id) || 0;
    }

    visiting.add(id);
    const entry = parsedMap.get(id)!;
    let maxChildDepth = 0;

    for (const ref of entry.refs) {
      if (ref.kind === 'metric') {
        const childDepth = visit(ref.id, [...stack, id]);
        if (childDepth + 1 > maxChildDepth) maxChildDepth = childDepth + 1;
      }
    }

    if (maxChildDepth > FORMULA_LIMITS.MAX_DEPENDENCY_DEPTH) {
      throw new FormulaError(
        'DEPENDENCY_TOO_DEEP',
        `Metric "${entry.metric.name}" exceeds max dependency depth (${FORMULA_LIMITS.MAX_DEPENDENCY_DEPTH})`
      );
    }

    visiting.delete(id);
    visited.add(id);
    depthMap.set(id, maxChildDepth);

    // Recompute inferred type after dependencies are resolved
    const resolvedMetrics: FormulaMetricDefinition[] = [
      ...ordered.map((o) => ({ ...o.metric, resultType: o.inferredType })),
      entry.metric,
    ];
    const metricLookup = buildReferenceLookup(columns, resolvedMetrics);
    const finalType = inferAstType(entry.ast, metricLookup);

    ordered.push({
      metric: { ...entry.metric, resultType: finalType },
      ast: entry.ast,
      references: entry.refs.map((r) => r.headerKey),
      inferredType: finalType,
    });
    return maxChildDepth;
  };

  try {
    for (const m of metrics) {
      visit(m.id, []);
    }
  } catch (err: any) {
    issues.push({
      code: err instanceof FormulaError ? err.code : 'DEPENDENCY_ERROR',
      message: err?.message || 'Formula dependency resolution failed',
    });
    return { valid: false, issues, ordered: [], derivedColumns: [] };
  }

  const derivedColumns: ColumnSchemaMetadata[] = ordered.map((compiled, idx) => ({
    id: `calc_${compiled.metric.id}`,
    headerKey: `__calc_${compiled.metric.name}`,
    originalName: compiled.metric.name,
    detectedType: compiled.inferredType,
    selectedType: compiled.inferredType,
    nonEmptyCount: 0,
    missingCount: 0,
    sampleValues: [],
    confidence: 1,
    status: 'DETECTED',
    sampledRowCount: 0,
    isCalculated: true,
    formulaExpression: compiled.metric.expression,
    formulaId: compiled.metric.id,
  }));

  return { valid: true, issues: [], ordered, derivedColumns };
}

type EvalValue = number | string | boolean | null;

function toNumber(val: EvalValue, context: string): number | null {
  if (val === null) return null;
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) throw new FormulaError('INVALID_RESULT', `Non-finite numeric value in ${context}`);
    return val;
  }
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'string') {
    if (isMissingValue(val)) return null;
    const num = Number(val.trim());
    if (!Number.isFinite(num)) {
      throw new FormulaError('TYPE_MISMATCH', `Expected numeric value in ${context}, got "${val.slice(0, 30)}"`);
    }
    return num;
  }
  throw new FormulaError('TYPE_MISMATCH', `Unsupported operand type in ${context}`);
}

function evaluateNode(
  node: AstNode,
  lookup: Map<string, RefTarget[]>,
  valueResolver: (target: RefTarget) => EvalValue
): EvalValue {
  switch (node.kind) {
    case 'number':
      return node.value;
    case 'string':
      return node.value;
    case 'boolean':
      return node.value;
    case 'ref': {
      const target = resolveRef(node.raw, lookup);
      return valueResolver(target);
    }
    case 'unary': {
      const n = toNumber(evaluateNode(node.operand, lookup, valueResolver), `unary "${node.op}"`);
      if (n === null) return null;
      return node.op === '-' ? -n : n;
    }
    case 'binary': {
      const l = evaluateNode(node.left, lookup, valueResolver);
      const r = evaluateNode(node.right, lookup, valueResolver);

      if (node.op === '==') return l === r;
      if (node.op === '!=') return l !== r;

      if (l === null || r === null) return null;

      if (['>', '<', '>=', '<='].includes(node.op)) {
        const ln = toNumber(l, node.op);
        const rn = toNumber(r, node.op);
        if (ln === null || rn === null) return null;
        if (node.op === '>') return ln > rn;
        if (node.op === '<') return ln < rn;
        if (node.op === '>=') return ln >= rn;
        return ln <= rn;
      }

      const ln = toNumber(l, `operator "${node.op}"`);
      const rn = toNumber(r, `operator "${node.op}"`);
      if (ln === null || rn === null) return null;

      if (node.op === '+') return ln + rn;
      if (node.op === '-') return ln - rn;
      if (node.op === '*') return ln * rn;
      if (node.op === '/') {
        if (rn === 0) throw new FormulaError('DIVISION_BY_ZERO', 'Division by zero');
        return ln / rn;
      }
      if (node.op === '%') {
        if (rn === 0) throw new FormulaError('DIVISION_BY_ZERO', 'Modulo by zero');
        return ln % rn;
      }
      throw new FormulaError('UNSUPPORTED_OPERATOR', `Unsupported operator "${node.op}"`);
    }
    case 'ternary': {
      const cond = evaluateNode(node.condition, lookup, valueResolver);
      if (cond === null) return null;
      return cond
        ? evaluateNode(node.consequent, lookup, valueResolver)
        : evaluateNode(node.alternate, lookup, valueResolver);
    }
    case 'call': {
      if (node.name === 'IF') {
        const cond = evaluateNode(node.args[0], lookup, valueResolver);
        if (cond === null) return null;
        return cond
          ? evaluateNode(node.args[1], lookup, valueResolver)
          : evaluateNode(node.args[2], lookup, valueResolver);
      }

      const nums: number[] = [];
      for (const arg of node.args) {
        const raw = evaluateNode(arg, lookup, valueResolver);
        const n = toNumber(raw, `${node.name}()`);
        if (n === null) return null;
        nums.push(n);
      }

      switch (node.name) {
        case 'ABS':
          return Math.abs(nums[0]);
        case 'ROUND': {
          const decimals = nums.length === 2 ? Math.max(0, Math.min(10, Math.trunc(nums[1]))) : 0;
          const factor = Math.pow(10, decimals);
          return Math.round(nums[0] * factor) / factor;
        }
        case 'MIN':
          return Math.min(...nums);
        case 'MAX':
          return Math.max(...nums);
        case 'SUM':
          return nums.reduce((a, b) => a + b, 0);
        default:
          throw new FormulaError('UNSUPPORTED_FUNCTION', `Unsupported function "${node.name}"`);
      }
    }
  }
}

function formatCalculatedValue(val: EvalValue): string {
  if (val === null) return '';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '';
    return Number.isInteger(val) ? String(val) : String(Number(val.toFixed(6)));
  }
  return val;
}

export type FormulaLookup = Map<string, RefTarget[]>;

export function createFormulaLookup(
  columns: ColumnSchemaMetadata[],
  orderedCompiled: CompiledFormula[]
): FormulaLookup {
  return buildReferenceLookup(
    columns,
    orderedCompiled.map((c) => c.metric)
  );
}

/**
 * Evaluates compiled formulas for a single row without mutating the original row values.
 * Accepts an optional precomputed lookup map to avoid per-row allocations on large CSVs.
 */
export function evaluateFormulasForRow(
  row: Record<string, string>,
  rowNumber: number,
  columns: ColumnSchemaMetadata[],
  orderedCompiled: CompiledFormula[],
  preparedLookup?: FormulaLookup
): {
  augmentedRow: Record<string, string>;
  errors: FormulaRowError[];
} {
  const augmentedRow: Record<string, string> = { ...row };
  const errors: FormulaRowError[] = [];

  if (orderedCompiled.length === 0) {
    return { augmentedRow, errors };
  }

  const lookup =
    preparedLookup ||
    buildReferenceLookup(
      columns,
      orderedCompiled.map((c) => c.metric)
    );
  const computedValues = new Map<string, EvalValue>();

  const resolveValue = (target: RefTarget): EvalValue => {
    if (target.kind === 'metric') {
      return computedValues.has(target.id) ? computedValues.get(target.id)! : null;
    }
    const raw = row[target.headerKey];
    if (isMissingValue(raw)) return null;
    if (target.dataType === 'Integer' || target.dataType === 'Decimal') {
      const n = Number(raw.trim());
      return Number.isFinite(n) ? n : raw.trim();
    }
    if (target.dataType === 'Boolean') {
      const lower = raw.trim().toLowerCase();
      if (lower === 'true' || lower === 'yes') return true;
      if (lower === 'false' || lower === 'no') return false;
    }
    return raw;
  };

  for (const compiled of orderedCompiled) {
    try {
      const result = evaluateNode(compiled.ast, lookup, resolveValue);
      computedValues.set(compiled.metric.id, result);
      augmentedRow[`__calc_${compiled.metric.name}`] = formatCalculatedValue(result);
    } catch (err: any) {
      computedValues.set(compiled.metric.id, null);
      augmentedRow[`__calc_${compiled.metric.name}`] = '';
      errors.push({
        rowNumber,
        metricId: compiled.metric.id,
        metricName: compiled.metric.name,
        reason: err?.message || 'Evaluation failed',
      });
    }
  }

  return { augmentedRow, errors };
}
