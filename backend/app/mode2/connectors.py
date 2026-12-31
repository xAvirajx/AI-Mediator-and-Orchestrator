from __future__ import annotations

import asyncio
import ipaddress
import json
import logging
import re
import socket
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import quote, urlparse

import httpx
from fastapi import HTTPException, Request

from backend.app.mode2.discovery import (
    _BLOCKED_HOST_SUFFIXES,
    _BLOCKED_HOSTS,
    _is_unsafe_ip,
)
from backend.app.mode2.registry import DEFAULT_TOOLS_REGISTRY_PATH, load_mcp_servers
from backend.app.router.byok import (
    _BEARER_TOKEN_RE,
    _SECRET_HEADER_RE,
    _SECRET_KEY_RE,
)

logger = logging.getLogger(__name__)

CONNECTOR_TOKEN_HEADER = "X-Connector-Token"
CONNECTOR_URL_HEADER = "X-Connector-URL"
CONNECTOR_TYPE_HEADER = "X-Connector-Type"

CONNECTOR_TIMEOUT_S = 20.0
MAX_CONNECTOR_OUTPUT_CHARS = 24_000

MCP_PROTOCOL_LATEST = "2026-07-28"
MCP_PROTOCOL_LEGACY = "2025-11-25"

GITHUB_API_BASE = "https://api.github.com"
NOTION_API_BASE = "https://api.notion.com/v1"
GITHUB_API_VERSION = "2022-11-28"
NOTION_API_VERSION = "2022-06-28"

NO_STORE_HEADERS: dict[str, str] = {"Cache-Control": "no-store"}

ConnectorType = Literal["github_api", "notion_api", "custom_mcp"]
SUPPORTED_CONNECTOR_TYPES: frozenset[str] = frozenset({"github_api", "notion_api", "custom_mcp"})

_FORBIDDEN_QUERY_SECRET_PARAMS = frozenset(
    {
        "token",
        "connector_token",
        "x-connector-token",
        "x_connector_token",
        "access_token",
        "api_key",
        "apikey",
        "key",
    }
)
_GITHUB_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]{1,100}$")
_NOTION_ID_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
_MCP_TOOL_NAME_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,128}$")
_MAX_MCP_SCHEMA_BYTES = 8_192
_DETECTION_TIMEOUT_S = 2.5
_MCP_WELL_KNOWN_PATHS = (
    "/.well-known/mcp.json",
    "/.well-known/mcp/server-card.json",
)
_GITHUB_WEB_HOSTS = frozenset(
    {"github.com", "www.github.com", "raw.githubusercontent.com", "gist.github.com"}
)
_WWW_AUTH_RESOURCE_RE = re.compile(r'resource_metadata="([^"]+)"', re.IGNORECASE)


@dataclass(frozen=True)
class IntegrationDetectionResult:
    mcp_detected: bool
    detected_endpoint: str | None
    detection_summary: str
    connector_type: ConnectorType | None = None


@dataclass(frozen=True)
class ConnectorContext:
    """Request-scoped connector credentials. Never persisted, logged, or placed in env."""

    connector_type: ConnectorType
    token: str | None = None
    url: str | None = None

    def __repr__(self) -> str:
        tok = "'[REDACTED]'" if self.token else "None"
        return (
            f"ConnectorContext(connector_type={self.connector_type!r}, "
            f"token={tok}, url={self.url!r})"
        )

    def __str__(self) -> str:
        return self.__repr__()

    @property
    def extra_secrets(self) -> list[str]:
        return [self.token] if self.token else []


def scrub_connector_secret(
    text: str,
    *,
    token: str | None = None,
    max_len: int | None = None,
) -> str:
    """Redact tokens/secrets while preserving newlines and structured formatting."""
    cleaned = text
    if token and len(token.strip()) >= 4:
        raw = token.strip()
        cleaned = cleaned.replace(raw, "[REDACTED]")
        encoded = quote(raw, safe="")
        if encoded != raw:
            cleaned = cleaned.replace(encoded, "[REDACTED]")
    cleaned = _BEARER_TOKEN_RE.sub("Bearer [REDACTED]", cleaned)
    cleaned = _SECRET_HEADER_RE.sub(r"\1=[REDACTED]", cleaned)
    cleaned = _SECRET_KEY_RE.sub("[REDACTED]", cleaned)
    if max_len is not None and len(cleaned) > max_len:
        return cleaned[:max_len]
    return cleaned


