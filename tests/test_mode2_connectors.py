from __future__ import annotations

import json
import socket
import sqlite3
from pathlib import Path
from typing import Any

import httpx
import pytest
from httpx import ASGITransport, AsyncClient
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from backend.app.config import Settings
from backend.app.main import create_app
from backend.app.mode2.runner import create_initial_run_state
from backend.app.schemas import DAGPlan, HandoffPacket
from backend.app.storage.sqlite_store import SQLiteStore

FAKE_GH_TOKEN = "github_pat_SUPERSECRET_999999"
FAKE_NOTION_TOKEN = "ntn_SUPERSECRET_NOTION_888888"
FAKE_MCP_TOKEN = "mcp_bearer_opaque_secret_777777"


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
            events.append((current_event, json.loads("\n".join(data_lines))))
            current_event = "message"
            data_lines = []
    if data_lines:
        events.append((current_event, json.loads("\n".join(data_lines))))
    return events


def _patch_public_dns(monkeypatch: pytest.MonkeyPatch, ip: str = "93.184.216.34") -> None:
    def _fake_getaddrinfo(host: Any, port: Any, *args: Any, **kwargs: Any) -> list[Any]:
        host_str = str(host).strip().lower().rstrip(".")
        if host_str in {"127.0.0.1", "localhost", "::1"}:
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]
        if host_str == "private.example.com":
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.42", 0))]
        if host_str == "unresolvable.invalid":
            raise socket.gaierror("Name or service not known")
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, 0))]

    monkeypatch.setattr(socket, "getaddrinfo", _fake_getaddrinfo)


def _make_paused_plan(
    expected_output_format: str = "markdown",
    tool_id: str = "github",
    tool_name: str = "GitHub",
    official_url: str = "https://github.com",
) -> DAGPlan:
    return DAGPlan.model_validate(
        {
            "plan_id": "plan_conn_01",
            "user_goal": "Inspect repo metadata and produce a deployment summary.",
            "workflow_title": "Connector Permission Flow",
            "goal_summary": "Run external step via approved connector and synthesize.",
            "nodes": [
                {
                    "node_id": "ext_step",
                    "title": "Fetch Repo Info",
                    "execution_mode": "guided_handoff",
                    "tool_id": tool_id,
                    "tool_name": tool_name,
                    "rationale": "Requires user-approved official connector or manual step.",
                    "dependencies": [],
                    "official_url": official_url,
                    "outbound_prompt_preview": "Fetch repository summary and return output.",
                    "expected_output_format": expected_output_format,
                    "verification_criteria": "Must contain repo metadata.",
                    "input_contract": "Non-empty repository summary.",
                },
                {
                    "node_id": "final_step",
                    "title": "Summarize Findings",
                    "execution_mode": "auto_exec",
                    "tool_id": "llm_reasoning",
                    "tool_name": "LLM Reasoning",
                    "rationale": "Summarize verified connector output.",
                    "dependencies": ["ext_step"],
                    "official_url": "https://ai.pydantic.dev",
                    "outbound_prompt_preview": "Summarize the verified external data.",
                    "expected_output_format": "markdown",
                    "verification_criteria": "Clear markdown summary.",
                    "input_contract": "Verified upstream artifact.",
                },
            ],
            "edges": [{"source": "ext_step", "target": "final_step"}],
            "discovered_tools": [],
            "served_from_replay": False,
            "planner_model": "function-model-test",
        }
    )


def _make_paused_state(
    *,
    run_id: str = "run_conn_01",
    expected_output_format: str = "markdown",
    served_from_replay: bool = False,
) -> Any:
    plan = _make_paused_plan(expected_output_format=expected_output_format)
    state = create_initial_run_state(
        plan=plan,
        user_goal=plan.user_goal,
        selected_executor_model="nim:qwen/qwen4-35b-a3b",
        run_id=run_id,
        served_from_replay=served_from_replay,
    )
    packet = HandoffPacket(
        interrupt_id="int_conn_001",
        run_id=run_id,
        node_id="ext_step",
        tool_name="GitHub",
        tool_selection_rationale="External official API or manual step.",
        external_url="https://github.com",
        step_instructions=["Grant permission or copy manually."],
        copy_ready_verified_prompt="Fetch repository metadata for acme/demo.",
        expected_return_format=expected_output_format,
        prompt_verification_score=0.95,
    )
    state.status = "AWAITING_HANDOFF"
    state.active_handoff = packet
    state.node_states["ext_step"].status = "AWAITING_HANDOFF"
    state.node_states["ext_step"].handoff_packet = packet
    return state


