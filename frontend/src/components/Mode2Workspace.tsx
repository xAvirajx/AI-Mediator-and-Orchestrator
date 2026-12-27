import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  ReactFlow,
  type Edge,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react'
import dagre from '@dagrejs/dagre'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  fetchToolsRegistry,
  getWorkflowRun,
  postMode2Plan,
  recordReplayFixture,
  resumeWorkflowNode,
  streamWorkflowRun,
} from '../api/sseClient'
import type {
  DAGNodeSpec,
  DAGPlan,
  HandoffPacket,
  NodeExecutionState,
  ToolRegistryEntry,
  WorkflowRunState,
} from '../types/contracts'
import { DAGNodeCard, type DAGCardNode } from './DAGNodeCard'
import { HandoffDrawer } from './HandoffDrawer'

// React Flow v13 rule: memoize nodeTypes at module scope.
const nodeTypes = {
  dagNode: DAGNodeCard,
}

const NODE_WIDTH = 248
const NODE_HEIGHT = 112
const ACTIVE_RUN_STORAGE_KEY = 'mediator_active_mode2_run_id'

const PRESET_MVP_GOAL =
  'Plan a $0/mo MVP deployment stack comparing AWS Amplify Basic vs. Vercel + Supabase with Postgres, auth, and hard cost caps.'

function persistActiveRunId(runId: string | null): void {
  try {
    const url = new URL(window.location.href)
    if (runId) {
      url.searchParams.set('run_id', runId)
      window.localStorage.setItem(ACTIVE_RUN_STORAGE_KEY, runId)
    } else {
      url.searchParams.delete('run_id')
      window.localStorage.removeItem(ACTIVE_RUN_STORAGE_KEY)
    }
    window.history.replaceState({}, '', url.toString())
  } catch {
    // Ignore storage/history failures in restricted browser contexts.
  }
}

function layoutPlanWithDagre(
  plan: DAGPlan,
  selectedNodeId: string | null,
  nodeStates: Record<string, NodeExecutionState>,
): { nodes: DAGCardNode[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: 'LR', ranksep: 64, nodesep: 36, marginx: 24, marginy: 24 })

  for (const spec of plan.nodes) {
    g.setNode(spec.node_id, { width: NODE_WIDTH, height: NODE_HEIGHT })
  }

  const edgeKeys = new Set<string>()
  const edgeSpecs: Array<{ source: string; target: string }> = []
  for (const e of plan.edges) {
    const key = `${e.source}->${e.target}`
    if (!edgeKeys.has(key)) {
      edgeKeys.add(key)
      edgeSpecs.push({ source: e.source, target: e.target })
      g.setEdge(e.source, e.target)
    }
  }
  for (const spec of plan.nodes) {
    for (const dep of spec.dependencies) {
      const key = `${dep}->${spec.node_id}`
      if (!edgeKeys.has(key)) {
        edgeKeys.add(key)
        edgeSpecs.push({ source: dep, target: spec.node_id })
        g.setEdge(dep, spec.node_id)
      }
    }
  }

  dagre.layout(g)

  const nodeById = new Map(plan.nodes.map((n) => [n.node_id, n]))
  const nodes: DAGCardNode[] = plan.nodes.map((spec) => {
    const pos = g.node(spec.node_id)
    const ns = nodeStates[spec.node_id]
    return {
      id: spec.node_id,
      type: 'dagNode',
      position: {
        x: (pos?.x ?? 0) - NODE_WIDTH / 2,
        y: (pos?.y ?? 0) - NODE_HEIGHT / 2,
      },
      data: {
        spec,
        isSelected: spec.node_id === selectedNodeId,
        status: ns?.status,
        latencyMs: ns?.latency_ms,
      },
      draggable: false,
      selectable: true,
    }
  })

  const edges: Edge[] = edgeSpecs.map((e) => {
    const targetNode = nodeById.get(e.target)
    const isHandoffEdge = targetNode?.execution_mode === 'guided_handoff'
    const stroke = isHandoffEdge ? '#F59E0B' : '#10B981'
    return {
      id: `${e.source}-${e.target}`,
      source: e.source,
      target: e.target,
      type: 'smoothstep',
      style: { stroke, strokeWidth: 1.5, opacity: 0.75 },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: stroke,
        width: 16,
        height: 16,
      },
    }
  })

  return { nodes, edges }
}

