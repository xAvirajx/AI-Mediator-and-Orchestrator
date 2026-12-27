from __future__ import annotations

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.app.api.routes_meta import router as meta_router
from backend.app.api.routes_mode1 import router as mode1_router
from backend.app.api.routes_mode2 import router as mode2_router
from backend.app.config import get_settings
from backend.app.mode1.deterministic import close_monty_pool, init_monty_pool
from backend.app.storage.replay import seed_replay_fixtures
from backend.app.storage.sqlite_store import SQLiteStore


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    settings = get_settings()
    store = SQLiteStore(settings.sqlite_db_path)
    await store.init()
    await seed_replay_fixtures(store, settings.replay_fixtures_dir)
    await init_monty_pool()
    app.state.sqlite_store = store
    try:
        yield
    finally:
        await close_monty_pool()
        await store.close()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="AI Verification Mediator & Orchestrator API",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(meta_router)
    app.include_router(mode1_router)
    app.include_router(mode2_router)
    return app


app = create_app()