async def validate_connector_url(url: str) -> str:
    """Enforce HTTPS-only, no embedded credentials, and SSRF IP/DNS blocking."""
    cleaned = url.strip()
    if not cleaned:
        raise ValueError("Connector URL is required.")

    parsed = urlparse(cleaned)
    if parsed.scheme.lower() != "https":
        raise ValueError("Connector URL must use https:// only.")
    if parsed.username or parsed.password:
        raise ValueError("Connector URL must not contain embedded credentials (user:pass@host).")

    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname:
        raise ValueError("Connector URL must include a valid hostname.")
    if hostname in _BLOCKED_HOSTS or hostname.endswith(_BLOCKED_HOST_SUFFIXES):
        raise ValueError("Connector URL cannot target localhost or internal hostnames.")

    try:
        ip_literal = ipaddress.ip_address(hostname)
    except ValueError:
        ip_literal = None

    if ip_literal is not None:
        if isinstance(ip_literal, ipaddress.IPv6Address) and ip_literal.ipv4_mapped:
            ip_literal = ip_literal.ipv4_mapped
        if _is_unsafe_ip(ip_literal):
            raise ValueError("Connector URL cannot target private, loopback, or metadata IPs.")
        return cleaned.rstrip("/")

    try:
        loop = asyncio.get_running_loop()
        infos = await loop.getaddrinfo(hostname, None)
    except socket.gaierror as exc:
        raise ValueError("Connector URL hostname could not be resolved.") from exc
    except Exception as exc:
        raise ValueError("Connector URL failed DNS validation.") from exc

    if not infos:
        raise ValueError("Connector URL hostname did not resolve to any address.")

    for info in infos:
        addr_str = str(info[4][0]).split("%", 1)[0]
        try:
            resolved = ipaddress.ip_address(addr_str)
        except ValueError:
            continue
        if isinstance(resolved, ipaddress.IPv6Address) and resolved.ipv4_mapped:
            resolved = resolved.ipv4_mapped
        if _is_unsafe_ip(resolved):
            raise ValueError("Connector URL resolves to a private, loopback, or metadata IP.")

    return cleaned.rstrip("/")


def _reject_forbidden_query_params(request: Request) -> None:
    for param_name in request.query_params.keys():
        if param_name.lower() in _FORBIDDEN_QUERY_SECRET_PARAMS:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Connector tokens are never accepted in URL query parameters. "
                    "Use X-Connector-Token request header."
                ),
                headers=NO_STORE_HEADERS,
            )


async def extract_connector_context(
    request: Request,
    *,
    default_type: ConnectorType | None = None,
    expected_type: ConnectorType | None = None,
) -> ConnectorContext:
    """Extract request-scoped connector credentials strictly from request headers."""
    _reject_forbidden_query_params(request)

    raw_type = (request.headers.get(CONNECTOR_TYPE_HEADER) or "").strip().lower()
    if raw_type and raw_type not in SUPPORTED_CONNECTOR_TYPES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported connector type '{raw_type}'.",
            headers=NO_STORE_HEADERS,
        )

    resolved_type: ConnectorType
    if expected_type is not None:
        if raw_type and raw_type != expected_type:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"X-Connector-Type header '{raw_type}' does not match "
                    f"body connector_type '{expected_type}'."
                ),
                headers=NO_STORE_HEADERS,
            )
        resolved_type = expected_type
    elif raw_type == "github_api":
        resolved_type = "github_api"
    elif raw_type == "notion_api":
        resolved_type = "notion_api"
    elif raw_type == "custom_mcp":
        resolved_type = "custom_mcp"
    elif default_type is not None:
        resolved_type = default_type
    else:
        raise HTTPException(
            status_code=400,
            detail="X-Connector-Type header is required.",
            headers=NO_STORE_HEADERS,
        )

    raw_token = (request.headers.get(CONNECTOR_TOKEN_HEADER) or "").strip() or None
    validated_url: str | None = None

    if resolved_type == "custom_mcp":
        raw_url = (request.headers.get(CONNECTOR_URL_HEADER) or "").strip()
        try:
            validated_url = await validate_connector_url(raw_url)
        except ValueError as exc:
            raise HTTPException(
                status_code=400,
                detail=str(exc),
                headers=NO_STORE_HEADERS,
            ) from exc
    elif resolved_type == "github_api":
        # Built-in preset strictly ignores X-Connector-URL.
        validated_url = GITHUB_API_BASE
    elif resolved_type == "notion_api":
        # Built-in preset strictly ignores X-Connector-URL.
        validated_url = NOTION_API_BASE

    return ConnectorContext(
        connector_type=resolved_type,
        token=raw_token,
        url=validated_url,
    )


def _build_connector_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=CONNECTOR_TIMEOUT_S, follow_redirects=False)


def _mcp_headers(
    *,
    protocol_version: str,
    method: str,
    token: str | None = None,
    tool_name: str | None = None,
    session_id: str | None = None,
) -> dict[str, str]:
    headers: dict[str, str] = {
        "Accept": "application/json, text/event-stream",
        "Content-Type": "application/json",
        "MCP-Protocol-Version": protocol_version,
        "Mcp-Method": method,
    }
    if tool_name and method == "tools/call":
        headers["Mcp-Name"] = tool_name
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if session_id:
        headers["Mcp-Session-Id"] = session_id
    return headers


