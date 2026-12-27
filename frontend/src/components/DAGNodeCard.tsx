import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import type { DAGNodeSpec } from '../types/contracts'

export interface DAGCardNodeData extends Record<string, unknown> {
  spec: DAGNodeSpec
  isSelected: boolean
}

export type DAGCardNode = Node<DAGCardNodeData, 'dagNode'>

export function DAGNodeCard({ data }: NodeProps<DAGCardNode>) {
  const { spec, isSelected } = data
  const isAuto = spec.execution_mode === 'auto_exec'

  return (
    <div
      className={`w-[248px] cursor-pointer rounded-md border bg-[#12161C] p-3 text-left transition-colors duration-150 ${
        isSelected
          ? isAuto
            ? 'border-[#10B981] bg-[#1B212B]'
            : 'border-[#F59E0B] bg-[#1B212B]'
          : 'border-[#262F3D] hover:border-[#3A4659] hover:bg-[#1B212B]'
      }`}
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
          className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${
            isAuto
              ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]'
              : 'border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]'
          }`}
        >
          {isAuto ? 'auto_exec' : 'guided_handoff'}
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
          {spec.expected_output_format}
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
