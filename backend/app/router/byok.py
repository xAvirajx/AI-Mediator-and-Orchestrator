from __future__ import annotations

import asyncio
import ipaddress
import re
import socket
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote, urlparse

import httpx
from fastapi import HTTPException, Request
from pydantic_ai.models import Model
from pydantic_ai.models.anthropic import AnthropicModel
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.openai import OpenAIChatModel, OpenAIResponsesModel
from pydantic_ai.providers.anthropic import AnthropicProvider
from pydantic_ai.providers.google import GoogleProvider
from pydantic_ai.providers.openai import OpenAIProvider
from pydantic_ai.providers.openai_compatible import OpenAICompatibleProvider

from backend.app.mode2.discovery import (
    _BLOCKED_HOST_SUFFIXES,
    _BLOCKED_HOSTS,
    _is_unsafe_ip,
)
from backend.app.router.providers import is_banned_model

BYOK_KEY_HEADER = "X-User-API-Key"
BYOK_PROVIDER_HEADER = "X-User-Provider"
BYOK_BASE_URL_HEADER = "X-User-Base-URL"

_FORBIDDEN_QUERY_KEY_PARAMS = frozenset(
    {
        "api_key",
        "apikey",
        "x-user-api-key",
        "x_user_api_key",
        "user_api_key",
        "key",
    }
)

_BEARER_TOKEN_RE = re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE)
_SECRET_KEY_RE = re.compile(
    r"\b(?:sk-or-|sk-ant-|sk-|xai-|pplx-|gsk_|nvapi-|tvly-|ghp_|gho_|github_pat_|ntn_|xoxb-|xoxp-)"
    r"[A-Za-z0-9\-._]{6,}"
    r"|\bAIza[0-9A-Za-z\-_]{12,}"
)
_SECRET_HEADER_RE = re.compile(
    r"(?i)\b(api[_-]?key|x-api-key|x-user-api-key|x-goog-api-key|authorization)\s*[:=]\s*[^\s,;\"']+"
)


@dataclass(frozen=True)
class ByokProviderInfo:
    id: str
    display_name: str
    console_url: str
    official_base_url: str | None
    example_models: tuple[str, ...]
    requires_base_url: bool = False


# Official, legal developer API providers only.
# GitHub Models (retired July 30, 2026) and unofficial cookie/session scrapers are excluded.
BYOK_PROVIDER_CATALOG: tuple[ByokProviderInfo, ...] = (
    ByokProviderInfo(
        id="openai",
        display_name="OpenAI",
        console_url="https://platform.openai.com/api-keys",
        official_base_url=None,
        example_models=("gpt-5.4", "gpt-5.4-mini", "gpt-5"),
    ),
    ByokProviderInfo(
        id="anthropic",
        display_name="Anthropic Claude",
        console_url="https://console.anthropic.com/settings/keys",
        official_base_url=None,
        example_models=("claude-sonnet-5-5", "claude-opus-5", "claude-haiku-5-5"),
    ),
    ByokProviderInfo(
        id="google",
        display_name="Google Gemini",
        console_url="https://aistudio.google.com/apikey",
        official_base_url=None,
        example_models=("gemini-3.5-flash-lite", "gemini-helium", "gemini-4-hydrogen"),
    ),
    ByokProviderInfo(
        id="xai",
        display_name="xAI Grok",
        console_url="https://console.x.ai/",
        official_base_url="https://api.x.ai/v1",
        example_models=("grok-4", "grok-4-fast"),
    ),
    ByokProviderInfo(
        id="perplexity",
        display_name="Perplexity",
        console_url="https://www.perplexity.ai/settings/api",
        official_base_url="https://api.perplexity.ai",
        example_models=("sonar-pro", "sonar"),
    ),
    ByokProviderInfo(
        id="openrouter",
        display_name="OpenRouter",
        console_url="https://openrouter.ai/keys",
        official_base_url="https://openrouter.ai/api/v1",
        example_models=(
            "anthropic/claude-sonnet-5-5",
            "openai/gpt-5.4",
            "deepseek/deepseek-r1",
            "x-ai/grok-4",
        ),
    ),
    ByokProviderInfo(
        id="deepseek",
        display_name="DeepSeek",
        console_url="https://platform.deepseek.com/api_keys",
        official_base_url="https://api.deepseek.com",
        example_models=("deepseek-chat", "deepseek-reasoner"),
    ),
    ByokProviderInfo(
        id="mistral",
        display_name="Mistral AI",
        console_url="https://console.mistral.ai/api-keys",
        official_base_url="https://api.mistral.ai/v1",
        example_models=("mistral-large-latest", "codestral-latest"),
    ),
    ByokProviderInfo(
        id="groq",
        display_name="Groq",
        console_url="https://console.groq.com/keys",
        official_base_url="https://api.groq.com/openai/v1",
        example_models=("openai/gpt-oss-120b", "openai/gpt-oss-20b"),
    ),
    ByokProviderInfo(
        id="together",
        display_name="Together AI",
        console_url="https://api.together.ai/settings/api-keys",
        official_base_url="https://api.together.xyz/v1",
        example_models=(
            "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8",
            "Qwen/Qwen3-235B-A22B-fp8",
        ),
    ),
    ByokProviderInfo(
        id="fireworks",
        display_name="Fireworks AI",
        console_url="https://fireworks.ai/account/api-keys",
        official_base_url="https://api.fireworks.ai/inference/v1",
        example_models=(
            "accounts/fireworks/models/deepseek-r1",
            "accounts/fireworks/models/llama4-maverick-instruct-basic",
        ),
    ),
    ByokProviderInfo(
        id="nvidia",
        display_name="NVIDIA NIM",
        console_url="https://build.nvidia.com/",
        official_base_url="https://integrate.api.nvidia.com/v1",
        example_models=("qwen/qwen4-35b-a3b", "nvidia/nemotron-3.5-lightning-30b-a3b"),
    ),
    ByokProviderInfo(
        id="custom_openai_compatible",
        display_name="Custom Official HTTPS API",
        console_url="https://learn.microsoft.com/en-us/azure/ai-foundry/",
        official_base_url=None,
        example_models=("command-a",),
        requires_base_url=True,
    ),
)