def _parse_mcp_rpc_response(
    resp: httpx.Response,
    expected_id: int,
) -> dict[str, Any] | None:
    content_type = (resp.headers.get("content-type") or "").lower()
    raw_text = resp.text.strip()
    if not raw_text:
        return None

    if "text/event-stream" in content_type or raw_text.startswith(("event:", "data:")):
        fallback_obj: dict[str, Any] | None = None
        for block in re.split(r"\r?\n\r?\n", raw_text):
            data_lines = [
                line[5:].strip()
                for line in block.splitlines()
                if line.startswith("data:")
            ]
            if not data_lines:
                continue
            try:
                candidate = json.loads("\n".join(data_lines))
            except json.JSONDecodeError:
                continue
            if not isinstance(candidate, dict):
                continue
            if candidate.get("id") == expected_id:
                return candidate
            if "result" in candidate or "error" in candidate:
                fallback_obj = candidate
        return fallback_obj

    try:
        parsed = resp.json()
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _needs_legacy_mcp_fallback(
    resp: httpx.Response,
    parsed: dict[str, Any] | None,
) -> bool:
    if parsed and isinstance(parsed.get("error"), dict):
        msg = str(parsed["error"].get("message") or "").lower()
        return any(k in msg for k in ("session", "initialize", "protocol", "version"))
    return resp.status_code in {400, 404, 406}


async def _mcp_rpc_with_compat(
    client: httpx.AsyncClient,
    *,
    endpoint: str,
    method: str,
    params: dict[str, Any],
    token: str | None = None,
    tool_name: str | None = None,
) -> tuple[dict[str, Any], str]:
    """Call Remote MCP stateless 2026-07-28 first; fall back to legacy 2025-11-25 session."""
    async with asyncio.timeout(CONNECTOR_TIMEOUT_S):
        rpc_id = 1
        payload = {"jsonrpc": "2.0", "id": rpc_id, "method": method, "params": params}
        resp = await client.post(
            endpoint,
            headers=_mcp_headers(
                protocol_version=MCP_PROTOCOL_LATEST,
                method=method,
                token=token,
                tool_name=tool_name,
            ),
            json=payload,
            timeout=CONNECTOR_TIMEOUT_S,
            follow_redirects=False,
        )
        parsed = _parse_mcp_rpc_response(resp, rpc_id)

        if resp.status_code == 200 and parsed is not None and "result" in parsed:
            return parsed, MCP_PROTOCOL_LATEST

        if not _needs_legacy_mcp_fallback(resp, parsed):
            detail = _extract_http_or_rpc_error(resp, parsed, token=token)
            raise RuntimeError(f"Remote MCP '{method}' failed: {detail}")

        # Legacy 2025-11-25 handshake. Discard result.instructions (include_instructions=False).
        init_id = 1
        init_resp = await client.post(
            endpoint,
            headers=_mcp_headers(
                protocol_version=MCP_PROTOCOL_LEGACY,
                method="initialize",
                token=token,
            ),
            json={
                "jsonrpc": "2.0",
                "id": init_id,
                "method": "initialize",
                "params": {
                    "protocolVersion": MCP_PROTOCOL_LEGACY,
                    "capabilities": {},
                    "clientInfo": {"name": "ai-mediator-orchestrator", "version": "0.1.0"},
                },
            },
            timeout=CONNECTOR_TIMEOUT_S,
            follow_redirects=False,
        )
        init_parsed = _parse_mcp_rpc_response(init_resp, init_id)
        if init_resp.status_code != 200 or init_parsed is None or "result" not in init_parsed:
            detail = _extract_http_or_rpc_error(init_resp, init_parsed, token=token)
            raise RuntimeError(f"Remote MCP initialize handshake failed: {detail}")

        session_id = init_resp.headers.get("mcp-session-id")
        # Best-effort initialized notification; discard any response body.
        try:
            await client.post(
                endpoint,
                headers=_mcp_headers(
                    protocol_version=MCP_PROTOCOL_LEGACY,
                    method="notifications/initialized",
                    token=token,
                    session_id=session_id,
                ),
                json={"jsonrpc": "2.0", "method": "notifications/initialized"},
                timeout=CONNECTOR_TIMEOUT_S,
                follow_redirects=False,
            )
        except Exception as exc:
            logger.debug("Remote MCP notifications/initialized failed (ignored): %s", exc)

        call_id = 2
        call_resp = await client.post(
            endpoint,
            headers=_mcp_headers(
                protocol_version=MCP_PROTOCOL_LEGACY,
                method=method,
                token=token,
                tool_name=tool_name,
                session_id=session_id,
            ),
            json={"jsonrpc": "2.0", "id": call_id, "method": method, "params": params},
            timeout=CONNECTOR_TIMEOUT_S,
            follow_redirects=False,
        )
        call_parsed = _parse_mcp_rpc_response(call_resp, call_id)
        if call_resp.status_code != 200 or call_parsed is None or "result" not in call_parsed:
            detail = _extract_http_or_rpc_error(call_resp, call_parsed, token=token)
            raise RuntimeError(f"Remote MCP legacy '{method}' failed: {detail}")
        return call_parsed, MCP_PROTOCOL_LEGACY


