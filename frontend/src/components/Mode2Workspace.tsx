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
import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchToolsRegistry, postMode2Plan } from '../api/sseClient'
import type {
  DAGNodeSpec,
  DAGPlan,
  ToolRegistryEntry,
} from '../types/contracts'
import { DAGNodeCard, type DAGCardNode } from './DAGNodeCard'

// React Flow v13 rule: memoize nodeTypes at module scope.
const nodeTypes = {
  dagNode: DAGNodeCard,
}

const NODE_WIDTH = 248
const NODE_HEIGHT = 112

const PRESET_MVP_GOAL =
  'Plan a $0/mo MVP deployment stack comparing AWS Amplify Basic vs. Vercel + Supabase with Postgres, auth, and hard cost caps.'

function layoutPlanWithDagre(
  plan: DAGPlan,
  selectedNodeId: string | null,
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
}

export function Mode2Workspace({ selectedModel, replayMode }: Mode2WorkspaceProps) {
  const [goal, setGoal] = useState(PRESET_MVP_GOAL)
  const [allowDiscovery, setAllowDiscovery] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [plan, setPlan] = useState<DAGPlan | null>(null)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const [nodes, setNodes] = useState<DAGCardNode[]>([])
  const [edges, setEdges] = useState<Edge[]>([])
  const [copiedPrompt, setCopiedPrompt] = useState(false)
  const [registryTools, setRegistryTools] = useState<ToolRegistryEntry[]>([])
  const [showRegistry, setShowRegistry] = useState(false)

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const res = await fetchToolsRegistry()
        if (active) setRegistryTools(res.tools)
      } catch {
        // Registry panel stays empty until backend is reachable.
      }
    })()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!plan) {
      setNodes([])
      setEdges([])
      return
    }
    const laidOut = layoutPlanWithDagre(plan, selectedNodeId)
    setNodes(laidOut.nodes)
    setEdges(laidOut.edges)
  }, [plan, selectedNodeId])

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

  const handlePlan = async () => {
    const trimmed = goal.trim()
    if (!trimmed || loading) return
    setLoading(true)
    setError(null)
    setCopiedPrompt(false)

    try {
      const response = await postMode2Plan({
        goal: trimmed,
        executor_model: selectedModel,
        allow_web_discovery: allowDiscovery,
        replay_mode: replayMode,
      })
      setPlan(response.plan)
      setSelectedNodeId(response.plan.nodes[0]?.node_id ?? null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to build Mode 2 DAG plan.')
    } finally {
      setLoading(false)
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
              2–6 NODE DAG · READ-ONLY
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setGoal(PRESET_MVP_GOAL)}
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

          <div className="flex items-center gap-3">
            <span className="hidden font-mono text-[10px] text-[#667085] sm:inline">
              Ctrl/Cmd + Enter
            </span>
            <button
              type="button"
              onClick={() => void handlePlan()}
              disabled={loading || !goal.trim()}
              className="inline-flex items-center gap-1.5 rounded bg-[#10B981] px-3.5 py-1.5 text-xs font-semibold text-[#0B0D10] transition-colors duration-150 hover:bg-[#0EA571] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <svg
                className={`h-3.5 w-3.5 translate-x-[1px] ${loading ? 'animate-pulse' : ''}`}
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M8 5v14l11-7z" />
              </svg>
              {loading ? 'Planning DAG...' : 'Plan DAG'}
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-3 rounded border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 font-mono text-xs text-[#EF4444]">
            {error}
          </div>
        )}
      </section>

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
        <section className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <div className="flex flex-col overflow-hidden rounded-lg border border-[#262F3D] bg-[#12161C]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#262F3D] px-4 py-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-sm font-semibold text-[#F3F5F8]">
                    {plan.workflow_title}
                  </h2>
                  {plan.served_from_replay && (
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
                      selectedNode.execution_mode === 'auto_exec'
                        ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]'
                        : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]'
                    }`}
                  >
                    {selectedNode.execution_mode}
                  </span>
                </div>

                <div className="mt-3 space-y-3 text-xs">
                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#667085]">
                      Tool
                    </div>
                    <div className="mt-0.5 font-medium text-[#F3F5F8]">
                      {selectedNode.tool_name}
                    </div>
                  </div>

                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#667085]">
                      Selection Rationale
                    </div>
                    <p className="mt-0.5 leading-relaxed text-[#9AA4B2]">
                      {selectedNode.rationale}
                    </p>
                  </div>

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

                  <div>
                    <div className="font-mono text-[10px] uppercase tracking-wider text-[#667085]">
                      Dependencies
                    </div>
                    {selectedNode.dependencies.length > 0 ? (
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {selectedNode.dependencies.map((dep) => (
                          <button
                            key={dep}
                            type="button"
                            onClick={() => setSelectedNodeId(dep)}
                            className="rounded border border-[#262F3D] bg-[#0B0D10] px-1.5 py-0.5 font-mono text-[10px] text-[#9AA4B2] hover:border-[#10B981] hover:text-[#F3F5F8]"
                          >
                            {dep}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <span className="mt-0.5 block font-mono text-[11px] text-[#667085]">
                        root node (no upstream dependencies)
                      </span>
                    )}
                  </div>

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
                    <pre className="max-h-44 overflow-auto whitespace-pre-wrap rounded border border-[#262F3D] bg-[#0B0D10] p-2.5 font-mono text-[11px] leading-relaxed text-[#F3F5F8]">
                      {selectedNode.outbound_prompt_preview}
                    </pre>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex h-full items-center justify-center text-center text-xs text-[#667085]">
                Click any DAG node to inspect tool provenance and prompt preview.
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
