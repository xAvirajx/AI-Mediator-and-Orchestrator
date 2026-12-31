from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, Field, field_validator


class IntentSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_summary: str = Field(..., min_length=5, max_length=400)
    strictness_mode: Literal["strict_contract", "structured_analytical", "creative_open"]
    output_format: Literal["markdown", "json", "python_code", "plain_text", "table"]
    hard_constraints: list[str] = Field(default_factory=list, max_length=10)
    forbidden_assumptions: list[str] = Field(default_factory=list, max_length=8)
    deterministic_checks: list[
        Literal[
            "json_parse",
            "python_monty",
            "regex_format",
            "word_limit",
            "url_syntax",
            "strip_filler",
        ]
    ] = Field(default_factory=list)
    max_words: int | None = Field(default=None, ge=10, le=10000)
    expected_json_schema: dict[str, Any] | None = None
    ambiguity_assumptions: list[str] = Field(default_factory=list, max_length=5)
    suggest_mode2_escalation: bool = False
    escalation_reason: str | None = None


class VerificationIssue(BaseModel):
    model_config = ConfigDict(extra="forbid")

    issue_id: str = Field(..., pattern=r"^[A-Z0-9_-]{2,20}$")
    category: Literal[
        "constraint_violation",
        "factual_hallucination",
        "internal_contradiction",
        "code_syntax_or_type",
        "code_runtime_error",
        "format_invalid",
        "placeholder_or_incomplete",
        "bloat_or_filler",
    ]
    severity: Literal["blocking", "advisory"]
    source: Literal["deterministic_python", "pydantic_monty", "cross_model_llm"]
    constraint_ref: str | None = None
    quote_span: str = Field(..., max_length=400)
    explanation: str = Field(..., max_length=500)
    fix_instruction: str = Field(..., max_length=500)


class VerificationReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    verifier_model: str
    verifier_family: str
    passed: bool
    overall_score: float = Field(..., ge=0.0, le=1.0)
    deterministic_passed: bool
    monty_sandbox_status: Literal[
        "not_applicable", "passed", "failed", "skipped_external_deps"
    ] = "not_applicable"
    monty_diagnostics: str | None = None
    constraint_results: dict[str, Literal["PASS", "FAIL", "NA"]] = Field(default_factory=dict)
    issues: list[VerificationIssue] = Field(default_factory=list)

    @property
    def blocking_count(self) -> int:
        return sum(1 for i in self.issues if i.severity == "blocking")


class MediatorResult(BaseModel):
    model_config = ConfigDict(extra="forbid")

    run_id: str
    executor_model: str
    executor_family: str
    verifier_model: str
    fixer_model: str | None = None
    intent_spec: IntentSpec
    raw_draft: str
    verified_output: str
    initial_report: VerificationReport
    final_report: VerificationReport
    diff_summary: str
    issues_caught_count: int = Field(..., ge=0)
    issues_fixed_count: int = Field(..., ge=0)
    repair_passes_used: int = Field(..., ge=0, le=2)
    rollback_triggered: bool = False
    total_latency_ms: int = Field(..., ge=0)
    stage_latencies_ms: dict[str, int] = Field(default_factory=dict)
    total_tokens_in: int = Field(default=0, ge=0)
    total_tokens_out: int = Field(default=0, ge=0)
    served_from_replay: bool = False


class ToolRegistryEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(..., pattern=r"^[a-z0-9_-]{2,48}$")
    name: str = Field(..., min_length=2, max_length=100)
    category: str = Field(..., min_length=2, max_length=60)
    execution_mode: Literal["auto_exec", "guided_handoff"]
    url: str = Field(..., min_length=8, max_length=500)
    free_tier_summary: str = Field(..., min_length=5, max_length=400)
    strengths: list[str] = Field(..., min_length=1, max_length=6)
    tradeoffs: list[str] = Field(..., min_length=1, max_length=6)


class DiscoveredToolSource(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=120)
    url: str = Field(..., min_length=8, max_length=500)
    snippet: str = Field(default="", max_length=600)
    provider: Literal["exa", "tavily", "ddgs", "registry"]
    http_status: int = Field(default=200, ge=100, le=599)
    execution_mode: Literal["guided_handoff"] = "guided_handoff"
    discovery_confidence: float = Field(default=1.0, ge=0.0, le=1.0)


class MCPServerConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    server_id: str = Field(..., pattern=r"^[a-z0-9_-]{2,48}$")
    transport: Literal["streamable-http", "sse"] = "streamable-http"
    url: str = Field(..., min_length=8, max_length=500)
    include_instructions: Literal[False] = False
    enabled: bool = False

    @field_validator("url")
    @classmethod
    def _validate_http_url(cls, value: str) -> str:
        parsed = urlparse(value)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"MCP server URL must be HTTP/HTTPS: {value}")
        return value