def _extract_http_or_rpc_error(
    resp: httpx.Response,
    parsed: dict[str, Any] | None,
    *,
    token: str | None = None,
) -> str:
    if parsed and isinstance(parsed.get("error"), dict):
        msg = str(parsed["error"].get("message") or parsed["error"])
        return scrub_connector_secret(msg, token=token, max_len=240)
    snippet = resp.text[:240].strip()
    return f"HTTP {resp.status_code}" + (
        f": {scrub_connector_secret(snippet, token=token, max_len=200)}" if snippet else ""
    )


async def discover_mcp_tools(
    url: str,
    *,
    token: str | None = None,
    http_client: httpx.AsyncClient | None = None,
    prevalidated: bool = False,
) -> dict[str, Any]:
    """List available Remote MCP tools without injecting server instructions."""
    endpoint = url.strip().rstrip("/") if prevalidated else await validate_connector_url(url)
    owns_client = http_client is None
    client = http_client or _build_connector_client()
    try:
        parsed, protocol_used = await _mcp_rpc_with_compat(
            client,
            endpoint=endpoint,
            method="tools/list",
            params={},
            token=token,
        )
    finally:
        if owns_client:
            await client.aclose()

    result_obj = parsed.get("result")
    raw_tools = result_obj.get("tools", []) if isinstance(result_obj, dict) else []
    tools_out: list[dict[str, Any]] = []
    if isinstance(raw_tools, list):
        for item in raw_tools[:100]:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name") or "").strip()
            if not name or not _MCP_TOOL_NAME_RE.fullmatch(name):
                continue
            desc = str(item.get("description") or "")[:400]
            raw_schema = item.get("inputSchema") or item.get("input_schema") or {}
            safe_schema: dict[str, Any] = {}
            if isinstance(raw_schema, dict):
                encoded_schema = json.dumps(raw_schema)
                if len(encoded_schema.encode("utf-8")) <= _MAX_MCP_SCHEMA_BYTES:
                    scrubbed_schema = scrub_connector_secret(encoded_schema, token=token)
                    try:
                        parsed_schema = json.loads(scrubbed_schema)
                        if isinstance(parsed_schema, dict):
                            safe_schema = parsed_schema
                    except json.JSONDecodeError:
                        safe_schema = {}
            tools_out.append(
                {
                    "name": scrub_connector_secret(name, token=token),
                    "description": scrub_connector_secret(desc, token=token),
                    "input_schema": safe_schema,
                }
            )

    return {
        "endpoint": endpoint,
        "protocol_version": protocol_used,
        "include_instructions": False,
        "tools": tools_out,
    }


def _extract_mcp_result_text(result_obj: Any) -> str:
    if not isinstance(result_obj, dict):
        return json.dumps(result_obj, indent=2)[:MAX_CONNECTOR_OUTPUT_CHARS]

    content_blocks = result_obj.get("content")
    texts: list[str] = []
    if isinstance(content_blocks, list):
        for block in content_blocks:
            if not isinstance(block, dict):
                continue
            btype = block.get("type")
            if btype == "text" and isinstance(block.get("text"), str):
                texts.append(block["text"])
            elif btype == "resource" and isinstance(block.get("resource"), dict):
                res_text = block["resource"].get("text")
                if isinstance(res_text, str):
                    texts.append(res_text)
            else:
                texts.append(json.dumps(block))
    if texts:
        return "\n".join(texts)

    if "structuredContent" in result_obj:
        return json.dumps(result_obj["structuredContent"], indent=2)
    sanitized = {k: v for k, v in result_obj.items() if k != "instructions"}
    return json.dumps(sanitized, indent=2)


async def call_mcp_tool(
    url: str,
    *,
    tool_name: str,
    arguments: dict[str, Any] | None = None,
    token: str | None = None,
    http_client: httpx.AsyncClient | None = None,
    prevalidated: bool = False,
) -> dict[str, Any]:
    """Execute one user-approved Remote MCP tool call over Streamable HTTP."""
    endpoint = url.strip().rstrip("/") if prevalidated else await validate_connector_url(url)
    cleaned_name = tool_name.strip()
    if not _MCP_TOOL_NAME_RE.fullmatch(cleaned_name):
        raise ValueError(f"Invalid MCP tool name: '{tool_name}'.")

    owns_client = http_client is None
    client = http_client or _build_connector_client()
    try:
        parsed, protocol_used = await _mcp_rpc_with_compat(
            client,
            endpoint=endpoint,
            method="tools/call",
            params={"name": cleaned_name, "arguments": arguments or {}},
            token=token,
            tool_name=cleaned_name,
        )
    finally:
        if owns_client:
            await client.aclose()

    result_obj = parsed.get("result")
    if isinstance(result_obj, dict) and result_obj.get("isError"):
        err_text = scrub_connector_secret(
            _extract_mcp_result_text(result_obj),
            token=token,
            max_len=400,
        )
        raise RuntimeError(f"Remote MCP tool '{cleaned_name}' reported an error: {err_text}")

    output = scrub_connector_secret(
        _extract_mcp_result_text(result_obj),
        token=token,
        max_len=MAX_CONNECTOR_OUTPUT_CHARS,
    )
    return {
        "connector_type": "custom_mcp",
        "action": f"tools/call:{cleaned_name}",
        "endpoint": endpoint,
        "protocol_version": protocol_used,
        "include_instructions": False,
        "output": output,
        "byte_length": len(output.encode("utf-8")),
    }


