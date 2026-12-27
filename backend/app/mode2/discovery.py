from __future__ import annotations

import asyncio
import html
import ipaddress
import logging
import random
import re
import socket
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urljoin, urlparse

import httpx
from pydantic import BaseModel, ConfigDict, Field
from pydantic_ai import Agent, ToolOutput, UsageLimits
from pydantic_ai.models import Model

from backend.app.config import Settings, get_settings
from backend.app.router.model_policy import (
    build_configured_chain_models,
    build_fallback_capability,
    get_narrower_chain,
)
from backend.app.router.providers import build_model_settings, validate_groq_budget
from backend.app.schemas import DiscoveredToolSource, ToolRegistryEntry

SearchProvider = Literal["exa", "tavily", "ddgs"]
DDGSSearchFn = Callable[[str, int], list[dict[str, Any]]]

DEFAULT_HTTP_TIMEOUT_S = 5.0
JINA_TIMEOUT_S = 4.0
JINA_CACHE_TTL_S = 300.0
DDGS_JITTER_SECS = 1.5
LOCAL_COVERAGE_SKIP_THRESHOLD = 0.75
MIN_DISCOVERY_CONFIDENCE = 0.70
MAX_DISCOVERY_RESULTS = 6
MAX_JINA_PAGES = 2

_HTML_SCRIPT_STYLE_RE = re.compile(r"<(script|style)[^>]*>.*?</\1>", re.DOTALL | re.IGNORECASE)
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_WORD_RE = re.compile(r"[a-z0-9]{3,}")
_STOPWORDS = frozenset(
    {
        "the",
        "and",
        "for",
        "with",
        "that",
        "this",
        "from",
        "into",
        "plan",
        "build",
        "compare",
        "using",
        "need",
        "want",
        "app",
        "free",
        "tier",
        "cost",
        "cap",
        "caps",
        "mvp",
        "stack",
        "hard",
        "basic",
        "monthly",
    }
)

_jina_cache: dict[str, tuple[float, str]] = {}
_JINA_CACHE_MAX_CHARS = 12_000
_JINA_CACHE_MAX_ENTRIES = 128
_MAX_REDIRECT_HOPS = 3
_BLOCKED_HOST_SUFFIXES = (".localhost", ".local", ".internal")
_BLOCKED_HOSTS = frozenset({"localhost", "metadata.google.internal"})
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class DiscoveredCandidate:
    name: str
    url: str
    snippet: str
    provider: SearchProvider
    discovery_confidence: float = 1.0


