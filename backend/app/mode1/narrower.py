from __future__ import annotations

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
- Record genuine ambiguities in ambiguity_assumptions instead of blocking the user.
- Set suggest_mode2_escalation=true only when the task needs multiple external tools or SaaS steps.
"""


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
    return result.output, primary_id
