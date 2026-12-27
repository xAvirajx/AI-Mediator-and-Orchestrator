import { useState } from 'react'
import type { HandoffPacket } from '../types/contracts'

interface HandoffDrawerProps {
  handoff: HandoffPacket
  validating: boolean
  warningMessage: string | null
  onClose?: () => void
  onResume: (content: string, forceAccept: boolean) => Promise<void>
}

const DASHBOARD_TOOL_PATTERN =
  /\b(aws|amplify|supabase|cloudflare|vercel|github|neon|render|firecrawl|remotion|console|dashboard)\b/i

function isDashboardTool(handoff: HandoffPacket): boolean {
  return (
    DASHBOARD_TOOL_PATTERN.test(handoff.tool_name) ||
    DASHBOARD_TOOL_PATTERN.test(handoff.external_url ?? '')
  )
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
  const dashboardMode = isDashboardTool(handoff)
  const displaySteps = dashboardMode
    ? handoff.step_instructions.map((step) =>
        /run it in the external tool|copy the verified prompt/i.test(step)
          ? `Use the copyable spec below as reference while completing the steps in ${handoff.tool_name}.`
          : step,
      )
    : handoff.step_instructions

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
      aria-label="Guided handoff drawer"
      className="rounded-lg border border-[#F59E0B]/60 bg-[#12161C] p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#262F3D] pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded border border-[#F59E0B]/60 bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#F59E0B]">
              AWAITING HANDOFF
            </span>
            <span className="font-mono text-[11px] text-[#9AA4B2]">
              {handoff.node_id} · {handoff.tool_name}
            </span>
            <span className="rounded border border-[#10B981]/40 bg-[#10B981]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#10B981]">
              prompt score: {Math.round(handoff.prompt_verification_score * 100)}%
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#9AA4B2]">
            {handoff.tool_selection_rationale}
          </p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[#262F3D] bg-[#0B0D10] px-2 py-1 font-mono text-[10px] text-[#9AA4B2] transition-colors duration-150 hover:bg-[#1B212B] hover:text-[#F3F5F8]"
          >
            Hide
          </button>
        )}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          {handoff.external_url && (
            <div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#667085]">
                Verified External Tool URL
              </div>
              <a
                href={handoff.external_url}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-flex items-center gap-1.5 break-all font-mono text-xs text-[#10B981] hover:underline"
              >
                {handoff.external_url}
                <span aria-hidden="true">↗</span>
              </a>
            </div>
          )}

          <div>
            <div className="font-mono text-[10px] uppercase tracking-wider text-[#667085]">
              Step Instructions
            </div>
            {dashboardMode && (
              <p className="mt-1.5 rounded border border-[#262F3D] bg-[#0B0D10] px-2.5 py-2 text-xs leading-relaxed text-[#FCD34D]">
                Complete these steps in {handoff.tool_name} and paste back the resulting
                config, URL, or summary.
              </p>
            )}
            <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-xs leading-relaxed text-[#F3F5F8]">
              {displaySteps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#667085]">
                {dashboardMode ? 'Copy-Ready Spec / Checklist' : 'Copy-Ready Verified Prompt'}
              </span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="rounded border border-[#10B981]/50 bg-[#10B981]/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-[#10B981] transition-colors duration-150 hover:bg-[#10B981]/25"
              >
                {copied ? 'Copied Prompt' : 'Copy Verified Prompt'}
              </button>
            </div>
            <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words rounded border border-[#262F3D] bg-[#0B0D10] p-2.5 font-mono text-[11px] leading-relaxed text-[#F3F5F8]">
              {handoff.copy_ready_verified_prompt}
            </pre>
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex flex-1 flex-col">
            <label
              htmlFor="handoff-paste-textarea"
              className="mb-1.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#667085]"
            >
              <span>Paste External Tool Output</span>
              <span className="text-[#9AA4B2]">
                expected: {handoff.expected_return_format}
              </span>
            </label>
            <textarea
              id="handoff-paste-textarea"
              value={pasteContent}
              onChange={(e) => setPasteContent(e.target.value)}
              rows={8}
              placeholder="Paste the response, checklist, or JSON returned by the external tool..."
              className="w-full flex-1 resize-y rounded border border-[#262F3D] bg-[#0B0D10] p-3 font-mono text-xs leading-relaxed text-[#F3F5F8] placeholder-[#667085] transition-colors duration-150 focus:border-[#10B981] focus:outline-none"
            />
          </div>

          {warningMessage && (
            <div
              role="alert"
              className="rounded border border-[#F59E0B]/60 bg-[#F59E0B]/10 p-3 text-xs text-[#FCD34D]"
            >
              <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#F59E0B]">
                Inbound Gate Warning
              </div>
              <p className="mt-1 leading-relaxed">{warningMessage}</p>
              {hasPasteContent && (
                <button
                  type="button"
                  disabled={validating}
                  onClick={() => void onResume(pasteContent, true)}
                  className="mt-2.5 rounded border border-[#F59E0B]/70 bg-[#F59E0B]/20 px-3 py-1.5 font-mono text-[11px] font-semibold text-[#F59E0B] transition-colors duration-150 hover:bg-[#F59E0B]/30 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Accept As-Is &amp; Continue
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] text-[#667085]">
              interrupt: {handoff.interrupt_id}
            </span>
            <button
              type="button"
              disabled={validating}
              onClick={() => void onResume(pasteContent, false)}
              className="inline-flex items-center gap-1.5 rounded bg-[#10B981] px-3.5 py-2 text-xs font-semibold text-[#0B0D10] transition-colors duration-150 hover:bg-[#0EA572] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span>{validating ? 'Validating...' : 'Verify & Resume'}</span>
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="currentColor"
                className="h-3.5 w-3.5 translate-x-[1px]"
              >
                <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8 5.25a.75.75 0 0 1 0 1.28l-8 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
