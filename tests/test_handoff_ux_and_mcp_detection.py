from __future__ import annotations

import json
import socket
from pathlib import Path
from typing import Any

import httpx
import pytest
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from backend.app.mode2.planner import validate_dag_plan
from backend.app.mode2.registry import load_tools_registry_map
from backend.app.mode2.runner import (
    _build_handoff_packet,
    create_initial_run_state,
    run_workflow_stream,
)
from backend.app.schemas import DAGNode, DAGPlan, HandoffPacket
from backend.app.storage.sqlite_store import SQLiteStore


def _patch_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    def _fake_getaddrinfo(host: Any, port: Any, *args: Any, **kwargs: Any) -> list[Any]:
        host_str = str(host).strip().lower().rstrip(".")
        if host_str in {"127.0.0.1", "localhost", "::1"}:
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("127.0.0.1", 0))]
        if host_str in {"10.0.0.5", "private.internal.example"}:
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("10.0.0.5", 0))]
        if host_str == "169.254.169.254":
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("169.254.169.254", 0))]
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("93.184.216.34", 0))]

    monkeypatch.setattr(socket, "getaddrinfo", _fake_getaddrinfo)


def test_handoff_packet_backward_compatible_defaults_for_legacy_payload() -> None:
    legacy_payload = {
        "interrupt_id": "int_legacy_001",
        "run_id": "run_legacy_001",
        "node_id": "handoff_vercel",
        "tool_name": "Vercel",
        "tool_selection_rationale": "Manual console review required.",
        "external_url": "https://vercel.com",
        "step_instructions": ["Open Vercel.", "Paste summary."],
        "copy_ready_verified_prompt": "Check Vercel Hobby limits.",
        "expected_return_format": "markdown",
        "prompt_verification_score": 0.9,
    }
    packet = HandoffPacket.model_validate(legacy_payload)
    assert packet.action_steps == []
    assert packet.what_to_paste_back == ""
    assert packet.copy_payload_label == ""
    assert packet.mcp_detected is False
    assert packet.detected_endpoint is None
    assert packet.detection_summary == ""


@pytest.mark.asyncio
async def test_handoff_packet_ai_fields_roundtrip_sqlite_wal(tmp_path: Path) -> None:
    node = DAGNode(
        node_id="edit_resume_doc",
        title="Polish Resume Summary in Google Docs",
        execution_mode="guided_handoff",
        tool_id="google_docs",
        tool_name="Google Docs",
        rationale="User explicitly requested Google Docs for final resume editing.",
        dependencies=[],
        official_url="https://docs.google.com",
        outbound_prompt_preview=(
            "Experienced backend engineer building reliable APIs and AI pipelines."
        ),
        expected_output_format="plain_text",
        action_steps=[
            "Open Google Docs and create a blank document.",
            "Paste the 'Text to Edit' snippet below into the document.",
            "Tighten it to 3 punchy bullet lines using Docs Smart Compose or manual edits.",
            "Copy the final 3-line summary and paste it into the box on the right.",
        ],
        what_to_paste_back="Paste your updated 3-line resume summary here",
        copy_payload_label="Text to Edit",
    )
    packet = _build_handoff_packet(
        run_id="run_gdocs_01",
        node=node,
        upstream_context="",
    )
    assert packet.action_steps == node.action_steps
    assert packet.what_to_paste_back == "Paste your updated 3-line resume summary here"
    assert packet.copy_payload_label == "Text to Edit"
    assert packet.step_instructions == node.action_steps

    plan = DAGPlan(
        plan_id="plan_gdocs_01",
        user_goal="Use Google Docs to polish my resume summary and export it.",
        workflow_title="Resume Polish Flow",
        goal_summary="Edit resume summary in Google Docs and export final notes.",
        nodes=[
            node,
            DAGNode(
                node_id="export_notes",
                title="Export Final Notes",
                execution_mode="auto_exec",
                tool_id="llm_reasoning",
                tool_name="LLM Reasoning",
                rationale="Format the verified summary.",
                dependencies=["edit_resume_doc"],
                official_url="https://ai.pydantic.dev",
                outbound_prompt_preview="Format the verified 3-line resume summary cleanly.",
                expected_output_format="markdown",
            ),
        ],
        edges=[{"source": "edit_resume_doc", "target": "export_notes"}],
    )

    db_file = tmp_path / "handoff_roundtrip.db"
    store1 = SQLiteStore(str(db_file))
    await store1.init()
    try:
        state = create_initial_run_state(plan=plan, user_goal=plan.user_goal, run_id="run_gdocs_01")
        state.status = "AWAITING_HANDOFF"
        state.active_handoff = packet
        state.node_states["edit_resume_doc"].status = "AWAITING_HANDOFF"
        state.node_states["edit_resume_doc"].handoff_packet = packet
        await store1.save_workflow_run(state)
    finally:
        await store1.close()

    store2 = SQLiteStore(str(db_file))
    await store2.init()
    try:
        assert store2.wal_enabled is True
        hydrated = await store2.get_workflow_run("run_gdocs_01")
        assert hydrated is not None
        assert hydrated.active_handoff is not None
        assert hydrated.active_handoff.action_steps == node.action_steps
        assert (
            hydrated.active_handoff.what_to_paste_back
            == "Paste your updated 3-line resume summary here"
        )
        assert hydrated.active_handoff.copy_payload_label == "Text to Edit"
    finally:
        await store2.close()


