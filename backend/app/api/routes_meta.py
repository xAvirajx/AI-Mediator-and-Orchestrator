from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query, Request

from backend.app.config import get_settings
from backend.app.mode1.deterministic import is_monty_ready
from backend.app.router.providers import list_model_catalog, refresh_openrouter_models
from backend.app.storage.sqlite_store import SQLiteStore

router = APIRouter(prefix="/api/v1", tags=["meta"])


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
