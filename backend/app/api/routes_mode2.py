from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.sse import EventSourceResponse, format_sse_event
from pydantic import BaseModel, ConfigDict, Field
from pydantic_ai.exceptions import (
    FallbackExceptionGroup,
    ModelAPIError,
    ModelRequestTimeout,
    UnexpectedModelBehavior,
    UsageLimitExceeded,
)
from starlette.types import Receive, Scope, Send

from backend.app.config import get_settings
from backend.app.mode2.connectors import (
    NO_STORE_HEADERS,
    ConnectorType,
    discover_mcp_tools,
    extract_connector_context,
)
from backend.app.mode2.planner import plan_dag, validate_dag_plan
from backend.app.mode2.registry import (
    load_mcp_servers,
    load_tools_registry,
    load_tools_registry_map,
    split_registry_entries,
)
from backend.app.mode2.runner import (
    approve_connector_and_resume_stream,
    create_initial_run_state,
    reconcile_stranded_nodes,
    resume_workflow_node_stream,
    run_workflow_stream,
    sanitize_error_message,
)
from backend.app.router.byok import (
    ByokContext,
    build_byok_model,
    extract_byok_context,
    infer_byok_family,
)
from backend.app.router.providers import is_banned_model, validate_model_id
from backend.app.schemas import DAGPlan
from backend.app.storage.sqlite_store import SQLiteStore

router = APIRouter(prefix="/api/v1", tags=["mode2"])

DEFAULT_MODE2_FIXTURE_ID = "mode2_mvp_stack_plan"
_run_locks: dict[str, asyncio.Lock] = {}


_SENSITIVE_MCP_KEYS = frozenset({"headers", "env"})


def _get_run_lock(run_id: str) -> asyncio.Lock:
    lock = _run_locks.get(run_id)
    if lock is None:
        lock = asyncio.Lock()
        _run_locks[run_id] = lock
    return lock