interface Mode2WorkspaceProps {
  selectedModel: string
  replayMode: boolean
  initialGoal?: { text: string; nonce: number } | null
  initialRunId?: string | null
  presetTrigger?: { fixtureId: string; goal: string; nonce: number } | null
  onPresetConsumed?: () => void
  onRunIdChange?: (runId: string | null) => void
  onHydratedRun?: (state: WorkflowRunState) => void
}

export function Mode2Workspace({
  selectedModel,
  replayMode,
  initialGoal,
  initialRunId,
  presetTrigger,
  onPresetConsumed,
  onRunIdChange,
  onHydratedRun,
}: Mode2WorkspaceProps) {
  const [goal, setGoal] = useState(initialGoal?.text || PRESET_MVP_GOAL)
  const [allowDiscovery, setAllowDiscovery] = useState(true)
  const [loading, setLoading] = useState(false)
  const [executing, setExecuting] = useState(false)
  const [validatingHandoff, setValidatingHandoff] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [handoffWarning, setHandoffWarning] = useState<string | null>(null)
  const [runState, setRunState] = useState<WorkflowRunState | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [nodes, setNodes] = useState<DAGCardNode[]>([])
  const [edges, setEdges] = useState<Edge[]>([])
  const [streamedBuffers, setStreamedBuffers] = useState<Record<string, string>>({})
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [drawerDismissed, setDrawerDismissed] = useState(false)
  const [registryTools, setRegistryTools] = useState<ToolRegistryEntry[]>([])
  const [showRegistry, setShowRegistry] = useState(false)
  const [recordingState, setRecordingState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  )
  const lastPresetNonceRef = useRef<number>(0)

  const plan = runState?.graph ?? null
  const activeHandoff: HandoffPacket | null = runState?.active_handoff ?? null
  const nodeStatesRef = useRef<Record<string, NodeExecutionState>>({})
  const selectedNodeIdRef = useRef<string | null>(null)
  const laidOutRunIdRef = useRef<string | null>(null)
  const hydratedRunIdRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  nodeStatesRef.current = runState?.node_states ?? {}
  selectedNodeIdRef.current = selectedNodeId

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (initialGoal?.text) {
      setGoal(initialGoal.text)
    }
  }, [initialGoal?.nonce, initialGoal?.text])

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const res = await fetchToolsRegistry()
        if (active) {
          setRegistryTools([...res.local_executable, ...res.external_closed])
        }
      } catch {
        // Registry panel stays empty until backend is reachable.
      }
    })()
    return () => {
      active = false
    }
  }, [])

  // Hydrate exact WorkflowRunState once per initialRunId on reload.
  useEffect(() => {
    if (!initialRunId || hydratedRunIdRef.current === initialRunId) return
    let active = true
    void (async () => {
      try {
        const hydrated = await getWorkflowRun(initialRunId)
        if (!active) return
        hydratedRunIdRef.current = initialRunId
        setRunState(hydrated)
        setGoal(hydrated.user_goal)
        setSelectedNodeId(
          hydrated.active_handoff?.node_id ?? hydrated.graph.nodes[0]?.node_id ?? null,
        )
        setDrawerDismissed(false)
        persistActiveRunId(hydrated.run_id)
        onHydratedRun?.(hydrated)
      } catch {
        if (active) {
          persistActiveRunId(null)
          onRunIdChange?.(null)
        }
      }
    })()
    return () => {
      active = false
    }
  }, [initialRunId, onHydratedRun, onRunIdChange])

  // Run Dagre layout ONCE per workflow run/plan identity — never on SSE status ticks.
  useEffect(() => {
    if (!runState || !plan) {
      laidOutRunIdRef.current = null
      setNodes([])
      setEdges([])
      return
    }
    if (laidOutRunIdRef.current === runState.run_id) return
    laidOutRunIdRef.current = runState.run_id
    const laidOut = layoutPlanWithDagre(
      plan,
      selectedNodeIdRef.current,
      nodeStatesRef.current,
    )
    setNodes(laidOut.nodes)
    setEdges(laidOut.edges)
  }, [runState, plan])

  // Patch live node statuses, latency, and selection without re-running Dagre layout.
  useEffect(() => {
    if (!runState) return
    setNodes((current) =>
      current.map((n) => {
        const ns = runState.node_states[n.id]
        const nextSelected = n.id === selectedNodeId
        if (
          n.data.isSelected === nextSelected &&
          n.data.status === ns?.status &&
          n.data.latencyMs === ns?.latency_ms
        ) {
          return n
        }
        return {
          ...n,
          data: {
            ...n.data,
            isSelected: nextSelected,
            status: ns?.status,
            latencyMs: ns?.latency_ms,
          },
        }
      }),
    )
  }, [runState?.node_states, runState, selectedNodeId])

  const onNodesChange: OnNodesChange<DAGCardNode> = useCallback((changes) => {
    setNodes((current) => changes.applyTo(current))
  }, [])

  const onEdgesChange: OnEdgesChange<Edge> = useCallback((changes) => {
    setEdges((current) => changes.applyTo(current))
  }, [])

  const selectedNode: DAGNodeSpec | null = useMemo(() => {
    if (!plan || !selectedNodeId) return null
    return plan.nodes.find((n) => n.node_id === selectedNodeId) ?? null
  }, [plan, selectedNodeId])

  const selectedNodeState: NodeExecutionState | null = useMemo(() => {
    if (!runState || !selectedNodeId) return null
    return runState.node_states[selectedNodeId] ?? null
  }, [runState, selectedNodeId])

  const buildSSEHandlers = () => ({
    onRunStarted: (data: { run_id: string; status: string; served_from_replay: boolean }) => {
      setRunState((prev) =>
        prev && prev.run_id === data.run_id
          ? { ...prev, status: 'RUNNING', served_from_replay: data.served_from_replay }
          : prev,
      )
    },
    onNodeStatus: (data: {
      run_id: string
      node_id: string
      status: NodeExecutionState['status']
      retries_used?: number
      latency_ms?: number
      error_message?: string | null
    }) => {
      setRunState((prev) => {
        if (!prev || prev.run_id !== data.run_id) return prev
        const existing = prev.node_states[data.node_id] ?? {
          node_id: data.node_id,
          status: 'PENDING' as const,
          raw_output: null,
          verified_output: null,
          verification_report: null,
          handoff_packet: null,
          user_handoff_input: null,
          retries_used: 0,
          latency_ms: 0,
          error_message: null,
        }
        return {
          ...prev,
          node_states: {
            ...prev.node_states,
            [data.node_id]: {
              ...existing,
              status: data.status,
              retries_used: data.retries_used ?? existing.retries_used,
              latency_ms: data.latency_ms ?? existing.latency_ms,
              error_message:
                data.error_message !== undefined ? data.error_message : existing.error_message,
            },
          },
        }
      })
      if (data.status === 'RUNNING' || data.status === 'AWAITING_HANDOFF') {
        setSelectedNodeId(data.node_id)
      }
    },
    onTokenDelta: (data: { run_id: string; node_id: string; delta: string }) => {
      setStreamedBuffers((prev) => ({
        ...prev,
        [data.node_id]: (prev[data.node_id] ?? '') + data.delta,
      }))
    },
    onNodeVerified: (data: {
      run_id: string
      node_id: string
      status: NodeExecutionState['status']
      verified_output: string
      verification_report: NonNullable<NodeExecutionState['verification_report']>
      retries_used: number
      latency_ms: number
    }) => {
      setHandoffWarning(null)
      setRunState((prev) => {
        if (!prev || prev.run_id !== data.run_id) return prev
        const existing = prev.node_states[data.node_id]
        return {
          ...prev,
          active_handoff:
            prev.active_handoff?.node_id === data.node_id ? null : prev.active_handoff,
          node_states: {
            ...prev.node_states,
            [data.node_id]: {
              node_id: data.node_id,
              status: data.status,
              raw_output: existing?.raw_output ?? data.verified_output,
              verified_output: data.verified_output,
              verification_report: data.verification_report,
              handoff_packet: existing?.handoff_packet ?? null,
              user_handoff_input: existing?.user_handoff_input ?? null,
              retries_used: data.retries_used,
              latency_ms: data.latency_ms,
              error_message: null,
            },
          },
        }
      })
    },
    onHandoffInterrupt: (packet: HandoffPacket) => {
      setHandoffWarning(null)
      setDrawerDismissed(false)
      setSelectedNodeId(packet.node_id)
      setRunState((prev) => {
        if (!prev || prev.run_id !== packet.run_id) return prev
        const existing = prev.node_states[packet.node_id]
        return {
          ...prev,
          status: 'AWAITING_HANDOFF',
          active_handoff: packet,
          node_states: {
            ...prev.node_states,
            [packet.node_id]: {
              node_id: packet.node_id,
              status: 'AWAITING_HANDOFF',
              raw_output: existing?.raw_output ?? null,
              verified_output: existing?.verified_output ?? null,
              verification_report: existing?.verification_report ?? null,
              handoff_packet: packet,
              user_handoff_input: existing?.user_handoff_input ?? null,
              retries_used: existing?.retries_used ?? 0,
              latency_ms: existing?.latency_ms ?? 0,
              error_message: null,
            },
          },
        }
      })
    },
    onHandoffValidating: () => {
      setValidatingHandoff(true)
      setHandoffWarning(null)
    },
    onHandoffValidationWarning: (data: {
      run_id: string
      node_id: string
      interrupt_id: string
      message: string
      verification_report: NonNullable<NodeExecutionState['verification_report']>
    }) => {
      setHandoffWarning(data.message)
      setRunState((prev) => {
        if (!prev || prev.run_id !== data.run_id) return prev
        const existing = prev.node_states[data.node_id]
        if (!existing) return prev
        return {
          ...prev,
          status: 'AWAITING_HANDOFF',
          node_states: {
            ...prev.node_states,
            [data.node_id]: {
              ...existing,
              status: 'AWAITING_HANDOFF',
              verification_report: data.verification_report,
            },
          },
        }
      })
    },
    onRunFinished: (finalState: WorkflowRunState) => {
      setHandoffWarning(null)
      setRunState(finalState)
      persistActiveRunId(finalState.run_id)
    },
    onRunError: (err: { error_type: string; message: string; node_id?: string }) => {
      setError(`${err.error_type}: ${err.message}`)
      if (err.error_type !== 'InterruptConflict' && err.error_type !== 'NotFound') {
        setRunState((prev) => (prev ? { ...prev, status: 'FAILED' } : prev))
      }
    },
  })

  const handlePlan = useCallback(
    async (opts?: { goalText?: string; forceReplay?: boolean; fixtureId?: string }) => {
      const trimmed = (opts?.goalText ?? goal).trim()
      if (!trimmed || loading) return
      const useReplay = opts?.forceReplay ?? replayMode
      if (opts?.goalText) setGoal(opts.goalText)
      abortRef.current?.abort()
      setLoading(true)
      setError(null)
      setHandoffWarning(null)
      setRunState(null)
      setSelectedNodeId(null)
      laidOutRunIdRef.current = null
      persistActiveRunId(null)
      onRunIdChange?.(null)
      setCopiedPrompt(false)
      setStreamedBuffers({})
      setDrawerDismissed(false)
      setRecordingState('idle')

      try {
        const response = await postMode2Plan({
          goal: trimmed,
          executor_model: selectedModel,
          allow_web_discovery: allowDiscovery,
          replay_mode: useReplay,
          replay_fixture_id: opts?.fixtureId,
        })
        hydratedRunIdRef.current = response.run_id
        setRunState(response.state)
        setSelectedNodeId(response.state.graph.nodes[0]?.node_id ?? null)
        persistActiveRunId(response.run_id)
        onRunIdChange?.(response.run_id)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to build Mode 2 DAG plan.')
      } finally {
        setLoading(false)
      }
    },
    [allowDiscovery, goal, loading, onRunIdChange, replayMode, selectedModel],
  )

  useEffect(() => {
    if (!presetTrigger || presetTrigger.nonce === lastPresetNonceRef.current) return
    lastPresetNonceRef.current = presetTrigger.nonce
    onPresetConsumed?.()
    void handlePlan({
      goalText: presetTrigger.goal,
      forceReplay: true,
      fixtureId: presetTrigger.fixtureId,
    })
  }, [handlePlan, onPresetConsumed, presetTrigger])

  const handleRecordReplay = async () => {
    if (!runState || recordingState === 'saving') return
    setRecordingState('saving')
    try {
      await recordReplayFixture(
        runState.run_id,
        `Mode 2: ${runState.graph.workflow_title.slice(0, 60)}`,
      )
      setRecordingState('saved')
    } catch {
      setRecordingState('error')
    }
  }

  const handleExecute = async () => {
    if (!runState || executing) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setExecuting(true)
    setError(null)
    setHandoffWarning(null)
    setStreamedBuffers({})
    try {
      await streamWorkflowRun(
        runState.run_id,
        { replay_mode: replayMode || runState.served_from_replay },
        buildSSEHandlers(),
        controller.signal,
      )
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return
      setError(err instanceof Error ? err.message : 'Workflow execution stream failed.')
    } finally {
      setExecuting(false)
    }
  }

  const handleResume = async (content: string, forceAccept: boolean) => {
    if (!runState || !activeHandoff || validatingHandoff) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setValidatingHandoff(true)
    setError(null)
    setHandoffWarning(null)
    try {
      await resumeWorkflowNode(
        runState.run_id,
        activeHandoff.node_id,
        {
          interrupt_id: activeHandoff.interrupt_id,
          content,
          force_accept: forceAccept,
          replay_mode: replayMode || runState.served_from_replay,
        },
        buildSSEHandlers(),
        controller.signal,
      )
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return
      setError(err instanceof Error ? err.message : 'Handoff resume stream failed.')
    } finally {
      setValidatingHandoff(false)
    }
  }

  const handleCopyPrompt = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedPrompt(true)
      window.setTimeout(() => setCopiedPrompt(false), 1800)
    } catch {
      setCopiedPrompt(false)
    }
  }

  const autoCount = plan?.nodes.filter((n) => n.execution_mode === 'auto_exec').length ?? 0
  const handoffCount =
    plan?.nodes.filter((n) => n.execution_mode === 'guided_handoff').length ?? 0
  const selectedOutput =
    selectedNodeState?.verified_output ??
    (selectedNode ? streamedBuffers[selectedNode.node_id] : '') ??
    ''

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-4 py-5 sm:px-6">
      <section className="rounded-lg border border-[#262F3D] bg-[#12161C] p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <label
              htmlFor="mode2-goal-input"
              className="text-xs font-semibold tracking-tight text-[#F3F5F8]"
            >
              Mode 2 Orchestration Goal
            </label>
            <span className="rounded border border-[#262F3D] bg-[#0B0D10] px-1.5 py-0.5 font-mono text-[10px] text-[#9AA4B2]">
              2–6 NODE DAG · HYBRID HITL
            </span>
            {runState && (
              <span className="rounded border border-[#262F3D] bg-[#0B0D10] px-1.5 py-0.5 font-mono text-[10px] text-[#9AA4B2]">
                {runState.run_id} · {runState.status}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                abortRef.current?.abort()
                setGoal(PRESET_MVP_GOAL)
                setError(null)
                setHandoffWarning(null)
                setRunState(null)
                setSelectedNodeId(null)
                setStreamedBuffers({})
                setDrawerDismissed(false)
                setRecordingState('idle')
                laidOutRunIdRef.current = null
                persistActiveRunId(null)
                onRunIdChange?.(null)
              }}
              className="rounded border border-[#262F3D] bg-[#0B0D10] px-2 py-1 font-mono text-[10px] text-[#9AA4B2] transition-colors duration-150 hover:bg-[#1B212B] hover:text-[#F3F5F8]"
            >
              Load MVP Stack Preset
            </button>
            <button
              type="button"
              onClick={() => setShowRegistry((prev) => !prev)}
              className="rounded border border-[#262F3D] bg-[#0B0D10] px-2 py-1 font-mono text-[10px] text-[#9AA4B2] transition-colors duration-150 hover:bg-[#1B212B] hover:text-[#F3F5F8]"
            >
              Tool Registry ({registryTools.length})
            </button>
          </div>
        </div>

        <textarea
          id="mode2-goal-input"
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault()
              void handlePlan()
            }
          }}
          rows={2}
          placeholder="Describe a multi-tool task to decompose into a verified 2–6 node DAG..."
          className="w-full resize-none rounded border border-[#262F3D] bg-[#0B0D10] px-3 py-2 text-sm text-[#F3F5F8] placeholder-[#667085] transition-colors duration-150 focus:border-[#10B981] focus:outline-none"
        />

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#9AA4B2]">
            <input
              type="checkbox"
              checked={allowDiscovery}
              onChange={(e) => setAllowDiscovery(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#10B981]"
            />
            <span>Live web discovery (Exa → Tavily → ddgs + HTTP 200 gate)</span>
          </label>

          <div className="flex items-center gap-2.5">
            <span className="hidden font-mono text-[10px] text-[#667085] sm:inline">
              Ctrl/Cmd + Enter
            </span>
            <button
              type="button"
              onClick={() => void handlePlan()}
              disabled={loading || executing || !goal.trim()}
              className="inline-flex items-center gap-1.5 rounded border border-[#262F3D] bg-[#1B212B] px-3 py-1.5 text-xs font-semibold text-[#F3F5F8] transition-colors duration-150 hover:border-[#10B981]/60 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? 'Planning DAG...' : 'Plan DAG'}
            </button>
            <button
              type="button"
              onClick={() => void handleExecute()}
              disabled={
                !runState ||
                executing ||
                loading ||
                runState.status === 'AWAITING_HANDOFF' ||
                runState.status === 'COMPLETED' ||
                runState.status === 'FAILED'
              }
              className="inline-flex items-center gap-1.5 rounded bg-[#10B981] px-3.5 py-1.5 text-xs font-semibold text-[#0B0D10] transition-colors duration-150 hover:bg-[#0EA571] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <svg
                className={`h-3.5 w-3.5 translate-x-[1px] ${executing ? 'animate-pulse' : ''}`}
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M8 5v14l11-7z" />
              </svg>
              {executing ? 'Executing...' : 'Execute Workflow'}
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 font-mono text-xs text-[#EF4444]">
            {error}
          </div>
        )}
      </section>

      {runState && (
        <section
          data-testid="mode2-telemetry-strip"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#262F3D] bg-[#12161C] px-4 py-2 font-mono text-[11px]"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded border border-[#262F3D] bg-[#0B0D10] px-1.5 py-0.5 text-[#F3F5F8]">
              {runState.selected_executor_model}
            </span>
            <span className="rounded border border-[#262F3D] bg-[#0B0D10] px-1.5 py-0.5 text-[#10B981]">
              {Object.values(runState.node_states).reduce((sum, n) => sum + (n.latency_ms || 0), 0)}{' '}
              ms
            </span>
            <span className="rounded border border-[#262F3D] bg-[#0B0D10] px-1.5 py-0.5 text-[#9AA4B2]">
              retries:{' '}
              {Object.values(runState.node_states).reduce(
                (sum, n) => sum + (n.retries_used || 0),
                0,
              )}
            </span>
            <span className="rounded border border-[#262F3D] bg-[#0B0D10] px-1.5 py-0.5 text-[#9AA4B2]">
              status: {runState.status}
            </span>
            {runState.served_from_replay && (
              <span className="rounded border border-[#F59E0B]/60 bg-[#F59E0B]/15 px-1.5 py-0.5 font-medium text-[#F59E0B]">
                REPLAY
              </span>
            )}
          </div>
          {runState.status === 'COMPLETED' && (
            <button
              type="button"
              onClick={() => void handleRecordReplay()}
              disabled={recordingState === 'saving' || recordingState === 'saved'}
              className="rounded border border-[#262F3D] bg-[#1B212B] px-2.5 py-1 text-[10px] text-[#F3F5F8] transition-colors duration-150 hover:border-[#10B981]/60 disabled:opacity-60"
            >
              {recordingState === 'saving'
                ? 'Recording...'
                : recordingState === 'saved'
                  ? 'Saved to Replay'
                  : recordingState === 'error'
                    ? 'Retry Record'
                    : 'Record to Replay'}
            </button>
          )}
        </section>
      )}

      {activeHandoff && !drawerDismissed && (
        <HandoffDrawer
          key={activeHandoff.interrupt_id}
          handoff={activeHandoff}
          validating={validatingHandoff}
          warningMessage={handoffWarning}
          onClose={() => setDrawerDismissed(true)}
          onResume={handleResume}
        />
      )}

      {activeHandoff && drawerDismissed && (
        <button
          type="button"
          onClick={() => setDrawerDismissed(false)}
          className="rounded-lg border border-[#F59E0B]/60 bg-[#F59E0B]/10 px-4 py-2 text-left font-mono text-xs text-[#F59E0B] transition-colors duration-150 hover:bg-[#F59E0B]/20"
        >
          Paused at {activeHandoff.node_id} ({activeHandoff.tool_name}) — Click to reopen Handoff Drawer
        </button>
      )}

      {showRegistry && (
        <section className="rounded-lg border border-[#262F3D] bg-[#12161C] p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-[#F3F5F8]">
              Seeded 2026 Tool Registry (metadata only)
            </h2>
            <span className="font-mono text-[10px] text-[#667085]">
              {registryTools.length} entries
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {registryTools.map((tool) => {
              const isAuto = tool.execution_mode === 'auto_exec'
              return (
                <div
                  key={tool.id}
                  className="rounded border border-[#262F3D] bg-[#0B0D10] p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-[#F3F5F8]">
                      {tool.name}
                    </span>
                    <span
                      className={`shrink-0 rounded border px-1 py-0.5 font-mono text-[9px] ${
                        isAuto
                          ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]'
                          : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]'
                      }`}
                    >
                      {tool.execution_mode}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] text-[#9AA4B2]">
                    {tool.free_tier_summary}
                  </p>
                  <a
                    href={tool.url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1.5 inline-block truncate font-mono text-[10px] text-[#667085] hover:text-[#10B981]"
                  >
                    {tool.url}
                  </a>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {plan ? (
        <section className="grid gap-4 lg:grid-cols-[1fr_360px]">
          <div className="flex flex-col overflow-hidden rounded-lg border border-[#262F3D] bg-[#12161C]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262F3D] px-4 py-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-sm font-semibold text-[#F3F5F8]">
                    {plan.workflow_title}
                  </h2>
                  {(runState?.served_from_replay || plan.served_from_replay) && (
                    <span className="rounded border border-[#F59E0B]/50 bg-[#F59E0B]/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#F59E0B]">
                      REPLAY MODE
                    </span>
                  )}
                </div>
                <p className="truncate text-xs text-[#9AA4B2]">{plan.goal_summary}</p>
              </div>
              <div className="flex items-center gap-2 font-mono text-[10px]">
                <span className="rounded border border-[#10B981]/30 bg-[#10B981]/10 px-1.5 py-0.5 text-[#10B981]">
                  {autoCount} auto_exec
                </span>
                <span className="rounded border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-1.5 py-0.5 text-[#F59E0B]">
                  {handoffCount} guided_handoff
                </span>
              </div>
            </div>

            <div className="h-[460px] w-full bg-[#0B0D10]">
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeClick={(_, node) => setSelectedNodeId(node.id)}
                nodesDraggable={false}
                nodesConnectable={false}
                elementsSelectable
                fitView
                fitViewOptions={{ padding: 0.2 }}
                proOptions={{ hideAttribution: true }}
              >
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={20}
                  size={1}
                  color="#262F3D"
                />
                <Controls showInteractive={false} />
              </ReactFlow>
            </div>
          </div>

          <aside className="flex flex-col rounded-lg border border-[#262F3D] bg-[#12161C] p-4">
            {selectedNode ? (
              <>
                <div className="flex items-start justify-between gap-2 border-b border-[#262F3D] pb-3">
                  <div>
                    <div className="font-mono text-[10px] text-[#667085]">
                      {selectedNode.node_id} · {selectedNode.tool_id}
                    </div>
                    <h3 className="mt-1 text-sm font-semibold text-[#F3F5F8]">
                      {selectedNode.title}
                    </h3>
                  </div>
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                      selectedNodeState?.status === 'FAILED'
                        ? 'border-[#EF4444]/50 bg-[#EF4444]/15 text-[#EF4444]'
                        : selectedNodeState?.status === 'AWAITING_HANDOFF'
                          ? 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#F59E0B]'
                          : selectedNode.execution_mode === 'auto_exec'
                            ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]'
                            : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]'
                    }`}
                  >
                    {selectedNodeState?.status ?? selectedNode.execution_mode}
                  </span>
                </div>

                <div className="mt-3 space-y-3 overflow-y-auto text-xs">
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#667085]">
                      Tool &amp; Rationale
                    </div>
                    <div className="mt-0.5 font-medium text-[#F3F5F8]">
                      {selectedNode.tool_name}
                    </div>
                    <p className="mt-0.5 leading-relaxed text-[#9AA4B2]">
                      {selectedNode.rationale}
                    </p>
                  </div>

                  {selectedNode.execution_mode === 'guided_handoff' && (
                    <div>
                      <div className="font-mono text-[10px] uppercase tracking-wider text-[#667085]">
                        Verified URL
                      </div>
                      {selectedNode.official_url ? (
                        <a
                          href={selectedNode.official_url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-block break-all font-mono text-[11px] text-[#10B981] hover:underline"
                        >
                          {selectedNode.official_url}
                        </a>
                      ) : (
                        <span className="mt-0.5 block font-mono text-[11px] text-[#667085]">
                          local-only
                        </span>
                      )}
                    </div>
                  )}

                  {selectedNodeState?.verification_report && (
                    <div className="rounded border border-[#262F3D] bg-[#0B0D10] p-2.5">
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                        <span className="uppercase tracking-wider text-[#9AA4B2]">
                          Inter-Step Verification
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 font-semibold ${
                            selectedNodeState.verification_report.passed
                              ? 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]'
                              : 'border-[#EF4444]/50 bg-[#EF4444]/15 text-[#EF4444]'
                          }`}
                        >
                          {selectedNodeState.verification_report.passed ? 'PASS' : 'FAIL'} ·{' '}
                          {Math.round(selectedNodeState.verification_report.overall_score * 100)}%
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-[#667085]">
                        verifier: {selectedNodeState.verification_report.verifier_family} · det:{' '}
                        {selectedNodeState.verification_report.deterministic_passed ? 'pass' : 'fail'}{' '}
                        · retries: {selectedNodeState.retries_used}
                      </div>
                      {selectedNodeState.verification_report.issues.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {selectedNodeState.verification_report.issues.map((iss) => (
                            <li
                              key={iss.issue_id}
                              className="rounded border border-[#262F3D] bg-[#12161C] p-1.5 text-[11px] text-[#F3F5F8]"
                            >
                              <span
                                className={`mr-1.5 font-mono text-[10px] ${
                                  iss.severity === 'blocking'
                                    ? 'text-[#EF4444]'
                                    : 'text-[#F59E0B]'
                                }`}
                              >
                                [{iss.severity}]
                              </span>
                              {iss.explanation}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {selectedNodeState?.error_message && (
                    <div className="rounded border border-[#EF4444]/50 bg-[#EF4444]/10 p-2 font-mono text-[11px] text-[#EF4444]">
                      {selectedNodeState.error_message}
                    </div>
                  )}

                  {selectedOutput && (
                    <div>
                      <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-[#667085]">
                        Node Output
                      </div>
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-[#262F3D] bg-[#0B0D10] p-2.5 font-mono text-[11px] leading-relaxed text-[#F3F5F8]">
                        {selectedOutput}
                      </pre>
                    </div>
                  )}

                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-[#667085]">
                        Outbound Prompt Preview
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyPrompt(selectedNode.outbound_prompt_preview)
                        }
                        className="rounded border border-[#262F3D] bg-[#0B0D10] px-1.5 py-0.5 font-mono text-[10px] text-[#9AA4B2] transition-colors duration-150 hover:bg-[#1B212B] hover:text-[#F3F5F8]"
                      >
                        {copiedPrompt ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <pre className="max-h-36 overflow-auto whitespace-pre-wrap rounded border border-[#262F3D] bg-[#0B0D10] p-2.5 font-mono text-[11px] leading-relaxed text-[#F3F5F8]">
                      {selectedNode.outbound_prompt_preview}
                    </pre>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex h-full items-center justify-center text-center text-xs text-[#667085]">
                Click any DAG node to inspect tool provenance, verification report, and output.
              </div>
            )}
          </aside>
        </section>
      ) : (
        <section className="flex h-[320px] flex-col items-center justify-center rounded-lg border border-dashed border-[#262F3D] bg-[#12161C]/50 px-6 text-center">
          <div className="font-mono text-xs text-[#9AA4B2]">
            No Mode 2 DAG plan generated yet.
          </div>
          <p className="mt-1.5 max-w-md text-xs text-[#667085]">
            Click <span className="font-mono text-[#F3F5F8]">Plan DAG</span> above to run
            the Kahn-validated 2–6 node planner{replayMode ? ' in offline Replay Mode.' : '.'}
          </p>
        </section>
      )}
    </main>
  )
}
