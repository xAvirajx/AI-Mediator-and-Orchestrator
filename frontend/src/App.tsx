import { useEffect, useState } from 'react'
import { fetchHealth, fetchModels } from './api/sseClient'
import { Mode1Workspace } from './components/Mode1Workspace'
import { Mode2Workspace } from './components/Mode2Workspace'
import { TopBar, type ActiveMode } from './components/TopBar'
import type { ModelInfo } from './types/contracts'

const DEFAULT_MODEL = 'nim:qwen/qwen4-35b-a3b'
const ACTIVE_RUN_STORAGE_KEY = 'mediator_active_mode2_run_id'

function getInitialRunId(): string | null {
  try {
    const params = new URLSearchParams(window.location.search)
    const fromUrl = params.get('run_id')
    if (fromUrl) return fromUrl
    return window.localStorage.getItem(ACTIVE_RUN_STORAGE_KEY)
  } catch {
    return null
  }
}

export function App() {
  const [initialRunId, setInitialRunId] = useState<string | null>(() => getInitialRunId())
  const [activeMode, setActiveMode] = useState<ActiveMode>(
    initialRunId ? 'mode2' : 'mode1',
  )
  const [models, setModels] = useState<ModelInfo[]>([])
  const [selectedModel, setSelectedModel] = useState(DEFAULT_MODEL)
  const [replayMode, setReplayMode] = useState(true)
  const [providersConfigured, setProvidersConfigured] = useState<string[]>([])
  const [escalatedGoal, setEscalatedGoal] = useState<{
    text: string
    nonce: number
  } | null>(null)
  const [presetMode2Trigger, setPresetMode2Trigger] = useState<{
    fixtureId: string
    goal: string
    nonce: number
  } | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const [health, modelList] = await Promise.all([
          fetchHealth(),
          fetchModels(false),
        ])
        if (!active) return
        setProvidersConfigured(health.providers_configured)
        setModels(modelList)
        if (health.providers_configured.length > 0) {
          setReplayMode(false)
        }
        if (modelList.length > 0 && !modelList.some((m) => m.id === DEFAULT_MODEL)) {
          setSelectedModel(modelList[0].id)
        }
      } catch {
        // Keep Replay Mode default if backend is not yet reachable.
      }
    })()
    return () => {
      active = false
    }
  }, [])

  const handleEscalateToMode2 = (promptText: string) => {
    setInitialRunId(null)
    try {
      window.localStorage.removeItem(ACTIVE_RUN_STORAGE_KEY)
      const url = new URL(window.location.href)
      url.searchParams.delete('run_id')
      window.history.replaceState({}, '', url.toString())
    } catch {
      // Ignore storage/history restrictions.
    }
    setEscalatedGoal((prev) => ({
      text: promptText,
      nonce: (prev?.nonce ?? 0) + 1,
    }))
    setActiveMode('mode2')
  }

  const handleLaunchMode2Preset = (fixtureId: string, goalText: string) => {
    setReplayMode(true)
    setInitialRunId(null)
    try {
      window.localStorage.removeItem(ACTIVE_RUN_STORAGE_KEY)
      const url = new URL(window.location.href)
      url.searchParams.delete('run_id')
      window.history.replaceState({}, '', url.toString())
    } catch {
      // Ignore storage/history restrictions.
    }
    setPresetMode2Trigger((prev) => ({
      fixtureId,
      goal: goalText,
      nonce: (prev?.nonce ?? 0) + 1,
    }))
    setActiveMode('mode2')
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0D10] text-[#F3F5F8]">
      <TopBar
        activeMode={activeMode}
        onSelectMode={setActiveMode}
        models={models}
        selectedModel={selectedModel}
        onSelectModel={setSelectedModel}
        replayMode={replayMode}
        onToggleReplay={() => setReplayMode((prev) => !prev)}
        providersConfigured={providersConfigured}
      />
      {activeMode === 'mode1' ? (
        <Mode1Workspace
          selectedModel={selectedModel}
          replayMode={replayMode}
          onEnableReplay={() => setReplayMode(true)}
          onEscalateToMode2={handleEscalateToMode2}
          onLaunchMode2Preset={handleLaunchMode2Preset}
        />
      ) : (
        <Mode2Workspace
          selectedModel={selectedModel}
          replayMode={replayMode}
          initialGoal={escalatedGoal}
          initialRunId={initialRunId}
          presetTrigger={presetMode2Trigger}
          onPresetConsumed={() => setPresetMode2Trigger(null)}
          onRunIdChange={setInitialRunId}
        />
      )}
    </div>
  )
}

export default App