class _LockedSSE(EventSourceResponse):
    def __init__(
        self,
        content: AsyncIterator[bytes],
        lock: asyncio.Lock,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(content, headers=headers)
        self._lock = lock

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            if self._lock.locked():
                self._lock.release()


class Mode2PlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    goal: str = Field(..., min_length=5, max_length=4000)
    executor_model: str | None = None
    allow_web_discovery: bool = True
    replay_mode: bool = False
    replay_fixture_id: str | None = None


class Mode2StreamRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    replay_mode: bool = False


class Mode2ResumeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    interrupt_id: str = Field(..., min_length=3, max_length=80)
    content: str = Field(default="", max_length=50000)
    force_accept: bool = False
    replay_mode: bool = False


class Mode2ApproveConnectorRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    approved: bool
    connector_type: ConnectorType
    action: str = Field(..., min_length=1, max_length=120)
    payload: dict[str, Any] = Field(default_factory=dict)
    interrupt_id: str | None = Field(default=None, min_length=3, max_length=80)
    force_accept: bool = False
    replay_mode: bool = False


@router.get("/tools")
async def list_tools() -> dict[str, Any]:
    settings = get_settings()
    entries = load_tools_registry(settings.tools_registry_path)
    mcp_servers = load_mcp_servers(settings.tools_registry_path)
    local_executable, external_closed = split_registry_entries(entries)
    return {
        "local_executable": [e.model_dump(mode="json") for e in local_executable],
        "external_closed": [e.model_dump(mode="json") for e in external_closed],
        "mcp_servers": [
            {
                k: v
                for k, v in s.model_dump(mode="json").items()
                if k not in _SENSITIVE_MCP_KEYS
            }
            for s in mcp_servers
        ],
    }


@router.post("/mode2/plan")
async def create_mode2_plan(
    body: Mode2PlanRequest,
    request: Request,
    response: Response,
    byok: ByokContext | None = Depends(extract_byok_context),
) -> dict[str, Any]:
    if byok is not None:
        response.headers["Cache-Control"] = "no-store"

    active_secrets = [byok.api_key] if byok is not None else None
    byok_model = None
    safe_executor_model = body.executor_model

    if byok is not None and not body.replay_mode:
        byok_ctx = byok.with_model_id(body.executor_model or byok.model_id)
        if not byok_ctx.model_id:
            raise HTTPException(
                status_code=422,
                detail="executor_model is required when using a BYOK key.",
            )
        if is_banned_model(byok_ctx.model_id):
            raise HTTPException(
                status_code=422,
                detail=f"Model ID is deprecated/banned: {byok_ctx.model_id}",
            )
        safe_executor_model = byok_ctx.display_model_id
        try:
            byok_model = build_byok_model(byok_ctx)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    elif body.executor_model is not None:
        try:
            validate_model_id(body.executor_model)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    settings = get_settings()
    store: SQLiteStore = request.app.state.sqlite_store
    registry_entries = load_tools_registry(settings.tools_registry_path)
    registry_map = load_tools_registry_map(settings.tools_registry_path)

    if body.replay_mode:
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
        state = create_initial_run_state(
            plan=plan,
            user_goal=body.goal,
            selected_executor_model=body.executor_model,
            served_from_replay=True,
        )
        await store.save_workflow_run(state, replay_cache_key=cache_key)
        return {
            "run_id": state.run_id,
            "state": state.model_dump(mode="json"),
        }

    try:
        plan = await plan_dag(
            body.goal,
            registry_entries=registry_entries,
            settings=settings,
            allow_web_discovery=body.allow_web_discovery,
            executor_model=safe_executor_model,
            model_override=byok_model,
        )
    except (ModelRequestTimeout, TimeoutError) as exc:
        raise HTTPException(
            status_code=504,
            detail=sanitize_error_message(
                f"Planner timed out: {exc}", extra_secrets=active_secrets
            ),
        ) from exc
    except (
        ModelAPIError,
        UnexpectedModelBehavior,
        UsageLimitExceeded,
        FallbackExceptionGroup,
    ) as exc:
        raise HTTPException(
            status_code=502,
            detail=sanitize_error_message(
                f"{type(exc).__name__}: {exc}", extra_secrets=active_secrets
            ),
        ) from exc
    except RuntimeError as exc:
        raise HTTPException(
            status_code=503,
            detail=sanitize_error_message(exc, extra_secrets=active_secrets),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=sanitize_error_message(exc, extra_secrets=active_secrets),
        ) from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=sanitize_error_message(
                f"DAG planning failed ({type(exc).__name__}): {exc}",
                extra_secrets=active_secrets,
            ),
        ) from exc

    state = create_initial_run_state(
        plan=plan,
        user_goal=body.goal,
        selected_executor_model=safe_executor_model,
        served_from_replay=False,
    )
    await store.save_workflow_run(state)
    return {
        "run_id": state.run_id,
        "state": state.model_dump(mode="json"),
    }


@router.get("/mode2/runs/{run_id}")
async def get_mode2_run(run_id: str, request: Request) -> dict[str, Any]:
    store: SQLiteStore = request.app.state.sqlite_store
    state = await store.get_workflow_run(run_id)
    if state is None:
        raise HTTPException(status_code=404, detail=f"Workflow run not found: {run_id}")
    return state.model_dump(mode="json")


@router.post("/mode2/runs/{run_id}/stream")
async def stream_mode2_run(
    run_id: str,
    body: Mode2StreamRequest,
    request: Request,
    byok: ByokContext | None = Depends(extract_byok_context),
) -> EventSourceResponse:
    store: SQLiteStore = request.app.state.sqlite_store
    lock = _get_run_lock(run_id)
    if lock.locked():
        raise HTTPException(
            status_code=409,
            detail=f"Workflow run '{run_id}' already has an active stream.",
        )
    await lock.acquire()

    byok_model = None
    byok_family: str | None = None
    active_secrets = [byok.api_key] if byok is not None else None
    sse_headers = {"Cache-Control": "no-store"} if byok is not None else None

    try:
        state = await store.get_workflow_run(run_id)
        if state is None:
            raise HTTPException(status_code=404, detail=f"Workflow run not found: {run_id}")
        if body.replay_mode and not state.served_from_replay:
            raise HTTPException(
                status_code=409,
                detail="replay_mode is not allowed on a live run.",
            )
        if byok is not None and not (body.replay_mode or state.served_from_replay):
            byok_ctx = byok.with_model_id(state.selected_executor_model)
            if byok_ctx.model_id:
                byok_model = build_byok_model(byok_ctx)
                byok_family = infer_byok_family(byok_ctx.provider, byok_ctx.model_id)
    except BaseException:
        if lock.locked():
            lock.release()
        raise

    settings = get_settings()

    async def _event_stream() -> AsyncIterator[bytes]:
        try:
            async for event_name, payload in run_workflow_stream(
                run_id=run_id,
                store=store,
                replay_mode=body.replay_mode,
                settings=settings,
                executor_model_override=byok_model,
                executor_family_override=byok_family,
                extra_secrets=active_secrets,
            ):
                yield format_sse_event(
                    event=event_name,
                    data_str=json.dumps(payload),
                )
        except Exception as exc:
            yield format_sse_event(
                event="run_error",
                data_str=json.dumps(
                    {
                        "run_id": run_id,
                        "error_type": type(exc).__name__,
                        "message": sanitize_error_message(exc, extra_secrets=active_secrets),
                    }
                ),
            )

    return _LockedSSE(_event_stream(), lock, headers=sse_headers)


