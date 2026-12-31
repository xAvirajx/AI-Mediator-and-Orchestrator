import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  ReactFlow,
  useReactFlow,
  type Edge,
  type OnEdgesChange,
  type OnNodesChange,
} from '@xyflow/react'
import dagre from '@dagrejs/dagre'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  approveConnectorAndResume,
  fetchToolsRegistry,
  getWorkflowRun,
  postMode2Plan,
  recordReplayFixture,
  resumeWorkflowNode,
  streamWorkflowRun,
} from '../api/sseClient'
import type {
  ByokStoredEntry,
  DAGNodeSpec,
  DAGPlan,
  HandoffPacket,
  NodeExecutionState,
  ToolRegistryEntry,
  WorkflowRunState,
} from '../types/contracts'
import { DAGNodeCard, type DAGCardNode } from './DAGNodeCard'
import { HandoffDrawer, type ApproveConnectorSubmission } from './HandoffDrawer'

// React Flow v13 rule: memoize nodeTypes at module scope.
const nodeTypes = {
  dagNode: DAGNodeCard,
}

function AutoFitView({
  containerRef,
  fitTrigger,
}: {
  containerRef: RefObject<HTMLDivElement | null>
  fitTrigger: string
}) {
  const { fitView } = useReactFlow()

  useEffect(() => {
    const runFit = () => {
      void fitView({ padding: 0.24, duration: 150, maxZoom: 1 })
    }
    const raf = window.requestAnimationFrame(runFit)
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') {
      return () => window.cancelAnimationFrame(raf)
    }
    let resizeRaf = 0
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(resizeRaf)
      resizeRaf = window.requestAnimationFrame(() => {
        void fitView({ padding: 0.24, maxZoom: 1 })
      })
    })
    observer.observe(el)
    return () => {
      window.cancelAnimationFrame(raf)
      window.cancelAnimationFrame(resizeRaf)
      observer.disconnect()
    }
  }, [containerRef, fitTrigger, fitView])

  return null
}

const NODE_WIDTH = 256
const NODE_HEIGHT = 112
const ACTIVE_RUN_STORAGE_KEY = 'mediator_active_mode2_run_id'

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
    const stroke = isHandoffEdge ? 'var(--color-warn)' : 'var(--color-accent)'
    return {
      id: `${e.source}-${e.target}`,
      source: e.source,
      target: e.target,
      type: 'smoothstep',
      className: isHandoffEdge ? 'edge-handoff' : 'edge-auto',
      style: { stroke, strokeWidth: 1.5, opacity: 0.78 },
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
  activeByok?: ByokStoredEntry | null
  replayMode: boolean
  demoActive: boolean
  demoPresetPrompts: string[]
  resetNonce: number
  initialGoal?: { text: string; nonce: number } | null
  initialRunId?: string | null
  presetTrigger?: { fixtureId: string; goal: string; nonce: number } | null
  onPresetConsumed?: () => void
  onDisableReplay?: () => void
  onCustomPromptEdit?: () => void
  onExitDemo?: () => void
  onRunIdChange?: (runId: string | null) => void
  onHydratedRun?: (state: WorkflowRunState) => void
}

function normalizeGoalText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase()
}

function matchesMode2Preset(text: string, presets: string[]): boolean {
  const normalized = normalizeGoalText(text)
  return presets.some((p) => normalizeGoalText(p) === normalized)
}

