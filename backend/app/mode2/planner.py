from __future__ import annotations

import logging
import re
from collections import deque
from uuid import uuid4

from pydantic_ai import Agent, ModelRetry, ToolOutput, UsageLimits
from pydantic_ai.exceptions import (
    FallbackExceptionGroup,
    UnexpectedModelBehavior,
    UsageLimitExceeded,
)
from pydantic_ai.models import Model
from pydantic_ai.settings import ModelSettings

from backend.app.config import Settings, get_settings
from backend.app.mode1.verifier import resolve_answered_model_id
from backend.app.mode2.discovery import (
    discover_external_tools,
    estimate_local_coverage_confidence,
)
from backend.app.mode2.registry import (
    LOCAL_AUTO_EXEC_IDS,
    format_registry_index,
    load_tools_registry,
)
from backend.app.router.model_policy import DEFAULT_FALLBACK_ON, get_planner_chain
from backend.app.router.providers import (
    build_model_settings,
    create_model,
    is_provider_configured,
    validate_groq_budget,
)
from backend.app.schemas import DAGPlan, DiscoveredToolSource, ToolRegistryEntry

logger = logging.getLogger(__name__)

MIN_DAG_NODES = 2
MAX_DAG_NODES = 6

WELL_KNOWN_EXTERNAL_APPS: tuple[tuple[str, str, str, tuple[str, ...]], ...] = (
    ("google_docs", "Google Docs", "https://docs.google.com", ("google docs", "google doc")),
    (
        "google_sheets",
        "Google Sheets",
        "https://sheets.google.com",
        ("google sheets", "google sheet"),
    ),
    (
        "google_forms",
        "Google Forms",
        "https://docs.google.com/forms",
        ("google forms", "google form"),
    ),
    (
        "google_slides",
        "Google Slides",
        "https://slides.google.com",
        ("google slides", "google slide"),
    ),
    ("google_drive", "Google Drive", "https://drive.google.com", ("google drive",)),
    ("gmail", "Gmail", "https://mail.google.com", ("gmail",)),
    ("canva", "Canva", "https://www.canva.com", ("canva",)),
    ("notion", "Notion", "https://www.notion.so", ("notion",)),
    ("figma", "Figma", "https://www.figma.com", ("figma",)),
    ("github", "GitHub", "https://github.com", ("github",)),
    ("slack", "Slack", "https://slack.com", ("slack",)),
    ("linear", "Linear", "https://linear.app", ("linear",)),
    ("airtable", "Airtable", "https://airtable.com", ("airtable",)),
    ("trello", "Trello", "https://trello.com", ("trello",)),
    ("miro", "Miro", "https://miro.com", ("miro",)),
    ("dropbox", "Dropbox", "https://www.dropbox.com", ("dropbox",)),
)
_WELL_KNOWN_APP_URLS: frozenset[str] = frozenset(url for _, _, url, _ in WELL_KNOWN_EXTERNAL_APPS)
_DEV_BRIDGE_TOOL_IDS: frozenset[str] = frozenset({"api_anything", "bridge_anything"})


def _find_mentioned_well_known_app(goal: str) -> tuple[str, str, str] | None:
    goal_l = goal.lower()
    for tool_id, tool_name, official_url, aliases in WELL_KNOWN_EXTERNAL_APPS:
        for alias in aliases:
            if re.search(rf"\b{re.escape(alias)}\b", goal_l):
                return (tool_id, tool_name, official_url)
    return None


def _format_well_known_apps() -> str:
    return "\n".join(
        f"- {tool_id} | {tool_name} | guided_handoff | {url}"
        for tool_id, tool_name, url, _ in WELL_KNOWN_EXTERNAL_APPS
    )