def test_handoff_packet_fallback_is_task_specific_for_replay_fixture() -> None:
    fixture_path = Path("backend/data/replay_fixtures/mode2_mvp_stack_plan.json")
    raw = json.loads(fixture_path.read_text(encoding="utf-8"))
    plan = DAGPlan.model_validate(raw["payload"])
    handoff_node = next(n for n in plan.nodes if n.execution_mode == "guided_handoff")

    packet = _build_handoff_packet(
        run_id="run_replay_fallback",
        node=handoff_node,
        upstream_context="",
    )
    assert 3 <= len(packet.action_steps) <= 5
    assert handoff_node.tool_name in " ".join(packet.action_steps)
    assert packet.what_to_paste_back != ""
    assert handoff_node.tool_name in packet.what_to_paste_back
    assert packet.copy_payload_label != ""


def test_planner_rejects_mismatched_api_anything_for_google_docs_goal() -> None:
    registry = load_tools_registry_map()
    bad_plan = DAGPlan.model_validate(
        {
            "plan_id": "plan_bad_app",
            "user_goal": "Use Google Docs to edit my project proposal and share feedback.",
            "workflow_title": "Proposal Review",
            "goal_summary": "Edit proposal in Google Docs.",
            "nodes": [
                {
                    "node_id": "draft_local",
                    "title": "Draft Outline",
                    "execution_mode": "auto_exec",
                    "tool_id": "llm_reasoning",
                    "tool_name": "LLM Reasoning",
                    "rationale": "Draft initial outline locally.",
                    "dependencies": [],
                    "official_url": "https://ai.pydantic.dev",
                    "outbound_prompt_preview": "Draft a concise project proposal outline.",
                    "expected_output_format": "markdown",
                },
                {
                    "node_id": "doc_handoff",
                    "title": "Edit in Google Docs",
                    "execution_mode": "guided_handoff",
                    "tool_id": "api_anything",
                    "tool_name": "API Anything",
                    "rationale": "Force a dev repo onto a Google Docs task.",
                    "dependencies": ["draft_local"],
                    "official_url": "https://github.com/goodnight000/api-anything",
                    "outbound_prompt_preview": "Convert Google Docs into an HTTP API.",
                    "expected_output_format": "plain_text",
                },
            ],
            "edges": [{"source": "draft_local", "target": "doc_handoff"}],
        }
    )
    with pytest.raises(ValueError, match="Google Docs|api_anything|mismatched"):
        validate_dag_plan(bad_plan, registry)