@router.post("/mode2/runs/{run_id}/nodes/{node_id}/resume")
async def resume_mode2_node(
    run_id: str,
    node_id: str,
    body: Mode2ResumeRequest,
    request: Request,
    byok: ByokContext | None = Depends(extract_byok_context),
) -> EventSourceResponse:
    store: SQLiteStore = request.app.state.sqlite_store
    lock = _get_run_lock(run_id)
    if lock.locked():
        raise HTTPException(
            status_code=409,
            detail=f"Workflow run '{run_id}' already has an active resume stream.",
        )
    await lock.acquire()

    byok_model = None
    byok_family: str | None = None
    active_secrets = [byok.api_key] if byok is not None else None
    sse_headers = {"Cache-Control": "no-store"} if byok is not None else None

    try:
        state = await store.get_workflow_run(run_id)
        if state is None:
            raise HTTPException(status_code=404, detail=f"Workflow run not found: {run_id}")

        if body.replay_mode and not state.served_from_replay:
            raise HTTPException(
                status_code=409,
                detail="replay_mode is not allowed on a live run.",
            )

        await reconcile_stranded_nodes(state, store)

        node_state = state.node_states.get(node_id)
        if node_state is None:
            raise HTTPException(status_code=404, detail=f"Workflow node not found: {node_id}")

        active = state.active_handoff
        if (
            node_state.status != "AWAITING_HANDOFF"
            or active is None
            or active.node_id != node_id
            or active.interrupt_id != body.interrupt_id
        ):
            raise HTTPException(
                status_code=409,
                detail=(
                    "interrupt_id conflict: node is not awaiting handoff with "
                    f"interrupt_id '{body.interrupt_id}'."
                ),
            )
        if byok is not None and not (body.replay_mode or state.served_from_replay):
            byok_ctx = byok.with_model_id(state.selected_executor_model)
            if byok_ctx.model_id:
                byok_model = build_byok_model(byok_ctx)
                byok_family = infer_byok_family(byok_ctx.provider, byok_ctx.model_id)
    except BaseException:
        if lock.locked():
            lock.release()
        raise

    settings = get_settings()

    async def _event_stream() -> AsyncIterator[bytes]:
        try:
            async for event_name, payload in resume_workflow_node_stream(
                run_id=run_id,
                node_id=node_id,
                interrupt_id=body.interrupt_id,
                content=body.content,
                force_accept=body.force_accept,
                store=store,
                replay_mode=body.replay_mode,
                settings=settings,
                executor_model_override=byok_model,
                executor_family_override=byok_family,
                extra_secrets=active_secrets,
            ):
                yield format_sse_event(
                    event=event_name,
                    data_str=json.dumps(payload),
                )
        except Exception as exc:
            yield format_sse_event(
                event="run_error",
                data_str=json.dumps(
                    {
                        "run_id": run_id,
                        "node_id": node_id,
                        "error_type": type(exc).__name__,
                        "message": sanitize_error_message(exc, extra_secrets=active_secrets),
                    }
                ),
            )

    return _LockedSSE(_event_stream(), lock, headers=sse_headers)


