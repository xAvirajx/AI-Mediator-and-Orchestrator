import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { fetchByokProviders, fetchHealth, fetchModels } from './api/sseClient'
import { ApiKeysModal } from './components/ApiKeysModal'
import { Mode1Workspace } from './components/Mode1Workspace'
import { Mode2Workspace } from './components/Mode2Workspace'
import { TopBar, type ActiveMode, type DemoPreset } from './components/TopBar'
import { TutorialOverlay } from './components/TutorialOverlay'
import { WelcomeModal } from './components/WelcomeModal'
import type {
  ByokProviderInfo,
  ByokStoredEntry,
  HealthResponse,
  ModelInfo,
  WorkflowRunState,
} from './types/contracts'
import {
  clearAllByokEntries,
  isByokModelId,
  loadByokEntries,
  removeByokEntry,
  saveByokEntry,
} from './utils/byokStore'
import {
  getCurrentTheme,
  toggleThemeWithReveal,
  type Theme,
} from './utils/theme'

const DEFAULT_MODEL = 'google:gemini-3.5-flash-lite'
const ACTIVE_RUN_STORAGE_KEY = 'mediator_active_mode2_run_id'
const TUTORIAL_SEEN_KEY = 'ai_mediator_tutorial_seen'

const DEMO_PRESETS: DemoPreset[] = [
  {
    id: 'preset1_mode1_bug_trap',
    mode: 'mode1',
    label: 'Preset 1: Monty Self-Fix',
    summary:
      'Catches a real Python bug in the safe code sandbox (pydantic-monty ty) and shows the exact before/after fix.',
    promptText:
      'Write a typed Python function moving_average(values: list[float], window: int) -> list[float] using stdlib only, raising ValueError on invalid window, with a self-check assertion.',
  },
  {
    id: 'preset2_mode1_rollback_contract',
    mode: 'mode1',
    label: 'Preset 2: Cross-Family Rollback',
    summary:
      'Tests a strict JSON rule with a second AI family and shows the Rollback Gate keeping the better draft.',
    promptText:
      'Return a strict JSON incident triage summary with severity, root_cause, failover_used, and action_items (no markdown fences).',
  },
  {
    id: 'preset3_mode2_mvp_stack',
    mode: 'mode2',
    label: 'Preset 3: $0/mo MVP Stack DAG',
    summary:
      'Builds a multi-tool plan mixing automatic steps and manual console steps, saved safely across page refreshes (?run_id=).',
    promptText:
      'Plan a $0/mo MVP deployment stack comparing AWS Amplify Basic vs. Vercel + Supabase with Postgres, auth, and hard cost caps.',
  },
]

function getInitialRunId(): string | null {
  try {
    const params = new URLSearchParams(window.location.search)
    return params.get('run_id')
  } catch {
    return null
  }
}

function getTutorialSeen(): boolean {
  try {
    return window.localStorage.getItem(TUTORIAL_SEEN_KEY) === '1'
  } catch {
    return false
  }
}

function markTutorialSeen(): void {
  try {
    window.localStorage.setItem(TUTORIAL_SEEN_KEY, '1')
  } catch {
    // Ignore storage restrictions.
  }
}

function clearRunIdFromUrl(): void {
  try {
    window.localStorage.removeItem(ACTIVE_RUN_STORAGE_KEY)
    const url = new URL(window.location.href)
    url.searchParams.delete('run_id')
    window.history.replaceState({}, '', url.toString())
  } catch {
    // Ignore storage/history restrictions.
  }
}

