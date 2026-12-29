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
    <section
      aria-label="See What Was Fixed"
      className="overflow-hidden rounded-[5px] border border-hairline bg-panel"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors duration-150 hover:bg-surface-hover/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink/40"
      >
        <div className="flex flex-wrap items-center gap-2">
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="currentColor"
            className={`h-3 w-3 text-ink-secondary transition-transform duration-150 ${
              expanded ? 'rotate-90' : 'translate-x-[1px]'
            }`}
          >
            <path d="M5.5 3.25a.75.75 0 0 1 1.28-.53l4.75 4.75a.75.75 0 0 1 0 1.06l-4.75 4.75a.75.75 0 0 1-1.28-.53v-9.5Z" />
          </svg>
          <span className="text-[12px] font-semibold text-ink">
            See What Was Fixed
          </span>
          <span className="font-mono text-[10px] text-ink-disabled">
            Diff View
          </span>

          <span className="rounded-[4px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
            {result.executor_family} → {result.final_report.verifier_family}
          </span>

          <span
            title="Automated code & format checks"
            className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
              detPassed
                ? 'border-accent/45 bg-accent/12 text-accent'
                : 'border-danger/45 bg-danger/12 text-danger'
            }`}
          >
            {detPassed ? 'TESTS PASS' : 'TESTS FAIL'}
          </span>

          {montyStatus !== 'not_applicable' && (
            <span
              title="Python sandbox check (pydantic-monty ty)"
              className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[10px] ${
                montyStatus === 'passed'
                  ? 'border-accent/35 bg-accent/10 text-accent'
                  : montyStatus === 'failed'
                    ? 'border-danger/45 bg-danger/12 text-danger'
                    : 'border-warn/45 bg-warn/12 text-warn'
              }`}
            >
              Monty ty: {montyStatus}
            </span>
          )}

          {result.rollback_triggered && (
            <span
              title="Quality dropped during edit, so we restored the better draft (Rollback Gate)"
              className="rounded-[4px] border border-warn/50 bg-warn/12 px-1.5 py-0.5 font-mono text-[10px] font-medium text-warn"
            >
              ROLLBACK
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 font-mono text-[10px] tabular-nums text-ink-secondary">
          <span>
            quality: {scorePct(result.initial_report.overall_score)} →{' '}
            <span className={result.final_report.passed ? 'text-accent' : 'text-danger'}>
              {scorePct(result.final_report.overall_score)}
            </span>
          </span>
          <span>edits: {result.repair_passes_used}</span>
          <span>
            fixed: {result.issues_fixed_count}/{result.issues_caught_count}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="space-y-3 border-t border-hairline p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-ink-secondary">{result.diff_summary}</p>
            <div className="inline-flex rounded-[4px] border border-hairline bg-canvas p-0.5 text-[10px] font-medium">
              <button
                type="button"
                onClick={() => setDiffMode('lines')}
                className={`rounded-[3px] px-2 py-0.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40 ${
                  diffMode === 'lines'
                    ? 'bg-surface-hover text-ink'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                Lines
              </button>
              <button
                type="button"
                onClick={() => setDiffMode('words')}
                className={`rounded-[3px] px-2 py-0.5 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40 ${
                  diffMode === 'words'
                    ? 'bg-surface-hover text-ink'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                Words
              </button>
            </div>
          </div>

          <div className="overflow-x-auto rounded-[5px] border border-hairline bg-canvas p-2.5 font-mono text-xs tabular-nums leading-relaxed">
            {!hasChanges ? (
              <p className="font-sans text-xs text-ink-secondary">
                First draft already passed every check — no edits needed.
              </p>
            ) : diffMode === 'lines' ? (
              <div>
                {lineParts.map((part, idx) => {
                  const lines = part.value.replace(/\n$/, '').split('\n')
                  const prefix = part.added ? '+ ' : part.removed ? '- ' : '  '
                  const rowClass = part.added
                    ? 'bg-accent/12 text-accent'
                    : part.removed
                      ? 'bg-danger/12 text-danger'
                      : 'text-ink-secondary'
                  return lines.map((line, lineIdx) => (
                    <div
                      key={`${idx}-${lineIdx}`}
                      className={`whitespace-pre-wrap break-words px-1.5 py-0.5 ${rowClass}`}
                    >
                      <span className="select-none opacity-75">{prefix}</span>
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
                        className="rounded-[3px] bg-accent/12 px-0.5 text-accent no-underline"
                      >
                        {part.value}
                      </ins>
                    )
                  }
                  if (part.removed) {
                    return (
                      <del
                        key={idx}
                        className="rounded-[3px] bg-danger/12 px-0.5 text-danger line-through"
                      >
                        {part.value}
                      </del>
                    )
                  }
                  return (
                    <span key={idx} className="text-ink-secondary">
                      {part.value}
                    </span>
                  )
                })}
              </div>
            )}
          </div>

          {result.final_report.monty_diagnostics && (
            <div className="rounded-[5px] border border-hairline bg-canvas p-2.5">
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-ink">
                  Python Sandbox Output
                </span>
                <span className="font-mono text-[10px] text-ink-disabled">
                  Monty ty · {result.final_report.monty_sandbox_status}
                </span>
              </div>
              <pre className="whitespace-pre-wrap break-words font-mono text-[11px] tabular-nums leading-relaxed text-ink-secondary">
                {result.final_report.monty_diagnostics}
              </pre>
            </div>
          )}

          {displayedIssues.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-ink-secondary">
                {result.final_report.issues.length > 0
                  ? 'Issues Still Open'
                  : 'Issues Caught & Fixed'}
              </div>
              {displayedIssues.map((issue) => (
                <div
                  key={issue.issue_id}
                  className="rounded-[5px] border border-hairline bg-canvas p-2.5 text-xs"
                >
                  <div className="mb-1 flex flex-wrap items-center gap-2 font-mono text-[10px]">
                    <span className="font-semibold tabular-nums text-ink">
                      {issue.issue_id}
                    </span>
                    <span
                      className={`rounded-[4px] border px-1.5 py-0.5 ${
                        issue.severity === 'blocking'
                          ? 'border-danger/45 bg-danger/12 text-danger'
                          : 'border-warn/45 bg-warn/12 text-warn'
                      }`}
                    >
                      {issue.severity}
                    </span>
                    <span className="rounded-[4px] border border-hairline bg-panel px-1.5 py-0.5 text-ink-secondary">
                      {issue.source}
                    </span>
                    <span className="text-ink-secondary">{issue.category}</span>
                  </div>
                  <p className="text-ink">{issue.explanation}</p>
                  <p className="mt-1 font-mono text-[11px] text-ink-secondary">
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
