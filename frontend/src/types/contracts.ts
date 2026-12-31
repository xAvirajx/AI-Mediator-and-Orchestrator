export type StrictnessMode =
  | 'strict_contract'
  | 'structured_analytical'
  | 'creative_open'

export type OutputFormat =
  | 'markdown'
  | 'json'
  | 'python_code'
  | 'plain_text'
  | 'table'

export type DeterministicCheck =
  | 'json_parse'
  | 'python_monty'
  | 'regex_format'
  | 'word_limit'
  | 'url_syntax'
  | 'strip_filler'

export interface IntentSpec {
  task_summary: string
  strictness_mode: StrictnessMode
  output_format: OutputFormat
  hard_constraints: string[]
  forbidden_assumptions: string[]
  deterministic_checks: DeterministicCheck[]
  max_words: number | null
  expected_json_schema: Record<string, unknown> | null
  ambiguity_assumptions: string[]
  suggest_mode2_escalation: boolean
  escalation_reason: string | null
}

export interface VerificationIssue {
  issue_id: string
  category:
    | 'constraint_violation'
    | 'factual_hallucination'
    | 'internal_contradiction'
    | 'code_syntax_or_type'
    | 'code_runtime_error'
    | 'format_invalid'
    | 'placeholder_or_incomplete'
    | 'bloat_or_filler'
  severity: 'blocking' | 'advisory'
  source: 'deterministic_python' | 'pydantic_monty' | 'cross_model_llm'
  constraint_ref: string | null
  quote_span: string
  explanation: string
  fix_instruction: string
}

export interface VerificationReport {
  verifier_model: string
  verifier_family: string
  passed: boolean
  overall_score: number
  deterministic_passed: boolean
  monty_sandbox_status:
    | 'not_applicable'
    | 'passed'
    | 'failed'
    | 'skipped_external_deps'
  monty_diagnostics: string | null
  constraint_results: Record<string, 'PASS' | 'FAIL' | 'NA'>
  issues: VerificationIssue[]
}

export interface MediatorResult {
  run_id: string
  executor_model: string
  executor_family: string
  verifier_model: string
  fixer_model: string | null
  intent_spec: IntentSpec
  raw_draft: string
  verified_output: string
  initial_report: VerificationReport
  final_report: VerificationReport
  diff_summary: string
  issues_caught_count: number
  issues_fixed_count: number
  repair_passes_used: number
  rollback_triggered: boolean
  total_latency_ms: number
  stage_latencies_ms: Record<string, number>
  total_tokens_in: number
  total_tokens_out: number
  served_from_replay: boolean
}

export interface ModelInfo {
  id: string
  provider: string
  family: string
  free_limits: string
  active: boolean
  supports_native_json: boolean
}

export interface ByokProviderInfo {
  id: string
  display_name: string
  console_url: string
  example_models: string[]
  requires_base_url: boolean
}

export interface ByokStoredEntry {
  id: string
  provider: string
  modelId: string
  apiKey: string
  baseUrl?: string
  persist: boolean
}

export interface ByokTestResponse {
  ok: boolean
  provider: string
  message: string
}

export interface HealthResponse {
  status: string
  providers_configured: string[]
  monty_ready: boolean
  sqlite_wal: boolean
  replay_fixtures_count: number
}

export interface Mode1MediateRequest {
  prompt: string
  executor_model?: string
  max_repairs?: 1 | 2
  replay_mode?: boolean
  replay_fixture_id?: string
}

export interface Mode1SSEHandlers {
  onRunStarted?: (data: {
    run_id: string
    executor_model: string
    served_from_replay: boolean
  }) => void
  onStageUpdate?: (data: { stage: string; message: string }) => void
  onIntentSpec?: (data: IntentSpec) => void
  onTokenDelta?: (data: { delta: string }) => void
  onRunFinished?: (data: MediatorResult) => void
  onRunError?: (data: { error_type: string; message: string }) => void
}

export type ExecutionMode = 'auto_exec' | 'guided_handoff'

export interface ToolRegistryEntry {
  id: string
  name: string
  category: string
  execution_mode: ExecutionMode
  url: string
  free_tier_summary: string
  strengths: string[]
  tradeoffs: string[]
}

export interface MCPServerConfig {
  server_id: string
  transport: 'streamable-http' | 'sse'
  url: string
  include_instructions: false
  enabled: boolean
}

export interface DiscoveredToolSource {
  name: string
  url: string
  snippet: string
  provider: 'exa' | 'tavily' | 'ddgs' | 'registry'
  http_status: number
  execution_mode?: 'guided_handoff'
  discovery_confidence?: number
}

