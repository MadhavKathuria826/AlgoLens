/**
 * Utilities for analyzing string variables, string lists (List[str]),
 * subscript/slice expressions, and row/column pointer bindings.
 */

export function isInternalRef(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  return (
    val.startsWith('<function') ||
    val.startsWith('<module') ||
    val.startsWith('<dangling:') ||
    /^obj_\d+$/.test(val) ||
    val === '0x0000'
  );
}

export function isSpecialNumericSymbol(val: unknown): boolean {
  return val === '∞' || val === '-∞' || val === 'NaN';
}

export function isStringList(val: unknown): val is string[] {
  return (
    Array.isArray(val) &&
    val.length > 0 &&
    val.every((item) => typeof item === 'string' && !isInternalRef(item))
  );
}

export function toIntIfNumeric(val: unknown): number | null {
  if (typeof val === 'number' && Number.isInteger(val)) return val;
  if (typeof val === 'string' && /^-?\d+$/.test(val.trim())) {
    return parseInt(val.trim(), 10);
  }
  return null;
}

/**
 * Pure recursive-descent integer expression evaluator (no eval / new Function).
 * Supports +, -, *, //, /, parentheses, len(var), and integer locals.
 */
export function evaluateIntExpr(
  rawExpr: string,
  locals: Record<string, any>,
  lengths: Record<string, number>
): number | null {
  if (!rawExpr || !rawExpr.trim()) return null;

  let expr = rawExpr.trim();

  // Replace len(x) calls using known container/string lengths
  expr = expr.replace(/\blen\(\s*([a-zA-Z_]\w*)\s*\)/g, (_, name: string) => {
    if (lengths[name] !== undefined) return String(lengths[name]);
    const val = locals?.[name];
    if (typeof val === 'string' || Array.isArray(val)) return String(val.length);
    return '__UNKNOWN__';
  });

  if (expr.includes('__UNKNOWN__')) return null;

  // Tokenize
  const tokens: string[] = [];
  let pos = 0;
  while (pos < expr.length) {
    const ch = expr[pos];
    if (/\s/.test(ch)) {
      pos++;
      continue;
    }
    if (expr.slice(pos, pos + 2) === '//') {
      tokens.push('//');
      pos += 2;
      continue;
    }
    if ('+-*/()'.includes(ch)) {
      tokens.push(ch);
      pos++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let end = pos;
      while (end < expr.length && /[0-9]/.test(expr[end])) end++;
      tokens.push(expr.slice(pos, end));
      pos = end;
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let end = pos;
      while (end < expr.length && /[a-zA-Z0-9_]/.test(expr[end])) end++;
      const ident = expr.slice(pos, end);
      const num = toIntIfNumeric(locals?.[ident]);
      if (num === null) return null;
      tokens.push(String(num));
      pos = end;
      continue;
    }
    return null;
  }

  let idx = 0;
  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (idx < tokens.length && (tokens[idx] === '+' || tokens[idx] === '-')) {
      const op = tokens[idx++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (idx < tokens.length && (tokens[idx] === '*' || tokens[idx] === '/' || tokens[idx] === '//')) {
      const op = tokens[idx++];
      const right = parseFactor();
      if (right === null || right === 0) return null;
      left = op === '*' ? left * right : Math.trunc(left / right);
    }
    return left;
  };

  const parseFactor = (): number | null => {
    if (idx >= tokens.length) return null;
    const tok = tokens[idx];
    if (tok === '-') {
      idx++;
      const val = parseFactor();
      return val === null ? null : -val;
    }
    if (tok === '+') {
      idx++;
      return parseFactor();
    }
    if (tok === '(') {
      idx++;
      const val = parseExpr();
      if (val === null || tokens[idx] !== ')') return null;
      idx++;
      return val;
    }
    if (/^\d+$/.test(tok)) {
      idx++;
      return parseInt(tok, 10);
    }
    return null;
  };

  const result = parseExpr();
  return idx === tokens.length ? result : null;
}

export function buildLengthsMap(locals: Record<string, any>): Record<string, number> {
  const lengths: Record<string, number> = {};
  if (!locals) return lengths;
  for (const [k, v] of Object.entries(locals)) {
    if (typeof v === 'string' || Array.isArray(v)) {
      lengths[k] = v.length;
    }
  }
  return lengths;
}

export interface SliceAccess {
  target: string;
  rowIdx?: number;
  start: number;
  end: number;
  expr: string;
}

export interface SubscriptAccess {
  target: string;
  expr: string;
  index: number;
  vars: string[];
}

export function extractSubscripts(
  lineCode: string,
  targetName: string,
  locals: Record<string, any>,
  lengths: Record<string, number>,
  containerLen: number
): SubscriptAccess[] {
  if (!lineCode) return [];
  const results: SubscriptAccess[] = [];
  const regex = new RegExp(`\\b${targetName}\\[([^\\]:]+)\\]`, 'g');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(lineCode)) !== null) {
    const expr = match[1].trim();
    const rawVal = evaluateIntExpr(expr, locals, lengths);
    if (rawVal === null) continue;
    const normalized = rawVal < 0 ? containerLen + rawVal : rawVal;
    const vars = Array.from(new Set(expr.match(/[a-zA-Z_]\w*/g) || [])).filter((v) => v !== 'len');
    results.push({ target: targetName, expr, index: normalized, vars });
  }
  return results;
}

