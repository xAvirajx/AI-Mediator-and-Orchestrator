from __future__ import annotations

from pydantic_ai.capabilities import ModelFallback
from pydantic_ai.exceptions import (
    ContentFilterError,
    ModelAPIError,
    ModelEmptyResponseError,
    ModelRequestTimeout,
    OutputTokenLimitExceeded,
)
from pydantic_ai.models import Model
from pydantic_ai.settings import ModelSettings

from backend.app.config import Settings, get_settings
from backend.app.router.providers import (
    OPENROUTER_TERMINAL_FALLBACK,
    create_model,
    infer_provider_and_family,
    is_provider_configured,
    validate_model_id,
)

DEFAULT_FALLBACK_ON: tuple[type[Exception], ...] = (
    ModelAPIError,
    ModelRequestTimeout,
    ModelEmptyResponseError,
    ContentFilterError,
    OutputTokenLimitExceeded,
)

DEFAULT_EXECUTOR_MODEL = "google:gemini-3.5-flash-lite"


def get_narrower_chain() -> list[str]:
    return [
        "google:gemini-3.5-flash-lite",
        "nim:nvidia/nemotron-3.5-lightning-30b-a3b",
        "groq:openai/gpt-oss-20b",
        "ollama:gemma4:12b",
    ]


def get_executor_chain(preferred_model: str | None = None) -> list[str]:
    primary = validate_model_id(preferred_model) if preferred_model else DEFAULT_EXECUTOR_MODEL
    fallbacks = [
        "google:gemini-3.5-flash-lite",
        "groq:openai/gpt-oss-120b",
        "nim:qwen/qwen4-35b-a3b",
        "nim:nvidia/nemotron-3.5-lightning-30b-a3b",
        "google:gemma-4-31b-it",
        "openrouter:z-ai/glm-5.3:free",
        OPENROUTER_TERMINAL_FALLBACK,
        "ollama:gemma4:12b",
    ]
    chain = [primary]
    for model_id in fallbacks:
        if model_id not in chain:
            chain.append(model_id)
    return chain


def get_verifier_chain(executor_family: str) -> list[str]:
    exec_fam = executor_family.strip().lower()
    candidates = [
        "google:gemma-4-31b-it",
        "google:gemini-3.5-flash-lite",
        "nim:qwen/qwen4-35b-a3b",
        "nim:nvidia/nemotron-3-ultra-550b-a55b",
        "groq:openai/gpt-oss-120b",
        "openrouter:z-ai/glm-5.3:free",
        OPENROUTER_TERMINAL_FALLBACK,
        "ollama:gemma4:12b",
    ]
    return [mid for mid in candidates if infer_provider_and_family(mid)[1].lower() != exec_fam]


def get_fixer_chain(preferred_model: str | None = None) -> list[str]:
    return get_executor_chain(preferred_model)


def get_planner_chain(preferred_model: str | None = None) -> list[str]:
    fallbacks = [
        "google:gemini-3.5-flash-lite",
        "groq:openai/gpt-oss-120b",
        "nim:nvidia/nemotron-3.5-lightning-30b-a3b",
        "google:gemma-4-31b-it",
        "openrouter:z-ai/glm-5.3:free",
        OPENROUTER_TERMINAL_FALLBACK,
        "ollama:gemma4:12b",
    ]
    if preferred_model:
        primary = validate_model_id(preferred_model)
        chain = [primary]
        for model_id in fallbacks:
            if model_id not in chain:
                chain.append(model_id)
        return chain
    return fallbacks


def build_fallback_capability(*fallback_models: Model | str) -> ModelFallback:
    return ModelFallback(
        *fallback_models,
        fallback_on=DEFAULT_FALLBACK_ON,
        sticky=False,
        passes=1,
        initial_delay=0.2,
        max_delay=2.0,
    )


def build_configured_chain_models(
    model_ids: list[str],
    settings: Settings | None = None,
    *,
    per_model_settings: dict[str, ModelSettings] | None = None,
) -> tuple[str, Model, list[Model]]:
    cfg = settings or get_settings()
    configured_ids = [
        mid for mid in model_ids if is_provider_configured(mid.split(":", 1)[0], cfg)
    ]
    if not configured_ids:
        raise RuntimeError(
            "No live LLM providers configured. Configure an API key in .env or enable Replay Mode."
        )
    overrides = per_model_settings or {}
    primary_id = configured_ids[0]
    primary_model = create_model(primary_id, cfg, model_settings=overrides.get(primary_id))
    fallback_models = [
        create_model(mid, cfg, model_settings=overrides.get(mid))
        for mid in configured_ids[1:]
    ]
    return primary_id, primary_model, fallback_models
