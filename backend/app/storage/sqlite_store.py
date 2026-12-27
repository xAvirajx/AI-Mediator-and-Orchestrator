from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import aiosqlite
import anyio

from backend.app.schemas import (
    DAGPlan,
    HandoffPacket,
    NodeExecutionState,
    VerificationReport,
    WorkflowRunState,
    WorkflowRunStatus,
)

_UNSET = object()


class SQLiteStore:
    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        self._conn: aiosqlite.Connection | None = None
        self._lock = asyncio.Lock()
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
        await self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS mode1_runs (
                run_id TEXT PRIMARY KEY,
                result_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )
        await self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS workflow_runs (
                run_id TEXT PRIMARY KEY,
                user_goal TEXT NOT NULL,
                status TEXT NOT NULL,
                selected_executor_model TEXT NOT NULL,
                graph_json TEXT NOT NULL,
                active_handoff_json TEXT,
                final_output TEXT,
                served_from_replay INTEGER NOT NULL DEFAULT 0,
                replay_cache_key TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )
        await self._conn.execute(
            """
            CREATE TABLE IF NOT EXISTS workflow_nodes (
                run_id TEXT NOT NULL,
                node_id TEXT NOT NULL,
                status TEXT NOT NULL,
                raw_output TEXT,
                verified_output TEXT,
                verification_json TEXT,
                handoff_packet_json TEXT,
                user_handoff_input TEXT,
                retries_used INTEGER NOT NULL DEFAULT 0,
                latency_ms INTEGER NOT NULL DEFAULT 0,
                error_message TEXT,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (run_id, node_id),
                FOREIGN KEY (run_id) REFERENCES workflow_runs(run_id) ON DELETE CASCADE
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

    @asynccontextmanager
    async def _tx(self) -> AsyncGenerator[aiosqlite.Connection]:
        async with self._lock:
            conn = self._require_conn()
            try:
                yield conn
                await conn.commit()
            except BaseException:
                with anyio.CancelScope(shield=True):
                    await conn.rollback()
                raise

    async def insert_replay_fixture_if_absent(
        self,
        *,
        cache_key: str,
        mode: str,
        label: str,
        payload: dict[str, Any],
    ) -> bool:
        async with self._tx() as conn:
            now = datetime.now(timezone.utc).isoformat()
            cur = await conn.execute(
                """
                INSERT OR IGNORE INTO replay_fixtures (
                    cache_key, mode, label, payload_json, created_at
                )
                VALUES (?, ?, ?, ?, ?);
                """,
                (cache_key, mode, label, json.dumps(payload), now),
            )
            return (cur.rowcount or 0) > 0

    async def save_mode1_run(self, run_id: str, payload: dict[str, Any]) -> None:
        async with self._tx() as conn:
            now = datetime.now(timezone.utc).isoformat()
            await conn.execute(
                """
                INSERT INTO mode1_runs (run_id, result_json, created_at)
                VALUES (?, ?, ?)
                ON CONFLICT(run_id) DO UPDATE SET
                    result_json = excluded.result_json,
                    created_at = excluded.created_at;
                """,
                (run_id, json.dumps(payload), now),
            )

    async def get_mode1_run(self, run_id: str) -> dict[str, Any] | None:
        async with self._lock:
            conn = self._require_conn()
            async with conn.execute(
                "SELECT result_json FROM mode1_runs WHERE run_id = ?;",
                (run_id,),
            ) as cur:
                row = await cur.fetchone()
        if row is None:
            return None
        return json.loads(row["result_json"])

    async def upsert_replay_fixture(
        self,
        *,
        cache_key: str,
        mode: str,
        label: str,
        payload: dict[str, Any],
    ) -> None:
        async with self._tx() as conn:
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

    async def get_replay_fixture(self, cache_key: str) -> dict[str, Any] | None:
        async with self._lock:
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
        async with self._lock:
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
        async with self._lock:
            conn = self._require_conn()
            async with conn.execute("SELECT COUNT(*) FROM replay_fixtures;") as cur:
                row = await cur.fetchone()
        return int(row[0]) if row else 0

    async def save_workflow_run(
        self,
        state: WorkflowRunState,
        *,
        replay_cache_key: str | None = None,
    ) -> None:
        async with self._tx() as conn:
            now = datetime.now(timezone.utc).isoformat()
            created_at = state.created_at.isoformat()
            updated_at = now
            active_handoff_json = (
                json.dumps(state.active_handoff.model_dump(mode="json"))
                if state.active_handoff is not None
                else None
            )
            await conn.execute(
                """
                INSERT INTO workflow_runs (
                    run_id, user_goal, status, selected_executor_model, graph_json,
                    active_handoff_json, final_output, served_from_replay,
                    replay_cache_key, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(run_id) DO UPDATE SET
                    user_goal = excluded.user_goal,
                    status = excluded.status,
                    selected_executor_model = excluded.selected_executor_model,
                    graph_json = excluded.graph_json,
                    active_handoff_json = excluded.active_handoff_json,
                    final_output = excluded.final_output,
                    served_from_replay = excluded.served_from_replay,
                    replay_cache_key = COALESCE(
                        excluded.replay_cache_key, workflow_runs.replay_cache_key
                    ),
                    updated_at = excluded.updated_at;
                """,
                (
                    state.run_id,
                    state.user_goal,
                    state.status,
                    state.selected_executor_model,
                    json.dumps(state.graph.model_dump(mode="json")),
                    active_handoff_json,
                    state.final_output,
                    1 if state.served_from_replay else 0,
                    replay_cache_key,
                    created_at,
                    updated_at,
                ),
            )
            for node_id, node_state in state.node_states.items():
                await self._upsert_node_row(conn, state.run_id, node_id, node_state, updated_at)

    async def _upsert_node_row(
        self,
        conn: aiosqlite.Connection,
        run_id: str,
        node_id: str,
        node_state: NodeExecutionState,
        updated_at: str,
    ) -> None:
        verification_json = (
            json.dumps(node_state.verification_report.model_dump(mode="json"))
            if node_state.verification_report is not None
            else None
        )
        handoff_json = (
            json.dumps(node_state.handoff_packet.model_dump(mode="json"))
            if node_state.handoff_packet is not None
            else None
        )
        await conn.execute(
            """
            INSERT INTO workflow_nodes (
                run_id, node_id, status, raw_output, verified_output,
                verification_json, handoff_packet_json, user_handoff_input,
                retries_used, latency_ms, error_message, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(run_id, node_id) DO UPDATE SET
                status = excluded.status,
                raw_output = excluded.raw_output,
                verified_output = excluded.verified_output,
                verification_json = excluded.verification_json,
                handoff_packet_json = excluded.handoff_packet_json,
                user_handoff_input = excluded.user_handoff_input,
                retries_used = excluded.retries_used,
                latency_ms = excluded.latency_ms,
                error_message = excluded.error_message,
                updated_at = excluded.updated_at;
            """,
            (
                run_id,
                node_id,
                node_state.status,
                node_state.raw_output,
                node_state.verified_output,
                verification_json,
                handoff_json,
                node_state.user_handoff_input,
                node_state.retries_used,
                node_state.latency_ms,
                node_state.error_message,
                updated_at,
            ),
        )

    async def update_workflow_node(
        self,
        run_id: str,
        node_state: NodeExecutionState,
        *,
        run_status: WorkflowRunStatus | None = None,
        active_handoff: HandoffPacket | None | object = _UNSET,
        final_output: str | None | object = _UNSET,
        served_from_replay: bool | None = None,
    ) -> None:
        async with self._tx() as conn:
            now = datetime.now(timezone.utc).isoformat()
            await self._upsert_node_row(conn, run_id, node_state.node_id, node_state, now)

            updates: list[str] = ["updated_at = ?"]
            params: list[Any] = [now]
            if run_status is not None:
                updates.append("status = ?")
                params.append(run_status)
            if active_handoff is not _UNSET:
                updates.append("active_handoff_json = ?")
                if isinstance(active_handoff, HandoffPacket):
                    params.append(json.dumps(active_handoff.model_dump(mode="json")))
                else:
                    params.append(None)
            if final_output is not _UNSET:
                updates.append("final_output = ?")
                params.append(final_output)
            if served_from_replay is not None:
                updates.append("served_from_replay = ?")
                params.append(1 if served_from_replay else 0)

            params.append(run_id)
            await conn.execute(
                f"UPDATE workflow_runs SET {', '.join(updates)} WHERE run_id = ?;",
                params,
            )

    async def get_workflow_run(self, run_id: str) -> WorkflowRunState | None:
        async with self._lock:
            conn = self._require_conn()
            async with conn.execute(
                """
                SELECT run_id, user_goal, status, selected_executor_model, graph_json,
                       active_handoff_json, final_output, served_from_replay,
                       created_at, updated_at
                FROM workflow_runs
                WHERE run_id = ?;
                """,
                (run_id,),
            ) as cur:
                run_row = await cur.fetchone()
            if run_row is None:
                return None

            async with conn.execute(
                """
                SELECT node_id, status, raw_output, verified_output, verification_json,
                       handoff_packet_json, user_handoff_input, retries_used,
                       latency_ms, error_message
                FROM workflow_nodes
                WHERE run_id = ?;
                """,
                (run_id,),
            ) as cur:
                node_rows = await cur.fetchall()

        node_states: dict[str, NodeExecutionState] = {}
        for nr in node_rows:
            verification_report = (
                VerificationReport.model_validate(json.loads(nr["verification_json"]))
                if nr["verification_json"]
                else None
            )
            handoff_packet = (
                HandoffPacket.model_validate(json.loads(nr["handoff_packet_json"]))
                if nr["handoff_packet_json"]
                else None
            )
            node_states[nr["node_id"]] = NodeExecutionState(
                node_id=nr["node_id"],
                status=nr["status"],
                raw_output=nr["raw_output"],
                verified_output=nr["verified_output"],
                verification_report=verification_report,
                handoff_packet=handoff_packet,
                user_handoff_input=nr["user_handoff_input"],
                retries_used=int(nr["retries_used"]),
                latency_ms=int(nr["latency_ms"]),
                error_message=nr["error_message"],
            )

        active_handoff = (
            HandoffPacket.model_validate(json.loads(run_row["active_handoff_json"]))
            if run_row["active_handoff_json"]
            else None
        )
        return WorkflowRunState(
            run_id=run_row["run_id"],
            user_goal=run_row["user_goal"],
            status=run_row["status"],
            selected_executor_model=run_row["selected_executor_model"],
            graph=DAGPlan.model_validate(json.loads(run_row["graph_json"])),
            node_states=node_states,
            active_handoff=active_handoff,
            final_output=run_row["final_output"],
            served_from_replay=bool(run_row["served_from_replay"]),
            created_at=datetime.fromisoformat(run_row["created_at"]),
            updated_at=datetime.fromisoformat(run_row["updated_at"]),
        )

    async def get_workflow_replay_cache_key(self, run_id: str) -> str | None:
        async with self._lock:
            conn = self._require_conn()
            async with conn.execute(
                "SELECT replay_cache_key FROM workflow_runs WHERE run_id = ?;",
                (run_id,),
            ) as cur:
                row = await cur.fetchone()
        return str(row["replay_cache_key"]) if row and row["replay_cache_key"] else None