export function extractSlices(
  lineCode: string,
  targetName: string,
  locals: Record<string, any>,
  lengths: Record<string, number>,
  strLen: number
): SliceAccess[] {
  if (!lineCode) return [];
  const results: SliceAccess[] = [];
  const regex = new RegExp(`\\b${targetName}\\[([^\\]]*:[^\\]]*)\\]`, 'g');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(lineCode)) !== null) {
    const sliceBody = match[1];
    const parts = sliceBody.split(':');
    if (parts.length < 2) continue;
    const startRaw = parts[0].trim();
    const endRaw = parts[1].trim();
    let start = startRaw ? evaluateIntExpr(startRaw, locals, lengths) : 0;
    let end = endRaw ? evaluateIntExpr(endRaw, locals, lengths) : strLen;
    if (start === null || end === null) continue;
    if (start < 0) start = Math.max(0, strLen + start);
    if (end < 0) end = Math.max(0, strLen + end);
    start = Math.max(0, Math.min(strLen, start));
    end = Math.max(start, Math.min(strLen, end));
    results.push({ target: targetName, start, end, expr: `${targetName}[${sliceBody}]` });
  }
  return results;
}

export interface Grid2DBindings<T = any> {
  rowPointers: Record<number, string[]>;
  rowAliases: Record<number, string[]>;
  rowAliasToIndex: Record<string, number>;
  colPointers: Record<number, string[]>;
  rowVarNames: string[];
  colVarNames: string[];
  accessedCells: { row: number; col: number; expr: string }[];
  outOfBoundsCells: { row: number; col: number; expr: string }[];
  rowSlices: SliceAccess[];
  comparison: {
    leftVal: T | null;
    rightVal: T | null;
    leftLabel: string;
    rightLabel: string;
    matched: boolean;
  } | null;
}

export interface StringListBindings extends Omit<Grid2DBindings<string>, 'comparison' | 'rowVarNames' | 'colVarNames'> {
  comparison: {
    leftChar: string | null;
    rightChar: string | null;
    leftLabel: string;
    rightLabel: string;
    matched: boolean;
  } | null;
}

function rowsMatch(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, idx) => rowsMatch(item, b[idx]));
  }
  return false;
}

