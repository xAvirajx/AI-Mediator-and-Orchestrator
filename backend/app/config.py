from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    gemini_api_key: str = ""
    nvidia_api_key: str = ""
    groq_api_key: str = ""
    openrouter_api_key: str = ""
    exa_api_key: str = ""
    tavily_api_key: str = ""
    ollama_base_url: str = "http://127.0.0.1:11434/v1"
    ollama_enabled: bool = False

    sqlite_db_path: str = "backend/data/mediator.db"
    replay_fixtures_dir: str = "backend/data/replay_fixtures"
    tools_registry_path: str = "backend/data/tools_registry.json"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    nim_base_url: str = "https://integrate.api.nvidia.com/v1"
    openrouter_models_url: str = "https://openrouter.ai/api/v1/models"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def configured_providers(self) -> list[str]:
        providers: list[str] = []
        if self.gemini_api_key:
            providers.append("google")
        if self.nvidia_api_key:
            providers.append("nim")
        if self.groq_api_key:
            providers.append("groq")
        if self.openrouter_api_key:
            providers.append("openrouter")
        if self.ollama_enabled:
            providers.append("ollama")
        return providers


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
