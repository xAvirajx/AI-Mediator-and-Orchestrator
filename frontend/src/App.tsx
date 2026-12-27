import { useEffect, useState } from 'react'
import { fetchHealth, fetchModels } from './api/sseClient'
import { Mode1Workspace } from './components/Mode1Workspace'
import { Mode2Workspace } from './components/Mode2Workspace'
import { TopBar, type ActiveMode } from './components/TopBar'
import type { ModelInfo } from './types/contracts'

const DEFAULT_MODEL = 'nim:qwen/qwen4-35b-a3b'

export function App() {
  const [activeMode, setActiveMode] = useState<ActiveMode>('mode1')
  const [models, setModels] = useState<ModelInfo[]>([])
  const [selectedModel, setSelectedModel] = useState(DEFAULT_MODEL)
  const [replayMode, setReplayMode] = useState(true)
  const [providersConfigured, setProvidersConfigured] = useState<string[]>([])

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
        <Mode1Workspace selectedModel={selectedModel} replayMode={replayMode} />
      ) : (
        <Mode2Workspace selectedModel={selectedModel} replayMode={replayMode} />
      )}
    </div>
  )
}

export default App