export function analyze2DGridFrame<T extends string | any[]>(
  gridName: string,
  rows: T[],
  locals: Record<string, any>,
  code: string,
  currentLineCode: string
): Grid2DBindings {
  const lengths = buildLengthsMap(locals);
  const maxLen = rows.reduce((m, r) => Math.max(m, r?.length ?? 0), 0);

  const rowPointers: Record<number, string[]> = {};
  const rowAliases: Record<number, string[]> = {};
  const rowAliasToIndex: Record<string, number> = {};
  const colPointers: Record<number, string[]> = {};
  const accessedCells: { row: number; col: number; expr: string }[] = [];
  const outOfBoundsCells: { row: number; col: number; expr: string }[] = [];
  const rowSlices: SliceAccess[] = [];

  const rowVarNames = new Set<string>();
  const colVarNames = new Set<string>();

  // 1. Inspect full code for `for c, row in enumerate(gridName)` and `for c in range(len(gridName))`
  if (code) {
    const enumRegex = new RegExp(`for\\s+([a-zA-Z_]\\w*)\\s*,\\s*([a-zA-Z_]\\w*)\\s+in\\s+enumerate\\(\\s*${gridName}\\s*\\)`, 'g');
    let m: RegExpExecArray | null;
    while ((m = enumRegex.exec(code)) !== null) {
      const idxVar = m[1];
      const itemVar = m[2];
      rowVarNames.add(idxVar);
      const rIdx = toIntIfNumeric(locals?.[idxVar]);
      if (rIdx !== null && rIdx >= 0 && rIdx < rows.length && rowsMatch(locals?.[itemVar], rows[rIdx])) {
        rowAliasToIndex[itemVar] = rIdx;
        if (!rowAliases[rIdx]) rowAliases[rIdx] = [];
        rowAliases[rIdx].push(itemVar);
      }
    }

    const rangeRegex = new RegExp(`for\\s+([a-zA-Z_]\\w*)\\s+in\\s+range\\(\\s*len\\(\\s*${gridName}\\s*\\)`, 'g');
    while ((m = rangeRegex.exec(code)) !== null) {
      rowVarNames.add(m[1]);
    }
  }

  // Fallback alias match for `item = gridName[idx]` if enumerate wasn't matched
  if (locals && Object.keys(rowAliasToIndex).length === 0 && code) {
    const assignRegex = new RegExp(`([a-zA-Z_]\\w*)\\s*=\\s*${gridName}\\[([^\\]]+)\\]`, 'g');
    let m: RegExpExecArray | null;
    while ((m = assignRegex.exec(code)) !== null) {
      const alias = m[1];
      const rIdx = evaluateIntExpr(m[2], locals, lengths);
      if (rIdx !== null && rIdx >= 0 && rIdx < rows.length && rowsMatch(locals[alias], rows[rIdx])) {
        rowAliasToIndex[alias] = rIdx;
        if (!rowAliases[rIdx]) rowAliases[rIdx] = [];
        rowAliases[rIdx].push(alias);
      }
    }
  }

  // 2. Scan code for 2D accesses: `gridName[rowExpr][colExpr]` and `gridName[rowExpr][s:e]`
  const scanLineFor2D = (lineStr: string, recordAccess: boolean) => {
    if (!lineStr) return;
    // Slice: gridName[rowExpr][start:end]
    const slice2D = new RegExp(`\\b${gridName}\\[([^\\]:]+)\\]\\[([^\\]]*:[^\\]]*)\\]`, 'g');
    let m: RegExpExecArray | null;
    while ((m = slice2D.exec(lineStr)) !== null) {
      const rExpr = m[1].trim();
      const sBody = m[2];
      const rVars = rExpr.match(/[a-zA-Z_]\w*/g) || [];
      rVars.forEach((v) => v !== 'len' && rowVarNames.add(v));

      const rIdx = evaluateIntExpr(rExpr, locals, lengths);
      if (rIdx === null || rIdx < 0 || rIdx >= rows.length) continue;

      if (recordAccess) {
        const parts = sBody.split(':');
        const startRaw = parts[0]?.trim() || '';
        const endRaw = parts[1]?.trim() || '';
        const rowLen = rows[rIdx]?.length ?? 0;
        let start = startRaw ? evaluateIntExpr(startRaw, locals, lengths) : 0;
        let end = endRaw ? evaluateIntExpr(endRaw, locals, lengths) : rowLen;
        if (start !== null && end !== null) {
          if (start < 0) start = Math.max(0, rowLen + start);
          if (end < 0) end = Math.max(0, rowLen + end);
          start = Math.max(0, Math.min(rowLen, start));
          end = Math.max(start, Math.min(rowLen, end));
          rowSlices.push({ target: gridName, rowIdx: rIdx, start, end, expr: `${gridName}[${rExpr}][${sBody}]` });
        }
      }
    }

    // 2D cell: gridName[rowExpr][colExpr]
    const cell2D = new RegExp(`\\b${gridName}\\[([^\\]:]+)\\]\\[([^\\]:]+)\\]`, 'g');
    while ((m = cell2D.exec(lineStr)) !== null) {
      const rExpr = m[1].trim();
      const cExpr = m[2].trim();
      (rExpr.match(/[a-zA-Z_]\w*/g) || []).forEach((v) => v !== 'len' && rowVarNames.add(v));
      (cExpr.match(/[a-zA-Z_]\w*/g) || []).forEach((v) => v !== 'len' && colVarNames.add(v));

      const rIdx = evaluateIntExpr(rExpr, locals, lengths);
      const cIdx = evaluateIntExpr(cExpr, locals, lengths);
      if (rIdx !== null && rIdx >= 0 && rIdx < rows.length && recordAccess) {
        if (rExpr !== String(rIdx)) {
          if (!rowPointers[rIdx]) rowPointers[rIdx] = [];
          rowPointers[rIdx].push(rExpr);
        }
        if (cIdx !== null && cIdx >= 0) {
          if (cIdx < (rows[rIdx]?.length ?? 0)) {
            accessedCells.push({ row: rIdx, col: cIdx, expr: `${gridName}[${rExpr}][${cExpr}]` });
          } else {
            outOfBoundsCells.push({ row: rIdx, col: cIdx, expr: `${gridName}[${rExpr}][${cExpr}]` });
          }
          if (cExpr !== String(cIdx) && cIdx <= maxLen) {
            if (!colPointers[cIdx]) colPointers[cIdx] = [];
            colPointers[cIdx].push(cExpr);
          }
        }
      }
    }

    // 1D row access: gridName[rowExpr] (not followed by [)
    const row1D = new RegExp(`\\b${gridName}\\[([^\\]:]+)\\](?!\\[)`, 'g');
    while ((m = row1D.exec(lineStr)) !== null) {
      const rExpr = m[1].trim();
      (rExpr.match(/[a-zA-Z_]\w*/g) || []).forEach((v) => v !== 'len' && rowVarNames.add(v));
      const rIdx = evaluateIntExpr(rExpr, locals, lengths);
      if (rIdx !== null && rIdx >= 0 && rIdx < rows.length && recordAccess && rExpr !== String(rIdx)) {
        if (!rowPointers[rIdx]) rowPointers[rIdx] = [];
        rowPointers[rIdx].push(rExpr);
      }
    }

    // Row alias element access: row[colExpr]
    for (const [alias, rIdx] of Object.entries(rowAliasToIndex)) {
      const aliasRegex = new RegExp(`\\b${alias}\\[([^\\]:]+)\\]`, 'g');
      while ((m = aliasRegex.exec(lineStr)) !== null) {
        const cExpr = m[1].trim();
        (cExpr.match(/[a-zA-Z_]\w*/g) || []).forEach((v) => v !== 'len' && colVarNames.add(v));
        const cIdx = evaluateIntExpr(cExpr, locals, lengths);
        if (cIdx !== null && cIdx >= 0 && recordAccess) {
          if (cIdx < (rows[rIdx]?.length ?? 0)) {
            accessedCells.push({ row: rIdx, col: cIdx, expr: `${alias}[${cExpr}]` });
          } else {
            outOfBoundsCells.push({ row: rIdx, col: cIdx, expr: `${alias}[${cExpr}]` });
          }
          if (cExpr !== String(cIdx) && cIdx <= maxLen) {
            if (!colPointers[cIdx]) colPointers[cIdx] = [];
            colPointers[cIdx].push(cExpr);
          }
        }
      }
    }
  };

  // Scan full code first to learn row/col variables statically, then active line for live highlights
  scanLineFor2D(code, false);
  scanLineFor2D(currentLineCode, true);

  // 3. Attach live row & column variable pointers from locals
  if (locals) {
    for (const rVar of rowVarNames) {
      const rIdx = toIntIfNumeric(locals[rVar]);
      if (rIdx !== null && rIdx >= 0 && rIdx < rows.length) {
        if (!rowPointers[rIdx]) rowPointers[rIdx] = [];
        rowPointers[rIdx].push(rVar);
      }
    }
    for (const cVar of colVarNames) {
      if (rowVarNames.has(cVar)) continue;
      const cIdx = toIntIfNumeric(locals[cVar]);
      if (cIdx !== null && cIdx >= 0 && cIdx <= maxLen) {
        if (!colPointers[cIdx]) colPointers[cIdx] = [];
        colPointers[cIdx].push(cVar);
      }
    }
  }

  // Deduplicate labels
  for (const r in rowPointers) rowPointers[r] = Array.from(new Set(rowPointers[r]));
  for (const r in rowAliases) rowAliases[r] = Array.from(new Set(rowAliases[r]));
  for (const c in colPointers) colPointers[c] = Array.from(new Set(colPointers[c]));

  // 4. Detect active cell comparison on currentLineCode (e.g., row[i] != rows[c-1][i])
  let comparison: Grid2DBindings['comparison'] = null;
  if (currentLineCode && (currentLineCode.includes('!=') || currentLineCode.includes('=='))) {
    if (accessedCells.length >= 2) {
      const a = accessedCells[0];
      const b = accessedCells[1];
      const leftVal = rows[a.row]?.[a.col] ?? null;
      const rightVal = rows[b.row]?.[b.col] ?? null;
      if (leftVal !== null && rightVal !== null) {
        comparison = {
          leftVal,
          rightVal,
          leftLabel: a.expr,
          rightLabel: b.expr,
          matched: leftVal === rightVal,
        };
      }
    }
  }

  return {
    rowPointers,
    rowAliases,
    rowAliasToIndex,
    colPointers,
    rowVarNames: Array.from(rowVarNames),
    colVarNames: Array.from(colVarNames),
    accessedCells,
    outOfBoundsCells,
    rowSlices,
    comparison,
  };
}

export function analyzeStringListFrame(
  listName: string,
  strings: string[],
  locals: Record<string, any>,
  code: string,
  currentLineCode: string
): StringListBindings {
  const res = analyze2DGridFrame(listName, strings, locals, code, currentLineCode);
  return {
    rowPointers: res.rowPointers,
    rowAliases: res.rowAliases,
    rowAliasToIndex: res.rowAliasToIndex,
    colPointers: res.colPointers,
    accessedCells: res.accessedCells,
    outOfBoundsCells: res.outOfBoundsCells,
    rowSlices: res.rowSlices,
    comparison: res.comparison
      ? {
          leftChar: String(res.comparison.leftVal),
          rightChar: String(res.comparison.rightVal),
          leftLabel: res.comparison.leftLabel,
          rightLabel: res.comparison.rightLabel,
          matched: res.comparison.matched,
        }
      : null,
  };
}