export function App() {
  const [initialRunId, setInitialRunId] = useState<string | null>(() => getInitialRunId())
  const [activeMode, setActiveMode] = useState<ActiveMode>(
    initialRunId ? 'mode2' : 'mode1',
  )
  const [health, setHealth] = useState<HealthResponse | null>(null)
  const [models, setModels] = useState<ModelInfo[]>([])
  const [selectedModel, setSelectedModel] = useState(DEFAULT_MODEL)
  const [byokProviders, setByokProviders] = useState<ByokProviderInfo[]>([])
  const [byokEntries, setByokEntries] = useState<ByokStoredEntry[]>(() => loadByokEntries())
  const [apiKeysOpen, setApiKeysOpen] = useState(false)
  const [replayMode, setReplayMode] = useState(false)
  const [providersConfigured, setProvidersConfigured] = useState<string[]>([])
  const [demoActive, setDemoActive] = useState(false)
  const [demoOpen, setDemoOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [tutorialOpen, setTutorialOpen] = useState(false)
  const [tutorialSeen, setTutorialSeen] = useState<boolean>(() => getTutorialSeen())
  const [welcomeOpen, setWelcomeOpen] = useState<boolean>(
    () => !getTutorialSeen() && !getInitialRunId(),
  )
  const [theme, setTheme] = useState<Theme>(() => getCurrentTheme())
  const [resetNonce, setResetNonce] = useState(0)

  const [mode1PromptTrigger, setMode1PromptTrigger] = useState<{
    text: string
    nonce: number
    autoRun: boolean
    fixtureId?: string
  } | null>(null)
  const [escalatedGoal, setEscalatedGoal] = useState<{
    text: string
    nonce: number
  } | null>(null)
  const [presetMode2Trigger, setPresetMode2Trigger] = useState<{
    fixtureId: string
    goal: string
    nonce: number
  } | null>(null)

  const hydratedReplayRef = useRef<boolean>(false)
  const hadInitialUrlRunRef = useRef<boolean>(Boolean(getInitialRunId()))
  const nextTriggerNonceRef = useRef<number>(0)
  const metaFetchInFlightRef = useRef<boolean>(false)
  const modelsLoadedRef = useRef<boolean>(false)
  const healthLoadedRef = useRef<boolean>(false)

  const loadMeta = useCallback(async () => {
    if (metaFetchInFlightRef.current) return
    metaFetchInFlightRef.current = true
    try {
      const [healthResult, modelsResult, byokProvidersResult] = await Promise.allSettled([
        fetchHealth(),
        fetchModels(false),
        fetchByokProviders(),
      ])
      if (healthResult.status === 'fulfilled') {
        healthLoadedRef.current = true
        setHealth(healthResult.value)
        setProvidersConfigured(healthResult.value.providers_configured)
      }
      if (byokProvidersResult.status === 'fulfilled') {
        setByokProviders(byokProvidersResult.value)
      }
      if (modelsResult.status === 'fulfilled') {
        const modelList = modelsResult.value
        if (modelList.length > 0) {
          modelsLoadedRef.current = true
          setModels(modelList)
          setSelectedModel((prev) =>
            isByokModelId(prev)
              ? prev
              : modelList.some((m) => m.id === prev)
                ? prev
                : modelList.some((m) => m.id === DEFAULT_MODEL)
                  ? DEFAULT_MODEL
                  : modelList[0].id,
          )
        }
      }
    } finally {
      metaFetchInFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    void loadMeta()
    let attempts = 0
    const interval = window.setInterval(() => {
      if (modelsLoadedRef.current && healthLoadedRef.current) {
        window.clearInterval(interval)
        return
      }
      attempts += 1
      if (attempts > 10) {
        window.clearInterval(interval)
        return
      }
      void loadMeta()
    }, 3000)
    const handleFocus = () => {
      if (!modelsLoadedRef.current || !healthLoadedRef.current) {
        void loadMeta()
      }
    }
    window.addEventListener('focus', handleFocus)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', handleFocus)
    }
  }, [loadMeta])

  const handleSelectMode = (mode: ActiveMode) => {
    if (mode === 'mode1') {
      setInitialRunId(null)
      hadInitialUrlRunRef.current = false
      clearRunIdFromUrl()
    }
    setActiveMode(mode)
  }

  const handleHydratedRun = useCallback((state: WorkflowRunState) => {
    hydratedReplayRef.current = state.served_from_replay
    setReplayMode(state.served_from_replay)
    if (state.served_from_replay) {
      setDemoActive(true)
    }
  }, [])

  const handleEscalateToMode2 = (promptText: string) => {
    setInitialRunId(null)
    hadInitialUrlRunRef.current = false
    clearRunIdFromUrl()
    const nonce = ++nextTriggerNonceRef.current
    setEscalatedGoal({
      text: promptText,
      nonce,
    })
    setActiveMode('mode2')
  }

  const handleRunPreset = (preset: DemoPreset) => {
    setReplayMode(true)
    setDemoActive(true)
    hydratedReplayRef.current = true
    const nonce = ++nextTriggerNonceRef.current

    if (preset.mode === 'mode1') {
      setInitialRunId(null)
      hadInitialUrlRunRef.current = false
      clearRunIdFromUrl()
      setActiveMode('mode1')
      setMode1PromptTrigger({
        text: preset.promptText,
        nonce,
        autoRun: true,
        fixtureId: preset.id,
      })
      return
    }

    setInitialRunId(null)
    hadInitialUrlRunRef.current = false
    clearRunIdFromUrl()
    setPresetMode2Trigger({
      fixtureId: preset.id,
      goal: preset.promptText,
      nonce,
    })
    setActiveMode('mode2')
  }

  const handleLoadPresetPrompt = (preset: DemoPreset) => {
    setDemoActive(true)
    const nonce = ++nextTriggerNonceRef.current
    if (preset.mode === 'mode1') {
      setInitialRunId(null)
      hadInitialUrlRunRef.current = false
      clearRunIdFromUrl()
      setActiveMode('mode1')
      setMode1PromptTrigger({
        text: preset.promptText,
        nonce,
        autoRun: false,
      })
      return
    }

    setInitialRunId(null)
    hadInitialUrlRunRef.current = false
    clearRunIdFromUrl()
    setEscalatedGoal({
      text: preset.promptText,
      nonce,
    })
    setActiveMode('mode2')
  }

  const handleCustomPromptEdit = useCallback(() => {
    setDemoActive(false)
    setReplayMode(false)
    hydratedReplayRef.current = false
    hadInitialUrlRunRef.current = false
    setInitialRunId(null)
    setMode1PromptTrigger(null)
    setPresetMode2Trigger(null)
    clearRunIdFromUrl()
  }, [])

  const handleDisableReplay = useCallback(() => {
    setReplayMode(false)
    setDemoActive(false)
    hydratedReplayRef.current = false
  }, [])

  const handleExitDemo = useCallback(() => {
    setDemoActive(false)
    hydratedReplayRef.current = false
    hadInitialUrlRunRef.current = false
    setInitialRunId(null)
    setMode1PromptTrigger(null)
    setEscalatedGoal(null)
    setPresetMode2Trigger(null)
    clearRunIdFromUrl()
    setReplayMode(false)
    setResetNonce((prev) => prev + 1)
  }, [])

  const handleSelectModel = useCallback((modelId: string) => {
    setSelectedModel(modelId)
    if (isByokModelId(modelId)) {
      setReplayMode(false)
      setDemoActive(false)
      hydratedReplayRef.current = false
    }
  }, [])

  const handleSaveByokEntry = useCallback((entry: ByokStoredEntry) => {
    const updated = saveByokEntry(entry)
    setByokEntries(updated)
    setSelectedModel(entry.id)
    setReplayMode(false)
    setDemoActive(false)
    hydratedReplayRef.current = false
  }, [])

  const handleRemoveByokEntry = useCallback(
    (id: string) => {
      const updated = removeByokEntry(id)
      setByokEntries(updated)
      setSelectedModel((prev) =>
        prev === id
          ? models.some((m) => m.id === DEFAULT_MODEL)
            ? DEFAULT_MODEL
            : models[0]?.id ?? DEFAULT_MODEL
          : prev,
      )
    },
    [models],
  )

  const handleClearAllByok = useCallback(() => {
    clearAllByokEntries()
    setByokEntries([])
    setSelectedModel((prev) =>
      isByokModelId(prev)
        ? models.some((m) => m.id === DEFAULT_MODEL)
          ? DEFAULT_MODEL
          : models[0]?.id ?? DEFAULT_MODEL
        : prev,
    )
  }, [models])

  const activeByok = byokEntries.find((e) => e.id === selectedModel) ?? null

  const openJudgeDemo = useCallback(() => {
    setWelcomeOpen(false)
    setGuideOpen(false)
    setTutorialOpen(false)
    setDemoOpen(true)
  }, [])

  const openGuide = useCallback(() => {
    setWelcomeOpen(false)
    setDemoOpen(false)
    setTutorialOpen(false)
    setGuideOpen(true)
  }, [])

  const openTutorial = useCallback(() => {
    setWelcomeOpen(false)
    setDemoOpen(false)
    setGuideOpen(false)
    setTutorialOpen(true)
  }, [])

  const handleSkipWelcome = useCallback(() => {
    markTutorialSeen()
    setTutorialSeen(true)
    setWelcomeOpen(false)
  }, [])

  const closeTutorial = useCallback((shouldMarkSeen: boolean) => {
    setTutorialOpen(false)
    if (shouldMarkSeen) {
      markTutorialSeen()
      setTutorialSeen(true)
    }
  }, [])

  const dismissTutorialNudge = useCallback(() => {
    markTutorialSeen()
    setTutorialSeen(true)
  }, [])

  const handleTryDemoFromTutorial = useCallback(() => {
    markTutorialSeen()
    setTutorialSeen(true)
    setTutorialOpen(false)
    setGuideOpen(false)
    setDemoOpen(true)
  }, [])

  const handleToggleTheme = useCallback((originEl: HTMLElement | null) => {
    const nextTheme: Theme = getCurrentTheme() === 'dark' ? 'light' : 'dark'
    toggleThemeWithReveal(nextTheme, originEl, (resolved) => {
      flushSync(() => {
        setTheme(resolved)
      })
    })
  }, [])

  const mode1PresetPrompts = DEMO_PRESETS.filter((p) => p.mode === 'mode1').map(
    (p) => p.promptText,
  )
  const mode2PresetPrompts = DEMO_PRESETS.filter((p) => p.mode === 'mode2').map(
    (p) => p.promptText,
  )

  return (
    <div className="flex min-h-dvh w-full flex-col overflow-x-hidden bg-canvas text-ink lg:h-dvh lg:w-screen lg:overflow-hidden">
      <TopBar
        activeMode={activeMode}
        onSelectMode={handleSelectMode}
        models={models}
        selectedModel={selectedModel}
        onSelectModel={handleSelectModel}
        onEnsureModelsLoaded={() => void loadMeta()}
        byokEntries={byokEntries}
        byokProviders={byokProviders}
        onOpenApiKeys={() => setApiKeysOpen(true)}
        replayMode={replayMode}
        onToggleReplay={() => setReplayMode((prev) => !prev)}
        providersConfigured={providersConfigured}
        presets={DEMO_PRESETS}
        demoOpen={demoOpen}
        onDemoOpenChange={setDemoOpen}
        guideOpen={guideOpen}
        onGuideOpenChange={setGuideOpen}
        tutorialOpen={tutorialOpen}
        onOpenTutorial={openTutorial}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onRunPreset={handleRunPreset}
        onLoadPresetPrompt={handleLoadPresetPrompt}
      />

      {activeMode === 'mode1' ? (
        <Mode1Workspace
          selectedModel={selectedModel}
          activeByok={activeByok}
          replayMode={replayMode}
          demoActive={demoActive}
          demoPresetPrompts={mode1PresetPrompts}
          health={health}
          resetNonce={resetNonce}
          showTutorialNudge={!tutorialSeen && !welcomeOpen}
          promptTrigger={mode1PromptTrigger}
          onPromptTriggerConsumed={() => setMode1PromptTrigger(null)}
          onEnableReplay={() => setReplayMode(true)}
          onDisableReplay={handleDisableReplay}
          onCustomPromptEdit={handleCustomPromptEdit}
          onExitDemo={handleExitDemo}
          onEscalateToMode2={handleEscalateToMode2}
          onOpenJudgeDemo={openJudgeDemo}
          onOpenGuide={openGuide}
          onStartTutorial={openTutorial}
          onDismissTutorialNudge={dismissTutorialNudge}
        />
      ) : (
        <Mode2Workspace
          selectedModel={selectedModel}
          activeByok={activeByok}
          replayMode={replayMode}
          demoActive={demoActive}
          demoPresetPrompts={mode2PresetPrompts}
          resetNonce={resetNonce}
          initialGoal={escalatedGoal}
          initialRunId={initialRunId}
          presetTrigger={presetMode2Trigger}
          onPresetConsumed={() => setPresetMode2Trigger(null)}
          onDisableReplay={handleDisableReplay}
          onCustomPromptEdit={handleCustomPromptEdit}
          onExitDemo={handleExitDemo}
          onRunIdChange={setInitialRunId}
          onHydratedRun={handleHydratedRun}
        />
      )}

      <WelcomeModal
        open={welcomeOpen}
        onStartTutorial={openTutorial}
        onSkip={handleSkipWelcome}
      />

      <TutorialOverlay
        open={tutorialOpen}
        onClose={closeTutorial}
        onTryDemo={handleTryDemoFromTutorial}
        onOpenGuide={openGuide}
      />

      <ApiKeysModal
        open={apiKeysOpen}
        providers={byokProviders}
        entries={byokEntries}
        selectedModel={selectedModel}
        onClose={() => setApiKeysOpen(false)}
        onSaveEntry={handleSaveByokEntry}
        onRemoveEntry={handleRemoveByokEntry}
        onClearAll={handleClearAllByok}
      />
    </div>
  )
}

export default App
