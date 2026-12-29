import { useCallback, useEffect, useRef, useState } from 'react'
import { recordReplayFixture, streamMode1Mediate } from '../api/sseClient'
import type {
  ByokStoredEntry,
  HealthResponse,
  IntentSpec,
  MediatorResult,
} from '../types/contracts'
import { formatModelDisplayName } from '../utils/modelLabels'
import { DiffInspector } from './DiffInspector'

interface Mode1PromptTrigger {
  text: string
  nonce: number
  autoRun: boolean
  fixtureId?: string
}

interface Mode1WorkspaceProps {
  selectedModel: string
  activeByok?: ByokStoredEntry | null
  replayMode: boolean
  demoActive: boolean
  demoPresetPrompts: string[]
  health: HealthResponse | null
  resetNonce: number
  showTutorialNudge: boolean
  promptTrigger?: Mode1PromptTrigger | null
  onPromptTriggerConsumed?: () => void
  onEnableReplay?: () => void
  onDisableReplay?: () => void
  onCustomPromptEdit?: () => void
  onExitDemo?: () => void
  onEscalateToMode2?: (promptText: string) => void
  onOpenJudgeDemo?: () => void
  onOpenGuide?: () => void
  onStartTutorial?: () => void
  onDismissTutorialNudge?: () => void
}

function normalizePromptText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase()
}

