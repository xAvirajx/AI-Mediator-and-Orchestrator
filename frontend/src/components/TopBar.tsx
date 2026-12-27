import type { ModelInfo } from '../types/contracts'

export type ActiveMode = 'mode1' | 'mode2'

interface TopBarProps {
  activeMode: ActiveMode
  onSelectMode: (mode: ActiveMode) => void
  models: ModelInfo[]
  selectedModel: string
  onSelectModel: (modelId: string) => void
  replayMode: boolean
  onToggleReplay: () => void
  providersConfigured: string[]
}

export function TopBar({
  activeMode,
  onSelectMode,
  models,
  selectedModel,
  onSelectModel,
  replayMode,
  onToggleReplay,
  providersConfigured,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-10 border-b border-[#262F3D] bg-[#0B0D10]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="flex h-7 w-7 items-center justify-center rounded border border-[#10B981]/40 bg-[#10B981]/10">
            <span className="h-2.5 w-2.5 rounded-full bg-[#10B981]" />
          </div>
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-sm font-semibold tracking-tight text-[#F3F5F8]">
              AI Verification Mediator
            </h1>
            <span className="hidden rounded border border-[#262F3D] bg-[#12161C] px-1.5 py-0.5 font-mono text-[10px] text-[#9AA4B2] sm:inline">
              {activeMode === 'mode1' ? 'MODE 1 · SLICE 2' : 'MODE 2 · SLICE 3'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Workspace mode"
            className="inline-flex rounded border border-[#262F3D] bg-[#12161C] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'mode1'}
              onClick={() => onSelectMode('mode1')}
              className={`rounded-sm px-2.5 py-1 font-mono text-[11px] font-medium transition-colors duration-150 ${
                activeMode === 'mode1'
                  ? 'bg-[#1B212B] text-[#10B981]'
                  : 'text-[#9AA4B2] hover:text-[#F3F5F8]'
              }`}
            >
              Mode 1
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMode === 'mode2'}
              onClick={() => onSelectMode('mode2')}
              className={`rounded-sm px-2.5 py-1 font-mono text-[11px] font-medium transition-colors duration-150 ${
                activeMode === 'mode2'
                  ? 'bg-[#1B212B] text-[#10B981]'
                  : 'text-[#9AA4B2] hover:text-[#F3F5F8]'
              }`}
            >
              Mode 2 DAG
            </button>
          </div>

          <label className="sr-only" htmlFor="executor-model-select">
            Executor model
          </label>
          <select
            id="executor-model-select"
            value={selectedModel}
            onChange={(e) => onSelectModel(e.target.value)}
            className="max-w-[200px] rounded border border-[#262F3D] bg-[#12161C] px-2.5 py-1.5 font-mono text-xs text-[#F3F5F8] transition-colors duration-150 hover:border-[#3A4659] focus:border-[#10B981] focus:outline-none sm:max-w-[240px]"
          >
            {models.length === 0 ? (
              <option value={selectedModel}>{selectedModel}</option>
            ) : (
              models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id} {m.active ? '●' : '(key unset)'}
                </option>
              ))
            )}
          </select>

          <button
            type="button"
            role="switch"
            aria-checked={replayMode}
            onClick={onToggleReplay}
            className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 font-mono text-[11px] font-medium transition-colors duration-150 ${
              replayMode
                ? 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]'
                : 'border-[#262F3D] bg-[#12161C] text-[#9AA4B2] hover:bg-[#1B212B] hover:text-[#F3F5F8]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                replayMode ? 'bg-[#F59E0B]' : 'bg-[#667085]'
              }`}
            />
            {replayMode ? 'REPLAY ON' : 'Replay Mode'}
          </button>

          {!replayMode && providersConfigured.length === 0 && (
            <span className="hidden font-mono text-[10px] text-[#F59E0B] lg:inline">
              no keys
            </span>
          )}
        </div>
      </div>
    </header>
  )
}
