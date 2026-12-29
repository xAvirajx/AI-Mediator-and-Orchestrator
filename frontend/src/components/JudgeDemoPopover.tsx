import type { DemoPreset } from './TopBar'

interface JudgeDemoPopoverProps {
  presets: DemoPreset[]
  onRun: (preset: DemoPreset) => void
  onLoad: (preset: DemoPreset) => void
}

export function JudgeDemoPopover({
  presets,
  onRun,
  onLoad,
}: JudgeDemoPopoverProps) {
  return (
    <div
      role="dialog"
      aria-label="Judge demo replay presets"
      className="shadow-workbench-popover absolute left-3 right-3 top-[calc(100%+6px)] z-30 max-h-[calc(100dvh-7rem)] w-auto max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-[6px] border border-hairline bg-elevated sm:left-auto sm:right-0 sm:w-[420px]"
    >
      <div className="flex items-center justify-between border-b border-hairline px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold text-ink">
            Instant Offline Demos
          </span>
          <span className="rounded-[4px] border border-warn/40 bg-warn/12 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-warn">
            $0 · Replay
          </span>
        </div>
        <kbd className="rounded-[4px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
          Esc
        </kbd>
      </div>

      <div className="divide-y divide-hairline">
        {presets.map((preset) => (
          <div key={preset.id} className="px-3 py-3 transition-colors duration-150 hover:bg-surface-hover/60">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-ink">
                {preset.label}
              </span>
              <span className="shrink-0 rounded-[4px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                {preset.mode === 'mode1' ? 'Single Answer' : 'Multi-Step · DAG'}
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
              {preset.summary}
            </p>
            <div className="mt-2.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => onLoad(preset)}
                aria-label={`Load Prompt — ${preset.label}`}
                className="rounded-[5px] border border-hairline bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
              >
                Load Prompt
              </button>
              <button
                type="button"
                onClick={() => onRun(preset)}
                aria-label={`Run Demo — ${preset.label}`}
                className="inline-flex items-center gap-1.5 rounded-[5px] border border-warn/60 bg-warn/12 px-2.5 py-1 text-[11px] font-medium text-warn transition-colors duration-150 hover:border-warn hover:bg-warn/20 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn"
              >
                <span>Run Demo</span>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  className="h-2.5 w-2.5 translate-x-[1px]"
                >
                  <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8 5.25a.75.75 0 0 1 0 1.28l-8 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
                </svg>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
