from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import aiosqlite


class SQLiteStore:
    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        self._conn: aiosqlite.Connection | None = None
        self.wal_enabled: bool = False

    async def init(self) -> None:
        path = Path(self.db_path)
        path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = await aiosqlite.connect(self.db_path)
        self._conn.row_factory = aiosqlite.Row

        async with self._conn.execute("PRAGMA journal_mode = WAL;") as cur:
            row = await cur.fetchone()
            self.wal_enabled = bool(row and str(row[0]).lower() == "wal")

        await self._conn.execute("PRAGMA foreign_keys = ON;")
        await self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS replay_fixtures (
                cache_key TEXT PRIMARY KEY,
                mode TEXT NOT NULL,
                label TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )
        await self._conn.commit()

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    def _require_conn(self) -> aiosqlite.Connection:
        if self._conn is None:
            raise RuntimeError("SQLiteStore is not initialized.")
        return self._conn

    async def upsert_replay_fixture(
        self,
        *,
        cache_key: str,
        mode: str,
        label: str,
        payload: dict[str, Any],
    ) -> None:
        conn = self._require_conn()
        now = datetime.now(timezone.utc).isoformat()
        await conn.execute(
            """
            INSERT INTO replay_fixtures (cache_key, mode, label, payload_json, created_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(cache_key) DO UPDATE SET
                mode = excluded.mode,
                label = excluded.label,
                payload_json = excluded.payload_json,
                created_at = excluded.created_at;
            """,
            (cache_key, mode, label, json.dumps(payload), now),
        )
        await conn.commit()

    async def get_replay_fixture(self, cache_key: str) -> dict[str, Any] | None:
        conn = self._require_conn()
        async with conn.execute(
            "SELECT cache_key, mode, label, payload_json, created_at "
            "FROM replay_fixtures WHERE cache_key = ?;",
            (cache_key,),
        ) as cur:
            row = await cur.fetchone()
        if row is None:
            return None
        return {
            "cache_key": row["cache_key"],
            "mode": row["mode"],
            "label": row["label"],
            "payload": json.loads(row["payload_json"]),
            "created_at": row["created_at"],
        }

    async def list_replay_fixtures(self) -> list[dict[str, Any]]:
        conn = self._require_conn()
        async with conn.execute(
            "SELECT cache_key, mode, label, created_at "
            "FROM replay_fixtures ORDER BY cache_key ASC;"
        ) as cur:
            rows = await cur.fetchall()
        return [
            {
                "cache_key": r["cache_key"],
                "mode": r["mode"],
                "label": r["label"],
                "created_at": r["created_at"],
            }
            for r in rows
        ]

    async def count_replay_fixtures(self) -> int:
        conn = self._require_conn()
        async with conn.execute("SELECT COUNT(*) FROM replay_fixtures;") as cur:
            row = await cur.fetchone()
        return int(row[0]) if row else 0
