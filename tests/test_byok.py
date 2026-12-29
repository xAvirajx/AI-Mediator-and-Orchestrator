from __future__ import annotations

import json
import os
import socket
import sqlite3
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic_ai.messages import ModelMessage, ModelResponse, ToolCallPart
from pydantic_ai.models.anthropic import AnthropicModel
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.openai import OpenAIChatModel, OpenAIResponsesModel

from backend.app.config import Settings
from backend.app.main import create_app
from backend.app.mode1.mediator import run_mode1_stream
from backend.app.mode2.runner import sanitize_error_message
from backend.app.router.byok import (
    BYOK_PROVIDER_CATALOG,
    ByokContext,
    build_byok_model,
    infer_byok_family,
    validate_byok_base_url,
)
from backend.app.schemas import DAGNode, DAGPlan, IntentSpec

FAKE_KEY = "sk-test-super-secret-9999"


def _make_public_getaddrinfo(ip: str = "93.184.216.34"):
    async def _fake_getaddrinfo(self: Any, host: str, port: Any, *args: Any, **kwargs: Any):
        return [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 0)),
        ]

    return _fake_getaddrinfo


def _tool_output_response(info: AgentInfo, payload: dict[str, Any]) -> ModelResponse:
    tool_name = info.output_tools[0].name if info.output_tools else "final_result"
    return ModelResponse(parts=[ToolCallPart(tool_name=tool_name, args=json.dumps(payload))])


def _streaming_text_model(text: str) -> FunctionModel:
    async def stream_fn(messages: list[ModelMessage], info: AgentInfo) -> AsyncIterator[str]:
        yield text

    return FunctionModel(stream_function=stream_fn)


def test_byok_context_repr_redacts_api_key() -> None:
    ctx = ByokContext(
        provider="anthropic",
        api_key=FAKE_KEY,
        model_id="claude-sonnet-5-5",
        base_url=None,
    )
    rendered = repr(ctx)
    assert FAKE_KEY not in rendered
    assert "[REDACTED]" in rendered
    assert FAKE_KEY not in str(ctx)


@pytest.mark.parametrize(
    "raw_msg",
    [
        f"Upstream 401: invalid key {FAKE_KEY}",
        "Auth failed: xai-abcdef1234567890xyz",
        "Bad token: pplx-abcdef1234567890xyz",
        "Bad key: gsk_abcdef1234567890xyz",
        "Bad key: nvapi-abcdef1234567890xyz",
        "Bad key: sk-or-v1-abcdef1234567890xyz",
        "Google error AIzaSyD1234567890abcdef1234567890",
        f"Header leak X-User-API-Key: {FAKE_KEY}",
        "Custom non-prefix token my-opaque-secret-value-42",
    ],
)
def test_sanitize_error_message_redacts_user_keys_and_prefixes(raw_msg: str) -> None:
    cleaned = sanitize_error_message(
        raw_msg,
        extra_secrets=[FAKE_KEY, "my-opaque-secret-value-42"],
    )
    assert FAKE_KEY not in cleaned
    assert "xai-abcdef1234567890xyz" not in cleaned
    assert "pplx-abcdef1234567890xyz" not in cleaned
    assert "gsk_abcdef1234567890xyz" not in cleaned
    assert "nvapi-abcdef1234567890xyz" not in cleaned
    assert "sk-or-v1-abcdef1234567890xyz" not in cleaned
    assert "AIzaSyD1234567890abcdef1234567890" not in cleaned
    assert "my-opaque-secret-value-42" not in cleaned
    assert "[REDACTED]" in cleaned


@pytest.mark.parametrize(
    "unsafe_url",
    [
        "http://api.openai.com/v1",
        "file:///etc/passwd",
        "https://127.0.0.1/v1",
        "https://[::1]/v1",
        "https://localhost/v1",
        "https://sub.localhost/v1",
        "https://169.254.169.254/latest",
        "https://192.168.1.5/v1",
        "https://10.0.0.1/v1",
        "https://172.16.0.1/v1",
        "https://user:pass@api.example.com/v1",
    ],
)
async def test_validate_byok_base_url_rejects_unsafe_urls(unsafe_url: str) -> None:
    with pytest.raises(ValueError):
        await validate_byok_base_url(unsafe_url)


async def test_validate_byok_base_url_allows_public_https_and_blocks_private_dns() -> None:
    with patch("asyncio.BaseEventLoop.getaddrinfo", _make_public_getaddrinfo("93.184.216.34")):
        validated = await validate_byok_base_url("https://api.cohere.ai/compatibility/v1")
        assert validated == "https://api.cohere.ai/compatibility/v1"

    with patch("asyncio.BaseEventLoop.getaddrinfo", _make_public_getaddrinfo("127.0.0.1")):
        with pytest.raises(ValueError):
            await validate_byok_base_url("https://evil.example.com/v1")