function matchesPresetPrompt(text: string, presets: string[]): boolean {
  const normalized = normalizePromptText(text)
  return presets.some((p) => normalizePromptText(p) === normalized)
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

type TraceStatus = 'idle' | 'running' | 'pass' | 'fail' | 'rollback' | 'skipped'
type RightTab = 'inspect' | 'details'

interface PipelineRow {
  index: string
  key: 'goal' | 'draft' | 'verify' | 'gate'
  title: string
  sublabel: string
  activeStages: StageKey[]
  latencyKeys: string[]
}

const PIPELINE_ROWS: readonly PipelineRow[] = [
  {
    index: '01',
    key: 'goal',
    title: 'Understand Your Goal',
    sublabel: 'Checks rules & format · IntentSpec',
    activeStages: ['narrowing'],
    latencyKeys: ['narrowing', 'intent_narrowing', 'intent_spec'],
  },
  {
    index: '02',
    key: 'draft',
    title: 'Write First Draft',
    sublabel: 'Runs chosen AI model',
    activeStages: ['executing'],
    latencyKeys: ['executing', 'draft', 'execution'],
  },
  {
    index: '03',
    key: 'verify',
    title: 'Double-Check & Fix',
    sublabel: 'Code tests + 2nd AI model · Monty & Cross-Family',
    activeStages: ['verifying_deterministic', 'verifying_semantic', 'fixing'],
    latencyKeys: [
      'verifying_deterministic',
      'deterministic',
      'monty',
      'verifying_semantic',
      'semantic_verify',
      'verification',
      'fixing',
      'repair',
      'fix',
    ],
  },
  {
    index: '04',
    key: 'gate',
    title: 'Save Only Better Edits',
    sublabel: 'Undoes fixes if quality drops · Rollback Gate',
    activeStages: [],
    latencyKeys: [],
  },
]

function sumStepLatency(
  result: MediatorResult | null,
  keys: string[],
): number | null {
  if (!result?.stage_latencies_ms || keys.length === 0) return null
  let total = 0
  let found = false
  for (const k of keys) {
    const val = result.stage_latencies_ms[k]
    if (typeof val === 'number' && val > 0) {
      total += val
      found = true
    }
  }
  return found ? total : null
}

function getRowStatus(
  rowKey: PipelineRow['key'],
  stage: StageKey,
  result: MediatorResult | null,
): TraceStatus {
  if (stage === 'idle') return 'idle'
  if (stage === 'error') {
    return rowKey === 'goal' ? 'fail' : 'idle'
  }
  if (stage === 'complete' && result) {
    if (rowKey === 'goal' || rowKey === 'draft') return 'pass'
    if (rowKey === 'verify') {
      return result.final_report.deterministic_passed && result.final_report.passed
        ? 'pass'
        : 'fail'
    }
    if (rowKey === 'gate') {
      return result.rollback_triggered ? 'rollback' : 'pass'
    }
  }

  const stageRank: Record<StageKey, number> = {
    idle: -1,
    narrowing: 0,
    executing: 1,
    verifying_deterministic: 2,
    verifying_semantic: 2,
    fixing: 2,
    complete: 3,
    error: -1,
  }
  const rowRank: Record<PipelineRow['key'], number> = {
    goal: 0,
    draft: 1,
    verify: 2,
    gate: 3,
  }

  const current = stageRank[stage]
  const mine = rowRank[rowKey]
  if (current === mine) return 'running'
  if (current > mine) return 'pass'
  return 'idle'
}

const DOT_CLASS: Record<TraceStatus, string> = {
  idle: 'bg-ink-disabled/60',
  running: 'bg-accent animate-pulse',
  pass: 'bg-accent',
  fail: 'bg-danger',
  rollback: 'bg-warn',
  skipped: 'bg-ink-disabled/40',
}

const STATUS_TEXT_CLASS: Record<TraceStatus, string> = {
  idle: 'text-ink-disabled',
  running: 'text-accent',
  pass: 'text-accent',
  fail: 'text-danger',
  rollback: 'text-warn',
  skipped: 'text-ink-disabled',
}

const STATUS_LABEL: Record<TraceStatus, string> = {
  idle: 'waiting',
  running: 'working...',
  pass: 'done',
  fail: 'flagged',
  rollback: 'rolled back',
  skipped: 'skipped',
}

export function Mode1Workspace({
  selectedModel,
  activeByok = null,
  replayMode,
  demoActive,
  demoPresetPrompts,
  health,
  resetNonce,
  showTutorialNudge,
  promptTrigger,
  onPromptTriggerConsumed,
  onEnableReplay,
  onDisableReplay,
  onCustomPromptEdit,
  onExitDemo,
  onEscalateToMode2,
  onOpenJudgeDemo,
  onOpenGuide,
  onStartTutorial,
  onDismissTutorialNudge,
}: Mode1WorkspaceProps) {
  const [prompt, setPrompt] = useState('')
  const [stage, setStage] = useState<StageKey>('idle')
  const [stageMessage, setStageMessage] = useState('')
  const [intentSpec, setIntentSpec] = useState<IntentSpec | null>(null)
  const [output, setOutput] = useState('')
  const [result, setResult] = useState<MediatorResult | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [replayNotice, setReplayNotice] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [rightTab, setRightTab] = useState<RightTab>('inspect')
  const [recordingState, setRecordingState] = useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle')
  const abortRef = useRef<AbortController | null>(null)
  const lastTriggerNonceRef = useRef<number>(0)
  const lastResetNonceRef = useRef<number>(resetNonce)

  const isRunning =
    stage === 'narrowing' ||
    stage === 'executing' ||
    stage === 'verifying_deterministic' ||
    stage === 'verifying_semantic' ||
    stage === 'fixing'

  const resetLocalState = useCallback(() => {
    abortRef.current?.abort()
    setPrompt('')
    setStage('idle')
    setStageMessage('')
    setIntentSpec(null)
    setOutput('')
    setResult(null)
    setErrorMsg(null)
    setReplayNotice(null)
    setCopied(false)
    setRightTab('inspect')
    setRecordingState('idle')
  }, [])

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (resetNonce !== lastResetNonceRef.current) {
      lastResetNonceRef.current = resetNonce
      resetLocalState()
    }
  }, [resetNonce, resetLocalState])

  const handleRun = useCallback(
    async (opts?: {
      promptText?: string
      forceReplay?: boolean
      fixtureId?: string
    }) => {
      const trimmed = (opts?.promptText ?? prompt).trim()
      if (!trimmed) return

      const useReplay = opts?.forceReplay ?? replayMode
      if (useReplay && !opts?.fixtureId && !matchesPresetPrompt(trimmed, demoPresetPrompts)) {
        setReplayNotice(
          'Offline Demo only has saved examples for the 3 Judge Demo presets. Switch to Live AI to check your custom prompt.',
        )
        return
      }
      const fixtureId =
        opts?.fixtureId ?? (useReplay ? 'mode1_bare_stub' : undefined)
      if (opts?.promptText) setPrompt(opts.promptText)
      if (opts?.forceReplay) onEnableReplay?.()

      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      setStage('narrowing')
      setStageMessage('Understanding your goal and setting checks...')
      setIntentSpec(null)
      setOutput('')
      setResult(null)
      setErrorMsg(null)
      setReplayNotice(null)
      setCopied(false)
      setRightTab('inspect')
      setRecordingState('idle')

      try {
        await streamMode1Mediate(
          {
            prompt: trimmed,
            executor_model: selectedModel,
            max_repairs: 2,
            replay_mode: useReplay,
            replay_fixture_id: fixtureId,
          },
          {
            onRunStarted: () => {
              // Single replay badge lives in the completed telemetry bar.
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
              if (/failing over/i.test(data.message)) {
                setOutput('')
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
              setStage('complete')
            },
            onRunError: (err) => {
              setErrorMsg(`${err.error_type}: ${err.message}`)
              setStageMessage('')
              setStage('error')
            },
          },
          controller.signal,
          useReplay ? null : activeByok,
        )
      } catch (err) {
        if ((err as { name?: string }).name === 'AbortError') return
        setErrorMsg(err instanceof Error ? err.message : String(err))
        setStageMessage('')
        setStage('error')
      }
    },
    [activeByok, demoPresetPrompts, onEnableReplay, prompt, replayMode, selectedModel],
  )

  useEffect(() => {
    if (!promptTrigger || promptTrigger.nonce === lastTriggerNonceRef.current)
      return
    lastTriggerNonceRef.current = promptTrigger.nonce
    onPromptTriggerConsumed?.()

    if (promptTrigger.autoRun) {
      void handleRun({
        promptText: promptTrigger.text,
        forceReplay: true,
        fixtureId: promptTrigger.fixtureId,
      })
    } else {
      abortRef.current?.abort()
      setPrompt(promptTrigger.text)
      setStage('idle')
      setStageMessage('')
      setIntentSpec(null)
      setOutput('')
      setResult(null)
      setErrorMsg(null)
      setCopied(false)
      setRightTab('inspect')
      setRecordingState('idle')
    }
  }, [handleRun, onPromptTriggerConsumed, promptTrigger])

  const handleCopy = async () => {
    if (!output) return
    await navigator.clipboard.writeText(output)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  const handleRecordReplay = async () => {
    if (!result || recordingState === 'saving') return
    setRecordingState('saving')
    try {
      await recordReplayFixture(
        result.run_id,
        `Mode 1: ${result.intent_spec.task_summary.slice(0, 60)}`,
      )
      setRecordingState('saved')
    } catch {
      setRecordingState('error')
    }
  }

  const failoverDetected =
    Boolean(result) &&
    (result!.rollback_triggered ||
      result!.intent_spec.ambiguity_assumptions.some((a) =>
        /failover/i.test(a),
      ) ||
      result!.diff_summary.toLowerCase().includes('failover'))

  const showExitDemo = demoActive || Boolean(result?.served_from_replay)
  const hasActivity =
    stage !== 'idle' ||
    Boolean(output) ||
    Boolean(result) ||
    Boolean(errorMsg) ||
    Boolean(replayNotice)
  const readableModel = formatModelDisplayName(selectedModel)

  return (
    <main className="grid min-h-0 w-full flex-1 grid-cols-1 lg:grid-cols-[minmax(360px,40%)_1fr] lg:overflow-hidden">
      {/* LEFT PANE — Plain-English Prompt Composer, 4-Row Status Trace, Sticky Action Bar */}
      <section
        data-tour="prompt-composer"
        className="flex min-h-0 flex-col border-b border-hairline bg-panel lg:border-b-0 lg:border-r"
      >
        {/* Composer Heading */}
        <div className="shrink-0 border-b border-hairline px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <label
                htmlFor="mode1-prompt-input"
                className="block text-[14px] font-semibold tracking-tight text-ink"
              >
                Ask Anything — Auto-Checked &amp; Fixed
              </label>
              <p className="mt-0.5 text-[12px] leading-snug text-ink-secondary">
                We check your answer with real code tests and a second AI before showing it to you.
              </p>
            </div>

            {showExitDemo && (
              <button
                type="button"
                onClick={() => onExitDemo?.()}
                className="shrink-0 rounded-[4px] border border-warn/45 bg-warn/10 px-2 py-0.5 font-mono text-[10px] font-medium text-warn transition-colors duration-150 hover:border-warn/75 hover:bg-warn/15 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn/60"
              >
                Exit Demo / New Prompt
              </button>
            )}
          </div>
        </div>

        {/* Full-Height Flexible Prompt Editor */}
        <div className="flex min-h-[200px] flex-1 flex-col bg-panel lg:min-h-0">
          <textarea
            id="mode1-prompt-input"
            value={prompt}
            onChange={(e) => {
              const nextValue = e.target.value
              setPrompt(nextValue)
              setReplayNotice(null)
              if (demoActive || Boolean(result?.served_from_replay)) {
                abortRef.current?.abort()
                setStage('idle')
                setStageMessage('')
                setIntentSpec(null)
                setOutput('')
                setResult(null)
                setErrorMsg(null)
                setCopied(false)
                setRightTab('inspect')
                setRecordingState('idle')
                onCustomPromptEdit?.()
              }
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                void handleRun()
              }
            }}
            placeholder="Ask a question, paste code to fix, or describe what you need..."
            className="min-h-0 w-full flex-1 resize-none overflow-y-auto bg-transparent px-4 py-3.5 text-[14px] leading-relaxed text-ink placeholder:text-ink-disabled focus:outline-none"
          />
        </div>

        {/* Slim 4-Row IDE-Style Pipeline Trace */}
        <div
          data-tour="pipeline-trace"
          className="shrink-0 border-t border-hairline bg-canvas/40"
        >
          <div className="flex h-7 items-center justify-between border-b border-hairline px-4 text-[10px] font-medium text-ink-secondary">
            <span>How Your Answer Is Checked</span>
            <span className="font-mono tabular-nums text-ink-disabled">
              {stage === 'complete' && result
                ? `${result.total_latency_ms} ms total`
                : isRunning
                  ? 'checking live'
                  : '4 steps'}
            </span>
          </div>
          <ol className="divide-y divide-hairline">
            {PIPELINE_ROWS.map((row) => {
              const status = getRowStatus(row.key, stage, result)
              const latency = sumStepLatency(result, row.latencyKeys)
              return (
                <li
                  key={row.key}
                  className="flex items-center justify-between gap-3 px-4 py-2 transition-colors duration-150"
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5 shrink-0 font-mono text-[10px] tabular-nums text-ink-disabled">
                      {row.index}
                    </span>
                    <span
                      className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${DOT_CLASS[status]}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div
                        className={`truncate text-[12px] leading-tight ${
                          status === 'idle' || status === 'skipped'
                            ? 'text-ink-secondary'
                            : 'font-medium text-ink'
                        }`}
                      >
                        {row.title}
                      </div>
                      <div className="truncate font-mono text-[10px] leading-tight text-ink-disabled">
                        {row.sublabel}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 font-mono text-[10px] tabular-nums ${STATUS_TEXT_CLASS[status]}`}
                  >
                    {latency !== null ? `${latency}ms` : STATUS_LABEL[status]}
                  </span>
                </li>
              )
            })}
          </ol>
        </div>

        {/* Sticky Bottom Action Bar */}
        <div className="flex min-h-13 shrink-0 flex-wrap items-center justify-between gap-2 border-t border-hairline bg-panel px-4 py-2">
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-ink-secondary">
            <span className="truncate text-ink">{readableModel}</span>
            <span className="hidden font-mono text-[10px] text-ink-disabled sm:inline">
              · Ctrl/⌘↵
            </span>
          </div>

          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={isRunning || !prompt.trim()}
            className="inline-flex shrink-0 items-center gap-2 rounded-[5px] bg-cta px-3.5 py-1.5 text-[12px] font-semibold text-cta-ink transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>{isRunning ? 'Checking...' : 'Get Verified Answer'}</span>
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

      {/* RIGHT PANE — Dot-Grid Stage, Telemetry Header, Welcome OR Verified Output + Diff */}
      <section
        data-tour="right-pane"
        className="bg-workbench-grid flex min-h-0 flex-1 flex-col overflow-hidden"
      >
        {/* Top h-9 Telemetry Strip */}
        {result ? (
          <div
            data-testid="telemetry-strip"
            className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline bg-panel px-4 py-1.5 font-mono text-[11px] tabular-nums lg:h-9 lg:flex-nowrap lg:overflow-x-auto lg:py-0"
          >
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 lg:shrink-0 lg:flex-nowrap">
              <span
                className={failoverDetected ? 'text-warn' : 'text-ink'}
                title={`${result.executor_model} → ${result.verifier_model}`}
              >
                {result.executor_family} → {result.final_report.verifier_family}
                {failoverDetected ? ' (backup used)' : ''}
              </span>
              <span className="h-3.5 w-px bg-hairline" aria-hidden="true" />
              <span className="text-accent">{result.total_latency_ms} ms</span>
              <span className="text-ink-secondary">
                fixes: {result.repair_passes_used}
              </span>
              <span className="text-ink-secondary">
                caught: {result.issues_caught_count}
              </span>
              {result.rollback_triggered && (
                <span className="rounded-[4px] border border-warn/50 bg-warn/12 px-1.5 py-0.5 text-[10px] font-medium text-warn">
                  ROLLBACK
                </span>
              )}
              {result.served_from_replay && (
                <span className="rounded-[4px] border border-warn/50 bg-warn/12 px-1.5 py-0.5 text-[10px] font-medium text-warn">
                  REPLAY
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleRecordReplay()}
              disabled={recordingState === 'saving' || recordingState === 'saved'}
              className="shrink-0 rounded-[4px] border border-hairline bg-canvas px-2 py-0.5 text-[10px] font-medium text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40 disabled:opacity-60"
            >
              {recordingState === 'saving'
                ? 'Saving...'
                : recordingState === 'saved'
                  ? 'Saved as Demo'
                  : recordingState === 'error'
                    ? 'Retry Save'
                    : 'Save as Demo'}
            </button>
          </div>
        ) : (
          <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-hairline bg-panel px-4 text-[11px] text-ink-secondary">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  isRunning ? 'animate-pulse bg-accent' : stage === 'error' ? 'bg-danger' : 'bg-accent/70'
                }`}
                aria-hidden="true"
              />
              <span className="truncate">
                {stageMessage || 'Ready to check your next answer'}
              </span>
            </div>
            <span className="shrink-0 font-mono text-[10px] text-ink-disabled">
              {replayMode ? 'offline demo on' : 'live AI routing'}
            </span>
          </div>
        )}

        {/* Right-Pane Inspector Tabs (shown once running/finished) */}
        {hasActivity && (
          <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-hairline bg-panel/70 px-4">
            <div role="tablist" aria-label="Answer inspection views" className="flex items-stretch gap-3 overflow-x-auto sm:gap-4">
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === 'inspect'}
                onClick={() => setRightTab('inspect')}
                className={`whitespace-nowrap border-b-2 px-0.5 py-2 text-[12px] font-medium transition-colors duration-150 ${
                  rightTab === 'inspect'
                    ? 'border-ink text-ink'
                    : 'border-transparent text-ink-secondary hover:text-ink'
                }`}
              >
                Verified Answer &amp; Diff
              </button>
              {intentSpec && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={rightTab === 'details'}
                  onClick={() => setRightTab('details')}
                  className={`whitespace-nowrap border-b-2 px-0.5 py-2 text-[12px] font-medium transition-colors duration-150 ${
                    rightTab === 'details'
                      ? 'border-ink text-ink'
                      : 'border-transparent text-ink-secondary hover:text-ink'
                  }`}
                >
                  Technical Details ({intentSpec.deterministic_checks.length})
                </button>
              )}
            </div>

            {output && (
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="my-1.5 shrink-0 whitespace-nowrap rounded-[4px] border border-hairline bg-canvas px-2 py-0.5 text-[10px] font-medium text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
              >
                {copied ? 'Copied!' : 'Copy Answer'}
              </button>
            )}
          </div>
        )}

        {/* Scrollable Right Stage */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {!hasActivity ? (
            <div className="max-w-xl space-y-5">
              {/* Gentle Non-Blocking First-Visit Nudge */}
              {showTutorialNudge && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[5px] border border-accent/35 bg-accent/8 px-3.5 py-2.5">
                  <p className="text-[12px] leading-snug text-ink">
                    First time here? Take a quick 5-step interactive tour to see how everything works.
                  </p>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={onStartTutorial}
                      className="rounded-[4px] bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/50"
                    >
                      Start Tutorial
                    </button>
                    <button
                      type="button"
                      onClick={onDismissTutorialNudge}
                      className="rounded-[4px] border border-hairline bg-canvas px-2 py-1 text-[11px] text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

              {/* Calm Plain-English Welcome */}
              <div>
                <h2 className="text-[16px] font-semibold tracking-tight text-ink">
                  Verified answers without the guesswork
                </h2>
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink-secondary">
                  Type a question, paste code, or describe a strict JSON format on the left.
                  AI Mediator writes a draft, checks it with real tests and a second AI model,
                  and fixes mistakes before handing it back to you.
                </p>
              </div>

              {/* Quick Actions */}
              <div className="flex flex-wrap items-center gap-2.5">
                {!showTutorialNudge && (
                  <button
                    type="button"
                    onClick={onStartTutorial}
                    className="inline-flex items-center gap-1.5 rounded-[5px] bg-cta px-3.5 py-1.5 text-[12px] font-semibold text-cta-ink transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50"
                  >
                    Start Tutorial
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenJudgeDemo}
                  className="inline-flex items-center gap-1.5 rounded-[5px] border border-warn/50 bg-warn/10 px-3 py-1.5 text-[12px] font-medium text-warn transition-colors duration-150 hover:border-warn/80 hover:bg-warn/15 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn/60"
                >
                  Open Judge Demo
                </button>
                <button
                  type="button"
                  onClick={onOpenGuide}
                  className="px-2 py-1.5 text-[12px] text-ink-secondary underline-offset-4 transition-colors duration-150 hover:text-ink hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
                >
                  Guide &amp; Glossary →
                </button>
              </div>

              {/* Plain-English System Readiness Strip (dual-layer mono tags for engineers) */}
              <dl className="divide-y divide-hairline rounded-[5px] border border-hairline bg-panel">
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-[12px]">
                  <dt className="text-ink-secondary">
                    Code Sandbox{' '}
                    <span className="font-mono text-[10px] text-ink-disabled">
                      · Monty ty
                    </span>
                  </dt>
                  <dd className={health?.monty_ready ? 'font-medium text-accent' : 'text-ink-secondary'}>
                    {health ? (health.monty_ready ? 'Ready' : 'Unavailable') : 'Checking...'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-[12px]">
                  <dt className="text-ink-secondary">
                    Saved History{' '}
                    <span className="font-mono text-[10px] text-ink-disabled">
                      · SQLite WAL
                    </span>
                  </dt>
                  <dd className={health?.sqlite_wal ? 'font-medium text-accent' : 'text-ink-secondary'}>
                    {health ? (health.sqlite_wal ? 'Ready' : 'Off') : 'Checking...'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-[12px]">
                  <dt className="text-ink-secondary">
                    Connected AI Keys
                  </dt>
                  <dd className="truncate font-mono text-[11px] text-ink">
                    {health
                      ? health.providers_configured.length > 0
                        ? health.providers_configured.join(', ')
                        : 'Offline Demo Ready'
                      : 'Checking...'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-[12px]">
                  <dt className="text-ink-secondary">
                    Saved Example Runs{' '}
                    <span className="font-mono text-[10px] text-ink-disabled">
                      · Replay
                    </span>
                  </dt>
                  <dd className="font-mono text-[11px] tabular-nums text-ink">
                    {health ? `${health.replay_fixtures_count} ready` : '—'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-4 px-3.5 py-2.5 text-[12px]">
                  <dt className="text-ink-secondary">Selected AI Model</dt>
                  <dd className="truncate text-[12px] font-medium text-ink" title={selectedModel}>
                    {readableModel}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="space-y-4">
              {replayNotice && (
                <section
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[5px] border border-warn/55 bg-warn/10 px-3.5 py-2.5 text-xs text-ink"
                >
                  <div className="min-w-0">
                    <span className="mr-2 rounded-[4px] border border-warn/55 bg-warn/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-warn">
                      OFFLINE DEMO
                    </span>
                    <span className="leading-relaxed">{replayNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReplayNotice(null)
                      onDisableReplay?.()
                      void handleRun({ promptText: prompt, forceReplay: false })
                    }}
                    className="shrink-0 rounded-[5px] bg-cta px-3 py-1.5 text-[11px] font-semibold text-cta-ink transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50"
                  >
                    Run with Live AI
                  </button>
                </section>
              )}

              {errorMsg && (
                <section
                  role="alert"
                  className="flex items-start gap-2.5 rounded-[5px] border border-danger/50 bg-danger/10 px-3.5 py-2.5 text-xs text-ink"
                >
                  <span className="shrink-0 rounded-[4px] border border-danger/50 bg-danger/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-danger">
                    ERROR
                  </span>
                  <span className="leading-relaxed">{errorMsg}</span>
                </section>
              )}

              {intentSpec?.suggest_mode2_escalation && (
                <div
                  role="region"
                  aria-label="Multi-Step Plan suggestion"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[5px] border border-warn/50 bg-warn/10 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-warn">
                      This looks like a multi-tool task
                    </div>
                    <p className="mt-0.5 text-xs text-ink">
                      {intentSpec.escalation_reason ??
                        'Switch to Multi-Step Plan to split this into clear steps and pick the right tool for each.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEscalateToMode2?.(prompt)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-[5px] border border-warn/60 bg-warn/15 px-3 py-1.5 text-xs font-medium text-warn transition-colors duration-150 hover:bg-warn/25 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn"
                  >
                    <span>Switch to Multi-Step Plan</span>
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
              )}

              {rightTab === 'inspect' ? (
                <>
                  {/* Verified Output immediately readable on top */}
                  <section className="overflow-hidden rounded-[5px] border border-hairline bg-panel">
                    <div className="flex h-8 items-center justify-between border-b border-hairline px-3.5 text-[11px] font-medium text-ink-secondary">
                      <span>{result ? 'Verified Answer' : 'Live Draft'}</span>
                      {intentSpec && (
                        <span className="font-mono text-[10px] tabular-nums text-ink-disabled">
                          {intentSpec.output_format} · {intentSpec.strictness_mode}
                        </span>
                      )}
                    </div>
                    <div className="max-h-[360px] overflow-auto p-3.5">
                      {output ? (
                        <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-ink">
                          {output}
                        </pre>
                      ) : (
                        <p className="text-xs text-ink-secondary">
                          Waiting for the AI to start writing...
                        </p>
                      )}
                    </div>
                  </section>

                  {/* See What Was Fixed (Diff View) */}
                  {result && <DiffInspector result={result} />}
                </>
              ) : (
                intentSpec && (
                  <section className="space-y-4 rounded-[5px] border border-hairline bg-panel p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-3">
                      <div>
                        <h3 className="text-[13px] font-semibold text-ink">
                          Technical Details
                        </h3>
                        <p className="font-mono text-[10px] text-ink-disabled">
                          IntentSpec &amp; Deterministic Checks
                        </p>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[10px]">
                        <span className="rounded-[4px] border border-hairline bg-canvas px-1.5 py-0.5 text-ink">
                          {intentSpec.strictness_mode}
                        </span>
                        <span className="rounded-[4px] border border-hairline bg-canvas px-1.5 py-0.5 text-ink-secondary">
                          {intentSpec.output_format}
                        </span>
                      </div>
                    </div>

                    <p className="text-[13px] leading-relaxed text-ink">
                      {intentSpec.task_summary}
                    </p>

                    {intentSpec.hard_constraints.length > 0 && (
                      <div>
                        <div className="mb-1.5 text-[11px] font-medium text-ink-secondary">
                          Rules Your Answer Must Follow
                        </div>
                        <ul className="list-disc space-y-1 pl-4 text-xs text-ink">
                          {intentSpec.hard_constraints.map((c, idx) => (
                            <li key={idx}>{c}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {intentSpec.deterministic_checks.length > 0 && (
                      <div>
                        <div className="mb-1.5 text-[11px] font-medium text-ink-secondary">
                          Automatic Checks Run
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {intentSpec.deterministic_checks.map((chk) => (
                            <span
                              key={chk}
                              className="rounded-[4px] border border-hairline bg-canvas px-2 py-0.5 font-mono text-[10px] text-accent"
                            >
                              {chk}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {intentSpec.ambiguity_assumptions.length > 0 && (
                      <div>
                        <div className="mb-1.5 text-[11px] font-medium text-ink-secondary">
                          Assumptions Made
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {intentSpec.ambiguity_assumptions.map((assumption, idx) => (
                            <span
                              key={idx}
                              className="rounded-[4px] border border-hairline bg-canvas px-2 py-1 text-[11px] text-ink-secondary"
                            >
                              {assumption}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {result && (
                      <div className="border-t border-hairline pt-3 font-mono text-[10px] tabular-nums text-ink-disabled">
                        executor: {result.executor_model} · verifier: {result.verifier_model} · run_id: {result.run_id}
                      </div>
                    )}
                  </section>
                )
              )}
            </div>
          )}
        </div>
      </section>
    </main>
  )
}
