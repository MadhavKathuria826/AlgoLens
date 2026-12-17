import { motion, AnimatePresence } from 'framer-motion';
import { useRef, useEffect } from 'react';
import { analyze2DGridFrame, buildLengthsMap, extractSlices, extractSubscripts } from '@/utils/stringAnalysis';

export default function ArrayVisualizer({ data, locals, isCurrentlyIterated, isDimmed, code = '', currentLineCode, visualType }: { data: any, locals: any, isCurrentlyIterated?: boolean, isDimmed?: boolean, code?: string, currentLineCode?: string, visualType?: string }) {
  type PointerIdentity = { confidence: number; isIterator: boolean; };
  const semanticMemoryRef = useRef<Record<string, PointerIdentity>>({});

  useEffect(() => {
    if (locals) {
      for (const k of Object.keys(semanticMemoryRef.current)) {
        if (locals[k] === undefined) {
          delete semanticMemoryRef.current[k];
        }
      }
    }
  }, [locals]);

  const memory = semanticMemoryRef.current;

  const isMatrix = Array.isArray(data.value) && data.value.length > 0 && data.value.some((r: any) => Array.isArray(r));

  const containerRef = useRef<HTMLDivElement>(null);

  const prevArrayRef = useRef<any[]>([]);
  const trackedItemsRef = useRef<{id: string, value: any}[]>([]);

  let newArray = data.value || [];
  let trackedItems = trackedItemsRef.current;

  let arrayChanged = false;
  if (newArray.length !== prevArrayRef.current.length) {
     arrayChanged = true;
  } else {
     for (let i = 0; i < newArray.length; i++) {
        if (JSON.stringify(newArray[i]) !== JSON.stringify(prevArrayRef.current[i])) {
           arrayChanged = true;
           break;
        }
     }
  }

  if (arrayChanged) {
     if (newArray.length !== prevArrayRef.current.length) {
        trackedItems = newArray.map((val: any) => ({ id: `id-${Math.random()}`, value: val }));
     } else {
        const nextTracked = [...trackedItems];
        const mismatchedIndices = [];
        for (let i = 0; i < newArray.length; i++) {
          if (JSON.stringify(newArray[i]) !== JSON.stringify(prevArrayRef.current[i])) {
             mismatchedIndices.push(i);
          }
        }
        
        const unmatchedNew = mismatchedIndices.map(i => ({ val: newArray[i], idx: i }));
        const unmatchedOld = mismatchedIndices.map(i => ({ ...nextTracked[i], oldIdx: i }));
        
        for (const newItem of unmatchedNew) {
           const matchIndex = unmatchedOld.findIndex(old => JSON.stringify(old.value) === JSON.stringify(newItem.val));
           if (matchIndex !== -1) {
              const matchedOld = unmatchedOld[matchIndex];
              nextTracked[newItem.idx] = { id: matchedOld.id, value: newItem.val };
              unmatchedOld.splice(matchIndex, 1);
           } else {
              nextTracked[newItem.idx] = { id: `id-${Math.random()}`, value: newItem.val };
           }
        }
        trackedItems = nextTracked;
     }
     
     prevArrayRef.current = [...newArray];
     trackedItemsRef.current = trackedItems;
  }

  // 1. Initial Semantic Memory Scoring
  if (locals) {
    for (const k of Object.keys(locals)) {
      if (!memory[k]) {
        let score = 0;
        const lowerK = k.toLowerCase();
        // Temporary naming heuristic fallback
        if (['i', 'j', 'k', 'left', 'right', 'mid', 'idx', 'index', 'ptr'].some(ig => lowerK.includes(ig))) {
            score += 10;
        }
        // Known values/accumulators penalty
        if (['n', 'm', 'length', 'size', 'len', 'total', 'sum', 'count', 'result', 'res', 'ans', 'temp', 'aux', 'target', 'val', 'value', 'item', 'element', 'key', 'max_val', 'min_val', 'maxval', 'minval'].includes(lowerK)) {
            score -= 50;
        }
        memory[k] = { confidence: score, isIterator: score >= 10 };
      }
    }
  }

  // 2. Discover Iterator Identity from Expressions
  if (currentLineCode) {
    const regex = new RegExp(`${data.name}\\[([^\\]]+)\\]`, 'g');
    let match;
    while ((match = regex.exec(currentLineCode)) !== null) {
      const expr = match[1].trim();
      const words = Array.from(new Set(expr.match(/[a-zA-Z_]\w*/g) || []));
      for (const word of words) {
        if (memory[word] && memory[word].confidence < 100) {
          memory[word].confidence += 50;
          if (memory[word].confidence >= 10) {
             memory[word].isIterator = true;
          }
        }
      }
    }
    
    if (isMatrix) {
       const matrixRegex = new RegExp(`${data.name}\\[([^\\]]+)\\]\\[([^\\]]+)\\]`, 'g');
       let mMatch;
       while ((mMatch = matrixRegex.exec(currentLineCode)) !== null) {
          const words = Array.from(new Set([...(mMatch[1].match(/[a-zA-Z_]\w*/g) || []), ...(mMatch[2].match(/[a-zA-Z_]\w*/g) || [])]));
          for (const word of words) {
            if (memory[word] && memory[word].confidence < 100) {
              memory[word].confidence += 50;
              if (memory[word].confidence >= 10) {
                 memory[word].isIterator = true;
              }
            }
          }
       }
    }
  }

  // Map of index -> array of pointer names
  const pointers: Record<string | number, string[]> = {};
  const accessedIndices = new Set<string | number>();

  // 3. Pointer Extraction (Execution State as Source of Truth)
  const isNumericValue = (val: any) => typeof val === 'number' || (typeof val === 'string' && /^-?\d+$/.test(val.trim()));
  const matrixAnalysis = isMatrix
    ? analyze2DGridFrame(data.name, newArray, locals || {}, code, currentLineCode || '')
    : null;

  if (locals && !isMatrix) {
    for (const [k, v] of Object.entries(locals)) {
      if (isNumericValue(v)) {
        const numVal = typeof v === 'number' ? v : parseInt((v as string).trim(), 10);
        if (!isNaN(numVal) && memory[k]?.isIterator) {
          if (numVal >= 0 && numVal < data.value.length) {
            if (!pointers[numVal]) pointers[numVal] = [];
            pointers[numVal].push(k);
          }
        }
      }
    }
  }

  // Parse currentLineCode for explicit 1D array access (e.g., arr[j + 1]) and slices (e.g., nums[:i])
  const lengthsMap = buildLengthsMap(locals || {});
  const slices1D = !isMatrix
    ? extractSlices(currentLineCode || '', data.name, locals || {}, lengthsMap, newArray.length)
    : [];

  if (currentLineCode && !isMatrix) {
    const subs = extractSubscripts(currentLineCode, data.name, locals || {}, lengthsMap, newArray.length);
    for (const sub of subs) {
      if (sub.index >= 0 && sub.index < newArray.length) {
        if (!pointers[sub.index]) pointers[sub.index] = [];
        pointers[sub.index].push(sub.expr);
        accessedIndices.add(sub.index);
      }
    }
  }

  // Deduplicate pointer names per index
  for (const idx in pointers) {
    pointers[idx] = Array.from(new Set(pointers[idx]));
  }

  const isResult = data.name === 'result';
  const maxMatrixCols = isMatrix
    ? newArray.reduce((m: number, r: any) => Math.max(m, Array.isArray(r) ? r.length : 0), 0)
    : 0;
  const maxMatrixCellLen = isMatrix
    ? newArray.reduce((m: number, r: any) => {
        if (!Array.isArray(r)) return m;
        return Math.max(m, ...r.map((c: any) => String(c ?? '').length));
      }, 1)
    : 1;
  const matrixCellWidthClass =
    maxMatrixCellLen <= 2 ? 'w-11' : maxMatrixCellLen <= 4 ? 'w-14' : 'w-16';

  return (
    <motion.div 
      ref={containerRef}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: isDimmed ? 0.35 : 1, y: 0 }}
      exit={{ opacity: 0, y: -16 }}
      transition={{ duration: 0.25 }}
      className={`flex flex-col items-center gap-4 my-6 w-full relative ${isDimmed ? 'grayscale-[40%]' : ''}`}
    >
      <div className="flex items-center gap-2.5">
        <span className="text-emerald-400 font-mono text-xl tracking-wider">
          {data.name}
        </span>
        <span
          className={`text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 rounded-full border ${
            isResult
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
          }`}
        >
          {isMatrix
            ? `Matrix · ${newArray.length}×${maxMatrixCols}`
            : isResult
            ? `Return · ${newArray.length}`
            : `Array · ${newArray.length}`}
        </span>
      </div>
      
      {isMatrix && matrixAnalysis ? (() => {
        const colIndices = Array.from({ length: maxMatrixCols }, (_, idx) => idx);
        const accessedSet = new Set(matrixAnalysis.accessedCells.map((c) => `${c.row}-${c.col}`));
        const oobSet = new Set(matrixAnalysis.outOfBoundsCells.map((c) => `${c.row}-${c.col}`));

        return (
          <div className="flex flex-col items-center gap-3 max-w-full">
            <div className="glass rounded-2xl border border-emerald-500/20 bg-slate-950/60 px-6 py-5 shadow-[0_0_30px_rgba(16,185,129,0.08)] overflow-x-auto max-w-full">
              <div className="flex flex-col gap-2.5 min-w-max">
                {/* Column Pointers + Column Index Header */}
                {maxMatrixCols > 0 && (
                  <div className="flex items-end gap-2">
                    <div className="w-36 shrink-0 text-[10px] font-mono uppercase tracking-widest text-slate-500 text-right pr-2 pb-1">
                      row \ col
                    </div>
                    <div className="flex gap-1.5">
                      {colIndices.map((colIdx) => {
                        const ptrs = matrixAnalysis.colPointers[colIdx] || [];
                        const isColActive =
                          ptrs.length > 0 ||
                          matrixAnalysis.accessedCells.some((c) => c.col === colIdx) ||
                          matrixAnalysis.outOfBoundsCells.some((c) => c.col === colIdx);

                        return (
                          <div
                            key={`mat-col-hdr-${colIdx}`}
                            className={`${matrixCellWidthClass} flex flex-col items-center justify-end gap-1`}
                          >
                            <AnimatePresence>
                              {ptrs.length > 0 && (
                                <motion.div
                                  key={`mat-col-ptr-${colIdx}-${ptrs.join(',')}`}
                                  initial={{ opacity: 0, y: -6 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0 }}
                                  className="flex flex-col items-center"
                                >
                                  <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/50 text-cyan-200 font-mono text-[11px] font-semibold whitespace-nowrap">
                                    {ptrs.join(', ')}
                                  </span>
                                  <span className="text-cyan-400 text-[10px] leading-none mt-0.5">▼</span>
                                </motion.div>
                              )}
                            </AnimatePresence>
                            <span
                              className={`text-[11px] font-mono ${
                                isColActive ? 'text-cyan-300 font-bold' : 'text-slate-500'
                              }`}
                            >
                              {colIdx}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Rows */}
                {newArray.map((rowArr: any[], rIdx: number) => {
                  const safeRow = Array.isArray(rowArr) ? rowArr : [];
                  const rowPtrs = matrixAnalysis.rowPointers[rIdx] || [];
                  const rowAliases = matrixAnalysis.rowAliases[rIdx] || [];
                  const isRowActive =
                    rowPtrs.length > 0 ||
                    rowAliases.length > 0 ||
                    matrixAnalysis.accessedCells.some((c) => c.row === rIdx);
                  const activeSlices = matrixAnalysis.rowSlices.filter((s) => s.rowIdx === rIdx);

                  return (
                    <div
                      key={`mat-row-${rIdx}`}
                      className={`flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors ${
                        isRowActive ? 'bg-emerald-500/5 ring-1 ring-emerald-500/20' : ''
                      }`}
                    >
                      {/* Row index + row pointers */}
                      <div className="w-36 shrink-0 flex items-center justify-end gap-1.5 pr-2">
                        {rowAliases.map((alias) => (
                          <span
                            key={`mat-alias-${rIdx}-${alias}`}
                            className="px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-400/40 text-violet-200 font-mono text-[11px] font-semibold"
                          >
                            {alias}
                          </span>
                        ))}
                        {rowPtrs.map((ptr) => (
                          <span
                            key={`mat-rptr-${rIdx}-${ptr}`}
                            className="px-1.5 py-0.5 rounded bg-blue-500/20 border border-blue-400/40 text-blue-200 font-mono text-[11px] font-semibold"
                          >
                            {ptr}
                          </span>
                        ))}
                        <span
                          className={`font-mono text-xs px-1.5 py-0.5 rounded ${
                            isRowActive
                              ? 'text-emerald-200 bg-slate-800 border border-emerald-500/30 font-bold'
                              : 'text-slate-400 bg-slate-900/70'
                          }`}
                        >
                          [{rIdx}]
                        </span>
                      </div>

                      {/* Cells */}
                      <div className="flex gap-1.5 items-center">
                        {safeRow.length === 0 ? (
                          <div className="h-11 px-3 rounded-lg border border-dashed border-slate-700 bg-slate-900/50 flex items-center text-xs font-mono text-slate-500">
                            [] (empty)
                          </div>
                        ) : (
                          colIndices.map((colIdx) => {
                            if (colIdx >= safeRow.length) {
                              const isOob = oobSet.has(`${rIdx}-${colIdx}`);
                              return (
                                <div
                                  key={`mat-empty-${rIdx}-${colIdx}`}
                                  className={`${matrixCellWidthClass} h-11 rounded-lg border border-dashed flex items-center justify-center font-mono text-[10px] ${
                                    isOob
                                      ? 'border-rose-400 bg-rose-500/20 text-rose-300 shadow-[0_0_15px_rgba(244,63,94,0.35)]'
                                      : 'border-slate-800/70 bg-slate-950/30 text-slate-700'
                                  }`}
                                >
                                  {isOob ? 'END' : '·'}
                                </div>
                              );
                            }

                            const cellVal = safeRow[colIdx];
                            const isAccessed = accessedSet.has(`${rIdx}-${colIdx}`);
                            const isInSlice = activeSlices.some((s) => colIdx >= s.start && colIdx < s.end);
                            const isColPointer = (matrixAnalysis.colPointers[colIdx]?.length || 0) > 0;

                            let cellStyle = 'border-slate-700/80 bg-slate-900/70 text-slate-100';
                            if (isAccessed && matrixAnalysis.comparison) {
                              cellStyle = matrixAnalysis.comparison.matched
                                ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100 shadow-[0_0_16px_rgba(16,185,129,0.4)]'
                                : 'border-rose-400 bg-rose-500/25 text-rose-100 shadow-[0_0_16px_rgba(244,63,94,0.45)]';
                            } else if (isAccessed) {
                              cellStyle =
                                'border-blue-400 bg-blue-500/25 text-white shadow-[0_0_16px_rgba(59,130,246,0.45)]';
                            } else if (isInSlice) {
                              cellStyle =
                                'border-emerald-400/80 bg-emerald-500/20 text-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.25)]';
                            } else if (isColPointer) {
                              cellStyle = 'border-cyan-500/40 bg-cyan-500/10 text-cyan-100';
                            }

                            return (
                              <motion.div
                                key={`mat-cell-${rIdx}-${colIdx}`}
                                data-cell-coord={`${rIdx}-${colIdx}`}
                                animate={isAccessed ? { scale: [1, 1.06, 1] } : { scale: 1 }}
                                transition={{ duration: 0.25 }}
                                className={`${matrixCellWidthClass} h-11 px-1.5 rounded-lg border-2 flex items-center justify-center font-mono text-base font-semibold transition-colors whitespace-nowrap ${cellStyle}`}
                              >
                                {typeof cellVal === 'object' ? JSON.stringify(cellVal) : String(cellVal)}
                              </motion.div>
                            );
                          })
                        )}
                        <span className="ml-2 text-[11px] font-mono text-slate-500">
                          len={safeRow.length}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Active Comparison or Slice Banner */}
            {(matrixAnalysis.comparison || matrixAnalysis.rowSlices.length > 0) && (
              <div className="flex flex-wrap items-center justify-center gap-3">
                {matrixAnalysis.comparison && (
                  <div
                    className={`px-3.5 py-1.5 rounded-lg border font-mono text-xs flex items-center gap-2 ${
                      matrixAnalysis.comparison.matched
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                    }`}
                  >
                    <span>
                      {matrixAnalysis.comparison.leftLabel} ({String(matrixAnalysis.comparison.leftVal)})
                    </span>
                    <span className="font-bold">
                      {matrixAnalysis.comparison.matched ? '==' : '!='}
                    </span>
                    <span>
                      {matrixAnalysis.comparison.rightLabel} ({String(matrixAnalysis.comparison.rightVal)})
                    </span>
                  </div>
                )}

                {matrixAnalysis.rowSlices.map((s, idx) => (
                  <div
                    key={`mat-slice-badge-${idx}`}
                    className="px-3.5 py-1.5 rounded-lg border bg-emerald-500/15 border-emerald-500/40 text-emerald-200 font-mono text-xs"
                  >
                    {s.expr} → [{(Array.isArray(newArray[s.rowIdx ?? 0]) ? newArray[s.rowIdx ?? 0] : [])
                      .slice(s.start, s.end)
                      .join(', ')}]
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })() : newArray.length === 0 ? (
        <div className="px-4 py-2 rounded-xl border border-dashed border-slate-700 bg-slate-900/60 font-mono text-sm text-slate-400">
          [] (empty array)
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 max-w-full">
          <div className="glass rounded-2xl border border-emerald-500/20 bg-slate-950/60 px-6 py-5 shadow-[0_0_30px_rgba(16,185,129,0.08)] overflow-x-auto max-w-full">
            <div className="flex items-start gap-2.5 relative min-w-max pb-1">
              {trackedItems.map((item: any, idx: number) => {
                const isCompared = accessedIndices.has(idx);
                const isSliced = slices1D.some((s) => idx >= s.start && idx < s.end);
                const hasPointer = Boolean(pointers[idx] && pointers[idx].length > 0);

                const cellBgClass = isCompared
                  ? 'border-blue-400 bg-blue-500/30 text-white shadow-[0_0_16px_rgba(59,130,246,0.45)]'
                  : isSliced || isResult
                  ? 'border-emerald-400/80 bg-emerald-500/20 text-emerald-100 shadow-[0_0_14px_rgba(16,185,129,0.28)]'
                  : hasPointer
                  ? 'border-cyan-400/70 bg-cyan-500/15 text-cyan-50'
                  : 'border-slate-700/80 bg-slate-900/70 text-slate-100';

                const slotBorderClass = isCompared
                  ? 'border-blue-500/30'
                  : isSliced
                  ? 'border-emerald-500/30'
                  : 'border-slate-800/70';

                return (
                  <div key={`slot-${idx}`} data-cell-idx={idx} className="flex flex-col items-center relative">
                    {/* Index Label */}
                    <div className={`text-[11px] font-mono mb-1 ${isCompared || hasPointer ? 'text-blue-300 font-bold' : 'text-slate-500'}`}>
                      {idx}
                    </div>
                    {/* Fixed Background Cell Slot */}
                    <div className={`min-w-12 w-auto h-12 cell-slot rounded-lg border border-dashed ${slotBorderClass} bg-black/10 flex items-center justify-center relative`}>
                      {/* Movable Value Entity */}
                      <motion.div
                        key={`value-${item.id}`}
                        layout={true}
                        layoutId={`val-${data.name}-${item.id}`}
                        transition={{ type: "spring", stiffness: 400, damping: 30 }}
                        className={`w-full h-full px-3 border-2 flex items-center justify-center text-lg font-mono font-semibold rounded-lg z-10 transition-colors duration-300 whitespace-nowrap ${cellBgClass}`}
                      >
                        {item.value}
                      </motion.div>
                    </div>

                    {/* Pointers Container */}
                    {hasPointer && (
                      <div className="flex flex-col items-center mt-1.5 z-20">
                        <AnimatePresence>
                          <motion.div
                            layout
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="text-blue-400 text-[10px] leading-none mb-0.5"
                          >
                            ▲
                          </motion.div>
                        </AnimatePresence>
                        <div className="flex flex-col items-center gap-1">
                          {pointers[idx].map((ptr: string) => (
                            <motion.div
                              key={ptr}
                              layout
                              layoutId={`ptr-label-${data.name}-${ptr}`}
                              initial={{ opacity: 0, y: -6 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ type: "spring", stiffness: 400, damping: 30 }}
                              className="text-blue-200 bg-blue-500/20 px-1.5 py-0.5 rounded border border-blue-400/40 font-mono text-[11px] font-semibold whitespace-nowrap"
                            >
                              {ptr}
                            </motion.div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {slices1D.length > 0 && (
            <div className="flex flex-wrap gap-2 justify-center">
              {slices1D.map((s, idx) => (
                <span
                  key={`arr-slice-${idx}`}
                  className="px-3.5 py-1 rounded-lg border bg-emerald-500/15 border-emerald-500/40 text-emerald-200 font-mono text-xs"
                >
                  {s.expr} → [{newArray.slice(s.start, s.end).join(', ')}]
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
}
