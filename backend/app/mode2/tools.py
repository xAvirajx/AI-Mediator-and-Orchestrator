from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import httpx
from pydantic_ai.mcp import MCPToolset
from pydantic_ai.toolsets import FunctionToolset

from backend.app.config import Settings, get_settings
from backend.app.mode1.deterministic import (
    MONTY_STDLIB_ALLOWLIST,
    execute_monty_sandbox,
)
from backend.app.mode2.discovery import (
    DDGSSearchFn,
    discover_external_tools,
    fetch_jina_markdown,
)
from backend.app.mode2.registry import LOCAL_AUTO_EXEC_IDS, build_mcp_toolsets
from backend.app.schemas import MCPServerConfig

URL_FETCH_MAX_CHARS = 12_000
PYTHON_OUTPUT_MAX_CHARS = 12_000
ARTIFACT_MAX_BYTES = 512_000
MODE2_MONTY_TIMEOUT_S = 5.0
MODE2_MONTY_MEMORY_BYTES = 64_000_000
MAX_LOCAL_TOOLS_PER_NODE = 2

ARTIFACT_FILENAME_RE = re.compile(r"^[a-zA-Z0-9._-]+$")
RUN_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{2,80}$")
ALLOWED_ARTIFACT_EXTENSIONS = frozenset({".md", ".json", ".csv", ".html"})
WINDOWS_RESERVED_STEMS = frozenset(
    {
        "con",
        "prn",
        "aux",
        "nul",
        *(f"com{i}" for i in range(1, 10)),
        *(f"lpt{i}" for i in range(1, 10)),
    }
)
ARTIFACTS_BASE_DIR = Path("backend/data/artifacts")


def assert_local_auto_exec_tool(tool_id: str) -> None:
    if tool_id not in LOCAL_AUTO_EXEC_IDS:
        raise ValueError(
            f"auto_exec rejected non-local external tool '{tool_id}'. "
            f"Allowed local auto_exec tools: {sorted(LOCAL_AUTO_EXEC_IDS)}."
        )


async def exec_web_search(
    query: str,
    *,
    settings: Settings | None = None,
    ddgs_search_fn: DDGSSearchFn | None = None,
) -> str:
    sources = await discover_external_tools(
        query,
        settings=settings or get_settings(),
        ddgs_search_fn=ddgs_search_fn,
        enrich_with_jina=False,
    )
    if not sources:
        return "No verified HTTP 200 web sources found."
    return "\n".join(
        f"- {s.name} ({s.provider}, HTTP {s.http_status}): {s.url}\n  {s.snippet}"
        for s in sources
    )


async def exec_url_fetch(
    url: str,
    *,
    http_client: httpx.AsyncClient | None = None,
) -> str:
    owns_client = http_client is None
    client = http_client or httpx.AsyncClient(timeout=4.0)
    try:
        text = await fetch_jina_markdown(
            url,
            http_client=client,
            timeout_s=4.0,
            use_cache=True,
            limit=URL_FETCH_MAX_CHARS,
        )
        if not text:
            return f"Failed to fetch content from {url}."
        return text[:URL_FETCH_MAX_CHARS]
    finally:
        if owns_client:
            await client.aclose()


_ALLOWED_STDLIB_STR = ", ".join(sorted(MONTY_STDLIB_ALLOWLIST))


async def exec_python_sandbox(code: str) -> str:
    status, output, error = await execute_monty_sandbox(
        code,
        max_feed_duration_secs=MODE2_MONTY_TIMEOUT_S,
        max_memory=MODE2_MONTY_MEMORY_BYTES,
    )
    if status == "passed":
        if output:
            return output[:PYTHON_OUTPUT_MAX_CHARS]
        return (
            "Execution succeeded (no return value or printed output). "
            "End the script with a final expression or print(...) to inspect the result."
        )
    detail = (error or "unknown error")[:PYTHON_OUTPUT_MAX_CHARS]
    if status == "skipped_external_deps":
        return (
            f"Sandbox {status}: {detail}\n"
            f"Fix: rewrite in a single self-contained script using only pure Python or allowed "
            f"stdlib modules ({_ALLOWED_STDLIB_STR})."
        )
    return (
        f"Sandbox {status}: {detail}\n"
        f"Fix the reported error and re-run the complete calculation in one call "
        f"(allowed stdlib: {_ALLOWED_STDLIB_STR})."
    )


