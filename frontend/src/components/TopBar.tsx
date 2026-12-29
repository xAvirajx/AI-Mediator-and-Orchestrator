import { useEffect, useRef } from 'react'
import type { ByokProviderInfo, ByokStoredEntry, ModelInfo } from '../types/contracts'
import { formatByokOptionLabel } from '../utils/byokStore'
import { formatModelOptionLabel } from '../utils/modelLabels'
import type { Theme } from '../utils/theme'
import { GuideDrawer } from './GuideDrawer'
import { JudgeDemoPopover } from './JudgeDemoPopover'

export type ActiveMode = 'mode1' | 'mode2'

export interface DemoPreset {
  id: string
  mode: ActiveMode
  label: string
  summary: string
  promptText: string
}

interface TopBarProps {
  activeMode: ActiveMode
  onSelectMode: (mode: ActiveMode) => void
  models: ModelInfo[]
  selectedModel: string
  onSelectModel: (modelId: string) => void
  onEnsureModelsLoaded?: () => void
  byokEntries: ByokStoredEntry[]
  byokProviders: ByokProviderInfo[]
  onOpenApiKeys: () => void
  replayMode: boolean
  onToggleReplay: () => void
  providersConfigured: string[]
  presets: DemoPreset[]
  demoOpen: boolean
  onDemoOpenChange: (open: boolean) => void
  guideOpen: boolean
  onGuideOpenChange: (open: boolean) => void
  tutorialOpen: boolean
  onOpenTutorial: () => void
  theme: Theme
  onToggleTheme: (originEl: HTMLElement | null) => void
  onRunPreset: (preset: DemoPreset) => void
  onLoadPresetPrompt: (preset: DemoPreset) => void
}

