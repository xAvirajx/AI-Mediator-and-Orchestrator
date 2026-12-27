from __future__ import annotations

import json
from pathlib import Path

from backend.app.schemas import ToolRegistryEntry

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


def load_tools_registry(path: str = DEFAULT_TOOLS_REGISTRY_PATH) -> list[ToolRegistryEntry]:
    registry_file = Path(path)
    if not registry_file.exists():
        raise FileNotFoundError(f"Tool registry not found: {registry_file}")

    raw_items = json.loads(registry_file.read_text(encoding="utf-8"))
    if not isinstance(raw_items, list):
        raise ValueError("tools_registry.json must contain a JSON array of tool entries")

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


def load_tools_registry_map(
    path: str = DEFAULT_TOOLS_REGISTRY_PATH,
) -> dict[str, ToolRegistryEntry]:
    return {entry.id: entry for entry in load_tools_registry(path)}


def format_registry_index(entries: list[ToolRegistryEntry]) -> str:
    lines: list[str] = []
    for entry in entries:
        lines.append(
            f"- {entry.id} | {entry.name} | mode={entry.execution_mode} | "
            f"category={entry.category} | url={entry.url} | free={entry.free_tier_summary}"
        )
    return "\n".join(lines)