class DAGNode(BaseModel):
    model_config = ConfigDict(extra="forbid")

    node_id: str = Field(..., pattern=r"^[a-z0-9_-]{2,32}$")
    title: str = Field(..., min_length=2, max_length=120)
    execution_mode: Literal["auto_exec", "guided_handoff"]
    tool_id: str = Field(..., pattern=r"^[a-z0-9_-]{2,48}$")
    tool_name: str = Field(..., min_length=2, max_length=100)
    rationale: str = Field(..., min_length=5, max_length=400)
    dependencies: list[str] = Field(default_factory=list)
    official_url: str | None = Field(default=None, max_length=500)
    outbound_prompt_preview: str = Field(..., min_length=10, max_length=2500)
    expected_output_format: Literal[
        "markdown", "json", "python_code", "plain_text", "artifact_url_or_text"
    ] = "markdown"
    verification_criteria: str | None = Field(default=None, max_length=500)
    input_contract: str | None = Field(default=None, max_length=400)
    action_steps: list[str] = Field(default_factory=list, max_length=5)
    what_to_paste_back: str | None = Field(default=None, max_length=300)
    copy_payload_label: str | None = Field(default=None, max_length=100)


class DAGEdge(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: str = Field(..., pattern=r"^[a-z0-9_-]{2,32}$")
    target: str = Field(..., pattern=r"^[a-z0-9_-]{2,32}$")


class DAGPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    plan_id: str = Field(..., min_length=3, max_length=64)
    user_goal: str = Field(..., min_length=5, max_length=4000)
    workflow_title: str = Field(..., min_length=3, max_length=120)
    goal_summary: str = Field(..., min_length=5, max_length=400)
    nodes: list[DAGNode] = Field(..., min_length=2, max_length=6)
    edges: list[DAGEdge] = Field(default_factory=list)
    discovered_tools: list[DiscoveredToolSource] = Field(default_factory=list)
    served_from_replay: bool = False
    planner_model: str | None = None


class HandoffPacket(BaseModel):
    model_config = ConfigDict(extra="forbid")

    interrupt_id: str = Field(..., min_length=3, max_length=80)
    run_id: str = Field(..., min_length=3, max_length=80)
    node_id: str = Field(..., pattern=r"^[a-z0-9_-]{2,32}$")
    tool_name: str = Field(..., min_length=2, max_length=100)
    tool_selection_rationale: str = Field(..., min_length=5, max_length=500)
    external_url: str | None = Field(default=None, max_length=500)
    step_instructions: list[str] = Field(..., min_length=1, max_length=6)
    action_steps: list[str] = Field(default_factory=list, max_length=6)
    what_to_paste_back: str = Field(default="", max_length=300)
    copy_payload_label: str = Field(default="", max_length=100)
    copy_ready_verified_prompt: str = Field(default="", max_length=4000)
    expected_return_format: str = Field(..., min_length=2, max_length=64)
    expected_return_schema: dict[str, Any] = Field(
        default_factory=lambda: {
            "type": "object",
            "properties": {
                "content": {"type": "string", "minLength": 1},
                "force_accept": {"type": "boolean", "default": False},
            },
            "required": ["content"],
        }
    )
    prompt_verification_score: float = Field(..., ge=0.0, le=1.0)
    mcp_detected: bool = False
    detected_endpoint: str | None = Field(default=None, max_length=500)
    detection_summary: str = Field(default="", max_length=400)

    @field_validator("external_url", "detected_endpoint")
    @classmethod
    def _validate_external_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        parsed = urlparse(value)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError(f"Handoff URL must be HTTP/HTTPS: {value}")
        return value


NodeStatus = Literal[
    "PENDING",
    "RUNNING",
    "VERIFYING",
    "FIXING",
    "AWAITING_HANDOFF",
    "COMPLETED",
    "FAILED",
    "SKIPPED",
]

WorkflowRunStatus = Literal[
    "PENDING",
    "RUNNING",
    "AWAITING_HANDOFF",
    "COMPLETED",
    "FAILED",
]


class NodeExecutionState(BaseModel):
    model_config = ConfigDict(extra="forbid")

    node_id: str
    status: NodeStatus = "PENDING"
    raw_output: str | None = None
    verified_output: str | None = None
    verification_report: VerificationReport | None = None
    handoff_packet: HandoffPacket | None = None
    user_handoff_input: str | None = None
    retries_used: int = Field(default=0, ge=0)
    latency_ms: int = Field(default=0, ge=0)
    error_message: str | None = None


class WorkflowRunState(BaseModel):
    model_config = ConfigDict(extra="forbid")

    run_id: str
    user_goal: str
    status: WorkflowRunStatus = "PENDING"
    selected_executor_model: str
    graph: DAGPlan
    node_states: dict[str, NodeExecutionState]
    active_handoff: HandoffPacket | None = None
    final_output: str | None = None
    served_from_replay: bool = False
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
