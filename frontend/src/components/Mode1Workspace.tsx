import { useRef, useState } from 'react'
import { streamMode1Mediate } from '../api/sseClient'
import type { IntentSpec, MediatorResult } from '../types/contracts'
import { DiffInspector } from './DiffInspector'

interface Mode1WorkspaceProps {
  selectedModel: string
  replayMode: boolean
  onEscalateToMode2?: (promptText: string) => void
}

type StageKey =
  | 'idle'
  | 'narrowing'
  | 'executing'
  | 'verifying_deterministic'
  | 'verifying_semantic'
  | 'fixing'
  | 'complete'
  | 'error'

const STAGES: { key: Exclude<StageKey, 'idle' | 'error'>; label: string }[] = [
  { key: 'narrowing', label: 'narrowing' },
  { key: 'executing', label: 'executing' },
  { key: 'verifying_deterministic', label: 'det/monty' },
  { key: 'verifying_semantic', label: 'verifier' },
  { key: 'fixing', label: 'fixing' },
  { key: 'complete', label: 'complete' },
]

export function Mode1Workspace({
  selectedModel,
  replayMode,
  onEscalateToMode2,
}: Mode1WorkspaceProps) {
  const [prompt, setPrompt] = useState(
    'Summarize the CAP theorem in three concise bullet points for backend engineers.',
  )
  const [stage, setStage] = useState<StageKey>('idle')
  const [stageMessage, setStageMessage] = useState('')
  const [intentSpec, setIntentSpec] = useState<IntentSpec | null>(null)
  const [output, setOutput] = useState('')
  const [result, setResult] = useState<MediatorResult | null>(null)
  const [servedFromReplay, setServedFromReplay] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  const isRunning =
    stage === 'narrowing' ||
    stage === 'executing' ||
    stage === 'verifying_deterministic' ||
    stage === 'verifying_semantic' ||
    stage === 'fixing'

  const handleRun = async () => {
    const trimmed = prompt.trim()
    if (!trimmed || isRunning) return

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setStage('narrowing')
    setStageMessage('Starting mediation stream...')
    setIntentSpec(null)
    setOutput('')
    setResult(null)
    setServedFromReplay(replayMode)
    setErrorMsg(null)
    setCopied(false)

    try {
      await streamMode1Mediate(
        {
          prompt: trimmed,
          executor_model: selectedModel,
          max_repairs: 2,
          replay_mode: replayMode,
          replay_fixture_id: replayMode ? 'mode1_bare_stub' : undefined,
        },
        {
          onRunStarted: (data) => {
            setServedFromReplay(data.served_from_replay)
          },
          onStageUpdate: (data) => {
            if (
              data.stage === 'narrowing' ||
              data.stage === 'executing' ||
              data.stage === 'verifying_deterministic' ||
              data.stage === 'verifying_semantic' ||
              data.stage === 'fixing' ||
              data.stage === 'complete'
            ) {
              setStage(data.stage)
            }
            setStageMessage(data.message)
          },
          onIntentSpec: (spec) => {
            setIntentSpec(spec)
          },
          onTokenDelta: (data) => {
            setOutput((prev) => prev + data.delta)
          },
          onRunFinished: (finalResult) => {
            setResult(finalResult)
            setOutput(finalResult.verified_output)
            setServedFromReplay(finalResult.served_from_replay)
            setStage('complete')
          },
          onRunError: (err) => {
            setErrorMsg(`${err.error_type}: ${err.message}`)
            setStage('error')
          },
        },
        controller.signal,
      )
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return
      setErrorMsg(err instanceof Error ? err.message : String(err))
      setStage('error')
    }
  }

  const handleCopy = async () => {
    if (!output) return
    await navigator.clipboard.writeText(output)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  const stageIndex = STAGES.findIndex((item) => item.key === stage)

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5 px-4 py-6 sm:px-6">
      {/* Prompt Composer */}
      <section className="rounded-lg border border-[#262F3D] bg-[#12161C] p-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="font-mono text-[11px] uppercase tracking-wider text-[#9AA4B2]">
            Prompt Composer
          </span>
          <span className="font-mono text-[11px] text-[#667085]">
            Cmd/Ctrl + Enter to run
          </span>
        </div>

        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault()
              void handleRun()
            }
          }}
          rows={4}
          placeholder="Enter a technical prompt to narrow and execute..."
          className="w-full resize-y rounded border border-[#262F3D] bg-[#0B0D10] p-3 text-sm leading-relaxed text-[#F3F5F8] placeholder-[#667085] transition-colors duration-150 focus:border-[#10B981] focus:outline-none"
        />

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-mono text-[11px] text-[#667085]">
            <span>executor:</span>
            <span className="rounded border border-[#262F3D] bg-[#1B212B] px-1.5 py-0.5 text-[#9AA4B2]">
              {selectedModel}
            </span>
            {servedFromReplay && (
              <span className="rounded border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-1.5 py-0.5 font-medium text-[#F59E0B]">
                REPLAY MODE
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={isRunning || !prompt.trim()}
            className="inline-flex items-center gap-2 rounded-md bg-[#10B981] px-4 py-2 text-xs font-semibold text-[#0B0D10] transition-colors duration-150 hover:bg-[#0EA572] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>{isRunning ? 'Streaming...' : 'Run Mediator'}</span>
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
      </section>

      {/* Live Stage Ticker */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#262F3D] bg-[#12161C] px-4 py-2.5">
        <div className="flex items-center gap-2 sm:gap-3">
          {STAGES.map((item, idx) => {
            const active = stage === item.key
            const done = stageIndex > idx || stage === 'complete'
            return (
              <div key={item.key} className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] transition-colors duration-150 ${
                    active && stage !== 'complete'
                      ? 'animate-pulse border-[#10B981]/60 bg-[#10B981]/15 text-[#10B981]'
                      : done
                        ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]'
                        : 'border-[#262F3D] bg-[#0B0D10] text-[#667085]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      active || done ? 'bg-[#10B981]' : 'bg-[#667085]'
                    }`}
                  />
                  {item.label}
                </span>
                {idx < STAGES.length - 1 && (
                  <span className="font-mono text-[10px] text-[#667085]">→</span>
                )}
              </div>
            )
          })}
        </div>

        <div className="flex items-center gap-3 font-mono text-[11px] text-[#9AA4B2]">
          {stageMessage && <span>{stageMessage}</span>}
          {result && (
            <span className="rounded border border-[#262F3D] bg-[#0B0D10] px-1.5 py-0.5 text-[#10B981]">
              {result.total_latency_ms} ms
            </span>
          )}
        </div>
      </section>

      {/* Error Banner */}
      {errorMsg && (
        <section
          role="alert"
          className="rounded-lg border border-[#EF4444]/50 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#FCA5A5]"
        >
          <span className="mr-2 font-mono font-semibold text-[#EF4444]">ERROR</span>
          {errorMsg}
        </section>
      )}

      {/* IntentSpec Assumptions */}
      {intentSpec && (
        <section className="rounded-lg border border-[#262F3D] bg-[#12161C] p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wider text-[#9AA4B2]">
              IntentSpec
            </span>
            <div className="flex items-center gap-2 font-mono text-[10px]">
              <span className="rounded border border-[#262F3D] bg-[#1B212B] px-1.5 py-0.5 text-[#F3F5F8]">
                {intentSpec.strictness_mode}
              </span>
              <span className="rounded border border-[#262F3D] bg-[#1B212B] px-1.5 py-0.5 text-[#9AA4B2]">
                {intentSpec.output_format}
              </span>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-[#F3F5F8]">
            {intentSpec.task_summary}
          </p>
          {intentSpec.ambiguity_assumptions.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {intentSpec.ambiguity_assumptions.map((assumption, idx) => (
                <span
                  key={idx}
                  className="rounded border border-[#262F3D] bg-[#0B0D10] px-2 py-1 text-[11px] text-[#9AA4B2]"
                >
                  {assumption}
                </span>
              ))}
            </div>
          )}
          {intentSpec.suggest_mode2_escalation && (
            <div
              role="region"
              aria-label="Mode 2 escalation suggestion"
              className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded border border-[#F59E0B]/50 bg-[#F59E0B]/10 px-3 py-2.5"
            >
              <div className="min-w-0">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#F59E0B]">
                  Multi-Tool Workflow Recommended
                </div>
                <p className="mt-0.5 text-xs text-[#F3F5F8]">
                  {intentSpec.escalation_reason ??
                    'This task involves multiple tools or external SaaS steps better suited for a Mode 2 DAG.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onEscalateToMode2?.(prompt)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded bg-[#F59E0B] px-3 py-1.5 text-xs font-semibold text-[#0B0D10] transition-colors duration-150 hover:bg-[#D98A09]"
              >
                <span>Escalate to Multi-Tool Workflow</span>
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
          )}
        </section>
      )}

      {/* Streamed Output */}
      <section className="flex min-h-[220px] flex-1 flex-col rounded-lg border border-[#262F3D] bg-[#12161C]">
        <div className="flex items-center justify-between border-b border-[#262F3D] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wider text-[#9AA4B2]">
              Output Stream
            </span>
            {result && (
              <>
                <span className="rounded border border-[#262F3D] bg-[#1B212B] px-1.5 py-0.5 font-mono text-[10px] text-[#9AA4B2]">
                  {result.executor_family} → {result.final_report.verifier_family}
                </span>
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                    result.final_report.deterministic_passed
                      ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]'
                      : 'border-[#EF4444]/50 bg-[#EF4444]/15 text-[#EF4444]'
                  }`}
                >
                  {result.final_report.deterministic_passed ? 'DET PASS' : 'DET FAIL'}
                </span>
                {result.rollback_triggered && (
                  <span className="rounded border border-[#F59E0B]/60 bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#F59E0B]">
                    ROLLBACK
                  </span>
                )}
              </>
            )}
            {servedFromReplay && (
              <span className="rounded border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#F59E0B]">
                served_from_replay
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleCopy()}
            disabled={!output}
            className="rounded border border-[#262F3D] bg-[#1B212B] px-2.5 py-1 font-mono text-[11px] text-[#F3F5F8] transition-colors duration-150 hover:border-[#10B981]/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>

        <div className="flex-1 overflow-auto p-4">
          {output ? (
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[#F3F5F8]">
              {output}
            </pre>
          ) : (
            <p className="text-xs text-[#667085]">
              Submit a prompt (or enable Replay Mode) to stream Intent Narrower → Primary Executor → Verification.
            </p>
          )}
        </div>
      </section>

      {result && <DiffInspector result={result} />}
    </main>
  )
}