PLANNER_SYSTEM_PROMPT = """You are the Mode 2 On-Demand DAG Planner.
Decompose the user goal into a bounded acyclic workflow of 2 to 6 nodes.

Hard rules:
1. Keep node count strictly between 2 and 6 inclusive.
2. Zero cycles: every edge and dependency must form a strict DAG.
3. For auto_exec nodes, tool_id MUST come from the 5 local tools:
   web_search, url_fetch, python_sandbox, artifact_exporter, llm_reasoning.
4. Honest execution binding:
   - execution_mode="auto_exec" is ALLOWED ONLY for those 5 local tools.
   - ALL external SaaS/open-source apps MUST bind to execution_mode="guided_handoff"
     with a crisp rationale, exact verbatim official_url from the Tool Registry,
     Well-Known External Apps list, or Verified Discovered Sources, and a copy-ready
     outbound_prompt_preview.
5. Do NOT force unrelated dev GitHub repos (like api_anything or bridge_anything)
   onto a guided_handoff node when the user asks to use a well-known external app
   (such as Google Docs, Canva, Google Forms, Notion, Figma, Google Sheets, etc.).
   Bind directly to that app's name and official URL instead.
6. For every guided_handoff node, write tool-specific, plain-English handoff guidance:
   - action_steps: 3 to 5 clear step-by-step instructions written for THIS exact tool
     and task (WHERE to click/go, WHAT to do inside that tool, WHAT exact output to
     bring back). Avoid generic "Copy / Open / Paste" boilerplate.
   - what_to_paste_back: an explicit label/placeholder for the return box (e.g.,
     "Paste your updated 3-line resume summary here").
   - copy_payload_label: an accurate label for the copy box (e.g., "Text to Edit",
     "CLI Command to Run", "Prompt to Use"), or "" if nothing needs to be copied.
7. Never invent URLs. Copy URLs verbatim from the Tool Registry, Well-Known External
   Apps list, or Verified Discovered Sources.
8. Write titles, rationales, and prompts concisely in active voice with zero filler.
"""


