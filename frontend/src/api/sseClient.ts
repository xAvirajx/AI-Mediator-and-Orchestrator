import type {
  ByokProviderInfo,
  ByokStoredEntry,
  ByokTestResponse,
  ConnectorType,
  HealthResponse,
  HandoffPacket,
  IntentSpec,
  McpDiscoverResponse,
  MediatorResult,
  Mode1MediateRequest,
  Mode1SSEHandlers,
  Mode2ApproveConnectorRequest,
  Mode2PlanRequest,
  Mode2PlanResponse,
  Mode2ResumeRequest,
  Mode2SSEHandlers,
  ModelInfo,
  NodeStatus,
  ToolsRegistryResponse,
  VerificationReport,
  WorkflowRunState,
} from '../types/contracts'
import { toByokHeaders } from '../utils/byokStore'

async function extractErrorDetail(res: Response): Promise<string> {
  let detail = `HTTP ${res.status}`
  try {
    const rawText = await res.text()
    if (!rawText.trim()) return detail
    try {
      const errBody = JSON.parse(rawText) as { detail?: unknown }
      if (typeof errBody.detail === 'string' && errBody.detail.trim()) {
        return errBody.detail
      }
      if (Array.isArray(errBody.detail) && errBody.detail.length > 0) {
        return errBody.detail
          .map((item) =>
            typeof item === 'object' && item !== null && 'msg' in item
              ? String((item as { msg: unknown }).msg)
              : String(item),
          )
          .join('; ')
      }
    } catch {
      return `HTTP ${res.status}: ${rawText.trim().slice(0, 240)}`
    }
  } catch {
    // Keep HTTP status fallback.
  }
  return detail
}

async function consumeSSEStream(
  res: Response,
  onEvent: (eventName: string, payload: unknown) => void,
): Promise<void> {
  if (!res.ok || !res.body) {
    throw new Error(await extractErrorDetail(res))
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
    onEvent(eventName, parsed)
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

function dispatchMode2Event(
  eventName: string,
  parsed: unknown,
  handlers: Mode2SSEHandlers,
): void {
  switch (eventName) {
    case 'run_started':
      handlers.onRunStarted?.(
        parsed as {
          run_id: string
          status: string
          served_from_replay: boolean
        },
      )
      break
    case 'node_status':
      handlers.onNodeStatus?.(
        parsed as {
          run_id: string
          node_id: string
          status: NodeStatus
          retries_used?: number
          latency_ms?: number
          error_message?: string | null
        },
      )
      break
    case 'token_delta':
      handlers.onTokenDelta?.(
        parsed as {
          run_id: string
          node_id: string
          delta: string
        },
      )
      break
    case 'node_verified':
      handlers.onNodeVerified?.(
        parsed as {
          run_id: string
          node_id: string
          status: NodeStatus
          verified_output: string
          verification_report: VerificationReport
          retries_used: number
          latency_ms: number
        },
      )
      break
    case 'handoff_interrupt':
      handlers.onHandoffInterrupt?.(parsed as HandoffPacket)
      break
    case 'handoff_validating':
      handlers.onHandoffValidating?.(
        parsed as {
          run_id: string
          node_id: string
          interrupt_id: string
        },
      )
      break
    case 'handoff_validation_warning':
      handlers.onHandoffValidationWarning?.(
        parsed as {
          run_id: string
          node_id: string
          interrupt_id: string
          message: string
          verification_report: VerificationReport
        },
      )
      break
    case 'connector_executed':
      handlers.onConnectorExecuted?.(
        parsed as {
          run_id: string
          node_id: string
          connector_type: ConnectorType
          action: string
          endpoint: string
          protocol_version?: string | null
          include_instructions: false
          byte_length: number
        },
      )
      break
    case 'run_finished':
      handlers.onRunFinished?.(parsed as WorkflowRunState)
      break
    case 'run_error':
      handlers.onRunError?.(
        parsed as {
          run_id?: string
          node_id?: string
          error_type: string
          message: string
        },
      )
      break
    default:
      break
  }
}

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

export async function fetchByokProviders(): Promise<ByokProviderInfo[]> {
  const res = await fetch('/api/v1/byok/providers')
  if (!res.ok) throw new Error(`BYOK providers fetch failed: HTTP ${res.status}`)
  const data = (await res.json()) as { providers: ByokProviderInfo[] }
  return data.providers
}

export async function testByokKey(params: {
  provider: string
  apiKey: string
  modelId: string
  baseUrl?: string
}): Promise<ByokTestResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-User-API-Key': params.apiKey.trim(),
    'X-User-Provider': params.provider.trim().toLowerCase(),
  }
  if (params.provider === 'custom_openai_compatible' && params.baseUrl?.trim()) {
    headers['X-User-Base-URL'] = params.baseUrl.trim()
  }
  const res = await fetch('/api/v1/byok/test', {
    method: 'POST',
    headers,
    body: JSON.stringify({ model_id: params.modelId.trim() }),
  })
  if (!res.ok) {
    throw new Error(await extractErrorDetail(res))
  }
  return res.json() as Promise<ByokTestResponse>
}

