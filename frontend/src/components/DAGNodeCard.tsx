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
  className: string
  borderClass: string
  dotClass: string | null
} {
  switch (status) {
    case 'RUNNING':
      return {
        label: 'running',
        className: 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]',
        borderClass: 'border-[#10B981]',
        dotClass: 'bg-[#10B981] animate-pulse',
      }
    case 'VERIFYING':
      return {
        label: 'verifying',
        className: 'border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]',
        borderClass: 'border-[#10B981]',
        dotClass: 'bg-[#10B981] animate-pulse',
      }
    case 'FIXING':
      return {
        label: 'fixing',
        className: 'border-[#F59E0B]/50 bg-[#F59E0B]/15 text-[#F59E0B]',
        borderClass: 'border-[#F59E0B]',
        dotClass: 'bg-[#F59E0B] animate-pulse',
      }
    case 'AWAITING_HANDOFF':
      return {
        label: 'awaiting_handoff',
        className: 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#F59E0B]',
        borderClass: 'border-[#F59E0B]',
        dotClass: 'bg-[#F59E0B] animate-pulse',
      }
    case 'COMPLETED':
      return {
        label: 'completed',
        className: 'border-[#10B981]/60 bg-[#10B981]/15 text-[#10B981]',
        borderClass: 'border-[#10B981]/80',
        dotClass: 'bg-[#10B981]',
      }
    case 'FAILED':
      return {
        label: 'failed',
        className: 'border-[#EF4444]/60 bg-[#EF4444]/15 text-[#EF4444]',
        borderClass: 'border-[#EF4444]',
        dotClass: 'bg-[#EF4444]',
      }
    case 'SKIPPED':
      return {
        label: 'skipped',
        className: 'border-[#262F3D] bg-[#0B0D10] text-[#667085]',
        borderClass: 'border-[#262F3D] opacity-60',
        dotClass: null,
      }
    case 'PENDING':
    default:
      return {
        label: isAuto ? 'auto_exec' : 'guided_handoff',
        className: isAuto
          ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]'
          : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]',
        borderClass: 'border-[#262F3D]',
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
      className={`w-[248px] cursor-pointer rounded-md border bg-[#12161C] p-3 text-left transition-colors duration-150 ${
        isSelected
          ? isAuto
            ? 'border-[#10B981] bg-[#1B212B]'
            : 'border-[#F59E0B] bg-[#1B212B]'
          : `${badge.borderClass} hover:border-[#3A4659] hover:bg-[#1B212B]`
      } ${isMuted ? 'opacity-60' : ''}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2 !w-2 !border-[#0B0D10] !bg-[#3A4659]"
      />

      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-mono text-[10px] text-[#667085]">
          {spec.node_id}
        </span>
        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${badge.className}`}
        >
          {badge.dotClass && (
            <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
          )}
          {badge.label}
        </span>
      </div>

      <h3 className="mt-1.5 line-clamp-2 text-[13px] font-semibold leading-snug text-[#F3F5F8]">
        {spec.title}
      </h3>

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-[#262F3D] pt-2">
        <span className="truncate font-mono text-[11px] text-[#9AA4B2]">
          {spec.tool_name}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-[#667085]">
          {typeof latencyMs === 'number' && latencyMs > 0
            ? `${latencyMs}ms`
            : spec.expected_output_format}
        </span>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!h-2 !w-2 !border-[#0B0D10] !bg-[#3A4659]"
      />
    </div>
  )
}
