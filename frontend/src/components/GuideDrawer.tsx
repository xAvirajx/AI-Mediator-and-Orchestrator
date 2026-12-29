import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useRef, useState } from 'react'

type GuideTab = 'how' | 'rules' | 'glossary'

interface GuideDrawerProps {
  open: boolean
  onClose: () => void
  onStartTutorial?: () => void
}

const TABS: { id: GuideTab; label: string }[] = [
  { id: 'how', label: 'How It Works' },
  { id: 'rules', label: "Do's & Don'ts" },
  { id: 'glossary', label: 'Plain-English Glossary' },
]

const SINGLE_ANSWER_STEPS = [
  [
    '01',
    'Understand Your Goal',
    'Turns your plain-English request into a clear checklist of rules and output format (IntentSpec).',
  ],
  [
    '02',
    'Write First Draft',
    'Runs your chosen AI model to produce an initial answer as fast as possible.',
  ],
  [
    '03',
    'Double-Check & Fix',
    'Runs real Python code/format tests plus a second, independent AI model to catch mistakes and fix them (Monty ty & Cross-Family Verifier).',
  ],
  [
    '04',
    'Save Only Better Edits',
    'Compares before and after scores — if a fix accidentally lowers quality, it restores the better version automatically (Rollback Gate).',
  ],
] as const

const MULTI_STEP_STEPS = [
  [
    '01',
    'Split Your Goal Into Steps',
    'Breaks a bigger project into 2–6 ordered steps with clear dependencies (DAG).',
  ],
  [
    '02',
    'Pick Automatic vs. Manual Tools',
    'Marks steps this app can run itself as Runs Automatically (auto_exec) and external console steps as Manual Step (guided_handoff).',
  ],
  [
    '03',
    'Pause & Resume Safely',
    'Saves progress to disk after every step so closing or refreshing the page keeps your exact spot (SQLite WAL & ?run_id=).',
  ],
  [
    '04',
    'Check Every Step Handoff',
    'Double-checks outgoing prompts and checks any external results you paste back before moving on (Outbound / Inbound Gate).',
  ],
] as const

const GLOSSARY_ENTRIES: ReadonlyArray<readonly [string, string, string]> = [
  [
    'Goal Checklist',
    'A simple list of what your answer must include and look like, written before the AI starts drafting.',
    'IntentSpec',
  ],
  [
    'Real Code & Format Tests',
    'Automatic checks that validate strict JSON, word limits, and run Python snippets inside a safe sandbox.',
    'Layer 3a · Python & pydantic-monty ty',
  ],
  [
    'Second AI Double-Check',
    'A different AI model family reviews the first draft so the same model does not grade its own homework.',
    'Layer 3b · Cross-Family Verifier',
  ],
  [
    'Safe Undo Guard',
    'If a repair pass accidentally makes the answer worse than the original draft, we throw out the bad edit and keep the better one.',
    'Surgical Fixer & Rollback Gate',
  ],
  [
    'Automatic Backup Model',
    'If your chosen AI provider is slow or unavailable, the app switches to another configured model and tells you clearly.',
    'Failover',
  ],
  [
    'Offline Demo',
    'Runs realistic pre-saved examples straight from disk — zero API keys, zero internet, and $0 cost.',
    'Replay Mode · served_from_replay=true',
  ],
  [
    'Runs Automatically',
    'A workflow step the app handles on its own using built-in tools like web search, URL fetch, Python sandbox, or reasoning.',
    'auto_exec',
  ],
  [
    'Manual Step',
    'A pause point for external dashboards or apps (like AWS or Supabase) where you click the verified link, do the step, and paste back the result.',
    'guided_handoff',
  ],
  [
    'See What Was Fixed',
    'Side-by-side color-coded view showing every line or word added, removed, or corrected between the first draft and final answer.',
    'DiffInspector · diffLines / diffWords',
  ],
  [
    'Your Turn Panel',
    'The amber card that appears during a Manual Step with a copy-ready prompt, external link, and box to paste results back in.',
    'HandoffDrawer',
  ],
  [
    'Visual Step Map',
    'A flowchart showing each task in order so nothing runs out of sequence or in an infinite loop.',
    'Bounded 2–6 Node DAG · React Flow v13',
  ],
  [
    'Refresh-Safe Saving',
    'Stores your workflow progress locally so pressing F5 or reopening the link picks up right where you left off.',
    'SQLite WAL · ?run_id=',
  ],
]

