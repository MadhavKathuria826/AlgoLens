import { motion, AnimatePresence } from 'framer-motion';
import {
  analyzeStringListFrame,
  buildLengthsMap,
  extractSlices,
  extractSubscripts,
  toIntIfNumeric,
} from '@/utils/stringAnalysis';

interface StringVisualizerProps {
  data: {
    name: string;
    value: string | string[];
    kind: 'string' | 'string-list';
    obj_id?: string;
  };
  locals: Record<string, any>;
  code?: string;
  currentLineCode?: string;
  isResult?: boolean;
}

export default function StringVisualizer({
  data,
  locals,
  code = '',
  currentLineCode = '',
  isResult = false,
}: StringVisualizerProps) {
  if (data.kind === 'string-list' && Array.isArray(data.value)) {
    return (
      <StringListGrid
        name={data.name}
        strings={data.value}
        locals={locals}
        code={code}
        currentLineCode={currentLineCode}
      />
    );
  }

  return (
    <SingleStringStrip
      name={data.name}
      value={typeof data.value === 'string' ? data.value : String(data.value ?? '')}
      locals={locals}
      code={code}
      currentLineCode={currentLineCode}
      isResult={isResult}
    />
  );
}

function StringListGrid({
  name,
  strings,
  locals,
  code,
  currentLineCode,
}: {
  name: string;
  strings: string[];
  locals: Record<string, any>;
  code: string;
  currentLineCode: string;
}) {
  const analysis = analyzeStringListFrame(name, strings, locals, code, currentLineCode);
  const maxLen = strings.reduce((m, s) => Math.max(m, s.length), 0);
  const colIndices = Array.from({ length: maxLen }, (_, idx) => idx);

  const accessedSet = new Set(analysis.accessedCells.map((c) => `${c.row}-${c.col}`));
  const oobSet = new Set(analysis.outOfBoundsCells.map((c) => `${c.row}-${c.col}`));

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -16 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col items-center gap-4 my-6 w-full"
    >
      {/* Header */}
      <div className="flex flex-col items-center gap-1">
        <div className="flex items-center gap-2.5">
          <span className="text-cyan-400 font-mono text-xl tracking-wider">{name}</span>
          <span className="text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300">
            String List · {strings.length}
          </span>
        </div>
      </div>

      {/* Stacked 2D Character Grid */}
      <div className="glass rounded-2xl border border-cyan-500/20 bg-slate-950/60 px-6 py-5 shadow-[0_0_30px_rgba(6,182,212,0.08)] overflow-x-auto max-w-full">
        <div className="flex flex-col gap-2.5 min-w-max">
          {/* Column Pointers + Column Index Header */}
          {maxLen > 0 && (
            <div className="flex items-end gap-2">
              <div className="w-36 shrink-0 text-[10px] font-mono uppercase tracking-widest text-slate-500 text-right pr-2 pb-1">
                row \ col
              </div>
              <div className="flex gap-1.5">
                {colIndices.map((colIdx) => {
                  const ptrs = analysis.colPointers[colIdx] || [];
                  const isColActive =
                    ptrs.length > 0 ||
                    analysis.accessedCells.some((c) => c.col === colIdx) ||
                    analysis.outOfBoundsCells.some((c) => c.col === colIdx);

                  return (
                    <div
                      key={`col-hdr-${colIdx}`}
                      className="w-11 flex flex-col items-center justify-end gap-1"
                    >
                      <AnimatePresence>
                        {ptrs.length > 0 && (
                          <motion.div
                            key={`col-ptr-${colIdx}-${ptrs.join(',')}`}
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
          {strings.map((strVal, rIdx) => {
            const rowPtrs = analysis.rowPointers[rIdx] || [];
            const rowAliases = analysis.rowAliases[rIdx] || [];
            const isRowActive =
              rowPtrs.length > 0 ||
              rowAliases.length > 0 ||
              analysis.accessedCells.some((c) => c.row === rIdx);
            const activeSlices = analysis.rowSlices.filter((s) => s.rowIdx === rIdx);

            return (
              <div
                key={`str-row-${rIdx}`}
                className={`flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors ${
                  isRowActive ? 'bg-cyan-500/5 ring-1 ring-cyan-500/20' : ''
                }`}
              >
                {/* Row index + row pointers */}
                <div className="w-36 shrink-0 flex items-center justify-end gap-1.5 pr-2">
                  {rowAliases.map((alias) => (
                    <span
                      key={`alias-${rIdx}-${alias}`}
                      className="px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-400/40 text-violet-200 font-mono text-[11px] font-semibold"
                    >
                      {alias}
                    </span>
                  ))}
                  {rowPtrs.map((ptr) => (
                    <span
                      key={`rptr-${rIdx}-${ptr}`}
                      className="px-1.5 py-0.5 rounded bg-blue-500/20 border border-blue-400/40 text-blue-200 font-mono text-[11px] font-semibold"
                    >
                      {ptr}
                    </span>
                  ))}
                  <span
                    className={`font-mono text-xs px-1.5 py-0.5 rounded ${
                      isRowActive
                        ? 'text-cyan-200 bg-slate-800 border border-cyan-500/30 font-bold'
                        : 'text-slate-400 bg-slate-900/70'
                    }`}
                  >
                    [{rIdx}]
                  </span>
                </div>

                {/* Character Cells */}
                <div className="flex gap-1.5 items-center">
                  {strVal.length === 0 ? (
                    <div className="h-11 px-3 rounded-lg border border-dashed border-slate-700 bg-slate-900/50 flex items-center text-xs font-mono text-slate-500">
                      &quot;&quot; (empty)
                    </div>
                  ) : (
                    colIndices.map((colIdx) => {
                      if (colIdx >= strVal.length) {
                        const isOob = oobSet.has(`${rIdx}-${colIdx}`);
                        return (
                          <div
                            key={`empty-cell-${rIdx}-${colIdx}`}
                            className={`w-11 h-11 rounded-lg border border-dashed flex items-center justify-center font-mono text-[10px] ${
                              isOob
                                ? 'border-rose-400 bg-rose-500/20 text-rose-300 shadow-[0_0_15px_rgba(244,63,94,0.35)]'
                                : 'border-slate-800/70 bg-slate-950/30 text-slate-700'
                            }`}
                          >
                            {isOob ? 'END' : '·'}
                          </div>
                        );
                      }

                      const ch = strVal[colIdx];
                      const isAccessed = accessedSet.has(`${rIdx}-${colIdx}`);
                      const isInSlice = activeSlices.some((s) => colIdx >= s.start && colIdx < s.end);
                      const isColPointer = (analysis.colPointers[colIdx]?.length || 0) > 0;

                      let cellStyle =
                        'border-slate-700/80 bg-slate-900/70 text-slate-100';
                      if (isAccessed && analysis.comparison) {
                        cellStyle = analysis.comparison.matched
                          ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100 shadow-[0_0_16px_rgba(16,185,129,0.4)]'
                          : 'border-rose-400 bg-rose-500/25 text-rose-100 shadow-[0_0_16px_rgba(244,63,94,0.45)]';
                      } else if (isAccessed) {
                        cellStyle =
                          'border-blue-400 bg-blue-500/25 text-white shadow-[0_0_16px_rgba(59,130,246,0.45)]';
                      } else if (isInSlice) {
                        cellStyle =
                          'border-emerald-400/80 bg-emerald-500/20 text-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.25)]';
                      } else if (isColPointer) {
                        cellStyle =
                          'border-cyan-500/40 bg-cyan-500/10 text-cyan-100';
                      }

                      return (
                        <motion.div
                          key={`cell-${rIdx}-${colIdx}`}
                          animate={isAccessed ? { scale: [1, 1.06, 1] } : { scale: 1 }}
                          transition={{ duration: 0.25 }}
                          className={`w-11 h-11 rounded-lg border-2 flex items-center justify-center font-mono text-lg font-semibold transition-colors ${cellStyle}`}
                        >
                          {ch === ' ' ? '␣' : ch}
                        </motion.div>
                      );
                    })
                  )}
                  <span className="ml-2 text-[11px] font-mono text-slate-500">
                    len={strVal.length}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Active Comparison or Slice Banner */}
      <div className="flex flex-wrap items-center justify-center gap-3">
        {analysis.comparison && (
          <div
            className={`px-3.5 py-1.5 rounded-lg border font-mono text-xs flex items-center gap-2 ${
              analysis.comparison.matched
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
            }`}
          >
            <span>
              {analysis.comparison.leftLabel} ({JSON.stringify(analysis.comparison.leftChar)})
            </span>
            <span className="font-bold">
              {analysis.comparison.matched ? '==' : '!='}
            </span>
            <span>
              {analysis.comparison.rightLabel} ({JSON.stringify(analysis.comparison.rightChar)})
            </span>
          </div>
        )}

        {analysis.rowSlices.map((s, idx) => (
          <div
            key={`slice-badge-${idx}`}
            className="px-3.5 py-1.5 rounded-lg border bg-emerald-500/15 border-emerald-500/40 text-emerald-200 font-mono text-xs"
          >
            {s.expr} → {JSON.stringify(strings[s.rowIdx ?? 0]?.slice(s.start, s.end) ?? '')}
          </div>
        ))}
      </div>
    </motion.div>
  );
}

function SingleStringStrip({
  name,
  value,
  locals,
  code,
  currentLineCode,
  isResult,
}: {
  name: string;
  value: string;
  locals: Record<string, any>;
  code: string;
  currentLineCode: string;
  isResult: boolean;
}) {
  const lengths = buildLengthsMap(locals);
  const currentSubs = extractSubscripts(currentLineCode, name, locals, lengths, value.length);
  const staticSubs = extractSubscripts(code, name, locals, lengths, value.length);
  const slices = extractSlices(currentLineCode, name, locals, lengths, value.length);

  const pointers: Record<number, string[]> = {};
  const accessedIndices = new Set<number>();

  for (const sub of currentSubs) {
    if (sub.index >= 0 && sub.index < value.length) {
      accessedIndices.add(sub.index);
      if (!pointers[sub.index]) pointers[sub.index] = [];
      pointers[sub.index].push(sub.expr);
    }
  }

  // Attach integer pointer variables seen indexing this string in code
  const candidatePtrVars = new Set<string>();
  for (const sub of staticSubs) {
    sub.vars.forEach((v) => candidatePtrVars.add(v));
  }
  if (locals) {
    for (const vName of candidatePtrVars) {
      const idx = toIntIfNumeric(locals[vName]);
      if (idx !== null && idx >= 0 && idx < value.length) {
        if (!pointers[idx]) pointers[idx] = [];
        pointers[idx].push(vName);
      }
    }
  }

  for (const k in pointers) {
    pointers[k] = Array.from(new Set(pointers[k]));
  }

  let comparisonMatched: boolean | null = null;
  if (
    currentLineCode &&
    (currentLineCode.includes('==') || currentLineCode.includes('!=')) &&
    currentSubs.length >= 2
  ) {
    const a = value[currentSubs[0].index];
    const b = value[currentSubs[1].index];
    if (a !== undefined && b !== undefined) {
      comparisonMatched = a === b;
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -14 }}
      transition={{ duration: 0.25 }}
      className="flex flex-col items-center gap-4 my-4 w-full"
    >
      <div className="flex items-center gap-2.5">
        <span className={`${isResult ? 'text-emerald-400' : 'text-amber-300'} font-mono text-lg tracking-wider`}>
          {name}
        </span>
        <span
          className={`text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 rounded-full border ${
            isResult
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
          }`}
        >
          {isResult ? `Return · len ${value.length}` : `String · len ${value.length}`}
        </span>
      </div>

      {value.length === 0 ? (
        <div className="px-4 py-2 rounded-xl border border-dashed border-slate-700 bg-slate-900/60 font-mono text-sm text-slate-400">
          &quot;&quot; (empty string)
        </div>
      ) : (
        <div className="flex items-start gap-1.5 flex-wrap justify-center">
          {Array.from(value).map((ch, idx) => {
            const isAccessed = accessedIndices.has(idx);
            const isSliced = slices.some((s) => idx >= s.start && idx < s.end);
            const ptrs = pointers[idx] || [];

            let cellStyle = isResult
              ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-100'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-50';

            if (isAccessed && comparisonMatched !== null) {
              cellStyle = comparisonMatched
                ? 'border-emerald-400 bg-emerald-500/30 text-emerald-50 shadow-[0_0_16px_rgba(16,185,129,0.45)]'
                : 'border-rose-400 bg-rose-500/30 text-rose-50 shadow-[0_0_16px_rgba(244,63,94,0.45)]';
            } else if (isAccessed) {
              cellStyle =
                'border-blue-400 bg-blue-500/30 text-white shadow-[0_0_16px_rgba(59,130,246,0.45)]';
            } else if (isSliced) {
              cellStyle =
                'border-emerald-400/80 bg-emerald-500/25 text-emerald-100 shadow-[0_0_12px_rgba(16,185,129,0.25)]';
            }

            return (
              <div key={`str-${name}-${idx}`} className="flex flex-col items-center">
                <span className="text-[10px] font-mono text-slate-500 mb-1">{idx}</span>
                <div
                  className={`w-11 h-11 rounded-lg border-2 flex items-center justify-center font-mono text-lg font-semibold transition-colors ${cellStyle}`}
                >
                  {ch === ' ' ? '␣' : ch}
                </div>
                {ptrs.length > 0 && (
                  <div className="flex flex-col items-center mt-1 gap-0.5">
                    <span className="text-blue-400 text-[10px] leading-none">▲</span>
                    {ptrs.map((p) => (
                      <span
                        key={`sptr-${idx}-${p}`}
                        className="px-1.5 py-0.5 rounded bg-blue-900/40 border border-blue-500/30 text-blue-300 font-mono text-[11px] font-semibold whitespace-nowrap"
                      >
                        {p}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {slices.length > 0 && (
        <div className="flex flex-wrap gap-2 justify-center">
          {slices.map((s, idx) => (
            <span
              key={`sslice-${idx}`}
              className="px-3 py-1 rounded-lg border bg-emerald-500/15 border-emerald-500/40 text-emerald-200 font-mono text-xs"
            >
              {s.expr} → {JSON.stringify(value.slice(s.start, s.end))}
            </span>
          ))}
        </div>
      )}
    </motion.div>
  );
}
