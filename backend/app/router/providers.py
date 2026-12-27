from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, cast

import httpx
from pydantic_ai.models import Model
from pydantic_ai.models.google import GoogleModel
from pydantic_ai.models.groq import GroqModel
from pydantic_ai.models.openai import OpenAIChatModel
from pydantic_ai.providers.google import GoogleProvider
from pydantic_ai.providers.groq import GroqProvider
from pydantic_ai.providers.ollama import OllamaProvider
from pydantic_ai.providers.openai import OpenAIProvider
from pydantic_ai.providers.openrouter import OpenRouterProvider
from pydantic_ai.settings import ModelSettings

from backend.app.config import Settings, get_settings

BANNED_MODEL_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"(^|[:/])gemini-2\.0-", re.IGNORECASE),
    re.compile(r"(^|[:/])gemini-2\.5-", re.IGNORECASE),
    re.compile(r"(^|[:/])gemini-4-argon\b", re.IGNORECASE),
    re.compile(r"deepseek-v4\.1-flash", re.IGNORECASE),
    re.compile(r"(^|[:/])llama-3\.1-8b-instant\b", re.IGNORECASE),
    re.compile(r"(^|[:/])llama-3\.3-70b-versatile\b", re.IGNORECASE),
)

GROQ_MAX_PROMPT_TOKENS = 3000
OPENROUTER_TERMINAL_FALLBACK = "openrouter:openrouter/free"


@dataclass(frozen=True)
class ModelCatalogEntry:
    id: str
    provider: str
    family: str
    free_limits: str
    supports_native_json: bool = True
    is_default_executor: bool = False


STATIC_MODEL_CATALOG: tuple[ModelCatalogEntry, ...] = (
    ModelCatalogEntry(
        id="nim:qwen/qwen4-35b-a3b",
        provider="nim",
        family="qwen",
        free_limits="~40 RPM / 1M ctx",
        supports_native_json=True,
    ),
    ModelCatalogEntry(
        id="nim:nvidia/nemotron-3.5-lightning-30b-a3b",
        provider="nim",
        family="nvidia",
        free_limits="~40 RPM / 1M ctx",
        supports_native_json=True,
    ),
    ModelCatalogEntry(
        id="nim:nvidia/nemotron-3-ultra-550b-a55b",
        provider="nim",
        family="nvidia",
        free_limits="~40 RPM / 1M ctx (ToolOutput)",
        supports_native_json=False,
    ),
    ModelCatalogEntry(
        id="google:gemma-4-31b-it",
        provider="google",
        family="google",
        free_limits="30 RPM / 14,400 RPD",
        supports_native_json=True,
    ),
    ModelCatalogEntry(
        id="google:gemini-3.5-flash-lite",
        provider="google",
        family="google",
        free_limits="15 RPM / 500 RPD",
        supports_native_json=True,
        is_default_executor=True,
    ),
    ModelCatalogEntry(
        id="google:gemini-helium",
        provider="google",
        family="google",
        free_limits="Free tier / 1M ctx",
        supports_native_json=True,
    ),
    ModelCatalogEntry(
        id="google:gemini-4-hydrogen",
        provider="google",
        family="google",
        free_limits="5 RPM / 20 RPD",
        supports_native_json=True,
    ),
    ModelCatalogEntry(
        id="groq:openai/gpt-oss-120b",
        provider="groq",
        family="openai",
        free_limits="10 RPM / 100 RPD / 8K TPM",
        supports_native_json=True,
    ),
    ModelCatalogEntry(
        id="groq:openai/gpt-oss-20b",
        provider="groq",
        family="openai",
        free_limits="10 RPM / 100 RPD / 8K TPM",
        supports_native_json=True,
    ),
    ModelCatalogEntry(
        id="openrouter:z-ai/glm-5.3:free",
        provider="openrouter",
        family="zai",
        free_limits="20 RPM / 50 RPD shared :free",
        supports_native_json=True,
    ),
    ModelCatalogEntry(
        id=OPENROUTER_TERMINAL_FALLBACK,
        provider="openrouter",
        family="openrouter",
        free_limits="20 RPM / 50 RPD shared :free",
        supports_native_json=True,
    ),
    ModelCatalogEntry(
        id="ollama:gemma4:12b",
        provider="ollama",
        family="google",
        free_limits="Local / 256K ctx",
        supports_native_json=True,
    ),
)

_openrouter_cache: list[str] = []


def is_banned_model(model_id: str) -> bool:
    return any(pattern.search(model_id) for pattern in BANNED_MODEL_PATTERNS)


def validate_model_id(model_id: str) -> str:
    if is_banned_model(model_id):
        raise ValueError(f"Model ID is deprecated/banned: {model_id}")
    if ":" not in model_id:
        raise ValueError(f"Model ID must include provider prefix (e.g. 'nim:...'): {model_id}")
    return model_id


def infer_provider_and_family(model_id: str) -> tuple[str, str]:
    validate_model_id(model_id)
    provider, slug = model_id.split(":", 1)
    slug_l = slug.lower()
    if "qwen" in slug_l:
        family = "qwen"
    elif "nemotron" in slug_l:
        family = "nvidia"
    elif "gemma" in slug_l or "gemini" in slug_l:
        family = "google"
    elif "glm" in slug_l:
        family = "zai"
    elif "gpt-oss" in slug_l or "openai" in slug_l:
        family = "openai"
    else:
        family = provider.lower()
    return provider.lower(), family