export function GuideDrawer({ open, onClose, onStartTutorial }: GuideDrawerProps) {
  const [activeTab, setActiveTab] = useState<GuideTab>('how')
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([])
  const idPrefix = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (open) {
      if (!dialog.open) {
        dialog.showModal()
      }
      const prevOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => {
        document.body.style.overflow = prevOverflow
      }
    }

    if (dialog.open) {
      dialog.close()
    }
    return undefined
  }, [open])

  const handleTabKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length
    else if (e.key === 'Home') nextIndex = 0
    else if (e.key === 'End') nextIndex = TABS.length - 1

    if (nextIndex !== null) {
      e.preventDefault()
      setActiveTab(TABS[nextIndex].id)
      tabRefs.current[nextIndex]?.focus()
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-label="Guide & Glossary"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose()
        }
      }}
      className="guide-dialog fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-transparent p-0 text-ink"
    >
      <div className="pointer-events-none flex h-full w-full justify-end">
        <div className="shadow-workbench-modal pointer-events-auto flex h-full w-full max-w-lg flex-col border-l border-hairline bg-panel">
          {/* Header */}
          <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-2">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-semibold tracking-tight text-ink">
                Guide &amp; Glossary
              </h2>
              <span className="rounded-[4px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                Esc
              </span>
            </div>
            <div className="flex items-center gap-2">
              {onStartTutorial && (
                <button
                  type="button"
                  onClick={() => {
                    onClose()
                    onStartTutorial()
                  }}
                  className="rounded-[5px] border border-accent/45 bg-accent/10 px-2.5 py-1 font-mono text-[10px] font-medium text-accent transition-colors duration-150 hover:border-accent/75 hover:bg-accent/15 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/60"
                >
                  Interactive Tour
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close guide"
                autoFocus
                className="rounded-[5px] border border-hairline bg-canvas px-2.5 py-1 font-mono text-[11px] text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
              >
                Close
              </button>
            </div>
          </div>

          {/* 3-Tab Underline Bar */}
          <div
            role="tablist"
            aria-label="Guide sections"
            className="flex shrink-0 overflow-x-auto border-b border-hairline px-4"
          >
            {TABS.map((tab, index) => {
              const active = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[index] = el
                  }}
                  id={`${idPrefix}-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`${idPrefix}-panel-${tab.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                  className={`relative -mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2.5 font-mono text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink/40 ${
                    active
                      ? 'border-ink text-ink'
                      : 'border-transparent text-ink-secondary hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          {/* Scrollable Tab Panel */}
          <div
            id={`${idPrefix}-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`${idPrefix}-tab-${activeTab}`}
            className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 text-xs leading-relaxed text-ink-secondary"
          >
            {activeTab === 'how' && (
              <>
                <section>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">
                      Single Answer
                    </span>
                    <span className="font-mono text-[10px] text-ink-secondary">
                      Verify &amp; Fix · Mode 1
                    </span>
                  </div>
                  <ol className="divide-y divide-hairline rounded-[5px] border border-hairline bg-canvas">
                    {SINGLE_ANSWER_STEPS.map(([num, title, desc]) => (
                      <li key={num} className="flex gap-3 px-3 py-2.5">
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-accent">
                          {num}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-ink">
                            {title}
                          </div>
                          <p className="mt-0.5 text-[11px] text-ink-secondary">
                            {desc}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>

                <section>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">
                      Multi-Step Plan
                    </span>
                    <span className="font-mono text-[10px] text-ink-secondary">
                      Visual Workflow · DAG · Mode 2
                    </span>
                  </div>
                  <ol className="divide-y divide-hairline rounded-[5px] border border-hairline bg-canvas">
                    {MULTI_STEP_STEPS.map(([num, title, desc]) => (
                      <li key={num} className="flex gap-3 px-3 py-2.5">
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-warn">
                          {num}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-ink">
                            {title}
                          </div>
                          <p className="mt-0.5 text-[11px] text-ink-secondary">
                            {desc}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              </>
            )}

            {activeTab === 'rules' && (
              <div className="space-y-4">
                <section className="rounded-[5px] border border-accent/35 bg-accent/8 p-3">
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-accent">
                    Do
                  </div>
                  <ul className="mt-2 list-disc space-y-1.5 pl-4 text-ink">
                    <li>
                      Use <strong>Single Answer</strong> for one prompt, code snippet, or strict JSON
                      output you want automatically tested and repaired.
                    </li>
                    <li>
                      Use <strong>Multi-Step Plan</strong> when a project spans multiple tools or
                      external dashboards like Vercel, Supabase, or AWS.
                    </li>
                    <li>
                      Click <strong>See What Was Fixed</strong> to compare before and after edits
                      and inspect the check summary (<span className="font-mono">DET PASS/FAIL</span>,{' '}
                      <span className="font-mono">Rollback Gate</span>).
                    </li>
                    <li>
                      Paste the full result from an external tool during a <strong>Manual Step</strong>{' '}
                      so the next step has accurate information.
                    </li>
                    <li>
                      Optionally bring your own paid developer API key via <strong>API Keys</strong>{' '}
                      — keys stay strictly in your browser and are never saved on our server.
                    </li>
                  </ul>
                </section>

                <section className="rounded-[5px] border border-danger/35 bg-danger/8 p-3">
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-danger">
                    Don&apos;t
                  </div>
                  <ul className="mt-2 list-disc space-y-1.5 pl-4 text-ink">
                    <li>
                      Don&apos;t leave the paste box empty or paste unrelated text during a{' '}
                      <span className="font-mono">Manual Step (guided_handoff)</span>.
                    </li>
                    <li>
                      Don&apos;t expect closed external websites to run automatically — follow the
                      link in the <strong>Your Turn</strong> card and paste back what you get.
                    </li>
                    <li>
                      Don&apos;t judge live AI speed by <strong>Offline Demo</strong> presets — they
                      replay saved examples locally (<span className="font-mono">REPLAY</span>).
                    </li>
                    <li>
                      Don&apos;t paste real API keys, passwords, or private tokens into prompts or
                      external tool results.
                    </li>
                  </ul>
                </section>
              </div>
            )}

            {activeTab === 'glossary' && (
              <dl className="divide-y divide-hairline rounded-[5px] border border-hairline bg-canvas">
                {GLOSSARY_ENTRIES.map(([plainTitle, desc, techTerm]) => (
                  <div key={techTerm} className="px-3 py-2.5">
                    <dt className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">
                        {plainTitle}
                      </span>
                      <span className="font-mono text-[10px] text-ink-disabled">
                        ({techTerm})
                      </span>
                    </dt>
                    <dd className="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                      {desc}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        </div>
      </div>
    </dialog>
  )
}
