import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import type { DAGNodeSpec, NodeStatus } from '../types/contracts'

export interface DAGCardNodeData extends Record<string, unknown> {
  spec: DAGNodeSpec
  isSelected: boolean
  status?: NodeStatus
  latencyMs?: number
}

export type DAGCardNode = Node<DAGCardNodeData, 'dagNode'>

function getStatusBadge(status: NodeStatus | undefined, isAuto: boolean): {
  label: string
  techLabel: string
  className: string
  borderClass: string
  dotClass: string | null
} {
  switch (status) {
    case 'RUNNING':
      return {
        label: 'Running',
        techLabel: 'RUNNING',
        className: 'border-accent/45 bg-accent/12 text-accent',
        borderClass: 'border-accent/80',
        dotClass: 'bg-accent animate-pulse',
      }
    case 'VERIFYING':
      return {
        label: 'Checking',
        techLabel: 'VERIFYING',
        className: 'border-accent/45 bg-accent/12 text-accent',
        borderClass: 'border-accent/80',
        dotClass: 'bg-accent animate-pulse',
      }
    case 'FIXING':
      return {
        label: 'Fixing',
        techLabel: 'FIXING',
        className: 'border-warn/45 bg-warn/12 text-warn',
        borderClass: 'border-warn/80',
        dotClass: 'bg-warn animate-pulse',
      }
    case 'AWAITING_HANDOFF':
      return {
        label: 'Your Turn',
        techLabel: 'AWAITING_HANDOFF',
        className: 'border-warn/55 bg-warn/12 text-warn',
        borderClass: 'border-warn',
        dotClass: 'bg-warn animate-pulse',
      }
    case 'COMPLETED':
      return {
        label: 'Done',
        techLabel: 'COMPLETED',
        className: 'border-accent/50 bg-accent/12 text-accent',
        borderClass: 'border-accent/70',
        dotClass: 'bg-accent',
      }
    case 'FAILED':
      return {
        label: 'Needs Review',
        techLabel: 'FAILED',
        className: 'border-danger/55 bg-danger/12 text-danger',
        borderClass: 'border-danger',
        dotClass: 'bg-danger',
      }
    case 'SKIPPED':
      return {
        label: 'Skipped',
        techLabel: 'SKIPPED',
        className: 'border-hairline bg-canvas text-ink-disabled',
        borderClass: 'border-hairline opacity-60',
        dotClass: null,
      }
    case 'PENDING':
    default:
      return {
        label: isAuto ? 'Runs Automatically' : 'Manual Step',
        techLabel: isAuto ? 'auto_exec' : 'guided_handoff',
        className: isAuto
          ? 'border-accent/35 bg-accent/10 text-accent'
          : 'border-warn/35 bg-warn/10 text-warn',
        borderClass: 'border-hairline',
        dotClass: null,
      }
  }
}

export function DAGNodeCard({ data }: NodeProps<DAGCardNode>) {
  const { spec, isSelected, status, latencyMs } = data
  const isAuto = spec.execution_mode === 'auto_exec'
  const badge = getStatusBadge(status, isAuto)
  const isMuted = status === 'SKIPPED'

  return (
    <div
      className={`w-[256px] cursor-pointer rounded-[5px] border bg-panel p-3 text-left transition-colors duration-150 ${
        isSelected
          ? isAuto
            ? 'border-ink bg-surface-hover'
            : 'border-warn bg-surface-hover'
          : `${badge.borderClass} hover:border-hairline-strong hover:bg-elevated`
      } ${isMuted ? 'opacity-60' : ''}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2 !w-2 !border-canvas !bg-hairline-strong"
      />

      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-mono text-[10px] tabular-nums text-ink-secondary">
          {spec.node_id}
        </span>
        <span
          title={badge.techLabel}
          className={`inline-flex shrink-0 items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[10px] font-medium ${badge.className}`}
        >
          {badge.dotClass && (
            <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
          )}
          {badge.label}
        </span>
      </div>

      <h3 className="mt-1.5 line-clamp-2 text-[13px] font-semibold leading-snug text-ink">
        {spec.title}
      </h3>

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-hairline pt-2">
        <span className="truncate font-mono text-[11px] text-ink-secondary">
          {spec.tool_name}
        </span>
        <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-disabled">
          {typeof latencyMs === 'number' && latencyMs > 0
            ? `${latencyMs}ms`
            : isAuto
              ? 'auto_exec'
              : 'guided_handoff'}
        </span>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!h-2 !w-2 !border-canvas !bg-hairline-strong"
      />
    </div>
  )
}