export interface DAGNodeSpec {
  node_id: string
  title: string
  execution_mode: ExecutionMode
  tool_id: string
  tool_name: string
  rationale: string
  dependencies: string[]
  official_url: string | null
  outbound_prompt_preview: string
  expected_output_format:
    | 'markdown'
    | 'json'
    | 'python_code'
    | 'plain_text'
    | 'artifact_url_or_text'
  verification_criteria?: string | null
  input_contract?: string | null
  action_steps?: string[]
  what_to_paste_back?: string | null
  copy_payload_label?: string | null
}

export interface DAGEdgeSpec {
  source: string
  target: string
}

export interface DAGPlan {
  plan_id: string
  user_goal: string
  workflow_title: string
  goal_summary: string
  nodes: DAGNodeSpec[]
  edges: DAGEdgeSpec[]
  discovered_tools: DiscoveredToolSource[]
  served_from_replay: boolean
  planner_model: string | null
}

export interface HandoffPacket {
  interrupt_id: string
  run_id: string
  node_id: string
  tool_name: string
  tool_selection_rationale: string
  external_url: string | null
  step_instructions: string[]
  action_steps?: string[]
  what_to_paste_back?: string
  copy_payload_label?: string
  copy_ready_verified_prompt: string
  expected_return_format: string
  expected_return_schema: Record<string, unknown>
  prompt_verification_score: number
  mcp_detected?: boolean
  detected_endpoint?: string | null
  detection_summary?: string
}

export type NodeStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'VERIFYING'
  | 'FIXING'
  | 'AWAITING_HANDOFF'
  | 'COMPLETED'
  | 'FAILED'
  | 'SKIPPED'

export type WorkflowRunStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'AWAITING_HANDOFF'
  | 'COMPLETED'
  | 'FAILED'

export interface NodeExecutionState {
  node_id: string
  status: NodeStatus
  raw_output: string | null
  verified_output: string | null
  verification_report: VerificationReport | null
  handoff_packet: HandoffPacket | null
  user_handoff_input: string | null
  retries_used: number
  latency_ms: number
  error_message: string | null
}

export interface WorkflowRunState {
  run_id: string
  user_goal: string
  status: WorkflowRunStatus
  selected_executor_model: string
  graph: DAGPlan
  node_states: Record<string, NodeExecutionState>
  active_handoff: HandoffPacket | null
  final_output: string | null
  served_from_replay: boolean
  created_at: string
  updated_at: string
}

export interface Mode2PlanRequest {
  goal: string
  executor_model?: string
  allow_web_discovery?: boolean
  replay_mode?: boolean
  replay_fixture_id?: string
}

export interface Mode2PlanResponse {
  run_id: string
  state: WorkflowRunState
}

export type ConnectorType = 'github_api' | 'notion_api' | 'custom_mcp'

export interface McpToolInfo {
  name: string
  description: string
  input_schema: Record<string, unknown>
}

export interface McpDiscoverResponse {
  endpoint: string
  protocol_version: string
  include_instructions: false
  tools: McpToolInfo[]
}

export interface Mode2ApproveConnectorRequest {
  approved: boolean
  connector_type: ConnectorType
  action: string
  payload: Record<string, unknown>
  interrupt_id?: string
  force_accept?: boolean
  replay_mode?: boolean
}

export interface Mode2ResumeRequest {
  interrupt_id: string
  content: string
  force_accept?: boolean
  replay_mode?: boolean
}

export interface Mode2SSEHandlers {
  onRunStarted?: (data: {
    run_id: string
    status: string
    served_from_replay: boolean
  }) => void
  onNodeStatus?: (data: {
    run_id: string
    node_id: string
    status: NodeStatus
    execution_mode?: ExecutionMode
    retries_used?: number
    latency_ms?: number
    error_message?: string | null
  }) => void
  onTokenDelta?: (data: {
    run_id: string
    node_id: string
    delta: string
  }) => void
  onNodeVerified?: (data: {
    run_id: string
    node_id: string
    status: NodeStatus
    verified_output: string
    verification_report: VerificationReport
    retries_used: number
    latency_ms: number
  }) => void
  onHandoffInterrupt?: (data: HandoffPacket) => void
  onHandoffValidating?: (data: {
    run_id: string
    node_id: string
    interrupt_id: string
  }) => void
  onHandoffValidationWarning?: (data: {
    run_id: string
    node_id: string
    interrupt_id: string
    message: string
    verification_report: VerificationReport
  }) => void
  onConnectorExecuted?: (data: {
    run_id: string
    node_id: string
    connector_type: ConnectorType
    action: string
    endpoint: string
    protocol_version?: string | null
    include_instructions: false
    byte_length: number
  }) => void
  onRunFinished?: (data: WorkflowRunState) => void
  onRunError?: (data: {
    run_id?: string
    node_id?: string
    error_type: string
    message: string
  }) => void
}

export interface ToolsRegistryResponse {
  local_executable: ToolRegistryEntry[]
  external_closed: ToolRegistryEntry[]
  mcp_servers: MCPServerConfig[]
}