def test_byok_catalog_excludes_github_models_and_covers_official_providers() -> None:
    ids = {p.id for p in BYOK_PROVIDER_CATALOG}
    assert "github" not in ids
    assert "github_models" not in ids
    expected = {
        "google",
        "anthropic",
        "openai",
        "xai",
        "perplexity",
        "openrouter",
        "deepseek",
        "mistral",
        "groq",
        "together",
        "fireworks",
        "nvidia",
        "custom_openai_compatible",
    }
    assert expected.issubset(ids)


@pytest.mark.parametrize(
    ("provider", "model_id", "expected_family"),
    [
        ("google", "gemini-3.5-flash-lite", "google"),
        ("anthropic", "claude-sonnet-5-5", "anthropic"),
        ("openai", "gpt-5.4", "openai"),
        ("xai", "grok-4", "xai"),
        ("perplexity", "sonar-pro", "perplexity"),
        ("deepseek", "deepseek-chat", "deepseek"),
        ("mistral", "mistral-large-latest", "mistral"),
        ("openrouter", "anthropic/claude-sonnet-5-5", "anthropic"),
        ("openrouter", "openai/gpt-5.4", "openai"),
        ("openrouter", "x-ai/grok-4", "xai"),
        ("openrouter", "google/gemini-3.5-flash", "google"),
        ("openrouter", "deepseek/deepseek-r1", "deepseek"),
        ("openrouter", "mistralai/mistral-large", "mistral"),
    ],
)
def test_infer_byok_family(provider: str, model_id: str, expected_family: str) -> None:
    assert infer_byok_family(provider, model_id) == expected_family


def test_build_byok_model_uses_official_endpoints_and_ignores_custom_url_for_builtin() -> None:
    env_before = dict(os.environ)

    g_model = build_byok_model(
        ByokContext(
            provider="google",
            api_key=FAKE_KEY,
            model_id="gemini-3.5-flash-lite",
            base_url="https://attacker.example.com/v1",
        )
    )
    assert isinstance(g_model, GoogleModel)

    a_model = build_byok_model(
        ByokContext(
            provider="anthropic",
            api_key=FAKE_KEY,
            model_id="claude-sonnet-5-5",
            base_url="https://attacker.example.com/v1",
        )
    )
    assert isinstance(a_model, AnthropicModel)

    o_model = build_byok_model(
        ByokContext(
            provider="openai",
            api_key=FAKE_KEY,
            model_id="gpt-5.4",
            base_url="https://attacker.example.com/v1",
        )
    )
    assert isinstance(o_model, (OpenAIChatModel, OpenAIResponsesModel))

    for prov, expected_host in [
        ("xai", "api.x.ai"),
        ("perplexity", "api.perplexity.ai"),
        ("openrouter", "openrouter.ai"),
        ("deepseek", "api.deepseek.com"),
        ("mistral", "api.mistral.ai"),
        ("groq", "api.groq.com"),
        ("together", "api.together.xyz"),
        ("fireworks", "api.fireworks.ai"),
        ("nvidia", "integrate.api.nvidia.com"),
    ]:
        m = build_byok_model(
            ByokContext(
                provider=prov,
                api_key=FAKE_KEY,
                model_id="test-model",
                base_url="https://attacker.example.com/v1",
            )
        )
        assert isinstance(m, OpenAIChatModel)
        assert expected_host in m._provider.base_url
        assert "attacker.example.com" not in m._provider.base_url

    custom_model = build_byok_model(
        ByokContext(
            provider="custom_openai_compatible",
            api_key=FAKE_KEY,
            model_id="command-a",
            base_url="https://api.cohere.ai/compatibility/v1",
        )
    )
    assert isinstance(custom_model, OpenAIChatModel)
    assert "api.cohere.ai" in custom_model._provider.base_url

    assert dict(os.environ) == env_before