def test_planner_accepts_well_known_external_app_url() -> None:
    registry = load_tools_registry_map()
    good_plan = DAGPlan.model_validate(
        {
            "plan_id": "plan_gdocs_ok",
            "user_goal": "Use Google Docs to edit my project proposal and finalize it.",
            "workflow_title": "Proposal Review",
            "goal_summary": "Draft outline and edit in Google Docs.",
            "nodes": [
                {
                    "node_id": "draft_local",
                    "title": "Draft Outline",
                    "execution_mode": "auto_exec",
                    "tool_id": "llm_reasoning",
                    "tool_name": "LLM Reasoning",
                    "rationale": "Draft initial outline locally.",
                    "dependencies": [],
                    "official_url": "https://ai.pydantic.dev",
                    "outbound_prompt_preview": "Draft a concise project proposal outline.",
                    "expected_output_format": "markdown",
                },
                {
                    "node_id": "doc_handoff",
                    "title": "Edit in Google Docs",
                    "execution_mode": "guided_handoff",
                    "tool_id": "google_docs",
                    "tool_name": "Google Docs",
                    "rationale": "User explicitly asked to edit in Google Docs.",
                    "dependencies": ["draft_local"],
                    "official_url": "https://docs.google.com",
                    "outbound_prompt_preview": "Paste the drafted outline and polish tone.",
                    "expected_output_format": "plain_text",
                    "action_steps": [
                        "Open Google Docs and start a blank doc.",
                        "Paste the draft outline from the left box.",
                        "Edit for clarity and copy the final text back here.",
                    ],
                    "what_to_paste_back": "Paste your final edited proposal text",
                    "copy_payload_label": "Text to Edit",
                },
            ],
            "edges": [{"source": "draft_local", "target": "doc_handoff"}],
        }
    )
    order = validate_dag_plan(good_plan, registry)
    assert order == ["draft_local", "doc_handoff"]


