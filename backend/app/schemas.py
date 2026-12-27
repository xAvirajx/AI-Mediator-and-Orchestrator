from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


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
