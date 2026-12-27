from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from backend.app.config import get_settings
from backend.app.mode1.deterministic import is_monty_ready
from backend.app.router.providers import list_model_catalog, refresh_openrouter_models
from backend.app.storage.sqlite_store import SQLiteStore

router = APIRouter(prefix="/api/v1", tags=["meta"])


class RecordReplayRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: str = Field(..., min_length=2, max_length=120)


def _get_store(request: Request) -> SQLiteStore:
    return request.app.state.sqlite_store


@router.get("/health")
async def health(request: Request) -> dict[str, Any]:
    settings = get_settings()
    store = _get_store(request)
    count = await store.count_replay_fixtures()
    return {
        "status": "ok",
        "providers_configured": settings.configured_providers(),
        "monty_ready": is_monty_ready(),
        "sqlite_wal": store.wal_enabled,
        "replay_fixtures_count": count,
    }


@router.get("/models")
async def get_models(refresh: bool = Query(default=False)) -> dict[str, Any]:
    settings = get_settings()
    if refresh:
        await refresh_openrouter_models(settings)
    return {"models": list_model_catalog(settings)}


@router.get("/replay/fixtures")
async def list_fixtures(request: Request) -> dict[str, Any]:
    store = _get_store(request)
    fixtures = await store.list_replay_fixtures()
    return {"fixtures": fixtures}


@router.post("/replay/record/{run_id}")
async def record_replay_fixture(
    run_id: str,
    body: RecordReplayRequest,
    request: Request,
) -> dict[str, Any]:
    store = _get_store(request)
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", run_id)[:48]
    if not safe_id:
        raise HTTPException(status_code=422, detail="Invalid run_id.")

    m1_payload = await store.get_mode1_run(run_id)
    if m1_payload is not None:
        cache_key = f"rec_m1_{safe_id}"
        snapshot = dict(m1_payload)
        snapshot["served_from_replay"] = True
        await store.upsert_replay_fixture(
            cache_key=cache_key,
            mode="mode1",
            label=body.label,
            payload=snapshot,
        )
        return {"cache_key": cache_key, "saved": True}

    m2_state = await store.get_workflow_run(run_id)
    if m2_state is not None:
        cache_key = f"rec_m2_{safe_id}"
        plan_payload = m2_state.graph.model_dump(mode="json")
        plan_payload["served_from_replay"] = True
        await store.upsert_replay_fixture(
            cache_key=cache_key,
            mode="mode2",
            label=body.label,
            payload=plan_payload,
        )
        return {"cache_key": cache_key, "saved": True}

    raise HTTPException(status_code=404, detail=f"Run not found for replay recording: {run_id}")