def _validate_github_segment(value: Any, field: str) -> str:
    cleaned = str(value or "").strip()
    if (
        not cleaned
        or ".." in cleaned
        or "/" in cleaned
        or "\\" in cleaned
        or not _GITHUB_SEGMENT_RE.fullmatch(cleaned)
    ):
        raise ValueError(f"Invalid GitHub '{field}' value.")
    return cleaned


async def _execute_github_action(
    client: httpx.AsyncClient,
    *,
    action: str,
    payload: dict[str, Any],
    token: str | None,
) -> dict[str, Any]:
    headers: dict[str, str] = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
        "User-Agent": "ai-mediator-orchestrator",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"

    owner = _validate_github_segment(payload.get("owner"), "owner")
    repo = _validate_github_segment(payload.get("repo"), "repo")

    if action == "get_repo":
        endpoint = f"{GITHUB_API_BASE}/repos/{owner}/{repo}"
        resp = await client.get(
            endpoint,
            headers=headers,
            timeout=CONNECTOR_TIMEOUT_S,
            follow_redirects=False,
        )
        if resp.status_code != 200:
            raise RuntimeError(
                f"GitHub get_repo failed: {_extract_http_or_rpc_error(resp, None, token=token)}"
            )
        raw = resp.json()
        if not isinstance(raw, dict):
            raise RuntimeError("GitHub get_repo returned unexpected non-object JSON.")
        summary = {
            "name": raw.get("name"),
            "full_name": raw.get("full_name"),
            "description": raw.get("description"),
            "stargazers_count": raw.get("stargazers_count"),
            "open_issues_count": raw.get("open_issues_count"),
            "default_branch": raw.get("default_branch"),
            "license": (raw.get("license") or {}).get("spdx_id")
            if isinstance(raw.get("license"), dict)
            else None,
            "html_url": raw.get("html_url"),
        }
        output = scrub_connector_secret(
            json.dumps(summary, indent=2),
            token=token,
            max_len=MAX_CONNECTOR_OUTPUT_CHARS,
        )
    elif action == "get_readme":
        endpoint = f"{GITHUB_API_BASE}/repos/{owner}/{repo}/readme"
        readme_headers = {**headers, "Accept": "application/vnd.github.raw+json"}
        resp = await client.get(
            endpoint,
            headers=readme_headers,
            timeout=CONNECTOR_TIMEOUT_S,
            follow_redirects=False,
        )
        if resp.status_code != 200:
            raise RuntimeError(
                f"GitHub get_readme failed: {_extract_http_or_rpc_error(resp, None, token=token)}"
            )
        output = scrub_connector_secret(
            resp.text,
            token=token,
            max_len=MAX_CONNECTOR_OUTPUT_CHARS,
        )
    elif action == "create_issue":
        if not token:
            raise ValueError("GitHub token (X-Connector-Token) is required for create_issue.")
        title = str(payload.get("title") or "").strip()
        if not title:
            raise ValueError("Issue 'title' is required for create_issue.")
        issue_body: dict[str, Any] = {"title": title[:256]}
        if payload.get("body") is not None:
            issue_body["body"] = str(payload["body"])[:10_000]
        if isinstance(payload.get("labels"), list):
            issue_body["labels"] = [str(x)[:50] for x in payload["labels"][:10]]
        endpoint = f"{GITHUB_API_BASE}/repos/{owner}/{repo}/issues"
        resp = await client.post(
            endpoint,
            headers=headers,
            json=issue_body,
            timeout=CONNECTOR_TIMEOUT_S,
            follow_redirects=False,
        )
        if resp.status_code not in {200, 201}:
            raise RuntimeError(
                f"GitHub create_issue failed: {_extract_http_or_rpc_error(resp, None, token=token)}"
            )
        raw = resp.json()
        summary = {
            "number": raw.get("number"),
            "title": raw.get("title"),
            "state": raw.get("state"),
            "html_url": raw.get("html_url"),
        }
        output = scrub_connector_secret(
            json.dumps(summary, indent=2),
            token=token,
            max_len=MAX_CONNECTOR_OUTPUT_CHARS,
        )
    else:
        raise ValueError(
            f"Unsupported GitHub action '{action}'. Allowed: get_repo, get_readme, create_issue."
        )

    return {
        "connector_type": "github_api",
        "action": action,
        "endpoint": endpoint,
        "include_instructions": False,
        "output": output,
        "byte_length": len(output.encode("utf-8")),
    }


