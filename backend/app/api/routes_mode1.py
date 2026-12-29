from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Literal

from fastapi import APIRouter, Depends, Request
from fastapi.sse import EventSourceResponse, format_sse_event
from pydantic import BaseModel, ConfigDict, Field

from backend.app.config import get_settings
from backend.app.mode1.mediator import run_mode1_stream
from backend.app.router.byok import ByokContext, extract_byok_context, sanitize_secret_text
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


@router.post("/mediate")
async def mediate_mode1(
    body: Mode1MediateRequest,
    request: Request,
    byok: ByokContext | None = Depends(extract_byok_context),
) -> EventSourceResponse:
    store: SQLiteStore = request.app.state.sqlite_store
    settings = get_settings()
    active_secrets = [byok.api_key] if byok is not None else None
    headers = {"Cache-Control": "no-store"} if byok is not None else None

    async def _event_stream() -> AsyncIterator[bytes]:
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
                    byok=byok,
                )
            async for event_name, payload in source:
                if (
                    event_name == "run_finished"
                    and isinstance(payload, dict)
                    and payload.get("run_id")
                ):
                    await store.save_mode1_run(str(payload["run_id"]), payload)
                yield format_sse_event(
                    event=event_name,
                    data_str=json.dumps(payload),
                )
        except Exception as exc:
            yield format_sse_event(
                event="run_error",
                data_str=json.dumps(
                    {
                        "error_type": type(exc).__name__,
                        "message": sanitize_secret_text(exc, extra_secrets=active_secrets),
                    }
                ),
            )

    return EventSourceResponse(_event_stream(), headers=headers)