class ExtractedToolCapability(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(..., min_length=1, max_length=120)
    url: str = Field(..., min_length=8, max_length=500)
    snippet: str = Field(default="", max_length=600)
    provider: SearchProvider = "ddgs"
    discovery_confidence: float = Field(..., ge=0.0, le=1.0)
    execution_mode: Literal["auto_exec", "guided_handoff"] = "guided_handoff"


class ExtractionBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tools: list[ExtractedToolCapability] = Field(default_factory=list, max_length=6)


def clear_jina_cache() -> None:
    _jina_cache.clear()


def _is_valid_http_url(url: str) -> bool:
    parsed = urlparse(url)
    return parsed.scheme in {"http", "https"} and bool(parsed.hostname)


def _is_unsafe_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


async def is_safe_public_url(url: str) -> bool:
    """Block non-HTTP schemes, localhost, internal hosts, and private/metadata IPs."""
    if not _is_valid_http_url(url):
        return False
    hostname = (urlparse(url).hostname or "").strip().lower().rstrip(".")
    if not hostname or hostname in _BLOCKED_HOSTS or hostname.endswith(_BLOCKED_HOST_SUFFIXES):
        return False

    try:
        ip_literal = ipaddress.ip_address(hostname)
    except ValueError:
        ip_literal = None

    if ip_literal is not None:
        return not _is_unsafe_ip(ip_literal)

    try:
        loop = asyncio.get_running_loop()
        infos = await loop.getaddrinfo(hostname, None)
    except socket.gaierror:
        # Unresolvable names cannot target internal IPs unless DNS changes later;
        # real network calls will fail cleanly while offline MockTransport tests work.
        return True
    except Exception:
        return False

    for info in infos:
        addr_str = str(info[4][0]).split("%", 1)[0]
        try:
            resolved = ipaddress.ip_address(addr_str)
        except ValueError:
            continue
        if _is_unsafe_ip(resolved):
            return False
    return True


async def _safe_request(
    http_client: httpx.AsyncClient,
    method: str,
    url: str,
    *,
    timeout_s: float,
    validate_target_url: bool = True,
) -> httpx.Response | None:
    """Issue HEAD/GET validating each redirect hop against SSRF rules."""
    current_url = url
    for _ in range(_MAX_REDIRECT_HOPS + 1):
        if validate_target_url and not await is_safe_public_url(current_url):
            return None
        resp = await http_client.request(
            method,
            current_url,
            timeout=timeout_s,
            follow_redirects=False,
        )
        if resp.status_code in {301, 302, 303, 307, 308}:
            location = resp.headers.get("location")
            if not location:
                return resp
            current_url = urljoin(current_url, location)
            validate_target_url = True
            continue
        return resp
    return None


def _prune_jina_cache(now: float) -> None:
    expired = [k for k, (ts, _) in _jina_cache.items() if (now - ts) >= JINA_CACHE_TTL_S]
    for key in expired:
        _jina_cache.pop(key, None)
    while len(_jina_cache) >= _JINA_CACHE_MAX_ENTRIES:
        oldest_key = min(_jina_cache.items(), key=lambda kv: kv[1][0])[0]
        _jina_cache.pop(oldest_key, None)


def _strip_html_to_text(raw_html: str, limit: int = 2000) -> str:
    without_scripts = _HTML_SCRIPT_STYLE_RE.sub(" ", raw_html)
    without_tags = _HTML_TAG_RE.sub(" ", without_scripts)
    unescaped = html.unescape(without_tags)
    compact = re.sub(r"\s+", " ", unescaped).strip()
    return compact[:limit]


def estimate_local_coverage_confidence(
    query: str,
    registry_entries: list[ToolRegistryEntry],
) -> float:
    """Estimate whether the local tool registry already covers the requested goal."""
    query_l = query.lower()
    matched_tools = 0
    for entry in registry_entries:
        tokens = [
            entry.id.replace("_", " ").lower(),
            entry.name.lower(),
        ]
        if any(tok in query_l for tok in tokens):
            matched_tools += 1

    if matched_tools >= 2:
        return 0.90
    if matched_tools == 1:
        # Check if query asks to discover/find unfamiliar external tools.
        discovery_verbs = ("discover", "alternative", "niche", "new tool", "find tool")
        if any(verb in query_l for verb in discovery_verbs):
            return 0.45
        return 0.78

    query_terms = {t for t in _WORD_RE.findall(query_l) if t not in _STOPWORDS}
    if not query_terms:
        return 0.50
    registry_terms = {
        t
        for entry in registry_entries
        for t in _WORD_RE.findall(
            f"{entry.id} {entry.name} {entry.category} {entry.free_tier_summary}".lower()
        )
        if t not in _STOPWORDS
    }
    overlap = len(query_terms & registry_terms) / len(query_terms)
    return round(min(0.74, overlap * 0.9), 2)


async def _check_url_http_200(
    url: str,
    http_client: httpx.AsyncClient,
    *,
    timeout_s: float = DEFAULT_HTTP_TIMEOUT_S,
) -> int | None:
    try:
        resp = await _safe_request(http_client, "HEAD", url, timeout_s=timeout_s)
        if resp is None:
            return None
        if resp.status_code == 200:
            return 200
        if resp.status_code in {403, 405}:
            get_resp = await _safe_request(http_client, "GET", url, timeout_s=timeout_s)
            return get_resp.status_code if get_resp is not None else None
        return resp.status_code
    except Exception:
        return None


async def verify_candidates_against_sources(
    candidates: list[DiscoveredCandidate],
    *,
    allowed_source_urls: set[str],
    http_client: httpx.AsyncClient,
    timeout_s: float = DEFAULT_HTTP_TIMEOUT_S,
    min_confidence: float = MIN_DISCOVERY_CONFIDENCE,
) -> list[DiscoveredToolSource]:
    """Enforce verbatim URL membership, HTTP 200 reachability, confidence >= 0.70,
    and forced guided_handoff coercion.
    """
    verified: list[DiscoveredToolSource] = []
    seen_urls: set[str] = set()

    for candidate in candidates:
        raw_url = candidate.url.strip()
        if not raw_url or raw_url in seen_urls:
            continue
        if not _is_valid_http_url(raw_url):
            continue
        if raw_url not in allowed_source_urls:
            continue
        if candidate.discovery_confidence < min_confidence:
            continue

        status_code = await _check_url_http_200(raw_url, http_client, timeout_s=timeout_s)
        if status_code != 200:
            continue

        seen_urls.add(raw_url)
        verified.append(
            DiscoveredToolSource(
                name=candidate.name.strip()[:120] or raw_url,
                url=raw_url,
                snippet=candidate.snippet.strip()[:600],
                provider=candidate.provider,
                http_status=200,
                execution_mode="guided_handoff",
                discovery_confidence=round(min(1.0, max(0.0, candidate.discovery_confidence)), 3),
            )
        )

    return verified


async def fetch_jina_markdown(
    url: str,
    *,
    http_client: httpx.AsyncClient,
    timeout_s: float = JINA_TIMEOUT_S,
    use_cache: bool = True,
    limit: int = 2000,
) -> str | None:
    if not await is_safe_public_url(url):
        return None

    now = time.monotonic()
    _prune_jina_cache(now)
    if use_cache:
        cached = _jina_cache.get(url)
        if cached is not None and (now - cached[0]) < JINA_CACHE_TTL_S:
            return cached[1][:limit]

    text: str | None = None
    try:
        resp = await _safe_request(
            http_client,
            "GET",
            f"https://r.jina.ai/{url}",
            timeout_s=timeout_s,
            validate_target_url=True,
        )
        if resp is not None and resp.status_code == 200 and resp.text.strip():
            text = resp.text.strip()
    except Exception:
        text = None

    # Direct httpx fallback when Jina Reader times out or returns non-200.
    if text is None:
        try:
            fallback_resp = await _safe_request(
                http_client,
                "GET",
                url,
                timeout_s=timeout_s,
                validate_target_url=True,
            )
            if (
                fallback_resp is not None
                and fallback_resp.status_code == 200
                and fallback_resp.text.strip()
            ):
                content_type = fallback_resp.headers.get("content-type", "").lower()
                if "html" in content_type or "<html" in fallback_resp.text[:200].lower():
                    text = _strip_html_to_text(
                        fallback_resp.text,
                        limit=max(limit, _JINA_CACHE_MAX_CHARS),
                    )
                else:
                    text = fallback_resp.text.strip()
        except Exception:
            text = None

    if text:
        capped = text[:max(limit, _JINA_CACHE_MAX_CHARS)]
        if use_cache:
            _prune_jina_cache(now)
            _jina_cache[url] = (now, capped)
        return capped[:limit]
    return None


async def extract_discovered_capabilities(
    sources: list[DiscoveredToolSource],
    query: str,
    *,
    settings: Settings | None = None,
    model_override: Model | None = None,
) -> list[DiscoveredCandidate]:
    """Extract structured tool candidates using gemini-3.5-flash-lite with ToolOutput."""
    if not sources:
        return []

    cfg = settings or get_settings()
    source_block = "\n".join(
        f"- name={s.name} | provider={s.provider} | url={s.url} | snippet={s.snippet[:400]}"
        for s in sources
    )
    prompt = (
        f"User Goal: {query}\n\n"
        f"Live Search Sources:\n{source_block}\n\n"
        "Extract real tools strictly copying each URL verbatim from Live Search Sources. "
        "Assign discovery_confidence in [0.0, 1.0]. Never invent URLs."
    )

    if model_override is not None:
        primary_id = "google:gemini-3.5-flash-lite"
        primary_model: Model = model_override
        fallback_models: list[Model] = []
    else:
        chain = get_narrower_chain()
        usable_chain: list[str] = []
        for mid in chain:
            if mid.startswith("groq:"):
                try:
                    validate_groq_budget(mid, prompt)
                except ValueError:
                    continue
            usable_chain.append(mid)
        primary_id, primary_model, fallback_models = build_configured_chain_models(
            usable_chain, cfg
        )

    capabilities = [build_fallback_capability(*fallback_models)] if fallback_models else []
    agent: Agent[None, ExtractionBatch] = Agent(
        primary_model,
        output_type=ToolOutput(ExtractionBatch, max_retries=2),
        system_prompt=(
            "Extract tool capabilities from live search results. "
            "Preserve URLs verbatim. Set execution_mode='guided_handoff' for all external tools."
        ),
        model_settings=build_model_settings(
            primary_id,
            first_event_timeout=8.0,
            request_timeout=20.0,
        ),
        capabilities=capabilities,
    )
    result = await agent.run(
        prompt,
        usage_limits=UsageLimits(request_limit=3, tool_calls_limit=2),
    )
    return [
        DiscoveredCandidate(
            name=item.name,
            url=item.url,
            snippet=item.snippet,
            provider=item.provider,
            discovery_confidence=item.discovery_confidence,
        )
        for item in result.output.tools
    ]


async def _search_exa(
    query: str,
    *,
    api_key: str,
    http_client: httpx.AsyncClient,
    max_results: int,
) -> list[DiscoveredCandidate]:
    resp = await http_client.post(
        "https://api.exa.ai/search",
        headers={"x-api-key": api_key, "Content-Type": "application/json"},
        json={"query": query, "numResults": max_results, "type": "auto"},
        timeout=DEFAULT_HTTP_TIMEOUT_S,
    )
    resp.raise_for_status()
    data = resp.json()
    results = data.get("results", []) if isinstance(data, dict) else []
    candidates: list[DiscoveredCandidate] = []
    for item in results:
        url = str(item.get("url") or "").strip()
        if not url:
            continue
        candidates.append(
            DiscoveredCandidate(
                name=str(item.get("title") or url).strip(),
                url=url,
                snippet=str(item.get("text") or item.get("summary") or "").strip()[:600],
                provider="exa",
                discovery_confidence=1.0,
            )
        )
    return candidates


async def _search_tavily(
    query: str,
    *,
    api_key: str,
    http_client: httpx.AsyncClient,
    max_results: int,
) -> list[DiscoveredCandidate]:
    resp = await http_client.post(
        "https://api.tavily.com/search",
        headers={"Content-Type": "application/json"},
        json={"api_key": api_key, "query": query, "max_results": max_results},
        timeout=DEFAULT_HTTP_TIMEOUT_S,
    )
    resp.raise_for_status()
    data = resp.json()
    results = data.get("results", []) if isinstance(data, dict) else []
    candidates: list[DiscoveredCandidate] = []
    for item in results:
        url = str(item.get("url") or "").strip()
        if not url:
            continue
        candidates.append(
            DiscoveredCandidate(
                name=str(item.get("title") or url).strip(),
                url=url,
                snippet=str(item.get("content") or "").strip()[:600],
                provider="tavily",
                discovery_confidence=1.0,
            )
        )
    return candidates


def _default_ddgs_search(
    query: str, max_results: int = MAX_DISCOVERY_RESULTS
) -> list[dict[str, Any]]:
    from ddgs import DDGS

    with DDGS() as ddgs_client:
        return list(ddgs_client.text(query, max_results=max_results))


async def _search_ddgs(
    query: str,
    *,
    max_results: int,
    ddgs_search_fn: DDGSSearchFn | None = None,
    jitter_s: float = DDGS_JITTER_SECS,
) -> list[DiscoveredCandidate]:
    if ddgs_search_fn is None and jitter_s > 0:
        await asyncio.sleep(random.uniform(jitter_s * 0.6, jitter_s))
    search_fn = ddgs_search_fn or _default_ddgs_search
    raw_results = await asyncio.to_thread(search_fn, query, max_results)
    candidates: list[DiscoveredCandidate] = []
    for item in raw_results:
        url = str(item.get("href") or item.get("url") or "").strip()
        if not url:
            continue
        candidates.append(
            DiscoveredCandidate(
                name=str(item.get("title") or url).strip(),
                url=url,
                snippet=str(item.get("body") or item.get("snippet") or "").strip()[:600],
                provider="ddgs",
                discovery_confidence=1.0,
            )
        )
    return candidates


async def discover_external_tools(
    query: str,
    *,
    settings: Settings | None = None,
    http_client: httpx.AsyncClient | None = None,
    ddgs_search_fn: DDGSSearchFn | None = None,
    max_results: int = MAX_DISCOVERY_RESULTS,
    enrich_with_jina: bool = False,
    local_coverage_confidence: float | None = None,
    extract_with_llm: bool = False,
    extraction_model_override: Model | None = None,
) -> list[DiscoveredToolSource]:
    """Run fallback search chain (Exa -> Tavily -> ddgs) with skip, Jina, and URL gates."""
    if (
        local_coverage_confidence is not None
        and local_coverage_confidence >= LOCAL_COVERAGE_SKIP_THRESHOLD
    ):
        return []

    cfg = settings or get_settings()
    owns_client = http_client is None
    client = http_client or httpx.AsyncClient(timeout=DEFAULT_HTTP_TIMEOUT_S)

    try:
        candidates: list[DiscoveredCandidate] = []

        if cfg.exa_api_key:
            try:
                candidates = await _search_exa(
                    query,
                    api_key=cfg.exa_api_key,
                    http_client=client,
                    max_results=max_results,
                )
            except Exception:
                candidates = []

        if not candidates and cfg.tavily_api_key:
            try:
                candidates = await _search_tavily(
                    query,
                    api_key=cfg.tavily_api_key,
                    http_client=client,
                    max_results=max_results,
                )
            except Exception:
                candidates = []

        if not candidates:
            try:
                candidates = await _search_ddgs(
                    query,
                    max_results=max_results,
                    ddgs_search_fn=ddgs_search_fn,
                )
            except Exception:
                candidates = []

        if not candidates:
            return []

        allowed_source_urls = {c.url.strip() for c in candidates if c.url.strip()}
        verified = await verify_candidates_against_sources(
            candidates,
            allowed_source_urls=allowed_source_urls,
            http_client=client,
        )

        if enrich_with_jina and verified:
            enriched: list[DiscoveredToolSource] = []
            for idx, source in enumerate(verified):
                if source.snippet or idx >= MAX_JINA_PAGES:
                    enriched.append(source)
                    continue
                md = await fetch_jina_markdown(source.url, http_client=client)
                enriched.append(
                    source.model_copy(
                        update={"snippet": (md or "")[:600], "execution_mode": "guided_handoff"}
                    )
                )
            verified = enriched

        if extract_with_llm and verified:
            try:
                extracted = await extract_discovered_capabilities(
                    verified,
                    query,
                    settings=cfg,
                    model_override=extraction_model_override,
                )
                if extracted:
                    verified = await verify_candidates_against_sources(
                        extracted,
                        allowed_source_urls=allowed_source_urls,
                        http_client=client,
                        min_confidence=MIN_DISCOVERY_CONFIDENCE,
                    )
            except Exception as exc:
                logger.warning(
                    "LLM discovery extraction failed; keeping raw HTTP-200 sources: %s",
                    exc,
                )

        return verified
    finally:
        if owns_client:
            await client.aclose()
