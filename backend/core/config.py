"""
AI Career Copilot — Application Settings
Loaded from environment variables / .env using pydantic-settings.
"""
from functools import lru_cache
import os
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _vercel_origin_fallback() -> str:
    host = (
        os.getenv("VERCEL_PROJECT_PRODUCTION_URL", "").strip()
        or os.getenv("VERCEL_URL", "").strip()
    )
    if not host:
        return ""
    if host.startswith(("http://", "https://")):
        return host.rstrip("/")
    return f"https://{host}".rstrip("/")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @field_validator("*", mode="before")
    @classmethod
    def _strip_wrapping_chars(cls, v):
        if isinstance(v, str):
            return v.strip().strip("<>").strip().strip('"').strip("'").strip()
        return v

    # App
    app_env: str = "development"
    app_secret_key: str = "change-me-in-production"
    cron_secret: str = ""
    frontend_url: str = ""
    backend_url: str = ""
    founder_email: str = "gargey@dctwu.com"
    digest_time: str = "07:00"
    max_jobs_per_user: int = 10
    ai_jobs_per_user: int = 3
    fetch_queries_per_category: int = 3

    # Neon Serverless PostgreSQL
    database_url: str = ""

    # Job APIs
    adzuna_app_id: str = ""
    adzuna_app_key: str = ""
    jsearch_api_key: str = ""

    # Email finding
    hunter_api_key: str = ""

    # AI
    gemini_api_key: str = ""
    openai_api_key: str = ""
    ai_provider: str = "gemini"  # 'gemini' | 'openai'
    generate_cover_letters: bool = False

    # Text-generation fallback waterfall (used when AI_PROVIDER=gemini)
    groq_api_key: str = ""
    groq_model: str = "llama-3.3-70b-versatile"
    groq_daily_limit: int = 500

    openrouter_api_key: str = ""
    openrouter_model: str = "meta-llama/llama-3.3-70b-instruct:free"
    openrouter_daily_limit: int = 50

    github_models_token: str = ""
    github_models_model: str = "openai/gpt-4o-mini"
    github_models_daily_limit: int = 60

    mistral_api_key: str = ""
    mistral_model: str = "mistral-small-latest"
    mistral_daily_limit: int = 500

    cohere_api_key: str = ""
    cohere_model: str = "command-r-plus-08-2024"
    cohere_daily_limit: int = 500

    # Email sending
    resend_api_key: str = ""
    email_from: str = "hello@example.com"
    email_from_name: str = "AI Career Copilot"
    gmail_user: str = ""
    gmail_app_password: str = ""

    # Daily API budget caps — 0 means unlimited
    adzuna_daily_limit: int = 200
    jsearch_daily_limit: int = 5
    gemini_generate_daily_limit: int = 20
    gemini_embed_daily_limit: int = 500
    openai_daily_limit: int = 50
    resend_daily_limit: int = 100
    gmail_daily_limit: int = 100
    resume_parse_daily_limit_per_ip: int = 10
    profile_confirm_daily_limit_per_ip: int = 10
    on_demand_resume_bonus_per_day: int = 2
    cover_letters_per_user_daily: int = 3
    job_analyses_per_user_daily: int = 10
    resume_override_max: int = 100
    job_override_max: int = 200
    resume_preview_daily_limit_per_ip: int = 200
    job_classify_daily_limit: int = 100

    # Admin API token & login credentials
    admin_token: str = ""
    admin_email: str = ""
    admin_password: str = ""

    @property
    def resolved_frontend_url(self) -> str:
        return (self.frontend_url or _vercel_origin_fallback() or "http://localhost:3000").rstrip("/")

    @property
    def resolved_backend_url(self) -> str:
        return (self.backend_url or self.frontend_url or _vercel_origin_fallback() or "http://localhost:8000").rstrip("/")

    @property
    def is_production(self) -> bool:
        return self.app_env == "production" or bool(os.getenv("VERCEL"))

    @property
    def is_development(self) -> bool:
        return not self.is_production


@lru_cache
def get_settings() -> Settings:
    """Cached settings singleton — import this everywhere."""
    return Settings()