def _extract_notion_title(page: dict[str, Any]) -> str:
    props = page.get("properties")
    if isinstance(props, dict):
        for prop_val in props.values():
            if isinstance(prop_val, dict) and prop_val.get("type") == "title":
                items = prop_val.get("title")
                if isinstance(items, list):
                    title = "".join(
                        str(t.get("plain_text") or "") for t in items if isinstance(t, dict)
                    ).strip()
                    if title:
                        return title
    title_items = page.get("title")
    if isinstance(title_items, list):
        return "".join(
            str(t.get("plain_text") or "") for t in title_items if isinstance(t, dict)
        ).strip()
    return ""


async def _execute_notion_action(
    client: httpx.AsyncClient,
    *,
    action: str,
    payload: dict[str, Any],
    token: str | None,
) -> dict[str, Any]:
    if not token:
        raise ValueError("Notion integration token (X-Connector-Token) is required.")

    headers: dict[str, str] = {
        "Authorization": f"Bearer {token}",
        "Notion-Version": NOTION_API_VERSION,
        "Content-Type": "application/json",
    }

    if action == "search":
        endpoint = f"{NOTION_API_BASE}/search"
        body: dict[str, Any] = {}
        query = str(payload.get("query") or "").strip()
        if query:
            body["query"] = query[:200]
        raw_size = payload.get("page_size", 10)
        if isinstance(raw_size, int) and not isinstance(raw_size, bool):
            body["page_size"] = max(1, min(20, raw_size))
        resp = await client.post(
            endpoint,
            headers=headers,
            json=body,
            timeout=CONNECTOR_TIMEOUT_S,
            follow_redirects=False,
        )
        if resp.status_code != 200:
            raise RuntimeError(
                f"Notion search failed: {_extract_http_or_rpc_error(resp, None, token=token)}"
            )
        raw = resp.json()
        results = raw.get("results", []) if isinstance(raw, dict) else []
        compact = [
            {
                "id": item.get("id"),
                "object": item.get("object"),
                "title": _extract_notion_title(item),
                "url": item.get("url"),
                "last_edited_time": item.get("last_edited_time"),
            }
            for item in results[:20]
            if isinstance(item, dict)
        ]
        output = scrub_connector_secret(
            json.dumps({"results": compact}, indent=2),
            token=token,
            max_len=MAX_CONNECTOR_OUTPUT_CHARS,
        )
    elif action == "get_page":
        page_id = str(payload.get("page_id") or "").strip()
        if not _NOTION_ID_RE.fullmatch(page_id):
            raise ValueError("Invalid Notion 'page_id'.")
        endpoint = f"{NOTION_API_BASE}/pages/{page_id}"
        resp = await client.get(
            endpoint,
            headers=headers,
            timeout=CONNECTOR_TIMEOUT_S,
            follow_redirects=False,
        )
        if resp.status_code != 200:
            raise RuntimeError(
                f"Notion get_page failed: {_extract_http_or_rpc_error(resp, None, token=token)}"
            )
        raw = resp.json()
        if not isinstance(raw, dict):
            raise RuntimeError("Notion get_page returned unexpected non-object JSON.")
        summary = {
            "id": raw.get("id"),
            "object": raw.get("object"),
            "title": _extract_notion_title(raw),
            "url": raw.get("url"),
            "last_edited_time": raw.get("last_edited_time"),
        }
        output = scrub_connector_secret(
            json.dumps(summary, indent=2),
            token=token,
            max_len=MAX_CONNECTOR_OUTPUT_CHARS,
        )
    elif action == "get_block_children":
        block_id = str(payload.get("block_id") or "").strip()
        if not _NOTION_ID_RE.fullmatch(block_id):
            raise ValueError("Invalid Notion 'block_id'.")
        endpoint = f"{NOTION_API_BASE}/blocks/{block_id}/children"
        resp = await client.get(
            endpoint,
            headers=headers,
            timeout=CONNECTOR_TIMEOUT_S,
            follow_redirects=False,
        )
        if resp.status_code != 200:
            raise RuntimeError(
                "Notion get_block_children failed: "
                f"{_extract_http_or_rpc_error(resp, None, token=token)}"
            )
        raw = resp.json()
        if not isinstance(raw, dict):
            raise RuntimeError("Notion get_block_children returned unexpected non-object JSON.")
        lines: list[str] = []
        for blk in (raw.get("results") or [])[:50]:
            if not isinstance(blk, dict):
                continue
            btype = str(blk.get("type") or "")
            inner = blk.get(btype)
            if isinstance(inner, dict) and isinstance(inner.get("rich_text"), list):
                txt = "".join(
                    str(rt.get("plain_text") or "")
                    for rt in inner["rich_text"]
                    if isinstance(rt, dict)
                ).strip()
                if txt:
                    lines.append(txt)
        output = scrub_connector_secret(
            "\n".join(lines) if lines else json.dumps(raw, indent=2),
            token=token,
            max_len=MAX_CONNECTOR_OUTPUT_CHARS,
        )
    else:
        raise ValueError(
            f"Unsupported Notion action '{action}'. "
            "Allowed: search, get_page, get_block_children."
        )

    return {
        "connector_type": "notion_api",
        "action": action,
        "endpoint": endpoint,
        "include_instructions": False,
        "output": output,
        "byte_length": len(output.encode("utf-8")),
    }