def validate_dag_plan(
    plan: DAGPlan,
    registry: dict[str, ToolRegistryEntry],
    *,
    allowed_discovered_urls: set[str] | None = None,
) -> list[str]:
    """Validate cardinality, edge integrity, Kahn cycle freedom, and honest tool bindings."""
    node_count = len(plan.nodes)
    if node_count < MIN_DAG_NODES or node_count > MAX_DAG_NODES:
        raise ValueError(
            f"DAG node count must be between {MIN_DAG_NODES} and {MAX_DAG_NODES}; got {node_count}."
        )

    node_ids: set[str] = set()
    for node in plan.nodes:
        if node.node_id in node_ids:
            raise ValueError(f"Duplicate node_id detected: {node.node_id}")
        node_ids.add(node.node_id)

    # Build unified adjacency list from both plan.edges and node.dependencies.
    adjacency: dict[str, set[str]] = {nid: set() for nid in node_ids}
    in_degree: dict[str, int] = {nid: 0 for nid in node_ids}

    for edge in plan.edges:
        if edge.source not in node_ids:
            raise ValueError(f"Edge references unknown source node_id: {edge.source}")
        if edge.target not in node_ids:
            raise ValueError(f"Edge references unknown target node_id: {edge.target}")
        if edge.source == edge.target:
            raise ValueError(f"DAG contains a self-loop cycle on node_id: {edge.source}")
        if edge.target not in adjacency[edge.source]:
            adjacency[edge.source].add(edge.target)
            in_degree[edge.target] += 1

    for node in plan.nodes:
        for dep_id in node.dependencies:
            if dep_id not in node_ids:
                raise ValueError(
                    f"Node '{node.node_id}' references unknown dependency: {dep_id}"
                )
            if dep_id == node.node_id:
                raise ValueError(f"DAG contains a self-loop cycle on node_id: {node.node_id}")
            if node.node_id not in adjacency[dep_id]:
                adjacency[dep_id].add(node.node_id)
                in_degree[node.node_id] += 1

    # Kahn's algorithm topological sort for cycle detection.
    queue: deque[str] = deque(sorted(nid for nid, deg in in_degree.items() if deg == 0))
    topo_order: list[str] = []
    while queue:
        current = queue.popleft()
        topo_order.append(current)
        for neighbor in sorted(adjacency[current]):
            in_degree[neighbor] -= 1
            if in_degree[neighbor] == 0:
                queue.append(neighbor)

    if len(topo_order) != node_count:
        raise ValueError(
            "DAG contains a cycle: Kahn topological sort visited "
            f"{len(topo_order)} of {node_count} nodes."
        )

    verified_urls: set[str] = {entry.url.strip() for entry in registry.values()}
    verified_urls.update(_WELL_KNOWN_APP_URLS)
    for src in plan.discovered_tools:
        if src.http_status == 200 and src.url.strip():
            verified_urls.add(src.url.strip())
    if allowed_discovered_urls:
        verified_urls.update(u.strip() for u in allowed_discovered_urls if u.strip())

    mentioned_app = _find_mentioned_well_known_app(plan.user_goal)
    goal_l = plan.user_goal.lower()
    explicitly_requests_bridge = any(
        kw in goal_l
        for kw in (
            "api_anything",
            "api anything",
            "bridge_anything",
            "bridge anything",
            "reverse-engineer",
        )
    )

    # Honest execution binding check.
    for node in plan.nodes:
        is_local = node.tool_id in LOCAL_AUTO_EXEC_IDS
        if node.execution_mode == "auto_exec" and not is_local:
            raise ValueError(
                f"Honest binding violation: node '{node.node_id}' cannot use auto_exec "
                f"for external tool '{node.tool_id}'. Bind it to guided_handoff."
            )

        if node.execution_mode == "guided_handoff":
            if (
                mentioned_app is not None
                and not explicitly_requests_bridge
                and node.tool_id in _DEV_BRIDGE_TOOL_IDS
            ):
                app_id, app_name, app_url = mentioned_app
                raise ValueError(
                    f"Mismatched tool '{node.tool_id}' on node '{node.node_id}'. "
                    f"The user asked to use {app_name}; bind directly to "
                    f"tool_id='{app_id}', tool_name='{app_name}', official_url='{app_url}'."
                )
            if not node.rationale.strip():
                raise ValueError(
                    f"guided_handoff node '{node.node_id}' requires a non-empty rationale."
                )
            if not node.official_url or not (
                node.official_url.startswith("https://")
                or node.official_url.startswith("http://")
            ):
                raise ValueError(
                    f"guided_handoff node '{node.node_id}' requires a verified HTTP/HTTPS URL."
                )
            if node.official_url.strip() not in verified_urls:
                raise ValueError(
                    f"Unverified URL on node '{node.node_id}': '{node.official_url}' "
                    "is not present verbatim in the tool registry or verified discovery sources."
                )
            if len(node.outbound_prompt_preview.strip()) < 10:
                raise ValueError(
                    f"guided_handoff node '{node.node_id}' requires a copy-ready prompt preview."
                )

    return topo_order