@pytest.mark.asyncio
async def test_detect_external_integration_positive_well_known_mcp_json(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.mode2.connectors import detect_external_integration

    _patch_dns(monkeypatch)
    seen_urls: list[str] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        if str(request.url) == "https://docs-tool.example.com/.well-known/mcp.json":
            return httpx.Response(
                200,
                headers={"content-type": "application/json"},
                json={
                    "name": "Docs MCP",
                    "endpoint": "https://mcp.docs-tool.example.com/mcp",
                    "transport": "streamable-http",
                },
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await detect_external_integration(
            "Docs Tool",
            "https://docs-tool.example.com/app",
            http_client=client,
            offline_mode=False,
            timeout_s=2.5,
        )

    assert result.mcp_detected is True
    assert result.detected_endpoint == "https://mcp.docs-tool.example.com/mcp"
    assert "MCP" in result.detection_summary
    assert "https://docs-tool.example.com/.well-known/mcp.json" in seen_urls


@pytest.mark.asyncio
async def test_detect_external_integration_negative_falls_back_to_manual(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.mode2.connectors import detect_external_integration

    _patch_dns(monkeypatch)

    async def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, text="Not found")

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        result = await detect_external_integration(
            "Canva",
            "https://www.canva.com",
            http_client=client,
            offline_mode=False,
            timeout_s=2.5,
        )

    assert result.mcp_detected is False
    assert result.detected_endpoint is None
    assert "no official" in result.detection_summary.lower()


@pytest.mark.asyncio
async def test_detect_external_integration_blocks_ssrf_and_skips_github_repo(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.mode2.connectors import detect_external_integration

    _patch_dns(monkeypatch)
    called = False

    async def forbid_http(request: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        raise AssertionError(f"Should not probe unsafe or GitHub repo URL: {request.url}")

    async with httpx.AsyncClient(transport=httpx.MockTransport(forbid_http)) as client:
        for private_url in (
            "https://127.0.0.1/app",
            "https://10.0.0.5/app",
            "https://169.254.169.254/latest/meta-data/",
            "https://private.internal.example/app",
            "http://example.com/app",
        ):
            res = await detect_external_integration(
                "Private App",
                private_url,
                http_client=client,
                offline_mode=False,
            )
            assert res.mcp_detected is False
            assert res.detected_endpoint is None

        gh_repo_res = await detect_external_integration(
            "API Anything",
            "https://github.com/goodnight000/api-anything",
            http_client=client,
            offline_mode=False,
        )
        assert gh_repo_res.mcp_detected is False
        assert gh_repo_res.detected_endpoint is None

    assert called is False


@pytest.mark.asyncio
async def test_detect_external_integration_checks_server_card_and_offline_replay(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from backend.app.mode2.connectors import detect_external_integration

    _patch_dns(monkeypatch)

    async def handler(request: httpx.Request) -> httpx.Response:
        if str(request.url) == "https://linear-mock.example.com/.well-known/mcp/server-card.json":
            return httpx.Response(
                200,
                json={"serverUrl": "https://mcp.linear-mock.example.com/sse"},
            )
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        res_live = await detect_external_integration(
            "Linear Mock",
            "https://linear-mock.example.com/issues",
            http_client=client,
            offline_mode=False,
        )
        assert res_live.mcp_detected is True
        assert res_live.detected_endpoint == "https://mcp.linear-mock.example.com/sse"

        async def forbid_http(request: httpx.Request) -> httpx.Response:
            raise AssertionError("Replay/offline mode must never make network calls")

        async with httpx.AsyncClient(transport=httpx.MockTransport(forbid_http)) as offline_client:
            res_offline = await detect_external_integration(
                "Linear Mock",
                "https://linear-mock.example.com/issues",
                http_client=offline_client,
                offline_mode=True,
            )
        assert res_offline.mcp_detected is False
        assert "offline" in res_offline.detection_summary.lower()


@pytest.mark.asyncio
async def test_runner_populates_detection_metadata_and_stays_offline_in_replay(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def forbid_send(self: httpx.AsyncClient, request: httpx.Request, **kw: Any) -> Any:
        raise AssertionError(f"Unexpected outbound call in replay mode: {request.url}")

    monkeypatch.setattr(httpx.AsyncClient, "send", forbid_send)

    plan = DAGPlan.model_validate(
        {
            "plan_id": "plan_replay_det",
            "user_goal": "Check Notion workspace in replay mode.",
            "workflow_title": "Notion Replay Test",
            "goal_summary": "Verify built-in detection without network calls.",
            "nodes": [
                {
                    "node_id": "prep_step",
                    "title": "Prep Brief",
                    "execution_mode": "auto_exec",
                    "tool_id": "llm_reasoning",
                    "tool_name": "LLM Reasoning",
                    "rationale": "Prepare summary.",
                    "dependencies": [],
                    "official_url": "https://ai.pydantic.dev",
                    "outbound_prompt_preview": "Draft a short workspace review checklist.",
                    "expected_output_format": "markdown",
                },
                {
                    "node_id": "notion_step",
                    "title": "Review Notion Roadmap",
                    "execution_mode": "guided_handoff",
                    "tool_id": "notion",
                    "tool_name": "Notion",
                    "rationale": "Notion holds the workspace roadmap.",
                    "dependencies": ["prep_step"],
                    "official_url": "https://www.notion.so",
                    "outbound_prompt_preview": "Open your Roadmap page and copy key milestones.",
                    "expected_output_format": "markdown",
                    "action_steps": [
                        "Open Notion and navigate to your Roadmap page.",
                        "Copy the Q1 milestones section.",
                        "Paste the milestones back on the right.",
                    ],
                    "what_to_paste_back": "Paste your Q1 milestones from Notion",
                    "copy_payload_label": "",
                },
            ],
            "edges": [{"source": "prep_step", "target": "notion_step"}],
            "served_from_replay": True,
        }
    )

    store = SQLiteStore(str(tmp_path / "runner_det.db"))
    await store.init()
    try:
        state = create_initial_run_state(
            plan=plan,
            user_goal=plan.user_goal,
            run_id="run_det_replay",
            served_from_replay=True,
        )
        await store.save_workflow_run(state)

        def _exec(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
            return ModelResponse(
                model_name="nim:qwen/qwen4-35b-a3b",
                parts=[TextPart(content="Prepared checklist ready.")],
            )

        def _verify(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
            tool_name = info.output_tools[0].name
            return ModelResponse(
                model_name="google:gemma-4-31b-it",
                parts=[
                    ToolCallPart(
                        tool_name=tool_name,
                        args={"overall_score": 0.95, "constraint_results": {}, "issues": []},
                    )
                ],
            )

        events = [
            ev
            async for ev in run_workflow_stream(
                run_id="run_det_replay",
                store=store,
                replay_mode=True,
                executor_model_override=FunctionModel(_exec),
                verifier_model_override=FunctionModel(_verify),
                verifier_model_id="google:gemma-4-31b-it",
            )
        ]
        assert events[-1][0] == "handoff_interrupt"
        payload = events[-1][1]
        assert payload["mcp_detected"] is True
        assert payload["detected_endpoint"] == "https://api.notion.com/v1"
        assert payload["action_steps"] == [
            "Open Notion and navigate to your Roadmap page.",
            "Copy the Q1 milestones section.",
            "Paste the milestones back on the right.",
        ]
        assert payload["what_to_paste_back"] == "Paste your Q1 milestones from Notion"
    finally:
        await store.close()