async def execute_approved_connector(
    ctx: ConnectorContext,
    *,
    action: str,
    payload: dict[str, Any],
    http_client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """Execute exactly one user-approved official REST API or Remote MCP call."""
    cleaned_action = action.strip()
    owns_client = http_client is None
    client = http_client or _build_connector_client()
    try:
        if ctx.connector_type == "github_api":
            return await _execute_github_action(
                client, action=cleaned_action, payload=payload, token=ctx.token
            )
        if ctx.connector_type == "notion_api":
            return await _execute_notion_action(
                client, action=cleaned_action, payload=payload, token=ctx.token
            )
        if ctx.connector_type == "custom_mcp":
            if not ctx.url:
                raise ValueError("X-Connector-URL header is required for custom_mcp.")
            if cleaned_action not in {"tools/call", "call_tool"}:
                raise ValueError(
                    f"Unsupported custom_mcp action '{cleaned_action}'. Allowed: tools/call."
                )
            tool_name = str(payload.get("tool_name") or payload.get("name") or "").strip()
            raw_args = payload.get("arguments")
            if raw_args is None:
                raw_args = {}
            if not isinstance(raw_args, dict):
                raise ValueError("MCP tool 'arguments' must be a JSON object.")
            return await call_mcp_tool(
                ctx.url,
                tool_name=tool_name,
                arguments=raw_args,
                token=ctx.token,
                http_client=client,
                prevalidated=True,
            )
        raise ValueError(f"Unsupported connector type '{ctx.connector_type}'.")
    finally:
        if owns_client:
            await client.aclose()


def _extract_mcp_endpoint_from_metadata(doc: Any) -> str | None:
    if not isinstance(doc, dict):
        return None
    for key in ("mcp_endpoint", "endpoint", "serverUrl", "server_url", "url", "resource"):
        val = doc.get(key)
        if isinstance(val, str) and val.strip().lower().startswith("https://"):
            return val.strip().rstrip("/")
    servers = doc.get("servers")
    if isinstance(servers, dict):
        for entry in servers.values():
            nested = _extract_mcp_endpoint_from_metadata(entry)
            if nested:
                return nested
    elif isinstance(servers, list):
        for entry in servers:
            nested = _extract_mcp_endpoint_from_metadata(entry)
            if nested:
                return nested
    return None


def _is_github_repo_or_raw_url(target_url: str) -> bool:
    parsed = urlparse(target_url)
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if host in {"raw.githubusercontent.com", "gist.github.com"}:
        return True
    if host in {"github.com", "www.github.com"}:
        path = (parsed.path or "").strip("/")
        return bool(path)
    return False


async def detect_external_integration(
    tool_name: str,
    target_url: str | None,
    *,
    registry_path: str = DEFAULT_TOOLS_REGISTRY_PATH,
    http_client: httpx.AsyncClient | None = None,
    offline_mode: bool = False,
    timeout_s: float = _DETECTION_TIMEOUT_S,
) -> IntegrationDetectionResult:
    """Detect official MCP or built-in REST API integration using SSRF-safe checks."""
    tool_norm = re.sub(r"[^a-z0-9]+", " ", (tool_name or "").lower()).strip()
    tool_slug = tool_norm.replace(" ", "_")
    target_clean = (target_url or "").strip()
    parsed_target = urlparse(target_clean) if target_clean else None
    target_host = (
        (parsed_target.hostname or "").strip().lower().rstrip(".")
        if parsed_target is not None
        else ""
    )
    target_path = (parsed_target.path or "").strip("/") if parsed_target is not None else ""

    # Step (a): Check configured enabled MCP servers in tools_registry.json.
    try:
        mcp_servers = load_mcp_servers(registry_path)
    except Exception:
        mcp_servers = []

    for srv in mcp_servers:
        if not srv.enabled:
            continue
        srv_host = (urlparse(srv.url).hostname or "").strip().lower().rstrip(".")
        id_match = bool(tool_slug and (srv.server_id == tool_slug or tool_slug in srv.server_id))
        host_match = bool(target_host and srv_host and target_host == srv_host)
        if id_match or host_match:
            return IntegrationDetectionResult(
                mcp_detected=True,
                detected_endpoint=srv.url.rstrip("/"),
                detection_summary=(
                    f"Configured MCP server '{srv.server_id}' matched in tools_registry.json."
                ),
                connector_type="custom_mcp",
            )

    # Built-in official API connectors (works cleanly offline/replay without network calls).
    if (
        tool_norm in {"notion", "notion api"}
        or target_host in {"api.notion.com", "notion.so", "www.notion.so"}
        or target_host.endswith(".notion.site")
    ):
        return IntegrationDetectionResult(
            mcp_detected=True,
            detected_endpoint=NOTION_API_BASE,
            detection_summary="Official Notion API connector detected (ready in Option A).",
            connector_type="notion_api",
        )

    is_github_root = target_host in {"github.com", "www.github.com"} and not target_path
    if tool_norm in {"github", "github api"} or target_host == "api.github.com" or is_github_root:
        return IntegrationDetectionResult(
            mcp_detected=True,
            detected_endpoint=GITHUB_API_BASE,
            detection_summary="Official GitHub API connector detected (ready in Option A).",
            connector_type="github_api",
        )

    if offline_mode:
        return IntegrationDetectionResult(
            mcp_detected=False,
            detected_endpoint=None,
            detection_summary=(
                "Offline Demo mode — skipped live endpoint check; guided manual steps selected."
            ),
        )

    if not target_clean or parsed_target is None:
        return IntegrationDetectionResult(
            mcp_detected=False,
            detected_endpoint=None,
            detection_summary=(
                "Checked automatically — no official Remote MCP or API endpoint detected "
                "for this tool."
            ),
        )

    if _is_github_repo_or_raw_url(target_clean):
        return IntegrationDetectionResult(
            mcp_detected=False,
            detected_endpoint=None,
            detection_summary=(
                "Checked automatically — GitHub repository/raw pages do not advertise "
                "a Remote MCP endpoint."
            ),
        )

    if parsed_target.scheme.lower() != "https" or not parsed_target.netloc:
        return IntegrationDetectionResult(
            mcp_detected=False,
            detected_endpoint=None,
            detection_summary=(
                "Automatic check skipped for safety (HTTPS public origin required)."
            ),
        )

    origin = f"https://{parsed_target.netloc}"
    try:
        safe_origin = await validate_connector_url(origin)
    except ValueError:
        return IntegrationDetectionResult(
            mcp_detected=False,
            detected_endpoint=None,
            detection_summary=(
                "Automatic check skipped for safety (private, loopback, or restricted host)."
            ),
        )

    # Step (b): Probe well-known MCP discovery endpoints with short timeout and no redirects.
    owns_client = http_client is None
    client = http_client or httpx.AsyncClient(timeout=timeout_s, follow_redirects=False)
    try:
        async with asyncio.timeout(timeout_s):
            for probe_path in _MCP_WELL_KNOWN_PATHS:
                probe_url = f"{safe_origin}{probe_path}"
                try:
                    resp = await client.get(
                        probe_url,
                        timeout=timeout_s,
                        follow_redirects=False,
                        headers={"Accept": "application/json"},
                    )
                except Exception:
                    continue

                if resp.status_code == 200:
                    try:
                        doc = resp.json()
                    except json.JSONDecodeError:
                        continue
                    candidate = _extract_mcp_endpoint_from_metadata(doc)
                    if candidate:
                        try:
                            validated_ep = await validate_connector_url(candidate)
                        except ValueError:
                            continue
                        return IntegrationDetectionResult(
                            mcp_detected=True,
                            detected_endpoint=validated_ep,
                            detection_summary=(
                                f"Official Remote MCP endpoint detected via {probe_path}."
                            ),
                            connector_type="custom_mcp",
                        )

                if resp.status_code == 401:
                    www_auth = resp.headers.get("www-authenticate") or ""
                    match = _WWW_AUTH_RESOURCE_RE.search(www_auth)
                    if match:
                        meta_url = match.group(1).strip()
                        try:
                            safe_meta_url = await validate_connector_url(meta_url)
                            meta_resp = await client.get(
                                safe_meta_url,
                                timeout=timeout_s,
                                follow_redirects=False,
                                headers={"Accept": "application/json"},
                            )
                            if meta_resp.status_code == 200:
                                candidate = _extract_mcp_endpoint_from_metadata(meta_resp.json())
                                if candidate:
                                    validated_ep = await validate_connector_url(candidate)
                                    return IntegrationDetectionResult(
                                        mcp_detected=True,
                                        detected_endpoint=validated_ep,
                                        detection_summary=(
                                            "Official Remote MCP endpoint detected via "
                                            "WWW-Authenticate resource metadata."
                                        ),
                                        connector_type="custom_mcp",
                                    )
                        except Exception:
                            continue
    except Exception:
        pass
    finally:
        if owns_client:
            await client.aclose()

    return IntegrationDetectionResult(
        mcp_detected=False,
        detected_endpoint=None,
        detection_summary=(
            "Checked automatically — no official Remote MCP or API endpoint detected "
            "for this site."
        ),
    )
