from __future__ import annotations

import json
import socket
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

REQUIRED_LOCAL_AUTO_EXEC = {
    "web_search",
    "url_fetch",
    "python_sandbox",
    "artifact_exporter",
    "llm_reasoning",
}

REQUIRED_EXTERNAL_NAMES = {
    "Firecrawl",
    "Scrapling",
    "API Anything",
    "Bridge Anything",
    "Cloudflare Workers AI",
    "AWS Amplify Basic",
    "Vercel",
    "Supabase",
    "Remotion",
}


def test_tools_registry_schema_and_required_entries() -> None:
    from backend.app.mode2.registry import load_tools_registry

    registry_path = Path("backend/data/tools_registry.json")
    assert registry_path.exists(), "backend/data/tools_registry.json must exist"

    entries = load_tools_registry(str(registry_path))
    assert 12 <= len(entries) <= 18, f"Expected 12-18 tools, got {len(entries)}"

    by_id = {entry.id: entry for entry in entries}
    assert len(by_id) == len(entries), "Tool IDs must be unique"

    for local_id in REQUIRED_LOCAL_AUTO_EXEC:
        assert local_id in by_id, f"Missing local auto_exec tool: {local_id}"
        assert by_id[local_id].execution_mode == "auto_exec"

    names = {entry.name for entry in entries}
    for required_name in REQUIRED_EXTERNAL_NAMES:
        assert required_name in names, f"Missing required external tool: {required_name}"

    for entry in entries:
        assert entry.category.strip()
        assert entry.free_tier_summary.strip()
        assert len(entry.strengths) >= 1
        assert len(entry.tradeoffs) >= 1
        assert entry.url.startswith("https://") or entry.url.startswith("http://")
        if entry.id not in REQUIRED_LOCAL_AUTO_EXEC:
            assert entry.execution_mode == "guided_handoff"


def _make_node(
    node_id: str,
    *,
    tool_id: str = "web_search",
    tool_name: str = "Web Search",
    execution_mode: str = "auto_exec",
    dependencies: list[str] | None = None,
    official_url: str | None = "https://example.com/search",
    rationale: str = "Execute deterministic local step for MVP comparison.",
    outbound_prompt_preview: str = "Run step and return structured summary output.",
) -> dict:
    return {
        "node_id": node_id,
        "title": f"Step {node_id}",
        "execution_mode": execution_mode,
        "tool_id": tool_id,
        "tool_name": tool_name,
        "rationale": rationale,
        "dependencies": dependencies or [],
        "official_url": official_url,
        "outbound_prompt_preview": outbound_prompt_preview,
        "expected_output_format": "markdown",
    }


def _make_plan(nodes: list[dict], edges: list[dict]) -> dict:
    return {
        "plan_id": "plan_test_001",
        "user_goal": "Compare AWS Amplify Basic vs Vercel + Supabase for a $0/mo MVP stack.",
        "workflow_title": "MVP Stack Comparison DAG",
        "goal_summary": "Compare two $0/mo deployment stacks with Postgres and auth.",
        "nodes": nodes,
        "edges": edges,
        "discovered_tools": [],
        "served_from_replay": False,
        "planner_model": None,
    }


def test_dag_validator_accepts_valid_acyclic_plan() -> None:
    from backend.app.mode2.planner import validate_dag_plan
    from backend.app.mode2.registry import load_tools_registry_map
    from backend.app.schemas import DAGPlan

    registry = load_tools_registry_map()
    plan = DAGPlan.model_validate(
        _make_plan(
            nodes=[
                _make_node("n1", tool_id="web_search", execution_mode="auto_exec"),
                _make_node(
                    "n2",
                    tool_id="vercel",
                    tool_name="Vercel",
                    execution_mode="guided_handoff",
                    dependencies=["n1"],
                    official_url="https://vercel.com",
                ),
                _make_node(
                    "n3",
                    tool_id="llm_reasoning",
                    tool_name="LLM Reasoning",
                    execution_mode="auto_exec",
                    dependencies=["n2"],
                ),
            ],
            edges=[
                {"source": "n1", "target": "n2"},
                {"source": "n2", "target": "n3"},
            ],
        )
    )
    order = validate_dag_plan(plan, registry)
    assert order == ["n1", "n2", "n3"]


