import { useEffect, useState } from 'react'
import { fetchHealth, fetchModels } from './api/sseClient'
import { Mode1Workspace } from './components/Mode1Workspace'
import { TopBar } from './components/TopBar'
import type { ModelInfo } from './types/contracts'

const DEFAULT_MODEL = 'nim:qwen/qwen4-35b-a3b'

export function App() {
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
        models={models}
        selectedModel={selectedModel}
        onSelectModel={setSelectedModel}
        replayMode={replayMode}
        onToggleReplay={() => setReplayMode((prev) => !prev)}
        providersConfigured={providersConfigured}
      />
      <Mode1Workspace selectedModel={selectedModel} replayMode={replayMode} />
    </div>
  )
}

export default App
