from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Literal

from fastapi import APIRouter, Request
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import BaseModel, ConfigDict, Field

from backend.app.config import get_settings
from backend.app.mode1.mediator import run_mode1_stream
from backend.app.storage.replay import play_mode1_replay_stream
from backend.app.storage.sqlite_store import SQLiteStore

router = APIRouter(prefix="/api/v1/mode1", tags=["mode1"])


class Mode1MediateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    prompt: str = Field(..., min_length=1, max_length=20000)
    executor_model: str | None = None
    max_repairs: Literal[1, 2] = 2
    replay_mode: bool = False
    replay_fixture_id: str | None = None


@router.post("/mediate", response_class=EventSourceResponse)
async def mediate_mode1(
    body: Mode1MediateRequest,
    request: Request,
) -> AsyncIterator[ServerSentEvent]:
    store: SQLiteStore = request.app.state.sqlite_store
    settings = get_settings()

    try:
        if body.replay_mode:
            source = play_mode1_replay_stream(
                store,
                fixture_id=body.replay_fixture_id,
                prompt_override=body.prompt,
                executor_model_override=body.executor_model,
            )
        else:
            source = run_mode1_stream(
                body.prompt,
                executor_model=body.executor_model,
                max_repairs=body.max_repairs,
                settings=settings,
            )
        async for event_name, payload in source:
            if event_name == "run_finished" and isinstance(payload, dict) and payload.get("run_id"):
                await store.save_mode1_run(str(payload["run_id"]), payload)
            yield ServerSentEvent(event=event_name, data=payload)
    except Exception as exc:
        yield ServerSentEvent(
            event="run_error",
            data={
                "error_type": type(exc).__name__,
                "message": str(exc),
            },
        )