def test_dag_validator_rejects_cycles_via_kahn() -> None:
    from backend.app.mode2.planner import validate_dag_plan
    from backend.app.mode2.registry import load_tools_registry_map
    from backend.app.schemas import DAGPlan

    registry = load_tools_registry_map()
    cyclic_plan = DAGPlan.model_validate(
        _make_plan(
            nodes=[
                _make_node("node_a", dependencies=["node_c"]),
                _make_node("node_b", dependencies=["node_a"]),
                _make_node("node_c", dependencies=["node_b"]),
            ],
            edges=[
                {"source": "node_a", "target": "node_b"},
                {"source": "node_b", "target": "node_c"},
                {"source": "node_c", "target": "node_a"},
            ],
        )
    )
    with pytest.raises(ValueError, match="cycle"):
        validate_dag_plan(cyclic_plan, registry)


def test_dag_validator_rejects_too_few_or_too_many_nodes() -> None:
    from pydantic import ValidationError

    from backend.app.schemas import DAGPlan

    with pytest.raises(ValidationError):
        DAGPlan.model_validate(_make_plan(nodes=[_make_node("only_one")], edges=[]))

    seven_nodes = [_make_node(f"n{i}") for i in range(1, 8)]
    with pytest.raises(ValidationError):
        DAGPlan.model_validate(_make_plan(nodes=seven_nodes, edges=[]))


def test_dag_validator_rejects_invalid_edge_reference() -> None:
    from backend.app.mode2.planner import validate_dag_plan
    from backend.app.mode2.registry import load_tools_registry_map
    from backend.app.schemas import DAGPlan

    registry = load_tools_registry_map()
    bad_edge_plan = DAGPlan.model_validate(
        _make_plan(
            nodes=[_make_node("n1"), _make_node("n2")],
            edges=[{"source": "n1", "target": "ghost_node"}],
        )
    )
    with pytest.raises(ValueError, match="unknown"):
        validate_dag_plan(bad_edge_plan, registry)


def test_dag_validator_rejects_auto_exec_on_external_saas_tool() -> None:
    from backend.app.mode2.planner import validate_dag_plan
    from backend.app.mode2.registry import load_tools_registry_map
    from backend.app.schemas import DAGPlan

    registry = load_tools_registry_map()
    dishonest_plan = DAGPlan.model_validate(
        _make_plan(
            nodes=[
                _make_node("n1", tool_id="web_search", execution_mode="auto_exec"),
                _make_node(
                    "n2",
                    tool_id="vercel",
                    tool_name="Vercel",
                    execution_mode="auto_exec",
                    dependencies=["n1"],
                    official_url="https://vercel.com",
                ),
            ],
            edges=[{"source": "n1", "target": "n2"}],
        )
    )
    with pytest.raises(ValueError, match="auto_exec"):
        validate_dag_plan(dishonest_plan, registry)


def test_dag_validator_rejects_unverified_handoff_url() -> None:
    from backend.app.mode2.planner import validate_dag_plan
    from backend.app.mode2.registry import load_tools_registry_map
    from backend.app.schemas import DAGPlan

    registry = load_tools_registry_map()
    invented_url_plan = DAGPlan.model_validate(
        _make_plan(
            nodes=[
                _make_node("n1", tool_id="web_search", execution_mode="auto_exec"),
                _make_node(
                    "n2",
                    tool_id="vercel",
                    tool_name="Vercel",
                    execution_mode="guided_handoff",
                    dependencies=["n1"],
                    official_url="https://vercel-fake-hallucinated.example/deploy",
                ),
            ],
            edges=[{"source": "n1", "target": "n2"}],
        )
    )
    with pytest.raises(ValueError, match="url|URL|verified"):
        validate_dag_plan(invented_url_plan, registry)


def _mock_public_dns(
    monkeypatch: pytest.MonkeyPatch,
    allowed_hosts: set[str],
) -> None:
    def _fake_getaddrinfo(host: Any, port: Any, *args: Any, **kwargs: Any) -> list[Any]:
        host_str = str(host).strip().lower().rstrip(".")
        if host_str in allowed_hosts:
            return [(socket.AF_INET, socket.SOCK_STREAM, 0, "", ("93.184.216.34", 0))]
        raise AssertionError(f"Unexpected live DNS lookup in offline test: {host_str}")

    monkeypatch.setattr(socket, "getaddrinfo", _fake_getaddrinfo)


