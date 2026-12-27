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

export interface DiscoveredToolSource {
  name: string
  url: string
  snippet: string
  provider: 'exa' | 'tavily' | 'ddgs' | 'registry'
  http_status: number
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

export interface Mode2PlanRequest {
  goal: string
  executor_model?: string
  allow_web_discovery?: boolean
  replay_mode?: boolean
  replay_fixture_id?: string
}

export interface Mode2PlanResponse {
  plan_id: string
  plan: DAGPlan
  served_from_replay: boolean
}

export interface ToolsRegistryResponse {
  tools: ToolRegistryEntry[]
  local_auto_exec_ids: string[]
}