BYOK_PROVIDER_MAP: dict[str, ByokProviderInfo] = {p.id: p for p in BYOK_PROVIDER_CATALOG}


@dataclass(frozen=True)
class ByokContext:
    """Request-scoped BYOK credentials. Never persisted, logged, or placed in os.environ."""

    provider: str
    api_key: str
    model_id: str = ""
    base_url: str | None = None

    def __repr__(self) -> str:
        return (
            f"ByokContext(provider={self.provider!r}, api_key='[REDACTED]', "
            f"model_id={self.model_id!r}, base_url={self.base_url!r})"
        )

    def __str__(self) -> str:
        return self.__repr__()

    @property
    def display_model_id(self) -> str:
        if self.model_id:
            return f"byok:{self.provider}:{self.model_id}"
        return f"byok:{self.provider}"

    def with_model_id(self, model_id: str) -> ByokContext:
        cleaned = strip_byok_model_prefix(model_id, self.provider)
        return ByokContext(
            provider=self.provider,
            api_key=self.api_key,
            model_id=cleaned,
            base_url=self.base_url,
        )


def sanitize_secret_text(
    exc_or_msg: BaseException | str,
    max_len: int = 300,
    extra_secrets: Iterable[str | None] | None = None,
) -> str:
    """Strip Bearer tokens, secret headers, known key prefixes, and active BYOK keys."""
    cleaned = str(exc_or_msg)
    if extra_secrets:
        for secret in extra_secrets:
            if secret and len(secret.strip()) >= 4:
                token = secret.strip()
                cleaned = cleaned.replace(token, "[REDACTED]")
                encoded = quote(token, safe="")
                if encoded != token:
                    cleaned = cleaned.replace(encoded, "[REDACTED]")
    cleaned = _BEARER_TOKEN_RE.sub("Bearer [REDACTED]", cleaned)
    cleaned = _SECRET_HEADER_RE.sub(r"\1=[REDACTED]", cleaned)
    cleaned = _SECRET_KEY_RE.sub("[REDACTED]", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) > max_len:
        return cleaned[: max_len - 3].rstrip() + "..."
    return cleaned


def strip_byok_model_prefix(raw_model_id: str | None, provider: str) -> str:
    if not raw_model_id:
        return ""
    model = raw_model_id.strip()
    prov = provider.strip().lower()
    if model.lower().startswith(f"byok:{prov}:"):
        model = model[len(f"byok:{prov}:") :]
    elif model.lower().startswith("byok:"):
        parts = model.split(":", 2)
        model = parts[2] if len(parts) == 3 else parts[-1]
    elif model.lower().startswith(f"{prov}:"):
        model = model[len(f"{prov}:") :]
    return model.strip()