def estimate_tokens(text: str) -> int:
    # Conservative heuristic (~4 chars per token) for free-tier budget guards.
    return max(1, (len(text) + 3) // 4)


def validate_groq_budget(model_id: str, prompt: str) -> None:
    if model_id.startswith("groq:") and estimate_tokens(prompt) > GROQ_MAX_PROMPT_TOKENS:
        raise ValueError(
            f"Groq route '{model_id}' rejected: estimated prompt exceeds 3,000 token budget "
            "(8,000 TPM cap)."
        )


def build_model_settings(
    model_id: str,
    *,
    base_settings: dict[str, Any] | None = None,
    first_event_timeout: float | None = None,
    request_timeout: float | None = None,
) -> ModelSettings:
    settings: dict[str, Any] = dict(base_settings or {})

    if model_id == "google:gemini-3.5-flash-lite":
        for key in ("frequency_penalty", "presence_penalty", "temperature", "top_k"):
            settings.pop(key, None)
        settings.setdefault("thinking", "minimal")
    elif model_id == "google:gemini-helium":
        for key in ("temperature", "top_p"):
            settings.pop(key, None)
    elif model_id == "groq:openai/gpt-oss-20b":
        extra_body = dict(settings.get("extra_body") or {})
        extra_body["reasoning_effort"] = "low"
        settings["extra_body"] = extra_body

    if first_event_timeout is not None:
        settings["first_event_timeout"] = first_event_timeout
    if request_timeout is not None:
        settings["request_timeout"] = request_timeout

    return cast(ModelSettings, settings)


def filter_openrouter_free_models(raw_models: list[dict[str, Any]]) -> list[str]:
    results: list[str] = []
    for item in raw_models:
        raw_id = str(item.get("id", ""))
        supported = item.get("supported_parameters") or []
        if not raw_id.endswith(":free"):
            continue
        if "tools" not in supported:
            continue
        full_id = f"openrouter:{raw_id}"
        if is_banned_model(full_id):
            continue
        if full_id != OPENROUTER_TERMINAL_FALLBACK and full_id not in results:
            results.append(full_id)
    results.append(OPENROUTER_TERMINAL_FALLBACK)
    return results


async def refresh_openrouter_models(settings: Settings | None = None) -> list[str]:
    global _openrouter_cache
    cfg = settings or get_settings()
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.get(cfg.openrouter_models_url)
            resp.raise_for_status()
            payload = resp.json()
            raw_data = payload.get("data", []) if isinstance(payload, dict) else []
            _openrouter_cache = filter_openrouter_free_models(raw_data)
    except Exception:
        if not _openrouter_cache:
            _openrouter_cache = ["openrouter:z-ai/glm-5.3:free", OPENROUTER_TERMINAL_FALLBACK]
    return list(_openrouter_cache)


def get_cached_openrouter_models() -> list[str]:
    return list(_openrouter_cache)


def is_provider_configured(provider: str, settings: Settings | None = None) -> bool:
    cfg = settings or get_settings()
    if provider == "google":
        return bool(cfg.gemini_api_key)
    if provider == "nim":
        return bool(cfg.nvidia_api_key)
    if provider == "groq":
        return bool(cfg.groq_api_key)
    if provider == "openrouter":
        return bool(cfg.openrouter_api_key)
    if provider == "ollama":
        return bool(cfg.ollama_enabled)
    return False


def create_model(
    model_id: str,
    settings: Settings | None = None,
    *,
    model_settings: ModelSettings | None = None,
) -> Model:
    validate_model_id(model_id)
    cfg = settings or get_settings()
    provider_name, model_slug = model_id.split(":", 1)

    if provider_name == "google":
        return GoogleModel(model_slug, provider=GoogleProvider(api_key=cfg.gemini_api_key))
    if provider_name == "nim":
        return OpenAIChatModel(
            model_slug,
            provider=OpenAIProvider(base_url=cfg.nim_base_url, api_key=cfg.nvidia_api_key),
            settings=model_settings,
        )
    if provider_name == "groq":
        return GroqModel(model_slug, provider=GroqProvider(api_key=cfg.groq_api_key))
    if provider_name == "openrouter":
        return OpenAIChatModel(
            model_slug,
            provider=OpenRouterProvider(api_key=cfg.openrouter_api_key),
            settings=model_settings,
        )
    if provider_name == "ollama":
        return OpenAIChatModel(
            model_slug,
            provider=OllamaProvider(base_url=cfg.ollama_base_url),
            settings=model_settings,
        )
    raise ValueError(f"Unsupported provider prefix: {provider_name}")


def list_model_catalog(settings: Settings | None = None) -> list[dict[str, Any]]:
    cfg = settings or get_settings()
    seen: set[str] = set()
    entries: list[dict[str, Any]] = []

    for item in STATIC_MODEL_CATALOG:
        seen.add(item.id)
        entries.append(
            {
                "id": item.id,
                "provider": item.provider,
                "family": item.family,
                "free_limits": item.free_limits,
                "active": is_provider_configured(item.provider, cfg),
                "supports_native_json": item.supports_native_json,
            }
        )

    for or_id in get_cached_openrouter_models():
        if or_id in seen:
            continue
        _, family = infer_provider_and_family(or_id)
        entries.append(
            {
                "id": or_id,
                "provider": "openrouter",
                "family": family,
                "free_limits": "20 RPM / 50 RPD shared :free",
                "active": is_provider_configured("openrouter", cfg),
                "supports_native_json": True,
            }
        )

    return entries
