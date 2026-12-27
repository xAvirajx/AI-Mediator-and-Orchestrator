from __future__ import annotations

import re

from pydantic_ai import Agent, ToolOutput, UsageLimits

from backend.app.config import Settings, get_settings
from backend.app.router.model_policy import (
    build_configured_chain_models,
    build_fallback_capability,
    get_narrower_chain,
)
from backend.app.router.providers import build_model_settings, validate_groq_budget
from backend.app.schemas import IntentSpec

ASD_STE100_RULE = (
    "Write IntentSpec fields, constraints, and summaries ~80% of the way to ASD-STE100: "
    "use active voice, short declarative sentences, consistent technical terms, and zero "
    "conversational filler."
)

INTENT_NARROWER_SYSTEM_PROMPT = f"""You are the Intent Narrower for a technical AI Mediator.
Classify the user prompt into an IntentSpec.

{ASD_STE100_RULE}

Rules:
- Select strictness_mode:
  - "strict_contract" for code, JSON, SQL, schemas, math, or bug fixes.
  - "structured_analytical" for architecture briefs, comparisons, docs, or technical plans.
  - "creative_open" for brainstorming, stories, or copywriting (keep constraints minimal).
- Only set output_format="json" when the user explicitly requests JSON or a JSON schema.
- Never attach "json_parse" to deterministic_checks when output_format != "json".
- Record genuine ambiguities in ambiguity_assumptions instead of blocking the user.
- Set suggest_mode2_escalation=true when the task needs multiple external tools, SaaS steps,
  or is a vague multi-component build/app/game goal (e.g., "I want to build a cricket game.",
  "build a SaaS app").
"""

_EXPLICIT_JSON_RE = re.compile(
    r"\b(?:json|json\s+schema|schema\s+json|strict\s+json)\b", re.IGNORECASE
)
_PYTHON_PROMPT_RE = re.compile(r"\b(?:python3?|pytest|py3?)\b", re.IGNORECASE)
_SINGLE_SNIPPET_RE = re.compile(
    r"\b(?:function|method|regex|one-?liner|snippet|bug\s*fix|refactor|unit\s+test|parse_\w+)\b",
    re.IGNORECASE,
)
_BUILD_VERB_RE = re.compile(
    r"\b(?:build|create|make|develop|launch|ship|design)\b", re.IGNORECASE
)
_MULTI_COMPONENT_NOUN_RE = re.compile(
    r"\b(?:game|saas|app|application|platform|marketplace|dashboard|website|web\s+app|"
    r"mobile\s+app|e-?commerce|clone|system|startup|full-?stack|product)\b",
    re.IGNORECASE,
)


def normalize_intent_spec(spec: IntentSpec, prompt: str) -> IntentSpec:
    """Enforce deterministic IntentSpec hygiene independent of narrower LLM drift."""
    explicit_json = bool(_EXPLICIT_JSON_RE.search(prompt))
    output_format = spec.output_format
    if output_format == "json" and not explicit_json:
        output_format = "python_code" if _PYTHON_PROMPT_RE.search(prompt) else "markdown"

    det_checks = list(spec.deterministic_checks)
    if output_format != "json":
        det_checks = [c for c in det_checks if c != "json_parse"]
    elif "json_parse" not in det_checks:
        det_checks.append("json_parse")

    suggest_escalation = spec.suggest_mode2_escalation
    escalation_reason = spec.escalation_reason
    is_vague_multi_component = (
        bool(_BUILD_VERB_RE.search(prompt))
        and bool(_MULTI_COMPONENT_NOUN_RE.search(prompt))
        and not bool(_SINGLE_SNIPPET_RE.search(prompt))
        and not explicit_json
    )
    if is_vague_multi_component:
        suggest_escalation = True
        if not escalation_reason:
            escalation_reason = (
                "This multi-component build goal spans planning, tooling, and deployment "
                "steps better suited for a Mode 2 DAG workflow."
            )

    return spec.model_copy(
        update={
            "output_format": output_format,
            "deterministic_checks": det_checks,
            "suggest_mode2_escalation": suggest_escalation,
            "escalation_reason": escalation_reason,
        }
    )


async def narrow_intent(prompt: str, settings: Settings | None = None) -> tuple[IntentSpec, str]:
    cfg = settings or get_settings()
    chain = get_narrower_chain()
    usable_chain: list[str] = []
    for mid in chain:
        if mid.startswith("groq:"):
            try:
                validate_groq_budget(mid, prompt)
            except ValueError:
                continue
        usable_chain.append(mid)

    primary_id, primary_model, fallback_models = build_configured_chain_models(usable_chain, cfg)
    capabilities = [build_fallback_capability(*fallback_models)] if fallback_models else []

    agent: Agent[None, IntentSpec] = Agent(
        primary_model,
        output_type=ToolOutput(IntentSpec),
        system_prompt=INTENT_NARROWER_SYSTEM_PROMPT,
        model_settings=build_model_settings(
            primary_id,
            first_event_timeout=8.0,
            request_timeout=20.0,
        ),
        capabilities=capabilities,
    )
    result = await agent.run(
        prompt,
        usage_limits=UsageLimits(request_limit=4, tool_calls_limit=4),
    )
    return normalize_intent_spec(result.output, prompt), primary_id
