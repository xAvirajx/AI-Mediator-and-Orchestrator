import { useState } from 'react'
import type { HandoffPacket } from '../types/contracts'

interface HandoffDrawerProps {
  handoff: HandoffPacket
  validating: boolean
  warningMessage: string | null
  onClose?: () => void
  onResume: (content: string, forceAccept: boolean) => Promise<void>
}

export function HandoffDrawer({
  handoff,
  validating,
  warningMessage,
  onClose,
  onResume,
}: HandoffDrawerProps) {
  const [pasteContent, setPasteContent] = useState('')
  const [copied, setCopied] = useState(false)
  const hasPasteContent = pasteContent.trim().length > 0

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(handoff.copy_ready_verified_prompt)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section
      aria-label="Your Turn: External Tool Step"
      className="flex min-h-0 flex-1 flex-col bg-elevated"
    >
      {/* Compact Sticky Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="rounded-[4px] border border-warn/55 bg-warn/12 px-1.5 py-0.5 text-[10px] font-semibold text-warn">
            Your Turn: External Tool Step
          </span>
          <span className="truncate font-mono text-[10px] tabular-nums text-ink-secondary">
            {handoff.tool_name} · {handoff.node_id} · guided_handoff
          </span>
          <span className="rounded-[4px] border border-accent/35 bg-accent/10 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-accent">
            ready score: {Math.round(handoff.prompt_verification_score * 100)}%
          </span>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-[4px] border border-hairline bg-canvas px-2 py-0.5 text-[10px] text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
          >
            Hide
          </button>
        )}
      </div>

      {/* Scrollable 2-Column Body with clear 3-step Copy -> Open -> Paste flow */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-2.5">
            <ol className="space-y-1.5 text-[11px] leading-snug text-ink-secondary">
              <li className="flex items-start gap-2">
                <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-warn/45 bg-warn/12 font-mono text-[9px] font-semibold text-warn">
                  1
                </span>
                <span>
                  <strong className="text-ink">Copy</strong> the ready-made instructions below.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-warn/45 bg-warn/12 font-mono text-[9px] font-semibold text-warn">
                  2
                </span>
                <span className="min-w-0">
                  <strong className="text-ink">Open</strong> {handoff.tool_name}
                  {handoff.external_url ? (
                    <>
                      :{' '}
                      <a
                        href={handoff.external_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 break-all font-mono text-[11px] text-accent hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
                      >
                        {handoff.external_url}
                        <span aria-hidden="true">↗</span>
                      </a>
                    </>
                  ) : (
                    ' and complete the step.'
                  )}
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-warn/45 bg-warn/12 font-mono text-[9px] font-semibold text-warn">
                  3
                </span>
                <span>
                  <strong className="text-ink">Paste</strong> the result on the right so we can check it and keep going.
                </span>
              </li>
            </ol>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-ink">
                  Copy-Ready Instructions
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="rounded-[4px] border border-hairline-strong bg-canvas px-2 py-0.5 text-[10px] font-medium text-ink transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
                >
                  {copied ? 'Copied!' : 'Copy Instructions'}
                </button>
              </div>
              <pre className="max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-[5px] border border-hairline bg-canvas p-2 font-mono text-[11px] leading-relaxed text-ink">
                {handoff.copy_ready_verified_prompt}
              </pre>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-1 flex-col">
              <label
                htmlFor="handoff-paste-textarea"
                className="mb-1 flex items-center justify-between text-[11px] font-medium text-ink"
              >
                <span>Paste Result From {handoff.tool_name}</span>
                <span className="font-mono text-[10px] font-normal text-ink-disabled">
                  {handoff.expected_return_format}
                </span>
              </label>
              <textarea
                id="handoff-paste-textarea"
                value={pasteContent}
                onChange={(e) => setPasteContent(e.target.value)}
                rows={5}
                placeholder="Paste the response, URL, checklist, or JSON you got back..."
                className="min-h-[116px] w-full flex-1 resize-y rounded-[5px] border border-hairline bg-canvas p-2.5 font-mono text-xs leading-relaxed text-ink placeholder:text-ink-disabled transition-colors duration-150 focus:border-ink/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/30"
              />
            </div>

            {warningMessage && (
              <div
                role="alert"
                className="rounded-[5px] border border-warn/55 bg-warn/10 p-2 text-xs text-ink"
              >
                <div className="text-[10px] font-semibold uppercase tracking-wider text-warn">
                  Heads Up — Check Needed
                </div>
                <p className="mt-0.5 leading-snug">{warningMessage}</p>
                {hasPasteContent && (
                  <button
                    type="button"
                    disabled={validating}
                    onClick={() => void onResume(pasteContent, true)}
                    className="mt-1.5 rounded-[4px] border border-warn/65 bg-warn/15 px-2.5 py-1 text-[11px] font-medium text-warn transition-colors duration-150 hover:bg-warn/25 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn/60 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Accept As-Is &amp; Continue
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Pinned Action Footer */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-hairline bg-panel px-4 py-2">
        <span className="font-mono text-[10px] tabular-nums text-ink-disabled">
          saved safely · ?run_id= · {handoff.interrupt_id}
        </span>
        <button
          type="button"
          disabled={validating}
          onClick={() => void onResume(pasteContent, false)}
          className="inline-flex items-center gap-1.5 rounded-[5px] bg-cta px-3.5 py-1.5 text-xs font-semibold text-canvas transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <span>{validating ? 'Checking...' : 'Check & Continue'}</span>
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            fill="currentColor"
            className="h-3 w-3 translate-x-[1px]"
          >
            <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8 5.25a.75.75 0 0 1 0 1.28l-8 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
          </svg>
        </button>
      </div>
    </section>
  )
}