export function Mode2Workspace({
  selectedModel,
  activeByok = null,
  replayMode,
  demoActive,
  demoPresetPrompts,
  resetNonce,
  initialGoal,
  initialRunId,
  presetTrigger,
  onPresetConsumed,
  onDisableReplay,
  onCustomPromptEdit,
  onExitDemo,
  onRunIdChange,
  onHydratedRun,
}: Mode2WorkspaceProps) {
  const [goal, setGoal] = useState(initialGoal?.text ?? '')
  const [allowDiscovery, setAllowDiscovery] = useState(true)
  const [loading, setLoading] = useState(false)
  const [executing, setExecuting] = useState(false)
  const [validatingHandoff, setValidatingHandoff] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [replayNotice, setReplayNotice] = useState<string | null>(null)
  const [handoffWarning, setHandoffWarning] = useState<string | null>(null)
  const [connectorNotice, setConnectorNotice] = useState<string | null>(null)
  const [runState, setRunState] = useState<WorkflowRunState | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [nodes, setNodes] = useState<DAGCardNode[]>([])
  const [edges, setEdges] = useState<Edge[]>([])
  const [streamedBuffers, setStreamedBuffers] = useState<Record<string, string>>({})
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [drawerDismissed, setDrawerDismissed] = useState(false)
  const [localTools, setLocalTools] = useState<ToolRegistryEntry[]>([])
  const [externalTools, setExternalTools] = useState<ToolRegistryEntry[]>([])
  const [showRegistry, setShowRegistry] = useState(false)
  const [recordingState, setRecordingState] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle',
  )
  const lastPresetNonceRef = useRef<number>(0)
  const lastResetNonceRef = useRef<number>(resetNonce)
  const lastGoalNonceRef = useRef<number>(initialGoal?.nonce ?? 0)

  const plan = runState?.graph ?? null
  const activeHandoff: HandoffPacket | null = runState?.active_handoff ?? null
  const registryTools = useMemo(
    () => [...localTools, ...externalTools],
    [localTools, externalTools],
  )
  const nodeStatesRef = useRef<Record<string, NodeExecutionState>>({})
  const selectedNodeIdRef = useRef<string | null>(null)
  const laidOutRunIdRef = useRef<string | null>(null)
  const hydratedRunIdRef = useRef<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const canvasWrapperRef = useRef<HTMLDivElement | null>(null)

  nodeStatesRef.current = runState?.node_states ?? {}
  selectedNodeIdRef.current = selectedNodeId

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (resetNonce !== lastResetNonceRef.current) {
      lastResetNonceRef.current = resetNonce
      abortRef.current?.abort()
      setGoal('')
      setLoading(false)
      setExecuting(false)
      setValidatingHandoff(false)
      setError(null)
      setReplayNotice(null)
      setHandoffWarning(null)
      setConnectorNotice(null)
      setRunState(null)
      setSelectedNodeId(null)
      setNodes([])
      setEdges([])
      setStreamedBuffers({})
      setCopiedPrompt(false)
      setDrawerDismissed(false)
      setShowRegistry(false)
      setRecordingState('idle')
      laidOutRunIdRef.current = null
      hydratedRunIdRef.current = null
      persistActiveRunId(null)
    }
  }, [resetNonce])

  useEffect(() => {
    if (initialGoal && initialGoal.nonce !== lastGoalNonceRef.current) {
      lastGoalNonceRef.current = initialGoal.nonce
      setGoal(initialGoal.text)
    }
  }, [initialGoal])

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const res = await fetchToolsRegistry()
        if (active) {
          setLocalTools(res.local_executable)
          setExternalTools(res.external_closed)
        }
      } catch {
        // Registry stays empty until backend is reachable.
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
    onConnectorExecuted: (data: {
      run_id: string
      node_id: string
      connector_type: string
      action: string
      endpoint: string
      protocol_version?: string | null
      include_instructions: false
      byte_length: number
    }) => {
      const proto = data.protocol_version ? ` · MCP ${data.protocol_version}` : ''
      setConnectorNotice(
        `Approved ${data.connector_type} (${data.action}) completed${proto} · ${data.byte_length} bytes · include_instructions=false`,
      )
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
      if (useReplay && !opts?.fixtureId && !matchesMode2Preset(trimmed, demoPresetPrompts)) {
        setReplayNotice(
          'Offline Demo only has saved examples for the 3 Judge Demo presets. Switch to Live AI to plan your custom goal.',
        )
        return
      }
      if (opts?.goalText) setGoal(opts.goalText)
      abortRef.current?.abort()
      setLoading(true)
      setError(null)
      setReplayNotice(null)
      setHandoffWarning(null)
      setConnectorNotice(null)
      setRunState(null)
      setSelectedNodeId(null)
      setShowRegistry(false)
      laidOutRunIdRef.current = null
      persistActiveRunId(null)
      onRunIdChange?.(null)
      setCopiedPrompt(false)
      setStreamedBuffers({})
      setDrawerDismissed(false)
      setRecordingState('idle')

      try {
        const response = await postMode2Plan(
          {
            goal: trimmed,
            executor_model: selectedModel,
            allow_web_discovery: allowDiscovery,
            replay_mode: useReplay,
            replay_fixture_id: opts?.fixtureId,
          },
          undefined,
          useReplay ? null : activeByok,
        )
        hydratedRunIdRef.current = response.run_id
        setRunState(response.state)
        setSelectedNodeId(response.state.graph.nodes[0]?.node_id ?? null)
        persistActiveRunId(response.run_id)
        onRunIdChange?.(response.run_id)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to build step-by-step plan.')
      } finally {
        setLoading(false)
      }
    },
    [
      activeByok,
      allowDiscovery,
      demoPresetPrompts,
      goal,
      loading,
      onRunIdChange,
      replayMode,
      selectedModel,
    ],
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
        replayMode || runState.served_from_replay ? null : activeByok,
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
        replayMode || runState.served_from_replay ? null : activeByok,
      )
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return
      setError(err instanceof Error ? err.message : 'Could not resume step.')
    } finally {
      setValidatingHandoff(false)
    }
  }

  const handleApproveConnector = async (submission: ApproveConnectorSubmission) => {
    if (!runState || !activeHandoff || validatingHandoff) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setValidatingHandoff(true)
    setError(null)
    setHandoffWarning(null)
    try {
      await approveConnectorAndResume(
        runState.run_id,
        activeHandoff.node_id,
        {
          approved: true,
          connector_type: submission.connectorType,
          action: submission.action,
          payload: submission.payload,
          interrupt_id: activeHandoff.interrupt_id,
          force_accept: submission.forceAccept ?? false,
          replay_mode: replayMode || runState.served_from_replay,
        },
        {
          token: submission.token,
          url: submission.url,
        },
        buildSSEHandlers(),
        controller.signal,
        replayMode || runState.served_from_replay ? null : activeByok,
      )
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return
      setHandoffWarning(
        err instanceof Error ? err.message : 'Official connector execution failed.',
      )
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
  const showExitDemo = demoActive || Boolean(runState?.served_from_replay)
  const canExecute =
    Boolean(runState) &&
    !executing &&
    !loading &&
    runState!.status !== 'AWAITING_HANDOFF' &&
    runState!.status !== 'COMPLETED' &&
    runState!.status !== 'FAILED'
  const showLowerPanel = showRegistry || Boolean(plan)
  const totalLatencyMs = runState
    ? Object.values(runState.node_states).reduce((sum, n) => sum + (n.latency_ms || 0), 0)
    : 0
  const totalRetries = runState
    ? Object.values(runState.node_states).reduce((sum, n) => sum + (n.retries_used || 0), 0)
    : 0

  return (
    <main className="grid min-h-0 w-full flex-1 grid-cols-1 lg:grid-cols-[minmax(360px,40%)_1fr] lg:overflow-hidden">
      {/* LEFT PANE — Goal Composer, Step Inspector / Tool List, Sticky Action Bar */}
      <section
        data-tour="prompt-composer"
        className="flex min-h-0 flex-col border-b border-hairline bg-panel lg:border-b-0 lg:border-r"
      >
        {/* Composer Header */}
        <div className="shrink-0 border-b border-hairline px-4 py-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <label
                htmlFor="mode2-goal-input"
                className="block text-[14px] font-semibold tracking-tight text-ink"
              >
                Plan a Multi-Tool Task
              </label>
              <p className="mt-0.5 text-[12px] leading-snug text-ink-secondary">
                Splits complex goals into clear steps and picks the right tool for each step.
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {showExitDemo && (
                <button
                  type="button"
                  onClick={() => onExitDemo?.()}
                  className="rounded-[4px] border border-warn/45 bg-warn/10 px-2 py-0.5 font-mono text-[10px] font-medium text-warn transition-colors duration-150 hover:border-warn/75 hover:bg-warn/15 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-warn/60"
                >
                  Exit Demo / New Prompt
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowRegistry((prev) => !prev)}
                aria-expanded={showRegistry}
                className={`rounded-[4px] border px-2 py-0.5 text-[10px] font-medium tabular-nums transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40 ${
                  showRegistry
                    ? 'border-hairline-strong bg-surface-hover text-ink'
                    : 'border-hairline bg-canvas text-ink-secondary hover:border-hairline-strong hover:text-ink'
                }`}
              >
                Tools ({registryTools.length})
              </button>
            </div>
          </div>
        </div>

        {/* Flexible Goal Editor */}
        <div
          className={`flex flex-col bg-panel ${
            showLowerPanel ? 'h-[120px] shrink-0' : 'min-h-[200px] flex-1 lg:min-h-0'
          }`}
        >
          <textarea
            id="mode2-goal-input"
            value={goal}
            onChange={(e) => {
              const nextValue = e.target.value
              setGoal(nextValue)
              setReplayNotice(null)
              if (demoActive || Boolean(runState?.served_from_replay)) {
                abortRef.current?.abort()
                setLoading(false)
                setExecuting(false)
                setValidatingHandoff(false)
                setError(null)
                setHandoffWarning(null)
                setRunState(null)
                setSelectedNodeId(null)
                setNodes([])
                setEdges([])
                setStreamedBuffers({})
                setCopiedPrompt(false)
                setDrawerDismissed(false)
                setRecordingState('idle')
                laidOutRunIdRef.current = null
                hydratedRunIdRef.current = null
                persistActiveRunId(null)
                onRunIdChange?.(null)
                onCustomPromptEdit?.()
              }
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                void handlePlan()
              }
            }}
            placeholder='Describe a bigger goal (e.g. "Launch a free website with login and database")...'
            className="min-h-0 w-full flex-1 resize-none overflow-y-auto bg-transparent px-4 py-3 text-[14px] leading-relaxed text-ink placeholder:text-ink-disabled focus:outline-none"
          />
        </div>

        {/* Web Discovery Toggle Row */}
        <div className="shrink-0 border-t border-hairline bg-canvas/40 px-4 py-2">
          <label className="group inline-flex cursor-pointer items-center gap-2 text-[11px] text-ink-secondary">
            <span className="relative inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
              <input
                type="checkbox"
                checked={allowDiscovery}
                onChange={(e) => setAllowDiscovery(e.target.checked)}
                className="peer sr-only"
              />
              <span className="h-3.5 w-3.5 rounded-[3px] border border-hairline-strong bg-canvas transition-colors duration-150 peer-checked:border-ink peer-checked:bg-ink peer-focus-visible:ring-1 peer-focus-visible:ring-ink/60" />
              <svg
                aria-hidden="true"
                viewBox="0 0 12 12"
                fill="none"
                className="pointer-events-none absolute h-2.5 w-2.5 text-cta-ink opacity-0 transition-opacity duration-150 peer-checked:opacity-100"
              >
                <path
                  d="M2.5 6.25L5 8.75L9.5 3.5"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="transition-colors duration-150 group-hover:text-ink">
              Search live web for verified tool links{' '}
              <span className="font-mono text-[10px] text-ink-disabled">
                · Exa / Tavily / ddgs
              </span>
            </span>
          </label>
        </div>

        {/* Lower Left Panel: Tool List OR Selected Step Details */}
        {showRegistry ? (
          <div className="flex min-h-[200px] flex-1 flex-col overflow-hidden border-t border-hairline lg:min-h-0">
            <div className="flex h-7 shrink-0 items-center justify-between border-b border-hairline bg-canvas/60 px-4 text-[10px] font-medium text-ink-secondary">
              <span>Available Tools</span>
              <span className="font-mono tabular-nums text-ink-disabled">
                {localTools.length} automatic · {externalTools.length} manual
              </span>
            </div>
            <div className="min-h-0 flex-1 divide-y divide-hairline overflow-y-auto overscroll-contain">
              {registryTools.map((tool) => {
                const isAuto = tool.execution_mode === 'auto_exec'
                return (
                  <div key={tool.id} className="px-4 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium text-ink">
                        {tool.name}
                      </span>
                      <span
                        title={tool.execution_mode}
                        className={`shrink-0 rounded-[4px] border px-1.5 py-0.5 text-[10px] font-medium ${
                          isAuto
                            ? 'border-accent/40 bg-accent/10 text-accent'
                            : 'border-warn/40 bg-warn/10 text-warn'
                        }`}
                      >
                        {isAuto ? 'Runs Automatically' : 'Manual Step'}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-ink-secondary">
                      {tool.free_tier_summary}
                    </p>
                    <a
                      href={tool.url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-block max-w-full truncate font-mono text-[10px] text-ink-disabled hover:text-ink"
                    >
                      {tool.url}
                    </a>
                  </div>
                )
              })}
            </div>
          </div>
        ) : plan ? (
          <div className="flex min-h-[200px] flex-1 flex-col overflow-hidden border-t border-hairline lg:min-h-0">
            <div className="flex h-7 shrink-0 items-center justify-between border-b border-hairline bg-canvas/60 px-4 text-[10px] font-medium text-ink-secondary">
              <span>Selected Step Details</span>
              {selectedNode && (
                <span className="font-mono tabular-nums text-ink-disabled">
                  {selectedNode.node_id}
                  {runState?.run_id ? ` · ?run_id=${runState.run_id}` : ''}
                </span>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 text-xs">
              {selectedNode ? (
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2 border-b border-hairline pb-2.5">
                    <div className="min-w-0">
                      <div className="font-mono text-[10px] tabular-nums text-ink-secondary">
                        {selectedNode.node_id} · {selectedNode.execution_mode}
                      </div>
                      <h3 className="mt-0.5 text-[13px] font-semibold text-ink">
                        {selectedNode.title}
                      </h3>
                    </div>
                    <span
                      className={`shrink-0 rounded-[4px] border px-1.5 py-0.5 text-[10px] font-medium ${
                        selectedNodeState?.status === 'FAILED'
                          ? 'border-danger/50 bg-danger/12 text-danger'
                          : selectedNodeState?.status === 'AWAITING_HANDOFF'
                            ? 'border-warn/50 bg-warn/12 text-warn'
                            : selectedNode.execution_mode === 'auto_exec'
                              ? 'border-accent/40 bg-accent/10 text-accent'
                              : 'border-warn/40 bg-warn/10 text-warn'
                      }`}
                    >
                      {selectedNodeState?.status
                        ? selectedNodeState.status
                        : selectedNode.execution_mode === 'auto_exec'
                          ? 'Runs Automatically'
                          : 'Manual Step'}
                    </span>
                  </div>

                  <div>
                    <div className="text-[11px] font-medium text-ink-secondary">
                      Chosen Tool &amp; Why
                    </div>
                    <div className="mt-0.5 font-medium text-ink">
                      {selectedNode.tool_name}
                    </div>
                    <p className="mt-0.5 leading-relaxed text-ink-secondary">
                      {selectedNode.rationale}
                    </p>
                  </div>

                  {selectedNode.execution_mode === 'guided_handoff' && (
                    <div>
                      <div className="text-[11px] font-medium text-ink-secondary">
                        Verified Tool Link
                      </div>
                      {selectedNode.official_url ? (
                        <a
                          href={selectedNode.official_url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-block break-all font-mono text-[11px] text-accent hover:underline"
                        >
                          {selectedNode.official_url}
                        </a>
                      ) : (
                        <span className="mt-0.5 block font-mono text-[11px] text-ink-secondary">
                          local-only
                        </span>
                      )}
                    </div>
                  )}

                  {selectedNodeState?.verification_report && (
                    <div className="rounded-[5px] border border-hairline bg-canvas p-2.5">
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] tabular-nums">
                        <span className="text-ink-secondary">
                          Step Check Result
                        </span>
                        <span
                          className={`rounded-[4px] border px-1.5 py-0.5 font-semibold ${
                            selectedNodeState.verification_report.passed
                              ? 'border-accent/50 bg-accent/12 text-accent'
                              : 'border-danger/50 bg-danger/12 text-danger'
                          }`}
                        >
                          {selectedNodeState.verification_report.passed ? 'PASS' : 'FAIL'} ·{' '}
                          {Math.round(selectedNodeState.verification_report.overall_score * 100)}%
                        </span>
                      </div>
                      <div className="font-mono text-[10px] tabular-nums text-ink-disabled">
                        checker: {selectedNodeState.verification_report.verifier_family} · tests:{' '}
                        {selectedNodeState.verification_report.deterministic_passed ? 'pass' : 'fail'}{' '}
                        · retries: {selectedNodeState.retries_used}
                      </div>
                      {selectedNodeState.verification_report.issues.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {selectedNodeState.verification_report.issues.map((iss) => (
                            <li
                              key={iss.issue_id}
                              className="rounded-[4px] border border-hairline bg-panel p-1.5 text-[11px] text-ink"
                            >
                              <span
                                className={`mr-1.5 font-mono text-[10px] ${
                                  iss.severity === 'blocking' ? 'text-danger' : 'text-warn'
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
                    <div className="rounded-[5px] border border-danger/50 bg-danger/10 p-2 font-mono text-[11px] text-ink">
                      <span className="mr-1.5 font-semibold text-danger">ERROR</span>
                      {selectedNodeState.error_message}
                    </div>
                  )}

                  {selectedOutput && (
                    <div>
                      <div className="mb-1 text-[11px] font-medium text-ink-secondary">
                        Step Output
                      </div>
                      <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-[5px] border border-hairline bg-canvas p-2.5 font-mono text-[11px] leading-relaxed text-ink">
                        {selectedOutput}
                      </pre>
                    </div>
                  )}

                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-[11px] font-medium text-ink-secondary">
                        Instructions Sent to This Step
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyPrompt(selectedNode.outbound_prompt_preview)
                        }
                        className="rounded-[4px] border border-hairline bg-canvas px-1.5 py-0.5 text-[10px] text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40"
                      >
                        {copiedPrompt ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-[5px] border border-hairline bg-canvas p-2.5 font-mono text-[11px] leading-relaxed text-ink">
                      {selectedNode.outbound_prompt_preview}
                    </pre>
                  </div>
                </div>
              ) : (
                <p className="text-ink-secondary">
                  Click any step on the map to see its tool, link, and output.
                </p>
              )}
            </div>
          </div>
        ) : null}

        {replayNotice && (
          <div
            role="alert"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-warn/55 bg-warn/10 px-4 py-2.5 text-xs text-ink"
          >
            <div className="min-w-0">
              <span className="mr-2 rounded-[4px] border border-warn/55 bg-warn/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-warn">
                OFFLINE DEMO
              </span>
              <span className="leading-snug">{replayNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setReplayNotice(null)
                onDisableReplay?.()
                void handlePlan({ goalText: goal, forceReplay: false })
              }}
              className="shrink-0 rounded-[5px] bg-cta px-2.5 py-1 text-[11px] font-semibold text-cta-ink transition-colors duration-150 hover:bg-cta-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50"
            >
              Run with Live AI
            </button>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="shrink-0 border-t border-danger/50 bg-danger/10 px-4 py-2 text-xs text-ink"
          >
            <span className="mr-2 rounded-[4px] border border-danger/50 bg-danger/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-danger">
              ERROR
            </span>
            <span className="font-mono leading-relaxed">{error}</span>
          </div>
        )}

        {/* Sticky Bottom Action Bar */}
        <div className="flex min-h-13 shrink-0 flex-wrap items-center justify-between gap-2 border-t border-hairline bg-panel px-4 py-2">
          <span className="hidden items-center gap-1 font-mono text-[10px] text-ink-disabled sm:inline-flex">
            <kbd className="rounded-[3px] border border-hairline bg-canvas px-1 py-0 text-ink-secondary">
              Ctrl/⌘
            </kbd>
            <span>+</span>
            <kbd className="rounded-[3px] border border-hairline bg-canvas px-1 py-0 text-ink-secondary">
              ↵
            </kbd>
          </span>

          <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:flex-nowrap">
            <button
              type="button"
              onClick={() => void handlePlan()}
              disabled={loading || executing || !goal.trim()}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] px-3 py-1.5 text-[12px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50 disabled:cursor-not-allowed disabled:opacity-40 ${
                runState
                  ? 'border border-hairline-strong bg-canvas text-ink hover:bg-surface-hover'
                  : 'bg-cta text-cta-ink hover:bg-cta-hover'
              }`}
            >
              <span>{loading ? 'Building...' : 'Build Step-by-Step Plan'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExecute()}
              disabled={!canExecute}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[5px] px-3.5 py-1.5 text-[12px] font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/50 disabled:cursor-not-allowed disabled:opacity-40 ${
                canExecute
                  ? 'bg-cta text-cta-ink hover:bg-cta-hover'
                  : 'border border-hairline bg-canvas text-ink-secondary'
              }`}
            >
              <svg
                className={`h-3 w-3 translate-x-[1px] ${executing ? 'animate-pulse' : ''}`}
                viewBox="0 0 16 16"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M4 2.75a.75.75 0 0 1 1.14-.64l8 5.25a.75.75 0 0 1 0 1.28l-8 5.25A.75.75 0 0 1 4 13.25V2.75Z" />
              </svg>
              <span>{executing ? 'Running...' : 'Run Plan'}</span>
            </button>
          </div>
        </div>
      </section>

      {/* RIGHT PANE — Full-Height React Flow v13 DAG Canvas + Docked HandoffDrawer */}
      <section
        data-tour="right-pane"
        className="bg-workbench-grid relative flex min-h-[420px] flex-1 flex-col overflow-hidden lg:min-h-0"
      >
        {/* Top Telemetry Bar */}
        {runState ? (
          <div
            data-testid="mode2-telemetry-strip"
            className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline bg-panel px-4 py-1.5 font-mono text-[11px] tabular-nums lg:h-9 lg:flex-nowrap lg:gap-3 lg:py-0"
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 lg:flex-nowrap lg:overflow-hidden lg:whitespace-nowrap">
              {plan && (
                <>
                  <span
                    className="min-w-0 truncate font-sans text-[12px] font-medium text-ink"
                    title={plan.workflow_title}
                  >
                    {plan.workflow_title}
                  </span>
                  <span className="h-3.5 w-px shrink-0 bg-hairline" aria-hidden="true" />
                </>
              )}
              <span className="shrink-0 whitespace-nowrap text-ink-secondary">
                {autoCount} auto
              </span>
              <span className="shrink-0 whitespace-nowrap text-ink-secondary">
                {handoffCount} manual
              </span>
              <span className="h-3.5 w-px shrink-0 bg-hairline" aria-hidden="true" />
              <span className="shrink-0 whitespace-nowrap text-accent">
                {totalLatencyMs} ms
              </span>
              <span className="shrink-0 whitespace-nowrap text-ink-secondary">
                retries: {totalRetries}
              </span>
              <span
                className={`shrink-0 whitespace-nowrap ${
                  runState.status === 'COMPLETED'
                    ? 'text-accent'
                    : runState.status === 'AWAITING_HANDOFF'
                      ? 'text-warn'
                      : runState.status === 'FAILED'
                        ? 'text-danger'
                        : 'text-ink'
                }`}
              >
                status: {runState.status}
              </span>
              {runState.served_from_replay && (
                <span className="shrink-0 whitespace-nowrap rounded-[4px] border border-warn/50 bg-warn/12 px-1.5 py-0.5 text-[10px] font-medium text-warn">
                  REPLAY
                </span>
              )}
            </div>

            {runState.status === 'COMPLETED' && (
              <button
                type="button"
                onClick={() => void handleRecordReplay()}
                disabled={recordingState === 'saving' || recordingState === 'saved'}
                className="shrink-0 whitespace-nowrap rounded-[4px] border border-hairline bg-canvas px-2 py-0.5 text-[10px] font-medium text-ink-secondary transition-colors duration-150 hover:border-hairline-strong hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ink/40 disabled:opacity-60"
              >
                {recordingState === 'saving'
                  ? 'Saving...'
                  : recordingState === 'saved'
                    ? 'Saved as Demo'
                    : recordingState === 'error'
                      ? 'Retry Save'
                      : 'Save as Demo'}
              </button>
            )}
          </div>
        ) : (
          <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-hairline bg-panel px-4 text-[11px] text-ink-secondary">
            <span>Visual Workflow Map</span>
            <span className="font-mono text-[10px] text-ink-disabled">
              DAG · SQLite WAL · {registryTools.length} tools ready
            </span>
          </div>
        )}

        {connectorNotice && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-accent/35 bg-accent/10 px-4 py-1.5 font-mono text-[10px] text-accent">
            <span className="truncate">{connectorNotice}</span>
            <button
              type="button"
              onClick={() => setConnectorNotice(null)}
              className="shrink-0 text-ink-secondary hover:text-ink"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Full-Height Canvas Stage */}
        <div ref={canvasWrapperRef} className="relative h-[52dvh] min-h-[380px] w-full flex-none lg:h-full lg:min-h-0 lg:flex-1">
          {plan ? (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onNodeClick={(_, node) => {
                setSelectedNodeId(node.id)
                setShowRegistry(false)
              }}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable
              fitView
              fitViewOptions={{ padding: 0.24, maxZoom: 1 }}
              proOptions={{ hideAttribution: true }}
            >
              <AutoFitView
                containerRef={canvasWrapperRef}
                fitTrigger={`${runState?.run_id ?? ''}:${nodes.length}:${Boolean(activeHandoff && !drawerDismissed)}`}
              />
              <Background
                variant={BackgroundVariant.Dots}
                gap={20}
                size={1}
                color="var(--grid-dot)"
              />
              <Controls showInteractive={false} />
            </ReactFlow>
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
              <p className="text-[13px] font-medium text-ink">
                Describe a multi-tool goal on the left to build your visual plan
              </p>
              <p className="mt-1.5 font-mono text-[10px] tabular-nums text-ink-disabled">
                {registryTools.length > 0
                  ? `${registryTools.length} tools indexed (${localTools.length} auto_exec · ${externalTools.length} guided_handoff) · SQLite WAL saved`
                  : '2–6 step DAG · Refresh-safe SQLite WAL persistence'}
              </p>
            </div>
          )}
        </div>

        {/* Docked HandoffDrawer inside the right pane */}
        {activeHandoff && !drawerDismissed && (
          <div className="flex shrink-0 flex-col overflow-hidden border-t border-warn/60 bg-elevated lg:max-h-[52%]">
            <HandoffDrawer
              key={activeHandoff.interrupt_id}
              handoff={activeHandoff}
              validating={validatingHandoff}
              warningMessage={handoffWarning}
              replayMode={replayMode || Boolean(runState?.served_from_replay)}
              onClose={() => setDrawerDismissed(true)}
              onClearWarning={() => setHandoffWarning(null)}
              onResume={handleResume}
              onApproveConnector={handleApproveConnector}
            />
          </div>
        )}

        {activeHandoff && drawerDismissed && (
          <button
            type="button"
            onClick={() => setDrawerDismissed(false)}
            className="shrink-0 border-t border-warn/60 bg-warn/12 px-4 py-2 text-left text-xs font-medium text-warn transition-colors duration-150 hover:bg-warn/18 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-warn/60"
          >
            Your Turn: {activeHandoff.tool_name} ({activeHandoff.node_id}) — Click to reopen instructions
          </button>
        )}
      </section>
    </main>
  )
}
