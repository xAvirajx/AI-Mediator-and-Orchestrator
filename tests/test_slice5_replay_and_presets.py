from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from backend.app.main import app
from backend.app.mode2.planner import validate_dag_plan
from backend.app.mode2.registry import load_tools_registry_map
from backend.app.schemas import DAGPlan, MediatorResult
from backend.app.storage.replay import seed_replay_fixtures
from backend.app.storage.sqlite_store import SQLiteStore

FIXTURES_DIR = Path("backend/data/replay_fixtures")
PRESET_FILES = [
    ("preset1_mode1_bug_trap.json", "mode1"),
    ("preset2_mode1_rollback_contract.json", "mode1"),
    ("preset3_mode2_mvp_stack.json", "mode2"),
]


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


@pytest.mark.parametrize(("filename", "expected_mode"), PRESET_FILES)
def test_golden_replay_fixtures_match_strict_schemas(
    filename: str,
    expected_mode: str,
) -> None:
    path = FIXTURES_DIR / filename
    assert path.exists(), f"Missing golden fixture: {path}"
    raw = json.loads(path.read_text(encoding="utf-8"))
    assert raw["mode"] == expected_mode
    assert raw["cache_key"] == path.stem
    assert isinstance(raw["label"], str) and len(raw["label"]) >= 5

    if expected_mode == "mode1":
        result = MediatorResult.model_validate(raw["payload"])
        assert result.served_from_replay is True
    else:
        plan = DAGPlan.model_validate(raw["payload"])
        assert plan.served_from_replay is True
        registry_map = load_tools_registry_map("backend/data/tools_registry.json")
        validate_dag_plan(plan, registry_map)
        assert 4 <= len(plan.nodes) <= 5
        modes = {n.execution_mode for n in plan.nodes}
        assert modes == {"auto_exec", "guided_handoff"}


def test_preset1_shows_monty_catch_and_diff() -> None:
    raw = json.loads((FIXTURES_DIR / "preset1_mode1_bug_trap.json").read_text(encoding="utf-8"))
    result = MediatorResult.model_validate(raw["payload"])
    assert result.raw_draft != result.verified_output
    assert result.issues_caught_count >= 1
    assert result.issues_fixed_count >= 1
    assert result.repair_passes_used >= 1
    assert result.initial_report.monty_sandbox_status == "failed"
    assert result.final_report.monty_sandbox_status == "passed"
    assert result.final_report.passed is True
    sources = {i.source for i in result.initial_report.issues}
    assert "pydantic_monty" in sources
    assert "cross_model_llm" in sources


def test_preset2_shows_cross_family_rollback_and_json_contract() -> None:
    raw = json.loads(
        (FIXTURES_DIR / "preset2_mode1_rollback_contract.json").read_text(encoding="utf-8")
    )
    result = MediatorResult.model_validate(raw["payload"])
    assert result.intent_spec.output_format == "json"
    assert result.executor_family != result.final_report.verifier_family
    assert result.rollback_triggered is True
    assert result.issues_caught_count >= 1
    assert result.final_report.overall_score >= result.initial_report.overall_score
    parsed = json.loads(result.verified_output)
    assert isinstance(parsed, dict)


async def test_startup_seeder_is_idempotent_insert_or_ignore(tmp_path: Path) -> None:
    db_path = tmp_path / "seed_test.db"
    store = SQLiteStore(str(db_path))
    await store.init()
    try:
        first_count = await seed_replay_fixtures(store, str(FIXTURES_DIR))
        assert first_count >= 3

        # Modify an existing fixture label; re-seeding with INSERT OR IGNORE must preserve it.
        existing = await store.get_replay_fixture("preset1_mode1_bug_trap")
        assert existing is not None
        await store.upsert_replay_fixture(
            cache_key="preset1_mode1_bug_trap",
            mode="mode1",
            label="CUSTOM USER LABEL",
            payload=existing["payload"],
        )

        await seed_replay_fixtures(store, str(FIXTURES_DIR))
        after = await store.get_replay_fixture("preset1_mode1_bug_trap")
        assert after is not None
        assert after["label"] == "CUSTOM USER LABEL"
    finally:
        await store.close()


async def test_replay_fixtures_endpoint_and_record_mode1_and_mode2(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    orig_send = httpx.AsyncClient.send

    async def forbid_network(self: httpx.AsyncClient, request: httpx.Request, **kwargs: Any) -> Any:
        if request.url.host == "test":
            return await orig_send(self, request, **kwargs)
        raise RuntimeError(f"Outbound network forbidden in Replay Mode: {request.url}")

    monkeypatch.setattr(httpx.AsyncClient, "send", forbid_network)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            list_resp = await client.get("/api/v1/replay/fixtures")
            assert list_resp.status_code == 200
            keys = {f["cache_key"] for f in list_resp.json()["fixtures"]}
            assert "preset1_mode1_bug_trap" in keys
            assert "preset2_mode1_rollback_contract" in keys
            assert "preset3_mode2_mvp_stack" in keys

            # Run Mode 1 Preset 1 and record it to replay_fixtures.
            m1_resp = await client.post(
                "/api/v1/mode1/mediate",
                json={
                    "prompt": "Fix the planted bug trap.",
                    "replay_mode": True,
                    "replay_fixture_id": "preset1_mode1_bug_trap",
                },
            )
            assert m1_resp.status_code == 200
            m1_events = _parse_sse_events(m1_resp.text)
            m1_result = m1_events[-1][1]
            m1_run_id = m1_result["run_id"]

            rec1 = await client.post(
                f"/api/v1/replay/record/{m1_run_id}",
                json={"label": "Recorded Mode 1 Run"},
            )
            assert rec1.status_code == 200
            rec1_body = rec1.json()
            assert rec1_body["saved"] is True
            assert isinstance(rec1_body["cache_key"], str) and rec1_body["cache_key"]

            # Run Mode 2 Preset 3 with zero outbound network and record it after plan.
            plan_resp = await client.post(
                "/api/v1/mode2/plan",
                json={
                    "goal": (
                        "Plan a $0/mo MVP deployment stack comparing AWS Amplify Basic "
                        "vs. Vercel + Supabase with Postgres, auth, and hard cost caps."
                    ),
                    "replay_mode": True,
                    "replay_fixture_id": "preset3_mode2_mvp_stack",
                },
            )
            assert plan_resp.status_code == 200
            m2_run_id = plan_resp.json()["run_id"]

            stream_resp = await client.post(
                f"/api/v1/mode2/runs/{m2_run_id}/stream",
                json={"replay_mode": True},
            )
            assert stream_resp.status_code == 200
            stream_events = _parse_sse_events(stream_resp.text)
            event_names = [e[0] for e in stream_events]
            assert "handoff_interrupt" in event_names

            rec2 = await client.post(
                f"/api/v1/replay/record/{m2_run_id}",
                json={"label": "Recorded Mode 2 Run"},
            )
            assert rec2.status_code == 200
            rec2_body = rec2.json()
            assert rec2_body["saved"] is True
            assert isinstance(rec2_body["cache_key"], str) and rec2_body["cache_key"]
