from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from backend.app.config import get_settings
from backend.app.mode2.planner import plan_dag, validate_dag_plan
from backend.app.mode2.registry import (
    LOCAL_AUTO_EXEC_IDS,
    load_tools_registry,
    load_tools_registry_map,
)
from backend.app.schemas import DAGPlan
from backend.app.storage.sqlite_store import SQLiteStore

router = APIRouter(prefix="/api/v1", tags=["mode2"])

DEFAULT_MODE2_FIXTURE_ID = "mode2_mvp_stack_plan"


class Mode2PlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    goal: str = Field(..., min_length=5, max_length=4000)
    executor_model: str | None = None
    allow_web_discovery: bool = True
    replay_mode: bool = False
    replay_fixture_id: str | None = None


@router.get("/tools")
async def list_tools() -> dict[str, Any]:
    settings = get_settings()
    entries = load_tools_registry(settings.tools_registry_path)
    return {
        "tools": [entry.model_dump(mode="json") for entry in entries],
        "local_auto_exec_ids": sorted(LOCAL_AUTO_EXEC_IDS),
    }


@router.post("/mode2/plan")
async def create_mode2_plan(
    body: Mode2PlanRequest,
    request: Request,
) -> dict[str, Any]:
    settings = get_settings()
    registry_entries = load_tools_registry(settings.tools_registry_path)
    registry_map = load_tools_registry_map(settings.tools_registry_path)

    if body.replay_mode:
        store: SQLiteStore = request.app.state.sqlite_store
        cache_key = body.replay_fixture_id or DEFAULT_MODE2_FIXTURE_ID
        fixture = await store.get_replay_fixture(cache_key)
        if fixture is None:
            raise HTTPException(
                status_code=404,
                detail=f"Mode 2 replay fixture not found: {cache_key}",
            )
        raw_plan = dict(fixture["payload"])
        raw_plan["served_from_replay"] = True
        plan = DAGPlan.model_validate(raw_plan)
        validate_dag_plan(plan, registry_map)
        return {
            "plan_id": plan.plan_id,
            "plan": plan.model_dump(mode="json"),
            "served_from_replay": True,
        }

    try:
        plan = await plan_dag(
            body.goal,
            registry_entries=registry_entries,
            settings=settings,
            allow_web_discovery=body.allow_web_discovery,
            executor_model=body.executor_model,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    return {
        "plan_id": plan.plan_id,
        "plan": plan.model_dump(mode="json"),
        "served_from_replay": False,
    }