def exec_artifact_exporter(
    run_id: str,
    filename: str,
    content: str,
    *,
    base_dir: Path | None = None,
) -> str:
    if not RUN_ID_RE.fullmatch(run_id):
        raise ValueError(f"Invalid run_id for artifact export: {run_id}")
    if (
        not filename
        or filename in {".", ".."}
        or ".." in filename
        or "/" in filename
        or "\\" in filename
        or not ARTIFACT_FILENAME_RE.fullmatch(filename)
    ):
        raise ValueError(
            f"Invalid artifact filename '{filename}': must match ^[a-zA-Z0-9._-]+$ "
            "with no path traversal."
        )

    stem = Path(filename).stem.lower()
    if stem in WINDOWS_RESERVED_STEMS:
        raise ValueError(f"Reserved OS filename rejected: '{filename}'.")

    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_ARTIFACT_EXTENSIONS:
        raise ValueError(
            f"Invalid artifact extension '{suffix}' for '{filename}'. "
            f"Allowed extensions: {sorted(ALLOWED_ARTIFACT_EXTENSIONS)}."
        )
    if len(content.encode("utf-8")) > ARTIFACT_MAX_BYTES:
        raise ValueError(
            f"Artifact content exceeds maximum size of {ARTIFACT_MAX_BYTES} bytes."
        )

    root = (base_dir or ARTIFACTS_BASE_DIR).resolve()
    run_dir = (root / run_id).resolve()
    if not run_dir.is_relative_to(root):
        raise ValueError("Artifact run directory escaped base artifacts directory.")

    run_dir.mkdir(parents=True, exist_ok=True)
    target = (run_dir / filename).resolve()
    if not target.is_relative_to(run_dir):
        raise ValueError("Artifact path escaped run-scoped directory.")

    target.write_text(content, encoding="utf-8")
    return str(target)


def exec_llm_reasoning(prompt: str) -> str:
    return f"Reasoning step acknowledged ({len(prompt)} chars)."


def build_scoped_toolset(
    tool_ids: list[str],
    *,
    run_id: str,
    settings: Settings | None = None,
    mcp_servers: list[MCPServerConfig] | None = None,
    artifacts_base_dir: Path | None = None,
) -> tuple[FunctionToolset[Any], list[MCPToolset[Any]]]:
    """Build a scoped FunctionToolset containing ONLY the 1-2 assigned local tools
    plus optional enabled MCP toolsets with include_instructions=False.
    """
    if not tool_ids:
        raise ValueError("At least one local auto_exec tool_id is required.")
    deduped = list(dict.fromkeys(tool_ids))
    if len(deduped) > MAX_LOCAL_TOOLS_PER_NODE:
        raise ValueError(
            f"Scoped node toolset allows at most {MAX_LOCAL_TOOLS_PER_NODE} local tools; "
            f"got {len(deduped)}."
        )

    for tool_id in deduped:
        assert_local_auto_exec_tool(tool_id)

    cfg = settings or get_settings()
    toolset: FunctionToolset[Any] = FunctionToolset(id=f"node_tools_{run_id}")

    for tool_id in deduped:
        if tool_id == "web_search":

            async def web_search(query: str) -> str:
                """Search the live web for verified HTTP 200 tool and pricing references."""
                return await exec_web_search(query, settings=cfg)

            toolset.add_function(web_search)
        elif tool_id == "url_fetch":

            async def url_fetch(url: str) -> str:
                """Fetch public documentation URL as capped markdown (max 12,000 chars)."""
                return await exec_url_fetch(url)

            toolset.add_function(url_fetch)
        elif tool_id == "python_sandbox":

            async def python_sandbox(code: str) -> str:
                """Type-check (ty) and run pure/stdlib Python in Monty in a single call.

                Both print(...) output and the final expression value are returned.
                Avoid third-party imports. Allowed stdlib: asyncio, dataclasses, datetime,
                json, math, pathlib, random, re, sys, typing.
                """
                return await exec_python_sandbox(code)

            toolset.add_function(python_sandbox)
        elif tool_id == "artifact_exporter":

            def artifact_exporter(filename: str, content: str) -> str:
                """Export Markdown, JSON, CSV, or HTML artifact inside this run's folder."""
                return exec_artifact_exporter(
                    run_id,
                    filename,
                    content,
                    base_dir=artifacts_base_dir,
                )

            toolset.add_function(artifact_exporter)
        elif tool_id == "llm_reasoning":

            def llm_reasoning(prompt: str) -> str:
                """Record intermediate reasoning note for this synthesis node."""
                return exec_llm_reasoning(prompt)

            toolset.add_function(llm_reasoning)

    mcp_toolsets = build_mcp_toolsets(mcp_servers) if mcp_servers is not None else []
    return toolset, mcp_toolsets
