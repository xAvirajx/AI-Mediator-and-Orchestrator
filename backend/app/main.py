from __future__ import annotations

from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.app.api.routes_meta import router as meta_router
from backend.app.api.routes_mode1 import router as mode1_router
from backend.app.api.routes_mode2 import router as mode2_router
from backend.app.config import get_settings
from backend.app.mode1.deterministic import close_monty_pool, init_monty_pool
from backend.app.storage.replay import seed_replay_fixtures
from backend.app.storage.sqlite_store import SQLiteStore

FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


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

    @app.middleware("http")
    async def connector_no_store_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        response = await call_next(request)
        path = request.url.path
        if path.startswith("/api/v1/mode2/connectors/") or path.endswith("/approve-connector"):
            response.headers["Cache-Control"] = "no-store"
        return response
    app.include_router(meta_router)
    app.include_router(mode1_router)
    app.include_router(mode2_router)

    if FRONTEND_DIST.is_dir():
        dist_root = FRONTEND_DIST.resolve()
        assets_dir = dist_root / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="frontend-assets")
        fonts_dir = dist_root / "fonts"
        if fonts_dir.is_dir():
            app.mount("/fonts", StaticFiles(directory=fonts_dir), name="frontend-fonts")

        @app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
        async def serve_spa(full_path: str) -> FileResponse:
            if full_path == "api" or full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="Not Found")
            if full_path:
                candidate = (dist_root / full_path).resolve()
                if candidate.is_relative_to(dist_root) and candidate.is_file():
                    return FileResponse(candidate)
            return FileResponse(dist_root / "index.html")

    return app


app = create_app()
