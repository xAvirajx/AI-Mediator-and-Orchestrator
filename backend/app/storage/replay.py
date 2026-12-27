from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from backend.app.schemas import MediatorResult
from backend.app.storage.sqlite_store import SQLiteStore

DEFAULT_MODE1_FIXTURE_ID = "mode1_bare_stub"


async def seed_replay_fixtures(store: SQLiteStore, fixtures_dir: str) -> int:
    directory = Path(fixtures_dir)
    if not directory.exists():
        return 0
    loaded = 0
    for file_path in sorted(directory.glob("*.json")):
        raw = json.loads(file_path.read_text(encoding="utf-8"))
        cache_key = str(raw.get("cache_key") or file_path.stem)
        mode = str(raw.get("mode") or "mode1")
        label = str(raw.get("label") or cache_key)
        payload = raw.get("payload") or {}
        await store.insert_replay_fixture_if_absent(
            cache_key=cache_key,
            mode=mode,
            label=label,
            payload=payload,
        )
        loaded += 1
    return loaded


async def play_mode1_replay_stream(
    store: SQLiteStore,
    *,
    fixture_id: str | None = None,
    prompt_override: str | None = None,
    executor_model_override: str | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    cache_key = fixture_id or DEFAULT_MODE1_FIXTURE_ID
    fixture = await store.get_replay_fixture(cache_key)
    if fixture is None:
        raise ValueError(f"Replay fixture not found: {cache_key}")

    raw_result = dict(fixture["payload"])
    raw_result["served_from_replay"] = True
    if executor_model_override:
        raw_result["executor_model"] = executor_model_override

    result = MediatorResult.model_validate(raw_result)

    yield (
        "run_started",
        {
            "run_id": result.run_id,
            "executor_model": result.executor_model,
            "served_from_replay": True,
            "replay_fixture_id": cache_key,
        },
    )

    yield ("stage_update", {"stage": "narrowing", "message": "Loading cached IntentSpec..."})
    await asyncio.sleep(0.02)
    yield ("intent_spec", result.intent_spec.model_dump(mode="json"))

    yield ("stage_update", {"stage": "executing", "message": "Replaying executor stream..."})
    text = result.verified_output
    chunk_size = 24
    for idx in range(0, len(text), chunk_size):
        yield ("token_delta", {"delta": text[idx : idx + chunk_size]})
        await asyncio.sleep(0.005)

    yield ("stage_update", {"stage": "complete", "message": "Replay stream complete."})
    yield ("run_finished", result.model_dump(mode="json"))


_MODE2_REPLAY_NODE_OUTPUTS: dict[str, str] = {
    "gather_quotas": (
        "### 2026 Free-Tier Quotas (Replay Fixture)\n"
        "- **AWS Amplify Basic:** 12-month Free Tier build minutes and hosting; "
        "requires billing card and manual AWS Budget alert for strict $0 stops.\n"
        "- **Vercel Hobby:** $0/mo non-commercial plan with Git previews and hard hobby caps.\n"
        "- **Supabase Free:** 2 active projects, 500 MB Postgres, Auth MAUs, "
        "auto-pauses after 7 days idle."
    ),
    "cost_cap_check": (
        '{\n'
        '  "scenarios": [\n'
        '    {"visits": 1000, "amplify_usd": 0, "vercel_supabase_usd": 0, '
        '"hard_stop": "vercel+supabase"},\n'
        '    {"visits": 10000, "amplify_usd": 0, "vercel_supabase_usd": 0, '
        '"hard_stop": "vercel+supabase"},\n'
        '    {"visits": 50000, "amplify_usd": "overage-risk", '
        '"vercel_supabase_usd": 0, "idle_pause_days": 7}\n'
        '  ]\n'
        '}'
    ),
    "synthesize_decision": (
        "### Recommendation: Vercel Hobby + Supabase Free\n\n"
        "| Criterion | AWS Amplify Basic | Vercel + Supabase Free |\n"
        "| --- | --- | --- |\n"
        "| $0/mo Guarantee | 12-mo free tier, card required | Hard hobby caps, no card |\n"
        "| Postgres + Auth | Extra IAM/Cognito/RDS wiring | Built-in 500 MB Postgres + Auth |\n"
        "| Idle Behavior | Always on within allowance | Free project pauses after 7 idle days |\n\n"
        "**Decision:** Use **Vercel Hobby + Supabase Free** for a zero-surprise $0/mo MVP "
        "(non-commercial)."
    ),
}


def get_mode2_replay_node_output(
    node_id: str,
    title: str,
    expected_format: str,
    *,
    cache_key: str | None = None,
) -> str:
    _ = cache_key  # Reserved for per-fixture node output overrides.
    if node_id in _MODE2_REPLAY_NODE_OUTPUTS:
        return _MODE2_REPLAY_NODE_OUTPUTS[node_id]
    if expected_format == "json":
        return json.dumps({"node_id": node_id, "title": title, "replay": True}, indent=2)
    return f"Verified replay output for **{title}** (`{node_id}`)."