export function TopBar({
  activeMode,
  onSelectMode,
  models,
  selectedModel,
  onSelectModel,
  onEnsureModelsLoaded,
  byokEntries,
  byokProviders,
  onOpenApiKeys,
  replayMode,
  onToggleReplay,
  providersConfigured,
  presets,
  demoOpen,
  onDemoOpenChange,
  guideOpen,
  onGuideOpenChange,
  tutorialOpen,
  onOpenTutorial,
  theme,
  onToggleTheme,
  onRunPreset,
  onLoadPresetPrompt,
}: TopBarProps) {
  const demoContainerRef = useRef<HTMLDivElement | null>(null)
  const demoButtonRef = useRef<HTMLButtonElement | null>(null)
  const tutorialButtonRef = useRef<HTMLButtonElement | null>(null)
  const themeButtonRef = useRef<HTMLButtonElement | null>(null)

  const activeByokEntry = byokEntries.find((e) => e.id === selectedModel)
  const activeModelInfo = models.find((m) => m.id === selectedModel)
  const activeModelLabel = activeByokEntry
    ? formatByokOptionLabel(activeByokEntry, byokProviders)
    : formatModelOptionLabel(activeModelInfo, selectedModel)
  const hasAnyByokKey = byokEntries.length > 0
  const isDark = theme === 'dark'

  useEffect(() => {
    if (!demoOpen) return
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDemoOpenChange(false)
        demoButtonRef.current?.focus()
      }
    }
    const handleClick = (e: MouseEvent) => {
      if (!demoContainerRef.current?.contains(e.target as Node)) {
        onDemoOpenChange(false)
      }
    }
    document.addEventListener('keydown', handleKey)
    document.addEventListener('mousedown', handleClick)
    return () => {
      document.removeEventListener('keydown', handleKey)
      document.removeEventListener('mousedown', handleClick)
    }
  }, [demoOpen, onDemoOpenChange])

  return (
    <>
      <header className="relative z-20 flex w-full shrink-0 flex-wrap items-center justify-between border-b border-hairline bg-panel lg:h-12 lg:flex-nowrap lg:gap-2 lg:px-4">
        {/* 1. Brand mark + wordmark */}
        <div
          data-tour="welcome"
          className="order-1 flex h-11 shrink-0 items-center gap-2 pl-3 lg:h-full lg:pl-0"
        >
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] border border-hairline-strong bg-canvas">
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              className="h-3.5 w-3.5 text-ink"
            >
              <path
                d="M2.5 4.25h4.25M2.5 8h3M2.5 11.75h4.25M9.5 9.25l1.5 1.5 3-3.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h1 className="whitespace-nowrap text-[13px] font-semibold tracking-tight text-ink">
            AI Mediator
          </h1>
        </div>

        {/* 2. Mode tabs (row 2 on phone/tablet, inline left on laptop) */}
        <div className="order-3 flex h-9 basis-full items-center gap-3 border-t border-hairline px-3 lg:order-2 lg:ml-3.5 lg:h-full lg:basis-auto lg:border-t-0 lg:px-0">
          <span className="hidden h-4 w-px bg-hairline lg:inline-block" aria-hidden="true" />
          <div
            data-tour="mode-switcher"
            role="tablist"
            aria-label="Workspace mode"
            className="flex h-full items-stretch gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'mode1'}
              title="Verify & Fix — Check one answer, code snippet, or JSON output"
              onClick={() => onSelectMode('mode1')}
              className={`relative flex items-center whitespace-nowrap border-b-2 px-2.5 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink/40 ${
                activeMode === 'mode1'
                  ? 'border-ink text-ink'
                  : 'border-transparent text-ink-secondary hover:text-ink'
              }`}
            >
              Single Answer
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'mode2'}
              title="Visual Workflow · DAG — Split big goals across multiple tools"
              onClick={() => onSelectMode('mode2')}
              className={`relative flex items-center whitespace-nowrap border-b-2 px-2.5 text-[12px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ink/40 ${
                activeMode === 'mode2'
                  ? 'border-ink text-ink'
                  : 'border-transparent text-ink-secondary hover:text-ink'
              }`}
            >
              Multi-Step Plan
            </button>
          </div>
        </div>

        {/* 3. Model picker + API Keys + Offline Demo + Judge Demo (row 3 on phone/tablet, inline right on laptop) */}
        <div
          data-tour="demo-controls"
          className="order-4 flex basis-full flex-wrap items-center gap-2 border-t border-hairline px-3 py-1.5 lg:order-3 lg:ml-auto lg:basis-auto lg:flex-nowrap lg:border-t-0 lg:px-0 lg:py-0"
        >
          {/* Full-width intrinsic AI Model dropdown (zero truncation, clean human names) */}
          <div className="hidden items-center gap-1.5 md:flex">
            <label
              htmlFor="executor-model-select"
              className="hidden whitespace-nowrap text-[11px] font-medium text-ink-secondary xl:inline"
            >
              AI Model
            </label>
            <div
              className="relative inline-grid items-center rounded-[5px] border border-hairline bg-canvas transition-colors duration-150 hover:border-hairline-strong"
              title={`Backend ID: ${selectedModel}`}
            >
              <span
                aria-hidden="true"
                className="pointer-events-none invisible col-start-1 row-start-1 whitespace-nowrap py-1 pl-6 pr-8 text-[12px] font-medium"
              >
                {activeModelLabel}
              </span>
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute left-2.5 top-1/2 h-1.5 w-1.5 -translate-y-1/2 rounded-full ${
                  activeByokEntry || activeModelInfo?.active ? 'bg-accent' : 'bg-ink-disabled'
                }`}
              />
              <select
                id="executor-model-select"
                value={selectedModel}
                onChange={(e) => onSelectModel(e.target.value)}
                onFocus={() => {
                  if (models.length === 0) onEnsureModelsLoaded?.()
                }}
                onMouseDown={() => {
                  if (models.length === 0) onEnsureModelsLoaded?.()
                }}
                className="col-start-1 row-start-1 w-full cursor-pointer appearance-none rounded-[5px] bg-transparent py-1 pl-6 pr-8 text-[12px] font-medium text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
              >
                {hasAnyByokKey && (
                  <optgroup label="Your API Keys (Private)" className="bg-elevated text-ink">
                    {byokEntries.map((entry) => (
                      <option key={entry.id} value={entry.id} className="bg-elevated text-ink">
                        {formatByokOptionLabel(entry, byokProviders)}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Free Built-In Models" className="bg-elevated text-ink">
                  {models.length === 0 ? (
                    <option value={selectedModel} className="bg-elevated text-ink">
                      {activeModelLabel}
                    </option>
                  ) : (
                    models.map((m) => (
                      <option key={m.id} value={m.id} className="bg-elevated text-ink">
                        {formatModelOptionLabel(m, m.id)}
                      </option>
                    ))
                  )}
                </optgroup>
              </select>
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="none"
                className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-secondary"
              >
                <path
                  d="M4.5 6.25L8 9.75l3.5-3.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>

          {/* Private API Keys (BYOK) trigger */}
          <button
            type="button"
            onClick={() => {
              onDemoOpenChange(false)
              onGuideOpenChange(false)
              onOpenApiKeys()
            }}
            title="Add or manage your own private developer API keys (never stored on server)"
            className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[5px] border px-2.5 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40 ${
              hasAnyByokKey
                ? 'border-accent/45 bg-accent/10 text-ink hover:border-accent/75'
                : 'border-hairline bg-transparent text-ink-secondary hover:border-hairline-strong hover:bg-surface-hover hover:text-ink'
            }`}
          >
            {hasAnyByokKey && (
              <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
            )}
            <span>{hasAnyByokKey ? 'API Keys · Active' : 'API Keys'}</span>
          </button>

          <span className="hidden h-4 w-px bg-hairline lg:inline-block" aria-hidden="true" />

          {/* Offline Demo Switch (Replay Mode) */}
          <button
            type="button"
            role="switch"
            aria-checked={replayMode}
            title="Uses saved demo runs — no API keys or internet needed (Replay Mode)"
            onClick={onToggleReplay}
            className={`inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[5px] border px-2.5 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn/60 ${
              replayMode
                ? 'border-warn/50 bg-warn/12 text-warn'
                : 'border-hairline bg-transparent text-ink-secondary hover:border-hairline-strong hover:bg-surface-hover hover:text-ink'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                replayMode ? 'bg-warn' : 'bg-ink-disabled'
              }`}
            />
            <span>Offline Demo</span>
          </button>

          {/* Amber-outlined Judge Demo trigger */}
          <div ref={demoContainerRef} className="shrink-0 sm:relative">
            <button
              ref={demoButtonRef}
              type="button"
              aria-expanded={demoOpen}
              aria-haspopup="dialog"
              onClick={() => {
                onGuideOpenChange(false)
                onDemoOpenChange(!demoOpen)
              }}
              className={`inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[5px] border px-2.5 text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn/70 ${
                demoOpen
                  ? 'border-warn/80 bg-warn/15 text-warn'
                  : 'border-warn/45 bg-transparent text-warn hover:border-warn/75 hover:bg-warn/10'
              }`}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                fill="currentColor"
                className="h-2.5 w-2.5 translate-x-[1px]"
              >
                <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8 5.25a.75.75 0 0 1 0 1.28l-8 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
              </svg>
              <span>Judge Demo</span>
            </button>

            {demoOpen && (
              <JudgeDemoPopover
                presets={presets}
                onRun={(preset) => {
                  onDemoOpenChange(false)
                  onRunPreset(preset)
                }}
                onLoad={(preset) => {
                  onDemoOpenChange(false)
                  onLoadPresetPrompt(preset)
                }}
              />
            )}
          </div>
        </div>

        {/* 4. Tutorial + Icon-only Sun/Moon Theme Toggle (row 1 right on phone, far right on laptop) */}
        <div className="order-2 flex h-11 shrink-0 items-center gap-1.5 pr-3 lg:order-4 lg:ml-1 lg:h-full lg:pr-0">
          <button
            ref={tutorialButtonRef}
            type="button"
            aria-expanded={tutorialOpen}
            aria-haspopup="dialog"
            onClick={() => {
              onDemoOpenChange(false)
              onGuideOpenChange(false)
              onOpenTutorial()
            }}
            className="inline-flex h-7 items-center whitespace-nowrap rounded-[5px] border border-hairline bg-transparent px-2.5 text-[11px] font-medium text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
          >
            Tutorial
          </button>

          {/* Animated icon-only Sun / Moon theme toggle (zero visible text) */}
          <button
            ref={themeButtonRef}
            type="button"
            data-testid="theme-toggle"
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            onClick={() => onToggleTheme(themeButtonRef.current)}
            className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[5px] border border-hairline bg-transparent text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4 overflow-visible"
            >
              {/* Sun symbol (shown in Dark theme) */}
              <g
                className={`origin-center transition-all duration-300 ease-out motion-reduce:transition-none ${
                  isDark
                    ? 'rotate-0 scale-100 opacity-100'
                    : 'rotate-90 scale-0 opacity-0'
                }`}
              >
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2.5v2M12 19.5v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2.5 12h2M19.5 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
              </g>
              {/* Moon symbol (shown in Light theme) */}
              <g
                className={`origin-center transition-all duration-300 ease-out motion-reduce:transition-none ${
                  isDark
                    ? '-rotate-90 scale-0 opacity-0'
                    : 'rotate-0 scale-100 opacity-100'
                }`}
              >
                <path d="M20.2 14.3A8.5 8.5 0 0 1 9.7 3.8a7.5 7.5 0 1 0 10.5 10.5Z" />
              </g>
            </svg>
          </button>

          {!replayMode && providersConfigured.length === 0 && (
            <span className="hidden whitespace-nowrap font-mono text-[10px] text-warn xl:inline">
              no keys
            </span>
          )}
        </div>
      </header>

      <GuideDrawer
        open={guideOpen}
        onClose={() => {
          onGuideOpenChange(false)
          tutorialButtonRef.current?.focus()
        }}
        onStartTutorial={onOpenTutorial}
      />
    </>
  )
}
