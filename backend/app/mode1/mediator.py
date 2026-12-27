from __future__ import annotations

import time
import uuid
from collections.abc import AsyncIterator
from typing import Any

from pydantic_ai import Agent, UsageLimits
from pydantic_ai_harness import DetectLoops

from backend.app.config import Settings, get_settings
from backend.app.mode1.narrower import narrow_intent
from backend.app.router.model_policy import (
    DEFAULT_EXECUTOR_MODEL,
    build_configured_chain_models,
    build_fallback_capability,
    get_executor_chain,
)
from backend.app.router.providers import (
    build_model_settings,
    infer_provider_and_family,
    validate_groq_budget,
)
from backend.app.schemas import MediatorResult, VerificationReport

EXECUTOR_SYSTEM_PROMPT = (
    "You are the Primary Executor in a technical AI Verification Mediator. "
    "Satisfy the IntentSpec directly. Use active voice, concise structure, and zero filler."
)


def _stub_passthrough_report(executor_model: str, executor_family: str) -> VerificationReport:
    return VerificationReport(
        verifier_model="slice1-stub-passthrough",
        verifier_family=executor_family,
        passed=True,
        overall_score=1.0,
        deterministic_passed=True,
        monty_sandbox_status="not_applicable",
        constraint_results={},
        issues=[],
    )


async def run_mode1_bare_stream(
    prompt: str,
    *,
    executor_model: str | None = None,
    settings: Settings | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    cfg = settings or get_settings()
    run_id = f"m1_{uuid.uuid4().hex[:12]}"
    t0 = time.perf_counter()
    stage_latencies: dict[str, int] = {}

    requested_executor = executor_model or DEFAULT_EXECUTOR_MODEL
    yield (
        "run_started",
        {
            "run_id": run_id,
            "executor_model": requested_executor,
            "served_from_replay": False,
        },
    )

    # Stage 1: Intent Narrower
    yield ("stage_update", {"stage": "narrowing", "message": "Building IntentSpec..."})
    t_narrow = time.perf_counter()
    intent_spec, _narrower_model = await narrow_intent(prompt, cfg)
    stage_latencies["narrowing"] = int((time.perf_counter() - t_narrow) * 1000)
    yield ("intent_spec", intent_spec.model_dump(mode="json"))

    # Stage 2: Primary Executor (streaming + DetectLoops)
    yield ("stage_update", {"stage": "executing", "message": "Streaming primary executor..."})
    t_exec = time.perf_counter()
    exec_chain = get_executor_chain(requested_executor)
    usable_exec_chain: list[str] = []
    for mid in exec_chain:
        if mid.startswith("groq:"):
            try:
                validate_groq_budget(mid, prompt)
            except ValueError:
                continue
        usable_exec_chain.append(mid)

    primary_id, primary_model, fallback_models = build_configured_chain_models(
        usable_exec_chain, cfg
    )
    _, executor_family = infer_provider_and_family(primary_id)

    capabilities: list[Any] = [DetectLoops(action="error")]
    if fallback_models:
        capabilities.append(build_fallback_capability(*fallback_models))

    exec_agent = Agent(
        primary_model,
        system_prompt=EXECUTOR_SYSTEM_PROMPT,
        model_settings=build_model_settings(
            primary_id,
            first_event_timeout=12.0,
            request_timeout=60.0,
        ),
        capabilities=capabilities,
    )

    spec_context = (
        f"IntentSpec:\n{intent_spec.model_dump_json(indent=2)}\n\n"
        f"User Prompt:\n{prompt}"
    )

    chunks: list[str] = []
    tokens_in = 0
    tokens_out = 0
    async with exec_agent.run_stream(
        spec_context,
        usage_limits=UsageLimits(request_limit=4, tool_calls_limit=6),
    ) as stream_result:
        async for delta in stream_result.stream_text(delta=True):
            chunks.append(delta)
            yield ("token_delta", {"delta": delta})
        usage = stream_result.usage
        tokens_in = int(usage.input_tokens or 0)
        tokens_out = int(usage.output_tokens or 0)

    raw_draft = "".join(chunks)
    stage_latencies["executing"] = int((time.perf_counter() - t_exec) * 1000)

    report = _stub_passthrough_report(primary_id, executor_family)
    total_ms = int((time.perf_counter() - t0) * 1000)

    yield ("stage_update", {"stage": "complete", "message": "Stream complete."})

    mediator_result = MediatorResult(
        run_id=run_id,
        executor_model=primary_id,
        executor_family=executor_family,
        verifier_model=report.verifier_model,
        fixer_model=None,
        intent_spec=intent_spec,
        raw_draft=raw_draft,
        verified_output=raw_draft,
        initial_report=report,
        final_report=report,
        diff_summary="Slice 1 bare loop: no verification diff applied.",
        issues_caught_count=0,
        issues_fixed_count=0,
        repair_passes_used=0,
        rollback_triggered=False,
        total_latency_ms=total_ms,
        stage_latencies_ms=stage_latencies,
        total_tokens_in=tokens_in,
        total_tokens_out=tokens_out,
        served_from_replay=False,
    )
    yield ("run_finished", mediator_result.model_dump(mode="json"))
