"""Test harness: an isolated `conexus_test` database (migrated + seeded once per session) and API clients."""

import os
import uuid
from collections.abc import Iterator

import pytest

ADMIN_URL = os.environ.get(
    "CONEXUS_TEST_ADMIN_URL", "postgresql+psycopg://conexus:conexus_dev_password@127.0.0.1:5433/conexus"
)
TEST_URL = ADMIN_URL.rsplit("/", 1)[0] + "/conexus_test"

# The harness drops and recreates a database: never let it touch a remote (possibly production) server.
_host = ADMIN_URL.split("@")[-1].split("/")[0].rsplit(":", 1)[0].strip("[]")
if _host not in ("127.0.0.1", "localhost", "::1") and os.environ.get("CI") != "true":
    raise RuntimeError(f"Refusing to run tests against database host {_host!r}; use a local Postgres.")
os.environ["CONEXUS_DATABASE_URL"] = TEST_URL
os.environ["CONEXUS_ENV"] = "test"
os.environ["CONEXUS_EMBEDDINGS_ENABLED"] = "false"
os.environ["CONEXUS_FETCH_CACHE_DIR"] = ""
os.environ["CONEXUS_SCHEDULER_ENABLED"] = "false"
os.environ["CONEXUS_RATE_LIMITS_ENABLED"] = "false"  # exercised explicitly in test_rate_limit

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from conexus.config import Settings  # noqa: E402

# Hermetic settings: a developer's backend/.env (LLM provider, keys, SMTP) must never reach the tests.
Settings.model_config["env_file"] = None

PASSWORD = "correct-horse-42"


def _prepare_database() -> None:
    admin = create_engine(ADMIN_URL, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text("DROP DATABASE IF EXISTS conexus_test WITH (FORCE)"))
        conn.execute(text("CREATE DATABASE conexus_test"))
    admin.dispose()
    from alembic.config import Config

    from alembic import command

    cfg = Config(os.path.join(os.path.dirname(__file__), "..", "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(os.path.dirname(__file__), "..", "alembic"))
    command.upgrade(cfg, "head")
    from conexus.db import session_factory
    from conexus.seed import seed_institutions, seed_sources
    from conexus.skills.taxonomy import sync_taxonomy

    with session_factory()() as db:
        sync_taxonomy(db)
        seed_institutions(db)
        seed_sources(db)


@pytest.fixture(scope="session", autouse=True)
def database() -> Iterator[None]:
    _prepare_database()
    yield


@pytest.fixture(scope="session")
def app():
    from conexus.main import app as fastapi_app

    return fastapi_app


@pytest.fixture
def db():
    from conexus.db import session_factory

    s = session_factory()()
    yield s
    s.close()


class Api:
    """A TestClient bound to one user (its own cookie jar)."""

    def __init__(self, app, email: str | None = None):
        self.client = TestClient(app, headers={"X-Requested-With": "conexus"})
        self.email = email
        self.user: dict | None = None

    def register(self, name: str = "Sinh Viên", verified: bool = True) -> "Api":
        r = self.client.post(
            "/api/auth/register", json={"email": self.email, "password": PASSWORD, "display_name": name}
        )
        assert r.status_code == 201, r.text
        self.user = r.json()["user"]
        if verified:
            from conexus.db import session_factory, utcnow
            from conexus.models import User

            with session_factory()() as db:
                db.get(User, uuid.UUID(self.user["id"])).email_verified_at = utcnow()
                db.commit()
        return self

    def __getattr__(self, name):
        return getattr(self.client, name)


@pytest.fixture
def make_user(app):
    def _make(name: str = "Sinh Viên", verified: bool = True, role: str | None = None) -> Api:
        api = Api(app, f"u{uuid.uuid4().hex[:10]}@example.com").register(name, verified)
        if role:
            from conexus.db import session_factory
            from conexus.models import User

            with session_factory()() as db:
                db.get(User, uuid.UUID(api.user["id"])).role = role
                db.commit()
            if role in ("moderator", "admin"):
                # Staff work in the admin portal, which has its own sign-in; the same client keeps both sessions,
                # like one browser signed in to the site and the portal.
                r = api.client.post("/api/admin/auth/login", json={"email": api.email, "password": PASSWORD})
                assert r.status_code == 200, r.text
        return api

    return _make


@pytest.fixture
def anon(app) -> TestClient:
    return TestClient(app, headers={"X-Requested-With": "conexus"})
