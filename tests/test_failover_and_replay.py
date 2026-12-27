from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError
from pydantic_ai import Agent
from pydantic_ai.exceptions import ModelHTTPError, ModelRequestTimeout
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from backend.app.main import app
from backend.app.mode1.narrower import INTENT_NARROWER_SYSTEM_PROMPT
from backend.app.router.model_policy import (
    DEFAULT_FALLBACK_ON,
    build_fallback_capability,
    get_executor_chain,
    get_narrower_chain,
)
from backend.app.router.providers import (
    build_model_settings,
    estimate_tokens,
    filter_openrouter_free_models,
    is_banned_model,
    validate_groq_budget,
)
from backend.app.schemas import (
    IntentSpec,
    MediatorResult,
    VerificationIssue,
    VerificationReport,
)


def _parse_sse_events(body: str) -> list[tuple[str, dict[str, Any]]]:
    events: list[tuple[str, dict[str, Any]]] = []
    current_event = "message"
    data_lines: list[str] = []
    for line in body.splitlines():
        if line.startswith("event:"):
            current_event = line.split(":", 1)[1].strip()
        elif line.startswith("data:"):
            data_lines.append(line.split(":", 1)[1].strip())
        elif line.strip() == "" and data_lines:
            raw = "\n".join(data_lines)
            events.append((current_event, json.loads(raw)))
            current_event = "message"
            data_lines = []
    if data_lines:
        raw = "\n".join(data_lines)
        events.append((current_event, json.loads(raw)))
    return events