def infer_byok_family(provider: str, model_id: str) -> str:
    prov = provider.strip().lower()
    slug_l = model_id.strip().lower()

    if prov in {"google", "anthropic", "openai", "xai", "perplexity", "deepseek", "mistral"}:
        return prov

    # Aggregators / OpenAI-compatible gateways: inspect vendor prefix or known family tokens.
    if slug_l.startswith("anthropic/") or "claude" in slug_l:
        return "anthropic"
    if slug_l.startswith("openai/") or slug_l.startswith("gpt-") or re.search(
        r"(^|[/:])o[134](-|$)", slug_l
    ):
        return "openai"
    if slug_l.startswith("google/") or "gemini" in slug_l or "gemma" in slug_l:
        return "google"
    if slug_l.startswith(("x-ai/", "xai/")) or "grok" in slug_l:
        return "xai"
    if slug_l.startswith("perplexity/") or "sonar" in slug_l:
        return "perplexity"
    if slug_l.startswith("deepseek/") or "deepseek" in slug_l:
        return "deepseek"
    if (
        slug_l.startswith(("mistralai/", "mistral/"))
        or "mistral" in slug_l
        or "codestral" in slug_l
        or "pixtral" in slug_l
    ):
        return "mistral"
    if slug_l.startswith("qwen/") or "qwen" in slug_l:
        return "qwen"
    if slug_l.startswith("nvidia/") or "nemotron" in slug_l:
        return "nvidia"
    if slug_l.startswith(("meta-llama/", "meta/")) or "llama" in slug_l:
        return "meta"
    if slug_l.startswith("z-ai/") or "glm" in slug_l:
        return "zai"
    if slug_l.startswith("cohere/") or "command-" in slug_l:
        return "cohere"
    return prov


async def validate_byok_base_url(url: str) -> str:
    """Strictly validate a custom OpenAI-compatible base URL against SSRF rules."""
    cleaned = url.strip()
    if not cleaned:
        raise ValueError("Custom Base URL is required for custom_openai_compatible.")

    parsed = urlparse(cleaned)
    if parsed.scheme.lower() != "https":
        raise ValueError("Custom Base URL must use https:// only.")
    if parsed.username or parsed.password:
        raise ValueError("Custom Base URL must not include embedded credentials (user:pass@host).")

    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname:
        raise ValueError("Custom Base URL must include a valid hostname.")
    if hostname in _BLOCKED_HOSTS or hostname.endswith(_BLOCKED_HOST_SUFFIXES):
        raise ValueError("Custom Base URL cannot target localhost or internal hostnames.")

    try:
        ip_literal = ipaddress.ip_address(hostname)
    except ValueError:
        ip_literal = None

    if ip_literal is not None:
        if _is_unsafe_ip(ip_literal):
            raise ValueError("Custom Base URL cannot target private, loopback, or metadata IPs.")
        return cleaned.rstrip("/")

    try:
        loop = asyncio.get_running_loop()
        infos = await loop.getaddrinfo(hostname, None)
    except socket.gaierror as exc:
        raise ValueError("Custom Base URL hostname could not be resolved.") from exc
    except Exception as exc:
        raise ValueError("Custom Base URL failed DNS validation.") from exc

    if not infos:
        raise ValueError("Custom Base URL hostname did not resolve to any address.")

    for info in infos:
        addr_str = str(info[4][0]).split("%", 1)[0]
        try:
            resolved = ipaddress.ip_address(addr_str)
        except ValueError:
            continue
        if _is_unsafe_ip(resolved):
            raise ValueError("Custom Base URL resolves to a private, loopback, or metadata IP.")

    return cleaned.rstrip("/")


async def extract_byok_context(request: Request) -> ByokContext | None:
    """FastAPI dependency extracting request-scoped BYOK headers only (never query params)."""
    for param_name in request.query_params.keys():
        if param_name.lower() in _FORBIDDEN_QUERY_KEY_PARAMS:
            raise HTTPException(
                status_code=400,
                detail="API keys are never accepted in URL query parameters. Use request headers.",
            )

    api_key = (request.headers.get(BYOK_KEY_HEADER) or "").strip()
    if not api_key:
        return None

    provider = (request.headers.get(BYOK_PROVIDER_HEADER) or "").strip().lower()
    if provider not in BYOK_PROVIDER_MAP:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported BYOK provider '{provider}'.",
        )

    validated_base_url: str | None = None
    if provider == "custom_openai_compatible":
        raw_base_url = (request.headers.get(BYOK_BASE_URL_HEADER) or "").strip()
        try:
            validated_base_url = await validate_byok_base_url(raw_base_url)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    # Built-in providers strictly ignore X-User-Base-URL.

    return ByokContext(
        provider=provider,
        api_key=api_key,
        model_id="",
        base_url=validated_base_url,
    )