@router.post("/mode2/connectors/discover-mcp")
async def discover_mode2_mcp_tools(
    request: Request,
    response: Response,
) -> dict[str, Any]:
    response.headers["Cache-Control"] = "no-store"
    ctx = await extract_connector_context(request, expected_type="custom_mcp")
    if not ctx.url:
        raise HTTPException(
            status_code=400,
            detail="X-Connector-URL header is required for custom_mcp.",
            headers=NO_STORE_HEADERS,
        )
    try:
        return await discover_mcp_tools(ctx.url, token=ctx.token, prevalidated=True)
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=sanitize_error_message(exc, extra_secrets=ctx.extra_secrets),
            headers=NO_STORE_HEADERS,
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=sanitize_error_message(
                f"Remote MCP discovery failed: {exc}",
                extra_secrets=ctx.extra_secrets,
            ),
            headers=NO_STORE_HEADERS,
        ) from exc


@router.post("/mode2/runs/{run_id}/nodes/{node_id}/approve-connector")
async def approve_mode2_connector_node(
    run_id: str,
    node_id: str,
    body: Mode2ApproveConnectorRequest,
    request: Request,
    byok: ByokContext | None = Depends(extract_byok_context),
) -> EventSourceResponse:
    if not body.approved:
        raise HTTPException(
            status_code=403,
            detail="Explicit user approval (approved: true) is required before external calls.",
            headers=NO_STORE_HEADERS,
        )

    connector_ctx = await extract_connector_context(
        request,
        expected_type=body.connector_type,
    )

    store: SQLiteStore = request.app.state.sqlite_store
    lock = _get_run_lock(run_id)
    if lock.locked():
        raise HTTPException(
            status_code=409,
            detail=f"Workflow run '{run_id}' already has an active stream.",
            headers=NO_STORE_HEADERS,
        )
    await lock.acquire()

    byok_model = None
    byok_family: str | None = None
    active_secrets = [
        *([byok.api_key] if byok is not None else []),
        *connector_ctx.extra_secrets,
    ]

    try:
        state = await store.get_workflow_run(run_id)
        if state is None:
            raise HTTPException(
                status_code=404,
                detail=f"Workflow run not found: {run_id}",
                headers=NO_STORE_HEADERS,
            )

        if body.replay_mode or state.served_from_replay:
            raise HTTPException(
                status_code=409,
                detail="External connectors are disabled in Offline Demo / Replay Mode.",
                headers=NO_STORE_HEADERS,
            )

        await reconcile_stranded_nodes(state, store)

        node_state = state.node_states.get(node_id)
        if node_state is None:
            raise HTTPException(
                status_code=404,
                detail=f"Workflow node not found: {node_id}",
                headers=NO_STORE_HEADERS,
            )

        active = state.active_handoff
        if (
            node_state.status != "AWAITING_HANDOFF"
            or active is None
            or active.node_id != node_id
            or (body.interrupt_id is not None and active.interrupt_id != body.interrupt_id)
        ):
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Node '{node_id}' is not paused in AWAITING_HANDOFF for this interrupt."
                ),
                headers=NO_STORE_HEADERS,
            )

        if byok is not None:
            byok_ctx = byok.with_model_id(state.selected_executor_model)
            if byok_ctx.model_id:
                byok_model = build_byok_model(byok_ctx)
                byok_family = infer_byok_family(byok_ctx.provider, byok_ctx.model_id)
    except BaseException:
        if lock.locked():
            lock.release()
        raise

    settings = get_settings()

    async def _event_stream() -> AsyncIterator[bytes]:
        try:
            async for event_name, payload in approve_connector_and_resume_stream(
                run_id=run_id,
                node_id=node_id,
                interrupt_id=body.interrupt_id,
                connector_ctx=connector_ctx,
                action=body.action,
                payload=body.payload,
                force_accept=body.force_accept,
                store=store,
                settings=settings,
                executor_model_override=byok_model,
                executor_family_override=byok_family,
                extra_secrets=active_secrets,
            ):
                yield format_sse_event(
                    event=event_name,
                    data_str=json.dumps(payload),
                )
        except Exception as exc:
            yield format_sse_event(
                event="run_error",
                data_str=json.dumps(
                    {
                        "run_id": run_id,
                        "node_id": node_id,
                        "error_type": type(exc).__name__,
                        "message": sanitize_error_message(exc, extra_secrets=active_secrets),
                    }
                ),
            )

    return _LockedSSE(_event_stream(), lock, headers=dict(NO_STORE_HEADERS))
