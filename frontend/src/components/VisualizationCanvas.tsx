import { motion, AnimatePresence } from 'framer-motion';
import ArrayVisualizer from './visualizers/ArrayVisualizer';
import RecursionVisualizer from './visualizers/RecursionVisualizer';
import FunctionVisualizer from './visualizers/FunctionVisualizer';
import LoopVisualizer from './visualizers/LoopVisualizer';
import ConditionVisualizer from './visualizers/ConditionVisualizer';
import LinkedListVisualizer from './visualizers/LinkedListVisualizer';
import StackVisualizer from './visualizers/StackVisualizer';
import QueueVisualizer from './visualizers/QueueVisualizer';
import DequeVisualizer from './visualizers/DequeVisualizer';
import TreeVisualizer from './visualizers/TreeVisualizer';
import HeapVisualizer from './visualizers/HeapVisualizer';
import Viewport from './Viewport';
import DPVisualizer from './visualizers/DPVisualizer';
import TrieVisualizer from './visualizers/TrieVisualizer';
import StringVisualizer from './visualizers/StringVisualizer';
import { analyze2DGridFrame, analyzeStringListFrame, isInternalRef, isSpecialNumericSymbol, isStringList } from '@/utils/stringAnalysis';

export default function VisualizationCanvas({ step, steps = [], currentStepIdx = 0, code, isFullscreen, onToggleFullscreen, recurrenceRelations = [] }: any) {
  if (!step) {
    return <div className="flex-1 flex items-center justify-center text-slate-500 font-light text-lg">Run code to see the algorithm</div>;
  }

  let visualizations = (step.visualizations && step.visualizations.length > 0) ? [...step.visualizations] : [];

  if (visualizations.length === 0 && step.locals) {
    const listEntries = Object.entries(step.locals).filter(([_, v]) => Array.isArray(v));
    const scalarEntries = Object.entries(step.locals).filter(([_, v]) => !Array.isArray(v) && typeof v !== 'object');
    const derivedVis: any[] = [];
    
    for (const [name, val] of listEntries) {
      derivedVis.push({
        type: 'Array',
        details: { name, value: val, obj_id: `derived_${name}` }
      });
    }
    if (scalarEntries.length > 0) {
      const details: any = {};
      for (const [k, v] of scalarEntries) details[k] = v;
      derivedVis.push({
        type: 'Variable',
        details
      });
    }
    visualizations = derivedVis;
  }

  const effectiveStep = { ...step, visualizations };

  const hasRecursion = effectiveStep.visualizations.some((v: any) => v.type === 'RecursionTree');

  const extractLocals = (s: any) => {
    let locals = {};
    if (s && s.locals) {
      Object.assign(locals, s.locals);
    }
    if (s && s.visualizations) {
      s.visualizations.forEach((v: any) => {
        if (v.type === 'Variable' || v.type === 'Loop') {
          Object.assign(locals, v.details.locals || v.details);
        }
      });
    }
    return locals;
  };
  const activeLocals = extractLocals(effectiveStep);

  // Detect active loop line to determine which array is currently being iterated
  let activeLoopLine = "";
  let currentLineCode = "";
  if (code && effectiveStep && effectiveStep.line_number > 0) {
    const lines = code.split('\n');
    // Driver lines appended by backend sit past the editor's line count (top-level module scope)
    if (effectiveStep.line_number <= lines.length) {
      currentLineCode = lines[effectiveStep.line_number - 1] || "";
      const currentIndentation = currentLineCode.search(/\S/);
      const effectiveIndent = currentIndentation === -1 ? 999 : currentIndentation;

      for (let i = effectiveStep.line_number - 1; i >= 0; i--) {
        const lineStr = lines[i];
        if (!lineStr) continue;
        const trimmed = lineStr.trim();
        const indent = lineStr.search(/\S/);
        if (indent === -1) continue;

        // Stop if we crossed out to an enclosing def/class boundary
        if ((trimmed.startsWith('def ') || trimmed.startsWith('class ')) && indent < effectiveIndent) {
          break;
        }

        if ((trimmed.startsWith('for ') || trimmed.startsWith('while ')) &&
            (i === effectiveStep.line_number - 1 || indent < effectiveIndent)) {
          activeLoopLine = trimmed;
          break;
        }
      }
    }
  }

  const anyArrayIterated = effectiveStep.visualizations.some((v: any) => 
    v.type === 'Array' && activeLoopLine.includes(v.details.name)
  );

  const hasTrie = effectiveStep.visualizations.some((v: any) => v.type === 'TRIE_METADATA');
  const hasTree = !hasTrie && (effectiveStep.isTreeAlgorithm || (effectiveStep.heap && Object.keys(effectiveStep.heap).some(k => effectiveStep.heap[k].fields && ('left' in effectiveStep.heap[k].fields || 'right' in effectiveStep.heap[k].fields))));
  const hasLinkedList = !hasTrie && (effectiveStep.isLinkedListAlgorithm || (!hasTree && effectiveStep.heap && Object.keys(effectiveStep.heap).some(k => effectiveStep.heap[k].fields && 'next' in effectiveStep.heap[k].fields)));

  // Collect string-list & 2D-matrix row aliases (e.g., `j` in `enumerate(strs)` or `row` in `enumerate(rows)`) so they aren't duplicated
  const stringListRowAliases = new Set<string>();
  const matrixRowAliases = new Set<string>();
  const renderedStringNames = new Set<string>();
  if (!hasTrie && !hasTree && !hasLinkedList) {
    for (const vis of effectiveStep.visualizations) {
      if (vis.type === 'Array' && vis.details && Array.isArray(vis.details.value)) {
        const sem = step.semanticMemory?.[vis.details.name];
        const role = sem?.primaryContainerRole;
        if (role !== 'STACK' && role !== 'QUEUE' && role !== 'DEQUE' && role !== 'HEAP') {
          if (isStringList(vis.details.value)) {
            const analysis = analyzeStringListFrame(vis.details.name, vis.details.value, activeLocals, code || '', currentLineCode);
            Object.keys(analysis.rowAliasToIndex).forEach((alias) => stringListRowAliases.add(alias));
          } else if (vis.details.value.some((r: any) => Array.isArray(r))) {
            const analysis = analyze2DGridFrame(vis.details.name, vis.details.value, activeLocals, code || '', currentLineCode);
            Object.keys(analysis.rowAliasToIndex).forEach((alias) => matrixRowAliases.add(alias));
          }
        }
      }
    }
    if (step.locals) {
      for (const [k, v] of Object.entries(step.locals)) {
        if (typeof v === 'string' && !isInternalRef(v) && !isSpecialNumericSymbol(v) && !stringListRowAliases.has(k)) {
          renderedStringNames.add(k);
        }
      }
    }
  }

  return (
    <div className="visualization-canvas-root relative w-full h-full flex flex-col">
      <Viewport isFullscreen={isFullscreen} onToggleFullscreen={onToggleFullscreen}>
        <div className="visualization-content-root flex flex-col items-center justify-center gap-8 min-w-max p-8">
          {hasTrie && <TrieVisualizer step={effectiveStep} />}
          {hasLinkedList && <LinkedListVisualizer heap={effectiveStep.heap} locals={activeLocals} />}
          {hasTree && <TreeVisualizer heap={effectiveStep.heap} locals={activeLocals} step={effectiveStep} />}
          {effectiveStep.visualizations.length === 0 && !hasTree && !hasLinkedList && (
            <div className="text-slate-400 font-light text-base bg-slate-900/40 px-6 py-4 rounded-xl border border-slate-800 backdrop-blur-sm">
              Scope initializing (Step {currentStepIdx + 1})...
            </div>
          )}
          <AnimatePresence mode="popLayout">
            {effectiveStep.visualizations.map((vis: any, index: number) => {
            switch (vis.type) {
              case 'DP_TABLE':
              case 'MEMOIZATION':
                if (hasTree || hasLinkedList) return null;
                return (
                  <DPVisualizer
                    key={`dp-${vis.details.name || index}`}
                    data={vis.details}
                    steps={steps}
                    currentStepIdx={currentStepIdx}
                    locals={activeLocals}
                    currentLineCode={currentLineCode}
                    recurrenceRelations={recurrenceRelations}
                  />
                );
              case 'Stack':
                if (hasTree || hasLinkedList) return null;
                return (
                  <StackVisualizer 
                    key={`stack-${vis.details.name || index}`} 
                    data={vis.details} 
                    locals={activeLocals} 
                    currentLineCode={currentLineCode}
                  />
                );
              case 'Queue':
                if (hasTree || hasLinkedList) return null;
                return (
                  <QueueVisualizer 
                    key={`queue-${vis.details.name || index}`} 
                    data={vis.details} 
                    locals={activeLocals} 
                    currentLineCode={currentLineCode}
                  />
                );
              case 'Array':
                if (hasTree || hasLinkedList) return null;

                const isCurrentlyIterated = activeLoopLine.includes(vis.details.name);
                const isDimmed =
                  vis.details.name !== 'result' &&
                  anyArrayIterated &&
                  !isCurrentlyIterated &&
                  !currentLineCode.includes(vis.details.name);
                
                const semanticIdentity = step.semanticMemory?.[vis.details.name];
                const isStack = semanticIdentity?.primaryContainerRole === 'STACK';
                const isQueue = semanticIdentity?.primaryContainerRole === 'QUEUE';
                const isDeque = semanticIdentity?.primaryContainerRole === 'DEQUE';
                const isHeap = semanticIdentity?.primaryContainerRole === 'HEAP';

                const keyBase = vis.details.obj_id || vis.details.name;

                if (isHeap) {
                  return (
                    <HeapVisualizer 
                      key={`heap-${keyBase}`} 
                      data={vis.details} 
                      locals={activeLocals} 
                      currentLineCode={currentLineCode}
                    />
                  );
                }

                if (isStack) {
                  return (
                    <StackVisualizer 
                      key={`stack-${keyBase}`} 
                      data={vis.details} 
                      locals={activeLocals} 
                      currentLineCode={currentLineCode}
                    />
                  );
                }

                if (isQueue) {
                  return (
                    <QueueVisualizer 
                      key={`queue-${keyBase}`} 
                      data={vis.details} 
                      locals={activeLocals} 
                      currentLineCode={currentLineCode}
                    />
                  );
                }

                if (isDeque) {
                  return (
                    <DequeVisualizer 
                      key={`deque-${keyBase}`} 
                      data={vis.details} 
                      locals={activeLocals} 
                      currentLineCode={currentLineCode}
                      operations={semanticIdentity.operations}
                    />
                  );
                }

                if (isStringList(vis.details.value)) {
                  return (
                    <StringVisualizer
                      key={`strlist-${keyBase}`}
                      data={{ ...vis.details, kind: 'string-list' }}
                      locals={activeLocals}
                      code={code || ''}
                      currentLineCode={currentLineCode}
                    />
                  );
                }

                if (matrixRowAliases.has(vis.details.name)) {
                  return null;
                }

                return (
                  <ArrayVisualizer 
                    key={`arr-${keyBase}`} 
                    data={vis.details} 
                    locals={activeLocals} 
                    isCurrentlyIterated={isCurrentlyIterated}
                    isDimmed={isDimmed}
                    code={code || ''}
                    currentLineCode={currentLineCode}
                    visualType={vis.type}
                  />
                );
              case 'RecursionTree':
              case 'Function':
                if (hasTree || hasLinkedList) return null;
                return vis.type === 'RecursionTree' ? 
                       <RecursionVisualizer key={`rec-tree`} data={vis.details} /> :
                       <FunctionVisualizer key={`func`} data={vis.details} />;
              case 'Loop':
                if (hasTree || hasLinkedList) return null;
                return <LoopVisualizer key={`loop-${index}`} data={vis.details} />;
              case 'Condition':
                if (hasTree || hasLinkedList) return null;
                return <ConditionVisualizer key={`cond-${index}`} data={vis.details} />;
              case 'Variable':
                if (hasTree || hasLinkedList) return null;
                const hasRecursion = step.visualizations.some((v: any) => v.type === 'RecursionTree');
                if (hasRecursion) return null;

                const validEntries = Object.entries(vis.details).filter(
                  ([k, v]: any) =>
                    !renderedStringNames.has(k) &&
                    !stringListRowAliases.has(k) &&
                    ((typeof v === 'string' && !isInternalRef(v)) || typeof v === 'number' || typeof v === 'boolean')
                );

                if (validEntries.length === 0) return null;

                return (
                  <motion.div 
                    key={`var-${index}`} 
                    initial={{ opacity: 0, y: 20 }} 
                    animate={{ opacity: 1, y: 0 }} 
                    exit={{ opacity: 0, scale: 0.8 }} 
                    className="glass p-6 rounded-xl border-blue-500/20 shadow-[0_0_20px_rgba(59,130,246,0.1)] flex flex-col gap-2"
                  >
                    <div className="text-xs text-blue-400 uppercase tracking-widest font-semibold border-b border-blue-500/20 pb-2 mb-2">Memory State</div>
                    {validEntries.map(([k, v]: any) => {
                      const isSerializedObj = typeof step.locals?.[k] === 'object' && step.locals[k] !== null;
                      return (
                        <div key={k} className="flex justify-between gap-8 font-mono text-lg">
                          <span className="text-slate-300">{k}</span>
                          <span className="text-emerald-400">
                            {typeof v === 'string' && !isSerializedObj && !isSpecialNumericSymbol(v) ? JSON.stringify(v) : String(v)}
                          </span>
                        </div>
                      );
                    })}
                  </motion.div>
                );
              case 'Error':
                return (
                   <motion.div key={`err-${index}`} className="text-red-400 p-4 border border-red-500/50 bg-red-500/10 rounded-lg max-w-md text-center">
                      {vis.details.msg}
                   </motion.div>
                );
              default:
                return null;
            }
          })}
          {Array.from(renderedStringNames).map((strKey) => (
            <StringVisualizer
              key={`str-${strKey}`}
              data={{ name: strKey, value: step.locals[strKey], kind: 'string' }}
              locals={activeLocals}
              code={code || ''}
              currentLineCode={currentLineCode}
              isResult={strKey === 'result'}
            />
          ))}
        </AnimatePresence>
        </div>
      </Viewport>
    </div>
  );
}
