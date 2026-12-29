from __future__ import annotations

from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient

import backend.app.main as main_mod
from backend.app.storage.sqlite_store import SQLiteStore


async def _make_store(tmp_path: Path) -> SQLiteStore:
    store = SQLiteStore(str(tmp_path / "test.db"))
    await store.init()
    return store


@pytest.mark.asyncio
async def test_spa_serving_and_api_passthrough(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    dist_dir = tmp_path / "dist"
    assets_dir = dist_dir / "assets"
    fonts_dir = dist_dir / "fonts"
    assets_dir.mkdir(parents=True)
    fonts_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text("<html><body>SPA_INDEX</body></html>", encoding="utf-8")
    (dist_dir / "robots.txt").write_text("User-agent: *", encoding="utf-8")
    (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")
    (fonts_dir / "inter.woff2").write_bytes(b"fontdata")

    monkeypatch.setattr(main_mod, "FRONTEND_DIST", dist_dir)
    app = main_mod.create_app()
    store = await _make_store(tmp_path)
    app.state.sqlite_store = store
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            health = await client.get("/api/v1/health")
            assert health.status_code == 200
            data = health.json()
            assert data["status"] == "ok"
            assert "sqlite_wal" in data
            assert "monty_ready" in data

            health_head = await client.head("/api/v1/health")
            assert health_head.status_code == 200

            missing_api = await client.get("/api/v1/does-not-exist")
            assert missing_api.status_code == 404
            assert "SPA_INDEX" not in missing_api.text

            bare_api = await client.get("/api")
            assert bare_api.status_code == 404

            root = await client.get("/")
            assert root.status_code == 200
            assert "SPA_INDEX" in root.text

            root_head = await client.head("/")
            assert root_head.status_code == 200

            spa_route = await client.get("/some/client/route")
            assert spa_route.status_code == 200
            assert "SPA_INDEX" in spa_route.text

            static_root = await client.get("/robots.txt")
            assert static_root.status_code == 200
            assert "User-agent: *" in static_root.text

            asset = await client.get("/assets/app.js")
            assert asset.status_code == 200
            assert "console.log('ok');" in asset.text

            font = await client.get("/fonts/inter.woff2")
            assert font.status_code == 200
            assert font.content == b"fontdata"

            traversal = await client.get("/..%2F..%2Fpyproject.toml")
            assert traversal.status_code == 200
            assert "SPA_INDEX" in traversal.text
            assert "[project]" not in traversal.text

            preflight = await client.options(
                "/api/v1/byok/test",
                headers={
                    "Origin": "http://localhost:5173",
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": (
                        "X-User-API-Key,X-User-Provider,X-User-Base-URL"
                    ),
                },
            )
            assert preflight.status_code == 200
            allowed = preflight.headers.get("access-control-allow-headers", "").lower()
            assert "x-user-api-key" in allowed
            assert "x-user-provider" in allowed
            assert "x-user-base-url" in allowed
    finally:
        await store.close()


@pytest.mark.asyncio
async def test_app_without_frontend_dist(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    missing_dist = tmp_path / "does_not_exist"
    monkeypatch.setattr(main_mod, "FRONTEND_DIST", missing_dist)
    app = main_mod.create_app()
    store = await _make_store(tmp_path)
    app.state.sqlite_store = store
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            health = await client.get("/api/v1/health")
            assert health.status_code == 200
            root = await client.get("/")
            assert root.status_code == 404
    finally:
        await store.close()