async def plan_dag(
    goal: str,
    *,
    registry_entries: list[ToolRegistryEntry] | None = None,
    settings: Settings | None = None,
    allow_web_discovery: bool = True,
    executor_model: str | None = None,
    model_override: Model | None = None,
) -> DAGPlan:
    cfg = settings or get_settings()
    entries = registry_entries or load_tools_registry(cfg.tools_registry_path)
    registry_map = {entry.id: entry for entry in entries}

    discovered: list[DiscoveredToolSource] = []
    if allow_web_discovery:
        coverage = estimate_local_coverage_confidence(goal, entries)
        discovered = await discover_external_tools(
            goal,
            settings=cfg,
            local_coverage_confidence=coverage,
            enrich_with_jina=True,
            extract_with_llm=bool(cfg.gemini_api_key),
        )

    allowed_discovered_urls = {src.url for src in discovered}
    registry_text = format_registry_index(entries)
    discovered_text = (
        "\n".join(
            f"- {s.name} | mode=guided_handoff | provider={s.provider} | "
            f"url={s.url} | snippet={s.snippet[:160]}"
            for s in discovered
        )
        if discovered
        else "(none — use only Tool Registry URLs)"
    )

    nim_ultra_id = "nim:nvidia/nemotron-3-ultra-550b-a55b"
    per_model_settings: dict[str, ModelSettings] = {
        nim_ultra_id: {"extra_body": {"reasoning_effort": "medium"}},
    }

    system_prompt = (
        f"{PLANNER_SYSTEM_PROMPT}\n\n"
        f"## Tool Registry\n{registry_text}\n\n"
        f"## Well-Known External Apps (bind directly when requested)\n"
        f"{_format_well_known_apps()}\n\n"
        f"## Verified Discovered Sources (HTTP 200)\n{discovered_text}\n"
    )
    user_prompt = f"User goal:\n{goal}\n\nReturn a valid 2-6 node DAGPlan."

    candidates: list[tuple[str, Model]] = []
    usable_chain: list[str] = []
    if model_override is not None:
        chosen = executor_model or get_planner_chain()[0]
        candidates.append((chosen, model_override))
        usable_chain.append(chosen)
    else:
        chain = get_planner_chain(executor_model)
        for mid in chain:
            if not is_provider_configured(mid.split(":", 1)[0], cfg):
                continue
            if mid.startswith("groq:"):
                try:
                    validate_groq_budget(mid, user_prompt + system_prompt)
                except ValueError:
                    continue
            usable_chain.append(mid)
            candidates.append(
                (mid, create_model(mid, cfg, model_settings=per_model_settings.get(mid)))
            )
        if not candidates:
            raise RuntimeError(
                "No live LLM providers configured for Mode 2 DAG planning. "
                "Configure an API key in .env or enable Replay Mode."
            )

    retryable_planner_errors = (
        *DEFAULT_FALLBACK_ON,
        UnexpectedModelBehavior,
        UsageLimitExceeded,
        FallbackExceptionGroup,
    )
    errors: list[str] = []
    result = None
    winning_model_id = candidates[0][0]

    for cand_id, cand_model in candidates:
        agent: Agent[None, DAGPlan] = Agent(
            cand_model,
            output_type=ToolOutput(DAGPlan, max_retries=2),
            system_prompt=system_prompt,
            model_settings=build_model_settings(
                cand_id,
                base_settings=dict(per_model_settings.get(cand_id) or {}),
                first_event_timeout=10.0,
                request_timeout=25.0,
            ),
        )

        @agent.output_validator
        def _check_plan(output: DAGPlan) -> DAGPlan:
            try:
                validate_dag_plan(
                    output,
                    registry_map,
                    allowed_discovered_urls=allowed_discovered_urls,
                )
            except ValueError as exc:
                raise ModelRetry(str(exc)) from exc
            return output

        try:
            result = await agent.run(
                user_prompt,
                usage_limits=UsageLimits(request_limit=4, tool_calls_limit=4),
            )
            winning_model_id = resolve_answered_model_id(
                result.response.model_name,
                usable_chain,
                cand_id,
            )
            break
        except retryable_planner_errors as exc:
            logger.warning("Mode 2 planner model '%s' failed: %s", cand_id, exc)
            errors.append(f"{cand_id}: {type(exc).__name__} ({str(exc)[:140]})")

    if result is None:
        summary = "; ".join(errors[-4:]) if errors else "no models available"
        raise RuntimeError(f"All Mode 2 planner models failed: {summary}")

    plan = result.output.model_copy(
        update={
            "plan_id": result.output.plan_id or f"plan_{uuid4().hex[:10]}",
            "user_goal": goal,
            "discovered_tools": discovered,
            "served_from_replay": False,
            "planner_model": winning_model_id,
        }
    )
    validate_dag_plan(plan, registry_map, allowed_discovered_urls=allowed_discovered_urls)
    return plan