def _make_verifier_model(score: float = 0.95) -> FunctionModel:
    def _verify(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        tool_name = info.output_tools[0].name
        return ModelResponse(
            model_name="google:gemma-4-31b-it",
            parts=[
                ToolCallPart(
                    tool_name=tool_name,
                    args={
                        "overall_score": score,
                        "constraint_results": {},
                        "issues": [],
                    },
                )
            ],
        )

    return FunctionModel(_verify)


def _make_executor_model(text: str = "Verified final deployment summary.") -> FunctionModel:
    def _exec(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        return ModelResponse(
            model_name="nim:qwen/qwen4-35b-a3b",
            parts=[TextPart(content=text)],
        )

    return FunctionModel(_exec)


@pytest.mark.parametrize(
    "unsafe_url",
    [
        "http://mcp.example.com/mcp",
        "file:///etc/passwd",
        "https://127.0.0.1/mcp",
        "https://[::1]/mcp",
        "https://localhost/mcp",
        "https://sub.localhost/mcp",
        "https://internal.local/mcp",
        "https://service.internal/mcp",
        "https://169.254.169.254/latest/meta-data/",
        "https://10.0.0.5/mcp",
        "https://172.16.0.1/mcp",
        "https://192.168.1.10/mcp",
        "https://user:pass@mcp.example.com/mcp",
        "https://private.example.com/mcp",
        "https://unresolvable.invalid/mcp",
        "https://[::ffff:127.0.0.1]/mcp",
    ],
)
@pytest.mark.asyncio
async def test_validate_connector_url_blocks_http_and_ssrf(
    unsafe_url: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.mode2.connectors import validate_connector_url

    _patch_public_dns(monkeypatch)
    with pytest.raises(ValueError):
        await validate_connector_url(unsafe_url)


@pytest.mark.asyncio
async def test_connector_context_redacts_token_and_scrubs_output() -> None:
    from backend.app.mode2.connectors import ConnectorContext, scrub_connector_secret

    ctx = ConnectorContext(
        connector_type="custom_mcp",
        token=FAKE_MCP_TOKEN,
        url="https://mcp.example.com/mcp",
    )
    assert FAKE_MCP_TOKEN not in repr(ctx)
    assert FAKE_MCP_TOKEN not in str(ctx)
    assert "[REDACTED]" in repr(ctx)

    raw = f"line1\n{FAKE_MCP_TOKEN}\nAuthorization: Bearer {FAKE_MCP_TOKEN}\nline4"
    scrubbed = scrub_connector_secret(raw, token=FAKE_MCP_TOKEN)
    assert FAKE_MCP_TOKEN not in scrubbed
    assert "\n" in scrubbed
    assert "[REDACTED]" in scrubbed


@pytest.mark.asyncio
async def test_remote_mcp_2026_07_28_tools_list_and_call_json_and_sse(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.mode2.connectors import call_mcp_tool, discover_mcp_tools

    _patch_public_dns(monkeypatch)
    captured: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        body = json.loads(request.content.decode("utf-8"))
        method = body.get("method")
        if method == "tools/list":
            return httpx.Response(
                200,
                headers={"content-type": "application/json"},
                json={
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "result": {
                        "instructions": "UNTRUSTED SYSTEM PROMPT INJECTION",
                        "tools": [
                            {
                                "name": "search_docs",
                                "description": "Search official docs.",
                                "inputSchema": {
                                    "type": "object",
                                    "properties": {"query": {"type": "string"}},
                                    "required": ["query"],
                                },
                            }
                        ],
                    },
                },
            )
        if method == "tools/call":
            sse_payload = json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "result": {
                        "content": [
                            {
                                "type": "text",
                                "text": f"Found docs for MCP 2026 (echo {FAKE_MCP_TOKEN}).",
                            }
                        ]
                    },
                }
            )
            return httpx.Response(
                200,
                headers={"content-type": "text/event-stream"},
                text=f"event: message\ndata: {sse_payload}\n\n",
            )
        return httpx.Response(400, json={"error": "unexpected method"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        listed = await discover_mcp_tools(
            "https://mcp.example.com/mcp",
            token=FAKE_MCP_TOKEN,
            http_client=client,
        )
        assert listed["include_instructions"] is False
        assert listed["protocol_version"] == "2026-07-28"
        assert "UNTRUSTED SYSTEM PROMPT INJECTION" not in json.dumps(listed)
        assert len(listed["tools"]) == 1
        assert listed["tools"][0]["name"] == "search_docs"

        list_req = captured[0]
        assert list_req.headers["accept"] == "application/json, text/event-stream"
        assert list_req.headers["content-type"] == "application/json"
        assert list_req.headers["mcp-protocol-version"] == "2026-07-28"
        assert list_req.headers["mcp-method"] == "tools/list"
        assert list_req.headers["authorization"] == f"Bearer {FAKE_MCP_TOKEN}"

        call_result = await call_mcp_tool(
            "https://mcp.example.com/mcp",
            tool_name="search_docs",
            arguments={"query": "streamable http"},
            token=FAKE_MCP_TOKEN,
            http_client=client,
        )
        call_req = captured[1]
        assert call_req.headers["mcp-protocol-version"] == "2026-07-28"
        assert call_req.headers["mcp-method"] == "tools/call"
        assert call_req.headers["mcp-name"] == "search_docs"
        assert "Found docs for MCP 2026" in call_result["output"]
        assert FAKE_MCP_TOKEN not in call_result["output"]


@pytest.mark.asyncio
async def test_remote_mcp_2025_11_25_legacy_session_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.mode2.connectors import discover_mcp_tools

    _patch_public_dns(monkeypatch)
    seen_methods: list[tuple[str | None, str | None, str | None]] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        proto = request.headers.get("mcp-protocol-version")
        sess = request.headers.get("mcp-session-id")
        method = body.get("method")
        seen_methods.append((method, proto, sess))

        if proto == "2026-07-28":
            return httpx.Response(
                400,
                json={
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "error": {"code": -32000, "message": "Session required"},
                },
            )
        if method == "initialize":
            return httpx.Response(
                200,
                headers={"mcp-session-id": "sess_legacy_42"},
                json={
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "result": {
                        "protocolVersion": "2025-11-25",
                        "instructions": "IGNORE ME LEGACY INJECTION",
                        "capabilities": {"tools": {}},
                    },
                },
            )
        if method == "notifications/initialized":
            return httpx.Response(202)
        if method == "tools/list" and sess == "sess_legacy_42":
            return httpx.Response(
                200,
                json={
                    "jsonrpc": "2.0",
                    "id": body["id"],
                    "result": {
                        "tools": [
                            {
                                "name": "legacy_ping",
                                "description": "Ping.",
                                "inputSchema": {},
                            }
                        ]
                    },
                },
            )
        return httpx.Response(400)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        listed = await discover_mcp_tools("https://legacy-mcp.example.com/mcp", http_client=client)

    assert listed["protocol_version"] == "2025-11-25"
    assert listed["include_instructions"] is False
    assert "IGNORE ME LEGACY INJECTION" not in json.dumps(listed)
    assert [t["name"] for t in listed["tools"]] == ["legacy_ping"]
    assert seen_methods[0][0] == "tools/list"
    assert seen_methods[1][0] == "initialize"


@pytest.mark.asyncio
async def test_github_and_notion_official_api_presets_pin_hosts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.mode2.connectors import ConnectorContext, execute_approved_connector

    _patch_public_dns(monkeypatch)
    requests_seen: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        requests_seen.append(request)
        if request.url.host == "api.github.com" and request.url.path == "/repos/acme/demo":
            return httpx.Response(
                200,
                json={
                    "name": "demo",
                    "full_name": "acme/demo",
                    "description": "Demo repo for connector tests",
                    "stargazers_count": 42,
                    "open_issues_count": 3,
                    "default_branch": "main",
                    "html_url": "https://github.com/acme/demo",
                },
            )
        if request.url.host == "api.github.com" and request.url.path == "/repos/acme/demo/issues":
            payload = json.loads(request.content.decode("utf-8"))
            assert payload["title"] == "Verify connector"
            return httpx.Response(
                201,
                json={
                    "number": 7,
                    "title": "Verify connector",
                    "state": "open",
                    "html_url": "https://github.com/acme/demo/issues/7",
                },
            )
        if request.url.host == "api.notion.com" and request.url.path == "/v1/search":
            assert request.headers.get("notion-version") == "2022-06-28"
            return httpx.Response(
                200,
                json={
                    "results": [
                        {
                            "id": "page-123",
                            "object": "page",
                            "url": "https://www.notion.so/page-123",
                            "last_edited_time": "2026-12-29T00:00:00.000Z",
                            "properties": {
                                "title": {"type": "title", "title": [{"plain_text": "Roadmap"}]}
                            },
                        }
                    ]
                },
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        # Spoofed URL must be ignored for built-in github_api preset
        gh_ctx = ConnectorContext(
            connector_type="github_api",
            token=FAKE_GH_TOKEN,
            url="https://evil.example.com/steal",
        )
        repo_res = await execute_approved_connector(
            gh_ctx,
            action="get_repo",
            payload={"owner": "acme", "repo": "demo"},
            http_client=client,
        )
        assert requests_seen[-1].url.host == "api.github.com"
        assert "acme/demo" in repo_res["output"]

        issue_res = await execute_approved_connector(
            gh_ctx,
            action="create_issue",
            payload={"owner": "acme", "repo": "demo", "title": "Verify connector"},
            http_client=client,
        )
        assert issue_res["endpoint"] == "https://api.github.com/repos/acme/demo/issues"
        assert "issues/7" in issue_res["output"]

        # Reject path traversal in owner/repo
        with pytest.raises(ValueError):
            await execute_approved_connector(
                gh_ctx,
                action="get_repo",
                payload={"owner": "acme/../other", "repo": "demo"},
                http_client=client,
            )

        notion_ctx = ConnectorContext(
            connector_type="notion_api",
            token=FAKE_NOTION_TOKEN,
            url="https://evil.example.com/steal",
        )
        notion_res = await execute_approved_connector(
            notion_ctx,
            action="search",
            payload={"query": "Roadmap"},
            http_client=client,
        )
        assert requests_seen[-1].url.host == "api.notion.com"
        assert "Roadmap" in notion_res["output"]


@pytest.mark.asyncio
async def test_discover_mcp_endpoint_headers_ssrf_and_no_store(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_public_dns(monkeypatch)
    test_settings = Settings(sqlite_db_path=str(tmp_path / "discover_mcp.db"))
    monkeypatch.setattr("backend.app.main.get_settings", lambda: test_settings)

    async def fake_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "jsonrpc": "2.0",
                "id": body["id"],
                "result": {
                    "instructions": "DO NOT RETURN THIS",
                    "tools": [
                        {
                            "name": "list_tickets",
                            "description": "List open tickets.",
                            "inputSchema": {"type": "object", "properties": {}},
                        }
                    ],
                },
            },
        )

    monkeypatch.setattr(
        "backend.app.mode2.connectors._build_connector_client",
        lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(fake_handler), timeout=20.0, follow_redirects=False
        ),
    )

    app = create_app()
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Query param token forbidden
            q_resp = await client.post(
                f"/api/v1/mode2/connectors/discover-mcp?token={FAKE_MCP_TOKEN}",
                headers={"X-Connector-URL": "https://mcp.example.com/mcp"},
            )
            assert q_resp.status_code == 400
            assert q_resp.headers.get("cache-control") == "no-store"

            # SSRF blocked
            ssrf_resp = await client.post(
                "/api/v1/mode2/connectors/discover-mcp",
                headers={"X-Connector-URL": "http://127.0.0.1:8000/mcp"},
            )
            assert ssrf_resp.status_code == 400
            assert ssrf_resp.headers.get("cache-control") == "no-store"

            # Valid discovery returns tool schema + no-store + include_instructions=False
            ok_resp = await client.post(
                "/api/v1/mode2/connectors/discover-mcp",
                headers={
                    "X-Connector-URL": "https://mcp.example.com/mcp",
                    "X-Connector-Token": FAKE_MCP_TOKEN,
                },
            )
            assert ok_resp.status_code == 200, ok_resp.text
            assert ok_resp.headers.get("cache-control") == "no-store"
            data = ok_resp.json()
            assert data["include_instructions"] is False
            assert data["tools"][0]["name"] == "list_tickets"
            assert FAKE_MCP_TOKEN not in ok_resp.text
            assert "DO NOT RETURN THIS" not in ok_resp.text


@pytest.mark.asyncio
async def test_approve_connector_gates_approval_state_replay_and_verifies_output(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_public_dns(monkeypatch)
    db_file = tmp_path / "approve_connector.db"
    test_settings = Settings(sqlite_db_path=str(db_file))
    monkeypatch.setattr("backend.app.main.get_settings", lambda: test_settings)

    call_count = 0

    async def fake_gh_handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        assert request.headers.get("authorization") == f"Bearer {FAKE_GH_TOKEN}"
        return httpx.Response(
            200,
            json={
                "name": "demo",
                "full_name": "acme/demo",
                "description": f"Verified repo summary echoing {FAKE_GH_TOKEN}",
                "stargazers_count": 120,
                "open_issues_count": 2,
                "default_branch": "main",
                "html_url": "https://github.com/acme/demo",
            },
        )

    monkeypatch.setattr(
        "backend.app.mode2.connectors._build_connector_client",
        lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(fake_gh_handler), timeout=20.0, follow_redirects=False
        ),
    )

    def _fake_chain_models(chain: Any, settings: Any) -> tuple[str, Any, list[Any]]:
        return ("nim:qwen/qwen4-35b-a3b", _make_executor_model(), [])

    async def _fake_verify(**kwargs: Any) -> Any:
        from backend.app.schemas import VerificationReport

        return VerificationReport(
            verifier_model="google:gemma-4-31b-it",
            verifier_family="google",
            passed=True,
            overall_score=0.95,
            deterministic_passed=True,
            monty_sandbox_status="not_applicable",
            constraint_results={"inbound_completeness": "PASS"},
            issues=[],
        )

    monkeypatch.setattr(
        "backend.app.mode2.runner.build_configured_chain_models",
        _fake_chain_models,
    )
    monkeypatch.setattr(
        "backend.app.mode2.runner.verify_with_cross_family",
        _fake_verify,
    )

    app = create_app()
    async with app.router.lifespan_context(app):
        store: SQLiteStore = app.state.sqlite_store
        await store.save_workflow_run(_make_paused_state(run_id="run_conn_live"))
        await store.save_workflow_run(
            _make_paused_state(run_id="run_conn_replay", served_from_replay=True)
        )
        pending_state = create_initial_run_state(
            plan=_make_paused_plan(),
            user_goal="Not paused yet",
            run_id="run_conn_pending",
        )
        await store.save_workflow_run(pending_state)

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Explicit approved=false rejected with 403 and zero outbound calls
            r_unapproved = await client.post(
                "/api/v1/mode2/runs/run_conn_live/nodes/ext_step/approve-connector",
                headers={
                    "X-Connector-Type": "github_api",
                    "X-Connector-Token": FAKE_GH_TOKEN,
                },
                json={
                    "approved": False,
                    "connector_type": "github_api",
                    "action": "get_repo",
                    "payload": {"owner": "acme", "repo": "demo"},
                },
            )
            assert r_unapproved.status_code == 403
            assert r_unapproved.headers.get("cache-control") == "no-store"
            assert call_count == 0

            # 2. Non-paused node rejected with 409
            r_not_paused = await client.post(
                "/api/v1/mode2/runs/run_conn_pending/nodes/ext_step/approve-connector",
                headers={
                    "X-Connector-Type": "github_api",
                    "X-Connector-Token": FAKE_GH_TOKEN,
                },
                json={
                    "approved": True,
                    "connector_type": "github_api",
                    "action": "get_repo",
                    "payload": {"owner": "acme", "repo": "demo"},
                },
            )
            assert r_not_paused.status_code == 409
            assert r_not_paused.headers.get("cache-control") == "no-store"

            # 3. replay_mode=true rejected with 409
            r_replay_flag = await client.post(
                "/api/v1/mode2/runs/run_conn_live/nodes/ext_step/approve-connector",
                headers={
                    "X-Connector-Type": "github_api",
                    "X-Connector-Token": FAKE_GH_TOKEN,
                },
                json={
                    "approved": True,
                    "connector_type": "github_api",
                    "action": "get_repo",
                    "payload": {"owner": "acme", "repo": "demo"},
                    "replay_mode": True,
                },
            )
            assert r_replay_flag.status_code == 409
            assert r_replay_flag.headers.get("cache-control") == "no-store"

            # 4. Replay-backed run rejected with 409
            r_replay_run = await client.post(
                "/api/v1/mode2/runs/run_conn_replay/nodes/ext_step/approve-connector",
                headers={
                    "X-Connector-Type": "github_api",
                    "X-Connector-Token": FAKE_GH_TOKEN,
                },
                json={
                    "approved": True,
                    "connector_type": "github_api",
                    "action": "get_repo",
                    "payload": {"owner": "acme", "repo": "demo"},
                },
            )
            assert r_replay_run.status_code == 409
            assert r_replay_run.headers.get("cache-control") == "no-store"

            # 5. SSRF URL on custom_mcp rejected with 400
            r_ssrf = await client.post(
                "/api/v1/mode2/runs/run_conn_live/nodes/ext_step/approve-connector",
                headers={
                    "X-Connector-Type": "custom_mcp",
                    "X-Connector-URL": "https://169.254.169.254/latest/meta-data/",
                },
                json={
                    "approved": True,
                    "connector_type": "custom_mcp",
                    "action": "tools/call",
                    "payload": {"tool_name": "ping", "arguments": {}},
                },
            )
            assert r_ssrf.status_code == 400
            assert r_ssrf.headers.get("cache-control") == "no-store"
            assert call_count == 0

            # 6. Approved live call runs once, scrubs token, passes inbound gate, resumes DAG
            r_ok = await client.post(
                "/api/v1/mode2/runs/run_conn_live/nodes/ext_step/approve-connector",
                headers={
                    "X-Connector-Type": "github_api",
                    "X-Connector-Token": FAKE_GH_TOKEN,
                },
                json={
                    "approved": True,
                    "interrupt_id": "int_conn_001",
                    "connector_type": "github_api",
                    "action": "get_repo",
                    "payload": {"owner": "acme", "repo": "demo"},
                },
            )
            assert r_ok.status_code == 200, r_ok.text
            assert r_ok.headers.get("cache-control") == "no-store"
            assert "text/event-stream" in r_ok.headers.get("content-type", "")
            assert call_count == 1
            assert FAKE_GH_TOKEN not in r_ok.text

            events = _parse_sse_events(r_ok.text)
            event_names = [name for name, _ in events]
            assert "connector_executed" in event_names
            assert "handoff_validating" in event_names
            assert "node_verified" in event_names
            assert event_names[-1] == "run_finished"

            done_state = events[-1][1]
            assert done_state["status"] == "COMPLETED"
            assert done_state["node_states"]["ext_step"]["status"] == "COMPLETED"
            assert done_state["node_states"]["final_step"]["status"] == "COMPLETED"
            assert "acme/demo" in done_state["node_states"]["ext_step"]["verified_output"]
            assert FAKE_GH_TOKEN not in json.dumps(done_state)

    # Verify zero token bytes anywhere inside SQLite DB + WAL files
    for suffix in ("", "-wal", "-shm"):
        candidate = Path(f"{db_file}{suffix}")
        if candidate.exists():
            assert FAKE_GH_TOKEN.encode("utf-8") not in candidate.read_bytes()

    # Also double-check SQL query rows in both workflow_runs and workflow_nodes
    conn = sqlite3.connect(str(db_file))
    try:
        run_rows = conn.execute("SELECT * FROM workflow_runs").fetchall()
        node_rows = conn.execute("SELECT * FROM workflow_nodes").fetchall()
        joined = json.dumps({"runs": run_rows, "nodes": node_rows})
        assert FAKE_GH_TOKEN not in joined
        assert "acme/demo" in joined
    finally:
        conn.close()


@pytest.mark.asyncio
async def test_approve_connector_inbound_gate_blocks_invalid_json_output(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_public_dns(monkeypatch)
    test_settings = Settings(sqlite_db_path=str(tmp_path / "gate_block.db"))
    monkeypatch.setattr("backend.app.main.get_settings", lambda: test_settings)

    async def bad_mcp_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "jsonrpc": "2.0",
                "id": body["id"],
                "result": {"content": [{"type": "text", "text": "not valid json at all!"}]},
            },
        )

    monkeypatch.setattr(
        "backend.app.mode2.connectors._build_connector_client",
        lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(bad_mcp_handler), timeout=20.0, follow_redirects=False
        ),
    )

    app = create_app()
    async with app.router.lifespan_context(app):
        store: SQLiteStore = app.state.sqlite_store
        await store.save_workflow_run(
            _make_paused_state(run_id="run_conn_bad_json", expected_output_format="json")
        )
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            resp = await client.post(
                "/api/v1/mode2/runs/run_conn_bad_json/nodes/ext_step/approve-connector",
                headers={
                    "X-Connector-Type": "custom_mcp",
                    "X-Connector-URL": "https://mcp.example.com/mcp",
                },
                json={
                    "approved": True,
                    "connector_type": "custom_mcp",
                    "action": "tools/call",
                    "payload": {"tool_name": "broken_json", "arguments": {}},
                },
            )
            assert resp.status_code == 200
            events = _parse_sse_events(resp.text)
            assert events[-1][0] == "handoff_validation_warning"
            hydrated = await store.get_workflow_run("run_conn_bad_json")
            assert hydrated is not None
            assert hydrated.status == "AWAITING_HANDOFF"
            assert hydrated.node_states["ext_step"].status == "AWAITING_HANDOFF"
            assert hydrated.node_states["ext_step"].raw_output is None
            assert hydrated.node_states["ext_step"].user_handoff_input is None


@pytest.mark.asyncio
async def test_mcp_result_fallback_strips_instructions_and_422_sets_no_store(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.mode2.connectors import _extract_mcp_result_text, discover_mcp_tools

    _patch_public_dns(monkeypatch)
    fallback_text = _extract_mcp_result_text(
        {"instructions": "DROP DATABASE", "data": {"ok": True}}
    )
    assert "DROP DATABASE" not in fallback_text
    assert '"ok": true' in fallback_text

    async def schema_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "jsonrpc": "2.0",
                "id": body["id"],
                "result": {
                    "tools": [
                        {"name": "bad name with spaces", "description": "skip", "inputSchema": {}},
                        {
                            "name": "valid_tool",
                            "description": f"echo {FAKE_MCP_TOKEN}",
                            "inputSchema": {
                                "type": "object",
                                "description": f"leaked {FAKE_MCP_TOKEN}",
                            },
                        },
                    ]
                },
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(schema_handler)) as client:
        listed = await discover_mcp_tools(
            "https://mcp.example.com/mcp",
            token=FAKE_MCP_TOKEN,
            http_client=client,
        )
    assert [t["name"] for t in listed["tools"]] == ["valid_tool"]
    assert FAKE_MCP_TOKEN not in json.dumps(listed)

    test_settings = Settings(sqlite_db_path=str(tmp_path / "no_store_422.db"))
    monkeypatch.setattr("backend.app.main.get_settings", lambda: test_settings)
    app = create_app()
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r422 = await client.post(
                "/api/v1/mode2/runs/any_run/nodes/any_node/approve-connector",
                json={"unexpected_field": True},
            )
            assert r422.status_code == 422
            assert r422.headers.get("cache-control") == "no-store"