async def test_429_cascade_failover_and_zero_network_replay(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []

    def primary_429(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        calls.append("primary")
        raise ModelHTTPError(status_code=429, model_name="primary-mock", body="rate limited")

    def failover1_timeout(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        calls.append("failover1")
        raise ModelRequestTimeout(
            "failover1-mock",
            12.0,
            setting="first_event_timeout",
        )

    def failover2_ok(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        calls.append("failover2")
        return ModelResponse(parts=[TextPart(content="recovered-on-failover-2")])

    fallback_cap = build_fallback_capability(
        FunctionModel(failover1_timeout),
        FunctionModel(failover2_ok),
    )
    assert ModelRequestTimeout in DEFAULT_FALLBACK_ON

    agent = Agent(FunctionModel(primary_429), capabilities=[fallback_cap])
    run_result = await agent.run("hello")
    assert run_result.output == "recovered-on-failover-2"
    assert calls == ["primary", "failover1", "failover2"]

    orig_send = httpx.AsyncClient.send

    async def forbid_network(self: httpx.AsyncClient, request: httpx.Request, **kwargs: Any) -> Any:
        if request.url.host == "test":
            return await orig_send(self, request, **kwargs)
        raise RuntimeError(f"Outbound network forbidden in Replay Mode: {request.url}")

    monkeypatch.setattr(httpx.AsyncClient, "send", forbid_network)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/v1/mode1/mediate",
                json={
                    "prompt": "Summarize CAP theorem in 3 crisp bullet points.",
                    "replay_mode": True,
                    "replay_fixture_id": "mode1_bare_stub",
                },
            )
            assert resp.status_code == 200
            assert "text/event-stream" in resp.headers.get("content-type", "")
            events = _parse_sse_events(resp.text)

    event_names = [name for name, _ in events]
    assert "run_started" in event_names
    assert "stage_update" in event_names
    assert "intent_spec" in event_names
    assert "token_delta" in event_names
    assert event_names[-1] == "run_finished"

    finished_payload = events[-1][1]
    result = MediatorResult.model_validate(finished_payload)
    assert result.served_from_replay is True
    assert result.verified_output.strip() != ""


async def test_health_and_models_endpoints() -> None:
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            health = await client.get("/api/v1/health")
            assert health.status_code == 200
            data = health.json()
            assert data["status"] == "ok"
            assert data["sqlite_wal"] is True
            assert data["monty_ready"] is True
            assert data["replay_fixtures_count"] >= 1

            models_resp = await client.get("/api/v1/models")
            assert models_resp.status_code == 200
            models = models_resp.json()["models"]
            assert len(models) >= 4
            by_id = {m["id"]: m for m in models}
            assert "nim:nvidia/nemotron-3-ultra-550b-a55b" in by_id
            assert by_id["nim:nvidia/nemotron-3-ultra-550b-a55b"]["supports_native_json"] is False


def test_schemas_forbid_extra_fields_and_count_blocking_issues() -> None:
    with pytest.raises(ValidationError):
        IntentSpec.model_validate(
            {
                "task_summary": "Summarize API contract cleanly.",
                "strictness_mode": "structured_analytical",
                "output_format": "markdown",
                "unexpected_key": "nope",
            }
        )

    report = VerificationReport(
        verifier_model="google:gemma-4-31b-it",
        verifier_family="google",
        passed=False,
        overall_score=0.7,
        deterministic_passed=True,
        issues=[
            VerificationIssue(
                issue_id="ISS-1",
                category="constraint_violation",
                severity="blocking",
                source="cross_model_llm",
                quote_span="bad line",
                explanation="Violates rule.",
                fix_instruction="Fix line.",
            ),
            VerificationIssue(
                issue_id="ISS-2",
                category="bloat_or_filler",
                severity="advisory",
                source="deterministic_python",
                quote_span="Sure!",
                explanation="Minor filler.",
                fix_instruction="Remove filler.",
            ),
        ],
    )
    assert report.blocking_count == 1


@pytest.mark.parametrize(
    "model_id",
    [
        "google:gemini-2.0-flash",
        "google:gemini-2.5-flash",
        "google:gemini-2.5-pro",
        "google:gemini-4-argon",
        "nim:deepseek-ai/deepseek-v4.1-flash",
        "groq:llama-3.1-8b-instant",
        "groq:llama-3.3-70b-versatile",
    ],
)
def test_banned_deprecated_models_rejected(model_id: str) -> None:
    assert is_banned_model(model_id) is True


def test_provider_parameter_stripping_and_groq_guard() -> None:
    raw = {
        "frequency_penalty": 0.4,
        "presence_penalty": 0.2,
        "temperature": 0.7,
        "top_k": 40,
        "top_p": 0.9,
    }
    lite_settings = build_model_settings("google:gemini-3.5-flash-lite", base_settings=raw)
    assert "frequency_penalty" not in lite_settings
    assert "presence_penalty" not in lite_settings
    assert "temperature" not in lite_settings
    assert "top_k" not in lite_settings

    helium_settings = build_model_settings("google:gemini-helium", base_settings=raw)
    assert "temperature" not in helium_settings
    assert "top_p" not in helium_settings

    groq_settings = build_model_settings("groq:openai/gpt-oss-20b")
    assert groq_settings.get("thinking") == "low" or groq_settings.get("extra_body", {}).get(
        "reasoning_effort"
    ) == "low"

    long_prompt = "token " * 3500
    assert estimate_tokens(long_prompt) > 3000
    with pytest.raises(ValueError, match="3,000"):
        validate_groq_budget("groq:openai/gpt-oss-20b", long_prompt)


def test_openrouter_filter_and_asd_ste100_rule() -> None:
    sample = [
        {"id": "z-ai/glm-5.3:free", "supported_parameters": ["tools", "structured_outputs"]},
        {"id": "vendor/no-tools:free", "supported_parameters": ["temperature"]},
        {"id": "vendor/paid-model", "supported_parameters": ["tools"]},
    ]
    filtered = filter_openrouter_free_models(sample)
    assert "openrouter:z-ai/glm-5.3:free" in filtered
    assert "openrouter:vendor/no-tools:free" not in filtered
    assert "openrouter:vendor/paid-model" not in filtered
    assert filtered[-1] == "openrouter:openrouter/free"

    assert (
        "Write IntentSpec fields, constraints, and summaries ~80% of the way to ASD-STE100: "
        "use active voice, short declarative sentences, consistent technical terms, and zero "
        "conversational filler."
    ) in INTENT_NARROWER_SYSTEM_PROMPT

    narrower_chain = get_narrower_chain()
    assert narrower_chain[0] == "google:gemini-3.5-flash-lite"
    assert "ollama:gemma4:12b" in narrower_chain

    exec_chain = get_executor_chain()
    assert exec_chain[0] == "google:gemini-3.5-flash-lite"
    assert "openrouter:openrouter/free" in exec_chain
