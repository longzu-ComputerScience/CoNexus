from functools import lru_cache
from typing import Literal

from pydantic import AliasChoices, Field, IPvAnyNetwork
from pydantic_settings import BaseSettings, SettingsConfigDict

LLMProvider = Literal["none", "anthropic", "openai", "gemini", "openai_compatible"]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="CONEXUS_", env_file=".env", extra="ignore")

    env: Literal["development", "test", "production"] = "development"
    # Product analytics events (no personal data) are deleted after this many days.
    analytics_retention_days: int = Field(default=180, ge=7)
    # Measurement only (scripts/perf.mjs): add a Server-Timing header with SQL statement count and time per request.
    server_timing: bool = False
    database_url: str = "postgresql+psycopg://conexus:conexus_dev_password@127.0.0.1:5433/conexus"
    # Connection pool per process. A long-running API or worker keeps the defaults. A serverless function behind a
    # transaction-mode pooler (Supabase/Supavisor port 6543, PgBouncer) should keep one or two connections per
    # instance (pool size 0 opens a connection per checkout) and turn prepared statements off, which such poolers
    # do not support.
    db_pool_size: int = Field(default=10, ge=0)
    db_max_overflow: int = Field(default=10, ge=0)
    db_prepared_statements: bool = True
    public_web_url: str = "http://localhost:3010"
    # Secret used to encrypt third-party access tokens at rest (Fernet key, urlsafe base64, 32 bytes).
    token_encryption_key: str | None = None

    # Only list ingress peers which overwrite X-Real-IP from their authenticated transport.
    trusted_ingress_networks: list[IPvAnyNetwork] = Field(default_factory=list)
    rate_limits_enabled: bool = True
    session_ttl_days: int = 30
    session_cookie_name: str = "conexus_session"
    # The admin portal signs in separately (its own cookie and session realm), for less time.
    staff_session_cookie_name: str = "conexus_staff"
    staff_session_idle_hours: int = 4
    staff_session_max_hours: int = 24
    cookie_secure: bool = False

    # Whether actions that reach other people (team invitations, the teammate pool, submissions, organizer claims) wait
    # for a confirmed e-mail. Off while e-mail delivery is not live: a confirmation that cannot arrive must not lock
    # people out. Turn on only once SMTP delivery is verified in that environment.
    email_verification_required: bool = False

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
    # Read-only evaluation corpus. Never read or populated by live ingestion.
    fetch_cache_dir: str | None = None
    # Operator-reviewed seed keys. Only same-origin public RSS directories and the articles they syndicate.
    discovery_rss_sources: str = ""
    # Opt in only reviewed publishers. Supplementary reads cannot trigger a publication or a notification.
    detail_sources: str = ""

    # Optional providers. Each feature degrades to a deterministic path when unset.
    github_token: str | None = Field(default=None, description="Server token for public GitHub API reads")
    github_oauth_client_id: str | None = None
    github_oauth_client_secret: str | None = None
    # Sign-in with Google (OpenID Connect, authorization code flow with PKCE). Both values come from a "Web application"
    # OAuth client in Google Cloud whose authorised redirect URI is {public_web_url}/api/auth/google/callback. The
    # sign-in option is offered only when both are set.
    google_oauth_client_id: str | None = None
    google_oauth_client_secret: str | None = None
    # Assistant LLM. Provider and model are both required to enable it; nothing is assumed. The base URL of each
    # provider is fixed here (operators may set one for "openai_compatible"); clients can never choose it.
    llm_provider: LLMProvider = "none"
    llm_model: str | None = None
    llm_fallback_provider: LLMProvider = "none"
    llm_fallback_model: str | None = None
    llm_base_url: str | None = Field(default=None, description="Only for llm_provider=openai_compatible")
    anthropic_api_key: str | None = Field(
        default=None, validation_alias=AliasChoices("CONEXUS_ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY")
    )
    openai_api_key: str | None = Field(
        default=None, validation_alias=AliasChoices("CONEXUS_OPENAI_API_KEY", "OPENAI_API_KEY")
    )
    gemini_api_key: str | None = Field(
        default=None, validation_alias=AliasChoices("CONEXUS_GEMINI_API_KEY", "GEMINI_API_KEY")
    )
    llm_api_key: str | None = Field(default=None, description="Key for llm_provider=openai_compatible")
    llm_timeout_s: float = 25.0
    assistant_max_tool_rounds: int = 4
    assistant_max_output_tokens: int = 1500
    embeddings_enabled: bool = True
    embedding_model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
    embedding_cache_dir: str | None = None

    # Auto-publication: "baseline" (pipeline.decide_publication as evaluated), "shadow" (same decisions, and logs the
    # ones the risk checks in publication_risks would hold back), "risk_hold" (those go to review instead).
    publication_policy: Literal["baseline", "shadow", "risk_hold"] = "shadow"
    # Evidence-grounded reading of competition pages with the configured LLM (ingestion/semantic.py). Only public
    # page text is sent. "off": rules only. "on": validated claims are merged into the rules extraction.
    semantic_reading: Literal["off", "on"] = "off"
    semantic_daily_calls: int = 80  # provider calls per local day across all workers; over budget = rules only
    semantic_timeout_s: float = 120.0
    worker_poll_interval_s: float = 2.0
    scheduler_enabled: bool = True
    # Restricted first-live drain. Only automatic catalog jobs may run, with no user delivery.
    notify_changes_hold: bool = False


@lru_cache
def get_settings() -> Settings:
    return Settings()
