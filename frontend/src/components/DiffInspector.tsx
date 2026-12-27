import { useMemo, useState } from 'react'
import { diffLines, diffWords } from 'diff'
import type { MediatorResult } from '../types/contracts'

interface DiffInspectorProps {
  result: MediatorResult
}

type DiffMode = 'lines' | 'words'

export function DiffInspector({ result }: DiffInspectorProps) {
  const hasChanges = result.raw_draft !== result.verified_output
  const hasFindings =
    hasChanges ||
    result.rollback_triggered ||
    result.issues_caught_count > 0 ||
    result.final_report.issues.length > 0 ||
    Boolean(result.final_report.monty_diagnostics)

  const [expanded, setExpanded] = useState(hasFindings)
  const [diffMode, setDiffMode] = useState<DiffMode>('lines')

  const lineParts = useMemo(
    () => diffLines(result.raw_draft, result.verified_output),
    [result.raw_draft, result.verified_output],
  )
  const wordParts = useMemo(
    () => diffWords(result.raw_draft, result.verified_output),
    [result.raw_draft, result.verified_output],
  )

  const detPassed = result.final_report.deterministic_passed
  const montyStatus = result.final_report.monty_sandbox_status
  const scorePct = (score: number) => `${Math.round(score * 100)}%`

  const displayedIssues =
    result.final_report.issues.length > 0
      ? result.final_report.issues
      : result.initial_report.issues

  return (
    <section className="rounded-lg border border-[#262F3D] bg-[#12161C]">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-[#1B212B]/60"
      >
        <div className="flex flex-wrap items-center gap-2">
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="currentColor"
            className={`h-3 w-3 text-[#9AA4B2] transition-transform duration-150 ${
              expanded ? 'rotate-90' : 'translate-x-[1px]'
            }`}
          >
            <path d="M5.5 3.25a.75.75 0 0 1 1.28-.53l4.75 4.75a.75.75 0 0 1 0 1.06l-4.75 4.75a.75.75 0 0 1-1.28-.53v-9.5Z" />
          </svg>
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#F3F5F8]">
            Diff Inspector
          </span>

          {/* Executor family vs. Verifier family badge */}
          <span className="rounded border border-[#262F3D] bg-[#0B0D10] px-1.5 py-0.5 font-mono text-[10px] text-[#9AA4B2]">
            {result.executor_family} → {result.final_report.verifier_family}
          </span>

          {/* Deterministic pass/fail pill */}
          <span
            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
              detPassed
                ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]'
                : 'border-[#EF4444]/50 bg-[#EF4444]/15 text-[#EF4444]'
            }`}
          >
            {detPassed ? 'DET PASS' : 'DET FAIL'}
          </span>

          {/* Monty sandbox status pill */}
          {montyStatus !== 'not_applicable' && (
            <span
              className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                montyStatus === 'passed'
                  ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]'
                  : montyStatus === 'failed'
                    ? 'border-[#EF4444]/50 bg-[#EF4444]/15 text-[#EF4444]'
                    : 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#F59E0B]'
              }`}
            >
              monty: {montyStatus}
            </span>
          )}

          {/* Rollback warning pill */}
          {result.rollback_triggered && (
            <span className="rounded border border-[#F59E0B]/60 bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#F59E0B]">
              ROLLBACK
            </span>
          )}

          {/* Replay pill */}
          {result.served_from_replay && (
            <span className="rounded border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#F59E0B]">
              REPLAY MODE
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 font-mono text-[10px] text-[#9AA4B2]">
          <span>
            score: {scorePct(result.initial_report.overall_score)} →{' '}
            <span className={result.final_report.passed ? 'text-[#10B981]' : 'text-[#EF4444]'}>
              {scorePct(result.final_report.overall_score)}
            </span>
          </span>
          <span>
            passes: {result.repair_passes_used}
          </span>
          <span>
            issues: {result.issues_fixed_count}/{result.issues_caught_count} fixed
          </span>
        </div>
      </button>

      {expanded && (
        <div className="space-y-4 border-t border-[#262F3D] p-4">
          {/* Summary + Diff Mode Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-[#9AA4B2]">{result.diff_summary}</p>
            <div className="inline-flex rounded border border-[#262F3D] bg-[#0B0D10] p-0.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={() => setDiffMode('lines')}
                className={`rounded px-2 py-1 transition-colors duration-150 ${
                  diffMode === 'lines'
                    ? 'bg-[#10B981]/20 text-[#10B981]'
                    : 'text-[#667085] hover:text-[#F3F5F8]'
                }`}
              >
                diffLines
              </button>
              <button
                type="button"
                onClick={() => setDiffMode('words')}
                className={`rounded px-2 py-1 transition-colors duration-150 ${
                  diffMode === 'words'
                    ? 'bg-[#10B981]/20 text-[#10B981]'
                    : 'text-[#667085] hover:text-[#F3F5F8]'
                }`}
              >
                diffWords
              </button>
            </div>
          </div>

          {/* Monospace Diff Output */}
          <div className="overflow-x-auto rounded border border-[#262F3D] bg-[#0B0D10] p-3 font-mono text-xs leading-relaxed">
            {!hasChanges ? (
              <p className="text-[#667085]">
                No diff between initial draft and verified output.
              </p>
            ) : diffMode === 'lines' ? (
              <div>
                {lineParts.map((part, idx) => {
                  const lines = part.value.replace(/\n$/, '').split('\n')
                  const prefix = part.added ? '+ ' : part.removed ? '- ' : '  '
                  const rowClass = part.added
                    ? 'bg-[#10B981]/12 text-[#10B981]'
                    : part.removed
                      ? 'bg-[#EF4444]/12 text-[#EF4444]'
                      : 'text-[#9AA4B2]'
                  return lines.map((line, lineIdx) => (
                    <div
                      key={`${idx}-${lineIdx}`}
                      className={`whitespace-pre-wrap break-words px-1.5 py-0.5 ${rowClass}`}
                    >
                      <span className="select-none opacity-70">{prefix}</span>
                      {line}
                    </div>
                  ))
                })}
              </div>
            ) : (
              <div className="whitespace-pre-wrap break-words">
                {wordParts.map((part, idx) => {
                  if (part.added) {
                    return (
                      <ins
                        key={idx}
                        className="rounded bg-[#10B981]/20 px-0.5 text-[#10B981] no-underline"
                      >
                        {part.value}
                      </ins>
                    )
                  }
                  if (part.removed) {
                    return (
                      <del
                        key={idx}
                        className="rounded bg-[#EF4444]/20 px-0.5 text-[#EF4444] line-through"
                      >
                        {part.value}
                      </del>
                    )
                  }
                  return (
                    <span key={idx} className="text-[#9AA4B2]">
                      {part.value}
                    </span>
                  )
                })}
              </div>
            )}
          </div>

          {/* Monty Diagnostics Trace */}
          {result.final_report.monty_diagnostics && (
            <div className="rounded border border-[#262F3D] bg-[#0B0D10] p-3">
              <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-[#9AA4B2]">
                Monty Trace ({result.final_report.monty_sandbox_status})
              </div>
              <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-[#F3F5F8]">
                {result.final_report.monty_diagnostics}
              </pre>
            </div>
          )}

          {/* Caught Issues List */}
          {displayedIssues.length > 0 && (
            <div className="space-y-2">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#9AA4B2]">
                {result.final_report.issues.length > 0
                  ? 'Remaining Issues'
                  : 'Initial Issues Resolved'}
              </div>
              {displayedIssues.map((issue) => (
                <div
                  key={issue.issue_id}
                  className="rounded border border-[#262F3D] bg-[#0B0D10] p-3 text-xs"
                >
                  <div className="mb-1.5 flex flex-wrap items-center gap-2 font-mono text-[10px]">
                    <span className="font-semibold text-[#F3F5F8]">{issue.issue_id}</span>
                    <span
                      className={`rounded border px-1.5 py-0.5 ${
                        issue.severity === 'blocking'
                          ? 'border-[#EF4444]/50 bg-[#EF4444]/15 text-[#EF4444]'
                          : 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#F59E0B]'
                      }`}
                    >
                      {issue.severity}
                    </span>
                    <span className="rounded border border-[#262F3D] bg-[#1B212B] px-1.5 py-0.5 text-[#9AA4B2]">
                      {issue.source}
                    </span>
                    <span className="text-[#667085]">{issue.category}</span>
                  </div>
                  <p className="text-[#F3F5F8]">{issue.explanation}</p>
                  <p className="mt-1 font-mono text-[11px] text-[#9AA4B2]">
                    fix: {issue.fix_instruction}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
