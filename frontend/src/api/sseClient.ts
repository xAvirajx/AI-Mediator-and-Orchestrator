import type {
  HealthResponse,
  IntentSpec,
  MediatorResult,
  Mode1MediateRequest,
  Mode1SSEHandlers,
  Mode2PlanRequest,
  Mode2PlanResponse,
  ModelInfo,
  ToolsRegistryResponse,
} from '../types/contracts'

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/v1/health')
  if (!res.ok) throw new Error(`Health check failed: HTTP ${res.status}`)
  return res.json() as Promise<HealthResponse>
}

export async function fetchModels(refresh = false): Promise<ModelInfo[]> {
  const res = await fetch(`/api/v1/models?refresh=${refresh ? 'true' : 'false'}`)
  if (!res.ok) throw new Error(`Models fetch failed: HTTP ${res.status}`)
  const data = (await res.json()) as { models: ModelInfo[] }
  return data.models
}

export async function fetchToolsRegistry(): Promise<ToolsRegistryResponse> {
  const res = await fetch('/api/v1/tools')
  if (!res.ok) throw new Error(`Tools registry fetch failed: HTTP ${res.status}`)
  return res.json() as Promise<ToolsRegistryResponse>
}

export async function postMode2Plan(
  body: Mode2PlanRequest,
  signal?: AbortSignal,
): Promise<Mode2PlanResponse> {
  const res = await fetch('/api/v1/mode2/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const errBody = (await res.json()) as { detail?: string }
      if (errBody.detail) detail = errBody.detail
    } catch {
      // Keep status fallback.
    }
    throw new Error(detail)
  }
  return res.json() as Promise<Mode2PlanResponse>
}

export async function streamMode1Mediate(
  body: Mode1MediateRequest,
  handlers: Mode1SSEHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/v1/mode1/mediate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok || !res.body) {
    throw new Error(`Stream request failed: HTTP ${res.status}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  const dispatch = (rawEvent: string) => {
    let eventName = 'message'
    const dataLines: string[] = []
    for (const line of rawEvent.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (dataLines.length === 0) return
    const parsed = JSON.parse(dataLines.join('\n')) as unknown

    switch (eventName) {
      case 'run_started':
        handlers.onRunStarted?.(
          parsed as {
            run_id: string
            executor_model: string
            served_from_replay: boolean
          },
        )
        break
      case 'stage_update':
        handlers.onStageUpdate?.(parsed as { stage: string; message: string })
        break
      case 'intent_spec':
        handlers.onIntentSpec?.(parsed as IntentSpec)
        break
      case 'token_delta':
        handlers.onTokenDelta?.(parsed as { delta: string })
        break
      case 'run_finished':
        handlers.onRunFinished?.(parsed as MediatorResult)
        break
      case 'run_error':
        handlers.onRunError?.(parsed as { error_type: string; message: string })
        break
      default:
        break
    }
  }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const parts = buffer.split(/\r?\n\r?\n/)
    buffer = parts.pop() ?? ''
    for (const part of parts) {
      if (part.trim()) dispatch(part)
    }
  }

  if (buffer.trim()) {
    dispatch(buffer)
  }
}
