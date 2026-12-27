from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from pydantic_ai.mcp import MCPToolset, SSETransport, StreamableHttpTransport

from backend.app.schemas import MCPServerConfig, ToolRegistryEntry

DEFAULT_TOOLS_REGISTRY_PATH = "backend/data/tools_registry.json"

LOCAL_AUTO_EXEC_IDS: frozenset[str] = frozenset(
    {
        "web_search",
        "url_fetch",
        "python_sandbox",
        "artifact_exporter",
        "llm_reasoning",
    }
)


def _read_registry_document(path: str = DEFAULT_TOOLS_REGISTRY_PATH) -> dict[str, Any]:
    registry_file = Path(path)
    if not registry_file.exists():
        raise FileNotFoundError(f"Tool registry not found: {registry_file}")

    raw_doc = json.loads(registry_file.read_text(encoding="utf-8"))
    if isinstance(raw_doc, list):
        return {"tools": raw_doc, "mcp_servers": []}
    if not isinstance(raw_doc, dict) or not isinstance(raw_doc.get("tools"), list):
        raise ValueError(
            "tools_registry.json must contain an object with a 'tools' array "
            "and optional 'mcp_servers' array"
        )
    return raw_doc


def load_tools_registry(path: str = DEFAULT_TOOLS_REGISTRY_PATH) -> list[ToolRegistryEntry]:
    doc = _read_registry_document(path)
    raw_items = doc["tools"]

    entries: list[ToolRegistryEntry] = []
    seen_ids: set[str] = set()
    for item in raw_items:
        entry = ToolRegistryEntry.model_validate(item)
        if not (entry.url.startswith("https://") or entry.url.startswith("http://")):
            raise ValueError(f"Invalid non-HTTP URL for tool '{entry.id}': {entry.url}")
        if entry.id in seen_ids:
            raise ValueError(f"Duplicate tool ID in registry: {entry.id}")
        seen_ids.add(entry.id)
        entries.append(entry)

    return entries


def load_mcp_servers(path: str = DEFAULT_TOOLS_REGISTRY_PATH) -> list[MCPServerConfig]:
    doc = _read_registry_document(path)
    raw_servers = doc.get("mcp_servers") or []
    if not isinstance(raw_servers, list):
        raise ValueError("mcp_servers in tools_registry.json must be a JSON array")

    servers: list[MCPServerConfig] = []
    seen_ids: set[str] = set()
    for item in raw_servers:
        cfg = MCPServerConfig.model_validate(item)
        if cfg.server_id in seen_ids:
            raise ValueError(f"Duplicate MCP server_id in registry: {cfg.server_id}")
        seen_ids.add(cfg.server_id)
        servers.append(cfg)
    return servers


def build_mcp_toolsets(
    servers: list[MCPServerConfig] | None = None,
) -> list[MCPToolset[Any]]:
    """Build MCP toolsets exclusively for enabled servers with include_instructions=False."""
    configured = servers if servers is not None else load_mcp_servers()
    toolsets: list[MCPToolset[Any]] = []
    for server in configured:
        if not server.enabled:
            continue
        if server.include_instructions is not False:
            raise ValueError(
                f"MCP server '{server.server_id}' must set include_instructions=False."
            )
        transport: StreamableHttpTransport | SSETransport
        if server.transport == "sse":
            transport = SSETransport(server.url)
        else:
            transport = StreamableHttpTransport(server.url)
        toolsets.append(
            MCPToolset(
                transport,
                id=server.server_id,
                include_instructions=False,
            )
        )
    return toolsets


def load_tools_registry_map(
    path: str = DEFAULT_TOOLS_REGISTRY_PATH,
) -> dict[str, ToolRegistryEntry]:
    return {entry.id: entry for entry in load_tools_registry(path)}


def split_registry_entries(
    entries: list[ToolRegistryEntry],
) -> tuple[list[ToolRegistryEntry], list[ToolRegistryEntry]]:
    local_executable = [
        e for e in entries if e.execution_mode == "auto_exec" and e.id in LOCAL_AUTO_EXEC_IDS
    ]
    external_closed = [e for e in entries if e not in local_executable]
    return local_executable, external_closed


def format_registry_index(entries: list[ToolRegistryEntry]) -> str:
    """Emit a slim ~35-token/tool catalog line to stay beneath free-tier TPM ceilings."""
    lines: list[str] = []
    for entry in entries:
        short_cap = entry.free_tier_summary.strip()
        if len(short_cap) > 72:
            short_cap = f"{short_cap[:69].rstrip()}..."
        lines.append(
            f"- {entry.id} | {entry.execution_mode} | {entry.category} | "
            f"{entry.url} | {short_cap}"
        )
    return "\n".join(lines)