async def test_mode1_byok_cross_family_zero_persistence_and_env_untouched() -> None:
    env_before = dict(os.environ)
    observed: dict[str, Any] = {}

    def fake_build_byok_model(byok: ByokContext):
        observed["api_key"] = byok.api_key
        observed["provider"] = byok.provider
        return _streaming_text_model("Verified answer from BYOK model.")

    async def fake_narrow(prompt: str, cfg: Settings):
        return (
            IntentSpec(
                task_summary="Answer the user question concisely.",
                strictness_mode="structured_analytical",
                output_format="markdown",
                hard_constraints=["Keep answer concise."],
                deterministic_checks=["strip_filler"],
            ),
            "google:gemini-3.5-flash-lite",
        )

    def verifier_fn(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        return _tool_output_response(
            info,
            {
                "overall_score": 0.95,
                "constraint_results": {"Keep answer concise.": "PASS"},
                "issues": [],
            },
        )

    byok = ByokContext(
        provider="anthropic",
        api_key=FAKE_KEY,
        model_id="claude-sonnet-5-5",
    )

    events: list[tuple[str, dict[str, Any]]] = []
    with patch("backend.app.mode1.mediator.build_byok_model", side_effect=fake_build_byok_model):
        async for ev_name, payload in run_mode1_stream(
            "Explain idempotency briefly.",
            executor_model="byok:anthropic:claude-sonnet-5-5",
            narrow_fn=fake_narrow,
            verifier_model_override=FunctionModel(verifier_fn),
            verifier_model_id="google:gemma-4-31b-it",
            byok=byok,
            settings=Settings(gemini_api_key="dummy-server-key"),
        ):
            events.append((ev_name, payload))

    assert observed["api_key"] == FAKE_KEY
    assert observed["provider"] == "anthropic"
    assert dict(os.environ) == env_before

    finished = [p for n, p in events if n == "run_finished"]
    assert len(finished) == 1
    result = finished[0]
    assert result["executor_family"] == "anthropic"
    assert result["final_report"]["verifier_family"] != "anthropic"
    assert FAKE_KEY not in json.dumps(events)


def test_http_byok_routes_no_store_zero_sqlite_leak_and_query_param_rejected(
    tmp_path: Path,
) -> None:
    db_path = tmp_path / "byok_test.db"
    env_before = dict(os.environ)
    observed: dict[str, Any] = {}

    def fake_build_byok_model(byok: ByokContext):
        observed["api_key"] = byok.api_key
        observed["provider"] = byok.provider
        return _streaming_text_model("BYOK live output.")

    async def fake_narrow(prompt: str, cfg: Settings):
        return (
            IntentSpec(
                task_summary="Answer concisely.",
                strictness_mode="structured_analytical",
                output_format="markdown",
                hard_constraints=["Be concise."],
                deterministic_checks=["strip_filler"],
            ),
            "google:gemini-3.5-flash-lite",
        )

    def verifier_fn(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        return _tool_output_response(
            info,
            {"overall_score": 0.92, "constraint_results": {}, "issues": []},
        )

    app = create_app()
    test_settings = Settings(
        sqlite_db_path=str(db_path),
        gemini_api_key="dummy-server-key",
    )

    with (
        patch("backend.app.main.get_settings", return_value=test_settings),
        patch("backend.app.api.routes_mode1.get_settings", return_value=test_settings),
        patch("backend.app.api.routes_mode2.get_settings", return_value=test_settings),
        patch("backend.app.api.routes_meta.get_settings", return_value=test_settings),
        patch("backend.app.mode1.mediator.build_byok_model", side_effect=fake_build_byok_model),
        patch("backend.app.api.routes_mode2.build_byok_model", side_effect=fake_build_byok_model),
        patch("backend.app.mode1.mediator.narrow_intent", side_effect=fake_narrow),
        patch("backend.app.mode1.verifier.build_configured_chain_models") as mock_ver_chain,
        patch("backend.app.api.routes_mode2.plan_dag") as mock_plan_dag,
        TestClient(app) as client,
    ):
        mock_ver_chain.return_value = (
            "google:gemma-4-31b-it",
            FunctionModel(verifier_fn),
            [],
        )

        async def _run_plan_dag(*args: Any, **kwargs: Any) -> DAGPlan:
            assert kwargs.get("model_override") is not None
            return DAGPlan(
                plan_id="plan_byok_1",
                user_goal="Compare options",
                workflow_title="BYOK Plan",
                goal_summary="Two-step BYOK test workflow",
                nodes=[
                    DAGNode(
                        node_id="step_1",
                        title="Research",
                        execution_mode="auto_exec",
                        tool_id="llm_reasoning",
                        tool_name="LLM Reasoning",
                        rationale="Synthesize facts locally.",
                        dependencies=[],
                        official_url=None,
                        outbound_prompt_preview="Analyze the trade-offs concisely.",
                        expected_output_format="markdown",
                    ),
                    DAGNode(
                        node_id="step_2",
                        title="Summarize",
                        execution_mode="auto_exec",
                        tool_id="llm_reasoning",
                        tool_name="LLM Reasoning",
                        rationale="Produce final brief.",
                        dependencies=["step_1"],
                        official_url=None,
                        outbound_prompt_preview="Write the final recommendation.",
                        expected_output_format="markdown",
                    ),
                ],
                edges=[{"source": "step_1", "target": "step_2"}],
                discovered_tools=[],
                served_from_replay=False,
            )

        mock_plan_dag.side_effect = _run_plan_dag

        # 1. Providers catalog excludes github models
        prov_res = client.get("/api/v1/byok/providers")
        assert prov_res.status_code == 200
        prov_ids = {p["id"] for p in prov_res.json()["providers"]}
        assert "github" not in prov_ids
        assert "openrouter" in prov_ids

        # 2. Query-param API key is rejected with 400
        qp_res = client.post(
            f"/api/v1/byok/test?api_key={FAKE_KEY}",
            json={"model_id": "gpt-5.4"},
            headers={"X-User-Provider": "openai"},
        )
        assert qp_res.status_code == 400

        # 3. Unsafe custom base URL returns 400
        ssrf_res = client.post(
            "/api/v1/byok/test",
            json={"model_id": "custom-model"},
            headers={
                "X-User-API-Key": FAKE_KEY,
                "X-User-Provider": "custom_openai_compatible",
                "X-User-Base-URL": "https://169.254.169.254/latest/meta-data",
            },
        )
        assert ssrf_res.status_code == 400

        # 4. Mode 1 BYOK sets Cache-Control: no-store and never stores key
        m1_res = client.post(
            "/api/v1/mode1/mediate",
            json={
                "prompt": "Explain idempotency.",
                "executor_model": "byok:anthropic:claude-sonnet-5-5",
                "replay_mode": False,
            },
            headers={
                "X-User-API-Key": FAKE_KEY,
                "X-User-Provider": "anthropic",
            },
        )
        assert m1_res.status_code == 200
        assert m1_res.headers.get("cache-control") == "no-store"
        assert FAKE_KEY not in m1_res.text

        # 5. Mode 2 Plan BYOK sets Cache-Control: no-store and never stores key
        m2_plan_res = client.post(
            "/api/v1/mode2/plan",
            json={
                "goal": "Compare two hosting stacks for MVP",
                "executor_model": "byok:anthropic:claude-sonnet-5-5",
                "allow_web_discovery": False,
                "replay_mode": False,
            },
            headers={
                "X-User-API-Key": FAKE_KEY,
                "X-User-Provider": "anthropic",
            },
        )
        assert m2_plan_res.status_code == 200
        assert m2_plan_res.headers.get("cache-control") == "no-store"
        assert FAKE_KEY not in m2_plan_res.text
        run_id = m2_plan_res.json()["run_id"]

        # 6. Mode 2 Stream BYOK sets Cache-Control: no-store and never stores key
        m2_stream_res = client.post(
            f"/api/v1/mode2/runs/{run_id}/stream",
            json={"replay_mode": False},
            headers={
                "X-User-API-Key": FAKE_KEY,
                "X-User-Provider": "anthropic",
            },
        )
        assert m2_stream_res.status_code == 200
        assert m2_stream_res.headers.get("cache-control") == "no-store"
        assert FAKE_KEY not in m2_stream_res.text

        # 7. POST /api/v1/byok/test returns sanitized ok/message with Cache-Control: no-store
        def _mock_handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"data": [{"id": "gpt-5.4"}]})

        with patch(
            "backend.app.router.byok._build_test_http_client",
            return_value=httpx.AsyncClient(transport=httpx.MockTransport(_mock_handler)),
        ):
            test_res = client.post(
                "/api/v1/byok/test",
                json={"model_id": "gpt-5.4"},
                headers={
                    "X-User-API-Key": FAKE_KEY,
                    "X-User-Provider": "openai",
                },
            )
        assert test_res.status_code == 200
        assert test_res.headers.get("cache-control") == "no-store"
        assert test_res.json()["ok"] is True
        assert FAKE_KEY not in test_res.text

    assert observed["api_key"] == FAKE_KEY
    assert dict(os.environ) == env_before

    # Raw SQLite file AND table rows must contain ZERO occurrences of the user key
    raw_bytes = db_path.read_bytes()
    assert FAKE_KEY.encode("utf-8") not in raw_bytes
    conn = sqlite3.connect(str(db_path))
    try:
        for table in ("mode1_runs", "workflow_runs", "workflow_nodes", "replay_fixtures"):
            rows = conn.execute(f"SELECT * FROM {table}").fetchall()
            assert FAKE_KEY not in json.dumps(rows)
    finally:
        conn.close()