@pytest.mark.asyncio
async def test_anti_hallucination_url_gate_verbatim_and_http_200(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.mode2.discovery import DiscoveredCandidate, verify_candidates_against_sources

    _mock_public_dns(monkeypatch, {"supabase.com", "dead-link.example", "error.example"})

    status_map = {
        "https://supabase.com": 200,
        "https://dead-link.example": 404,
        "https://error.example": 500,
    }

    async def handler(request: httpx.Request) -> httpx.Response:
        code = status_map.get(str(request.url), 404)
        return httpx.Response(code, text="ok" if code == 200 else "fail")

    transport = httpx.MockTransport(handler)
    allowed_sources = {
        "https://supabase.com",
        "https://dead-link.example",
        "https://error.example",
    }
    candidates = [
        DiscoveredCandidate(
            name="Supabase",
            url="https://supabase.com",
            snippet="Open source Postgres platform.",
            provider="exa",
        ),
        DiscoveredCandidate(
            name="Hallucinated",
            url="https://not-in-sources.example",
            snippet="Should be rejected before HTTP check.",
            provider="exa",
        ),
        DiscoveredCandidate(
            name="Dead Link",
            url="https://dead-link.example",
            snippet="Returns 404.",
            provider="tavily",
        ),
        DiscoveredCandidate(
            name="Server Error",
            url="https://error.example",
            snippet="Returns 500.",
            provider="ddgs",
        ),
        DiscoveredCandidate(
            name="Bad Scheme",
            url="ftp://supabase.com",
            snippet="Non-HTTP scheme.",
            provider="ddgs",
        ),
    ]

    async with httpx.AsyncClient(transport=transport) as client:
        verified = await verify_candidates_against_sources(
            candidates,
            allowed_source_urls=allowed_sources,
            http_client=client,
        )

    assert len(verified) == 1
    assert verified[0].url == "https://supabase.com"
    assert verified[0].http_status == 200


@pytest.mark.asyncio
async def test_discovery_skips_unconfigured_providers_gracefully(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.config import Settings
    from backend.app.mode2.discovery import discover_external_tools

    _mock_public_dns(monkeypatch, {"vercel.com"})

    settings = Settings(exa_api_key="", tavily_api_key="")

    async def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text="ok")

    transport = httpx.MockTransport(handler)

    def fake_ddgs_search(query: str, max_results: int = 5) -> list[dict[str, str]]:
        return [
            {
                "title": "Vercel",
                "href": "https://vercel.com",
                "body": "Zero-config frontend hosting.",
            }
        ]

    async with httpx.AsyncClient(transport=transport) as client:
        results = await discover_external_tools(
            "free tier MVP hosting",
            settings=settings,
            http_client=client,
            ddgs_search_fn=fake_ddgs_search,
        )

    assert len(results) == 1
    assert results[0].url == "https://vercel.com"
    assert results[0].provider == "ddgs"


def test_mode2_plan_endpoint_replay_mode_zero_network(monkeypatch: pytest.MonkeyPatch) -> None:
    from backend.app.main import create_app

    async def forbid_network(*args: object, **kwargs: object) -> None:
        raise RuntimeError("Outbound network call is forbidden in Replay Mode")

    monkeypatch.setattr(httpx.AsyncClient, "send", forbid_network)

    app = create_app()
    with TestClient(app) as client:
        resp = client.post(
            "/api/v1/mode2/plan",
            json={
                "goal": (
                    "Plan a $0/mo MVP stack comparing AWS Amplify Basic vs Vercel + Supabase."
                ),
                "allow_web_discovery": True,
                "replay_mode": True,
            },
        )
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert "run_id" in data
        assert "state" in data
        state = data["state"]
        assert state["status"] == "PENDING"
        assert state["served_from_replay"] is True
        plan = state["graph"]
        assert plan["served_from_replay"] is True
        assert 2 <= len(plan["nodes"]) <= 6
        serialized = json.dumps(plan)
        assert "AWS Amplify Basic" in serialized
        assert "Vercel" in serialized
        assert "Supabase" in serialized

        tools_resp = client.get("/api/v1/tools")
        assert tools_resp.status_code == 200
        tools_data = tools_resp.json()
        assert "local_executable" in tools_data
        assert "external_closed" in tools_data
        assert "mcp_servers" in tools_data
        total_tools = len(tools_data["local_executable"]) + len(tools_data["external_closed"])
        assert 12 <= total_tools <= 18