def build_byok_model(byok: ByokContext) -> Model:
    """Construct a request-scoped pydantic-ai model using only official endpoints."""
    info = BYOK_PROVIDER_MAP.get(byok.provider)
    if info is None:
        raise ValueError(f"Unsupported BYOK provider: {byok.provider}")

    model_id = byok.model_id.strip()
    if not model_id:
        raise ValueError(f"Model ID is required for BYOK provider '{byok.provider}'.")
    if is_banned_model(model_id):
        raise ValueError(f"Model ID is deprecated/banned: {model_id}")

    if byok.provider == "google":
        return GoogleModel(model_id, provider=GoogleProvider(api_key=byok.api_key))
    if byok.provider == "anthropic":
        return AnthropicModel(model_id, provider=AnthropicProvider(api_key=byok.api_key))
    if byok.provider == "openai":
        return OpenAIResponsesModel(model_id, provider=OpenAIProvider(api_key=byok.api_key))

    if byok.provider == "custom_openai_compatible":
        if not byok.base_url:
            raise ValueError("Validated base_url is required for custom_openai_compatible.")
        return OpenAIChatModel(
            model_id,
            provider=OpenAICompatibleProvider(
                name="custom_openai_compatible",
                base_url=byok.base_url,
                api_key=byok.api_key,
            ),
        )

    assert info.official_base_url is not None
    return OpenAIChatModel(
        model_id,
        provider=OpenAICompatibleProvider(
            name=byok.provider,
            base_url=info.official_base_url,
            api_key=byok.api_key,
        ),
    )


def list_byok_providers() -> list[dict[str, Any]]:
    return [
        {
            "id": p.id,
            "display_name": p.display_name,
            "console_url": p.console_url,
            "example_models": list(p.example_models),
            "requires_base_url": p.requires_base_url,
        }
        for p in BYOK_PROVIDER_CATALOG
    ]


def _build_test_http_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=10.0, follow_redirects=False)


async def test_byok_connection(byok: ByokContext) -> dict[str, Any]:
    """Perform a lightweight, zero-storage official API key validity check."""
    info = BYOK_PROVIDER_MAP.get(byok.provider)
    if info is None:
        return {
            "ok": False,
            "provider": byok.provider,
            "message": f"Unsupported provider '{byok.provider}'.",
        }

    if byok.provider == "google":
        url = "https://generativelanguage.googleapis.com/v1beta/models"
        headers = {"x-goog-api-key": byok.api_key}
    elif byok.provider == "anthropic":
        url = "https://api.anthropic.com/v1/models"
        headers = {
            "x-api-key": byok.api_key,
            "anthropic-version": "2023-06-01",
        }
    elif byok.provider == "openai":
        url = "https://api.openai.com/v1/models"
        headers = {"Authorization": f"Bearer {byok.api_key}"}
    elif byok.provider == "custom_openai_compatible":
        if not byok.base_url:
            return {
                "ok": False,
                "provider": byok.provider,
                "message": "Custom Base URL is required.",
            }
        url = f"{byok.base_url.rstrip('/')}/models"
        headers = {"Authorization": f"Bearer {byok.api_key}"}
    else:
        assert info.official_base_url is not None
        url = f"{info.official_base_url.rstrip('/')}/models"
        headers = {"Authorization": f"Bearer {byok.api_key}"}

    try:
        async with _build_test_http_client() as client:
            resp = await client.get(url, headers=headers, follow_redirects=False)
        if 200 <= resp.status_code < 300:
            return {
                "ok": True,
                "provider": byok.provider,
                "message": f"{info.display_name} API key verified.",
            }
        if resp.status_code in {401, 403}:
            return {
                "ok": False,
                "provider": byok.provider,
                "message": f"Authentication rejected (HTTP {resp.status_code}). Check your key.",
            }
        if resp.status_code == 429:
            return {
                "ok": False,
                "provider": byok.provider,
                "message": "Rate limit reached (HTTP 429). Key may be valid but quota is busy.",
            }
        snippet = sanitize_secret_text(resp.text[:160], extra_secrets=[byok.api_key])
        return {
            "ok": False,
            "provider": byok.provider,
            "message": f"Provider returned HTTP {resp.status_code}: {snippet or 'request failed'}",
        }
    except Exception as exc:
        safe = sanitize_secret_text(exc, extra_secrets=[byok.api_key])
        return {
            "ok": False,
            "provider": byok.provider,
            "message": f"Connection check failed: {safe}",
        }