export async function fetchToolsRegistry(): Promise<ToolsRegistryResponse> {
  const res = await fetch('/api/v1/tools')
  if (!res.ok) throw new Error(`Tools registry fetch failed: HTTP ${res.status}`)
  return res.json() as Promise<ToolsRegistryResponse>
}

export async function recordReplayFixture(
  runId: string,
  label: string,
): Promise<{ cache_key: string; saved: boolean }> {
  const res = await fetch(`/api/v1/replay/record/${encodeURIComponent(runId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label }),
  })
  if (!res.ok) {
    throw new Error(await extractErrorDetail(res))
  }
  return res.json() as Promise<{ cache_key: string; saved: boolean }>
}

export async function postMode2Plan(
  body: Mode2PlanRequest,
  signal?: AbortSignal,
  byok?: ByokStoredEntry | null,
): Promise<Mode2PlanResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(body.replay_mode ? {} : toByokHeaders(byok)),
  }
  const res = await fetch('/api/v1/mode2/plan', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    throw new Error(await extractErrorDetail(res))
  }
  return res.json() as Promise<Mode2PlanResponse>
}

export async function getWorkflowRun(
  runId: string,
  signal?: AbortSignal,
): Promise<WorkflowRunState> {
  const res = await fetch(`/api/v1/mode2/runs/${encodeURIComponent(runId)}`, {
    signal,
  })
  if (!res.ok) {
    throw new Error(await extractErrorDetail(res))
  }
  return res.json() as Promise<WorkflowRunState>
}

export async function streamWorkflowRun(
  runId: string,
  body: { replay_mode?: boolean },
  handlers: Mode2SSEHandlers,
  signal?: AbortSignal,
  byok?: ByokStoredEntry | null,
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(body.replay_mode ? {} : toByokHeaders(byok)),
  }
  const res = await fetch(`/api/v1/mode2/runs/${encodeURIComponent(runId)}/stream`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  })
  await consumeSSEStream(res, (eventName, parsed) => {
    dispatchMode2Event(eventName, parsed, handlers)
  })
}

export async function resumeWorkflowNode(
  runId: string,
  nodeId: string,
  body: Mode2ResumeRequest,
  handlers: Mode2SSEHandlers,
  signal?: AbortSignal,
  byok?: ByokStoredEntry | null,
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(body.replay_mode ? {} : toByokHeaders(byok)),
  }
  const res = await fetch(
    `/api/v1/mode2/runs/${encodeURIComponent(runId)}/nodes/${encodeURIComponent(nodeId)}/resume`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    },
  )
  await consumeSSEStream(res, (eventName, parsed) => {
    dispatchMode2Event(eventName, parsed, handlers)
  })
}

export async function discoverMcpTools(params: {
  url: string
  token?: string
  signal?: AbortSignal
}): Promise<McpDiscoverResponse> {
  const headers: Record<string, string> = {
    'X-Connector-Type': 'custom_mcp',
    'X-Connector-URL': params.url.trim(),
  }
  if (params.token?.trim()) {
    headers['X-Connector-Token'] = params.token.trim()
  }
  const res = await fetch('/api/v1/mode2/connectors/discover-mcp', {
    method: 'POST',
    headers,
    signal: params.signal,
  })
  if (!res.ok) {
    throw new Error(await extractErrorDetail(res))
  }
  return res.json() as Promise<McpDiscoverResponse>
}

export async function approveConnectorAndResume(
  runId: string,
  nodeId: string,
  body: Mode2ApproveConnectorRequest,
  credentials: { token?: string; url?: string },
  handlers: Mode2SSEHandlers,
  signal?: AbortSignal,
  byok?: ByokStoredEntry | null,
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Connector-Type': body.connector_type,
    ...(body.replay_mode ? {} : toByokHeaders(byok)),
  }
  if (credentials.token?.trim()) {
    headers['X-Connector-Token'] = credentials.token.trim()
  }
  if (body.connector_type === 'custom_mcp' && credentials.url?.trim()) {
    headers['X-Connector-URL'] = credentials.url.trim()
  }
  const res = await fetch(
    `/api/v1/mode2/runs/${encodeURIComponent(runId)}/nodes/${encodeURIComponent(nodeId)}/approve-connector`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    },
  )
  await consumeSSEStream(res, (eventName, parsed) => {
    dispatchMode2Event(eventName, parsed, handlers)
  })
}

export async function streamMode1Mediate(
  body: Mode1MediateRequest,
  handlers: Mode1SSEHandlers,
  signal?: AbortSignal,
  byok?: ByokStoredEntry | null,
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(body.replay_mode ? {} : toByokHeaders(byok)),
  }
  const res = await fetch('/api/v1/mode1/mediate', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  })
  await consumeSSEStream(res, (eventName, parsed) => {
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
  })
}
