from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CONEXUS_", env_file=".env", extra="ignore")

    env: Literal["development", "test", "production"] = "development"
    database_url: str = "postgresql+psycopg://conexus:conexus_dev_password@127.0.0.1:5433/conexus"
    public_web_url: str = "http://localhost:3010"
    # Secret used to encrypt third-party access tokens at rest (Fernet key, urlsafe base64, 32 bytes).
    token_encryption_key: str | None = None

    rate_limits_enabled: bool = True
    session_ttl_days: int = 30
    session_cookie_name: str = "conexus_session"
    cookie_secure: bool = False

    # Outgoing e-mail. Without SMTP settings, mails are written to the log (development only).
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: str | None = None
    smtp_from: str = "CoNexus <no-reply@conexus.local>"

    # Crawler identity and politeness.
    crawler_user_agent: str = "ConexusBot/0.1 (+https://github.com/conexus; competition discovery for students)"
    crawler_default_delay_s: float = 5.0
    crawler_max_bytes: int = 5_000_000
    crawler_timeout_s: float = 20.0
    # Development/evaluation only: keep fetched bodies on local disk so documents can be re-processed without
    # hitting the source again. Leave unset in production (third-party text is not retained there).
    fetch_cache_dir: str | None = None

    # Optional providers. Each feature degrades to a deterministic path when unset.
    github_token: str | None = Field(default=None, description="Server token for public GitHub API reads")
    github_oauth_client_id: str | None = None
    github_oauth_client_secret: str | None = None
    llm_provider: Literal["none", "anthropic"] = "none"
    anthropic_api_key: str | None = None
    llm_model: str = "claude-sonnet-5-5"
    embeddings_enabled: bool = True
    embedding_model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
    embedding_cache_dir: str | None = None

    worker_poll_interval_s: float = 2.0
    scheduler_enabled: bool = True


@lru_cache
def get_settings() -> Settings:
    return Settings()
