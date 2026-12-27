from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlparse

import httpx

from backend.app.config import Settings, get_settings
from backend.app.schemas import DiscoveredToolSource

SearchProvider = Literal["exa", "tavily", "ddgs"]
DDGSSearchFn = Callable[[str, int], list[dict[str, Any]]]

DEFAULT_HTTP_TIMEOUT_S = 5.0
MAX_DISCOVERY_RESULTS = 6


@dataclass(frozen=True)
class DiscoveredCandidate:
    name: str
    url: str
    snippet: str
    provider: SearchProvider


def _is_valid_http_url(url: str) -> bool:
    parsed = urlparse(url)
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


async def _check_url_http_200(
    url: str,
    http_client: httpx.AsyncClient,
    *,
    timeout_s: float = DEFAULT_HTTP_TIMEOUT_S,
) -> int | None:
    try:
        resp = await http_client.head(url, timeout=timeout_s, follow_redirects=True)
        if resp.status_code == 200:
            return 200
        if resp.status_code in {403, 405}:
            get_resp = await http_client.get(url, timeout=timeout_s, follow_redirects=True)
            return get_resp.status_code
        return resp.status_code
    except Exception:
        return None


async def verify_candidates_against_sources(
    candidates: list[DiscoveredCandidate],
    *,
    allowed_source_urls: set[str],
    http_client: httpx.AsyncClient,
    timeout_s: float = DEFAULT_HTTP_TIMEOUT_S,
) -> list[DiscoveredToolSource]:
    """Enforce verbatim source membership and HTTP 200 reachability."""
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
            )
        )

    return verified


async def fetch_jina_markdown(
    url: str,
    *,
    http_client: httpx.AsyncClient,
    timeout_s: float = DEFAULT_HTTP_TIMEOUT_S,
) -> str | None:
    if not _is_valid_http_url(url):
        return None
    try:
        resp = await http_client.get(
            f"https://r.jina.ai/{url}",
            timeout=timeout_s,
            follow_redirects=True,
        )
        if resp.status_code == 200 and resp.text.strip():
            return resp.text.strip()[:2000]
    except Exception:
        return None
    return None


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
) -> list[DiscoveredCandidate]:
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
) -> list[DiscoveredToolSource]:
    """Run fallback search chain (Exa -> Tavily -> ddgs) with strict URL + HTTP 200 gating."""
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
            for source in verified:
                if source.snippet:
                    enriched.append(source)
                    continue
                md = await fetch_jina_markdown(source.url, http_client=client)
                enriched.append(
                    source.model_copy(update={"snippet": (md or "")[:600]})
                )
            return enriched

        return verified
    finally:
        if owns_client:
            await client.aclose()
