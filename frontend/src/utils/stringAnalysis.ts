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

export interface StringListBindings {
  rowPointers: Record<number, string[]>;
  rowAliases: Record<number, string[]>;
  rowAliasToIndex: Record<string, number>;
  colPointers: Record<number, string[]>;
  accessedCells: { row: number; col: number; expr: string }[];
  outOfBoundsCells: { row: number; col: number; expr: string }[];
  rowSlices: SliceAccess[];
  comparison: {
    leftChar: string | null;
    rightChar: string | null;
    leftLabel: string;
    rightLabel: string;
    matched: boolean;
  } | null;
}

export function analyzeStringListFrame(
  listName: string,
  strings: string[],
  locals: Record<string, any>,
  code: string,
  currentLineCode: string
): StringListBindings {
  const lengths = buildLengthsMap(locals);
  const maxLen = strings.reduce((m, s) => Math.max(m, s.length), 0);

  const rowPointers: Record<number, string[]> = {};
  const rowAliases: Record<number, string[]> = {};
  const rowAliasToIndex: Record<string, number> = {};
  const colPointers: Record<number, string[]> = {};
  const accessedCells: { row: number; col: number; expr: string }[] = [];
  const outOfBoundsCells: { row: number; col: number; expr: string }[] = [];
  const rowSlices: SliceAccess[] = [];

  const rowVarNames = new Set<string>();
  const colVarNames = new Set<string>();

  // 1. Inspect full code for `for c, j in enumerate(listName)` and `for c in range(len(listName))`
  if (code) {
    const enumRegex = new RegExp(`for\\s+([a-zA-Z_]\\w*)\\s*,\\s*([a-zA-Z_]\\w*)\\s+in\\s+enumerate\\(\\s*${listName}\\s*\\)`, 'g');
    let m: RegExpExecArray | null;
    while ((m = enumRegex.exec(code)) !== null) {
      const idxVar = m[1];
      const itemVar = m[2];
      rowVarNames.add(idxVar);
      const rIdx = toIntIfNumeric(locals?.[idxVar]);
      if (rIdx !== null && rIdx >= 0 && rIdx < strings.length && locals?.[itemVar] === strings[rIdx]) {
        rowAliasToIndex[itemVar] = rIdx;
        if (!rowAliases[rIdx]) rowAliases[rIdx] = [];
        rowAliases[rIdx].push(itemVar);
      }
    }

    const rangeRegex = new RegExp(`for\\s+([a-zA-Z_]\\w*)\\s+in\\s+range\\(\\s*len\\(\\s*${listName}\\s*\\)`, 'g');
    while ((m = rangeRegex.exec(code)) !== null) {
      rowVarNames.add(m[1]);
    }
  }

  // Fallback alias match for `item = listName[idx]` if enumerate wasn't matched
  if (locals && Object.keys(rowAliasToIndex).length === 0 && code) {
    const assignRegex = new RegExp(`([a-zA-Z_]\\w*)\\s*=\\s*${listName}\\[([^\\]]+)\\]`, 'g');
    let m: RegExpExecArray | null;
    while ((m = assignRegex.exec(code)) !== null) {
      const alias = m[1];
      const rIdx = evaluateIntExpr(m[2], locals, lengths);
      if (rIdx !== null && rIdx >= 0 && rIdx < strings.length && locals[alias] === strings[rIdx]) {
        rowAliasToIndex[alias] = rIdx;
        if (!rowAliases[rIdx]) rowAliases[rIdx] = [];
        rowAliases[rIdx].push(alias);
      }
    }
  }

  // 2. Scan code for 2D accesses: `listName[rowExpr][colExpr]` and `listName[rowExpr][s:e]`
  const scanLineFor2D = (lineStr: string, recordAccess: boolean) => {
    if (!lineStr) return;
    // Slice: listName[rowExpr][start:end]
    const slice2D = new RegExp(`\\b${listName}\\[([^\\]:]+)\\]\\[([^\\]]*:[^\\]]*)\\]`, 'g');
    let m: RegExpExecArray | null;
    while ((m = slice2D.exec(lineStr)) !== null) {
      const rExpr = m[1].trim();
      const sBody = m[2];
      const rVars = rExpr.match(/[a-zA-Z_]\w*/g) || [];
      rVars.forEach((v) => v !== 'len' && rowVarNames.add(v));

      const rIdx = evaluateIntExpr(rExpr, locals, lengths);
      if (rIdx === null || rIdx < 0 || rIdx >= strings.length) continue;

      if (recordAccess) {
        const parts = sBody.split(':');
        const startRaw = parts[0]?.trim() || '';
        const endRaw = parts[1]?.trim() || '';
        const strLen = strings[rIdx].length;
        let start = startRaw ? evaluateIntExpr(startRaw, locals, lengths) : 0;
        let end = endRaw ? evaluateIntExpr(endRaw, locals, lengths) : strLen;
        if (start !== null && end !== null) {
          if (start < 0) start = Math.max(0, strLen + start);
          if (end < 0) end = Math.max(0, strLen + end);
          start = Math.max(0, Math.min(strLen, start));
          end = Math.max(start, Math.min(strLen, end));
          rowSlices.push({ target: listName, rowIdx: rIdx, start, end, expr: `${listName}[${rExpr}][${sBody}]` });
        }
      }
    }

    // 2D cell: listName[rowExpr][colExpr]
    const cell2D = new RegExp(`\\b${listName}\\[([^\\]:]+)\\]\\[([^\\]:]+)\\]`, 'g');
    while ((m = cell2D.exec(lineStr)) !== null) {
      const rExpr = m[1].trim();
      const cExpr = m[2].trim();
      (rExpr.match(/[a-zA-Z_]\w*/g) || []).forEach((v) => v !== 'len' && rowVarNames.add(v));
      (cExpr.match(/[a-zA-Z_]\w*/g) || []).forEach((v) => v !== 'len' && colVarNames.add(v));

      const rIdx = evaluateIntExpr(rExpr, locals, lengths);
      const cIdx = evaluateIntExpr(cExpr, locals, lengths);
      if (rIdx !== null && rIdx >= 0 && rIdx < strings.length && recordAccess) {
        if (rExpr !== String(rIdx)) {
          if (!rowPointers[rIdx]) rowPointers[rIdx] = [];
          rowPointers[rIdx].push(rExpr);
        }
        if (cIdx !== null && cIdx >= 0) {
          if (cIdx < strings[rIdx].length) {
            accessedCells.push({ row: rIdx, col: cIdx, expr: `${listName}[${rExpr}][${cExpr}]` });
          } else {
            outOfBoundsCells.push({ row: rIdx, col: cIdx, expr: `${listName}[${rExpr}][${cExpr}]` });
          }
          if (cExpr !== String(cIdx) && cIdx <= maxLen) {
            if (!colPointers[cIdx]) colPointers[cIdx] = [];
            colPointers[cIdx].push(cExpr);
          }
        }
      }
    }

    // 1D row access: listName[rowExpr] (not followed by [)
    const row1D = new RegExp(`\\b${listName}\\[([^\\]:]+)\\](?!\\[)`, 'g');
    while ((m = row1D.exec(lineStr)) !== null) {
      const rExpr = m[1].trim();
      (rExpr.match(/[a-zA-Z_]\w*/g) || []).forEach((v) => v !== 'len' && rowVarNames.add(v));
      const rIdx = evaluateIntExpr(rExpr, locals, lengths);
      if (rIdx !== null && rIdx >= 0 && rIdx < strings.length && recordAccess && rExpr !== String(rIdx)) {
        if (!rowPointers[rIdx]) rowPointers[rIdx] = [];
        rowPointers[rIdx].push(rExpr);
      }
    }

    // Row alias character access: j[colExpr]
    for (const [alias, rIdx] of Object.entries(rowAliasToIndex)) {
      const aliasRegex = new RegExp(`\\b${alias}\\[([^\\]:]+)\\]`, 'g');
      while ((m = aliasRegex.exec(lineStr)) !== null) {
        const cExpr = m[1].trim();
        (cExpr.match(/[a-zA-Z_]\w*/g) || []).forEach((v) => v !== 'len' && colVarNames.add(v));
        const cIdx = evaluateIntExpr(cExpr, locals, lengths);
        if (cIdx !== null && cIdx >= 0 && recordAccess) {
          if (cIdx < strings[rIdx].length) {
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
      if (rIdx !== null && rIdx >= 0 && rIdx < strings.length) {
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

  // 4. Detect active character comparison on currentLineCode (e.g., j[i] != strs[c-1][i])
  let comparison: StringListBindings['comparison'] = null;
  if (currentLineCode && (currentLineCode.includes('!=') || currentLineCode.includes('=='))) {
    if (accessedCells.length >= 2) {
      const a = accessedCells[0];
      const b = accessedCells[1];
      const leftChar = strings[a.row]?.[a.col] ?? null;
      const rightChar = strings[b.row]?.[b.col] ?? null;
      if (leftChar !== null && rightChar !== null) {
        comparison = {
          leftChar,
          rightChar,
          leftLabel: a.expr,
          rightLabel: b.expr,
          matched: leftChar === rightChar,
        };
      }
    }
  }

  return {
    rowPointers,
    rowAliases,
    rowAliasToIndex,
    colPointers,
    accessedCells,
    outOfBoundsCells,
    rowSlices,
    comparison,
  };
}
