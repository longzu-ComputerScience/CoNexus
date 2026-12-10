import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime

from sqlalchemy import CheckConstraint, DateTime, MetaData, String, create_engine, event, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.exc import DisconnectionError
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker
from sqlalchemy.pool import NullPool

from conexus.config import get_settings

NAMING = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)


def utcnow() -> datetime:
    return datetime.now(UTC)


def uuid_pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def ts_created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow)


def ts_updated() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), default=utcnow, onupdate=utcnow)


def choice(name: str, values: tuple[str, ...]) -> CheckConstraint:
    """CHECK constraint restricting a string column to a fixed vocabulary."""
    quoted = ", ".join(f"'{v}'" for v in values)
    return CheckConstraint(f"{name} IN ({quoted})", name=f"{name}_valid")


def enum_str(length: int = 32) -> String:
    return String(length)


_engine = None
_SessionLocal: sessionmaker[Session] | None = None


def engine_options(s) -> dict:
    """Pool and driver options from settings (see Settings.db_*). Stale connections are handled by ping_when_idle."""
    opts: dict = {}
    if s.db_pool_size == 0:
        opts["poolclass"] = NullPool
    else:
        opts.update(pool_size=s.db_pool_size, max_overflow=s.db_max_overflow)
    if not s.db_prepared_statements:
        # psycopg 3 prepares a statement server-side after 5 runs; transaction poolers cannot route those.
        opts["connect_args"] = {"prepare_threshold": None}
    return opts


# A pooled connection used within this many seconds is taken as alive; one idle for longer is pinged first.
PING_AFTER_IDLE_S = 30.0


def ping_when_idle(engine) -> None:
    """Pessimistic disconnect handling, only where it can matter. pool_pre_ping pings on every checkout, which costs a
    full round trip to the database per request (about 1.3 of the ~6 round trips of a small request, measured through
    a 100 ms link). A connection that was in use a moment ago is not worth that; one that sat idle (a pooler or the
    network may have dropped it) is pinged, and replaced if the ping fails."""

    @event.listens_for(engine, "connect")
    def _fresh(dbapi_connection, record):
        record.info["used_at"] = time.monotonic()

    @event.listens_for(engine, "checkin")
    def _returned(dbapi_connection, record):
        if record is not None:
            record.info["used_at"] = time.monotonic()

    @event.listens_for(engine, "checkout")
    def _check(dbapi_connection, record, proxy):
        if time.monotonic() - record.info.get("used_at", 0.0) < PING_AFTER_IDLE_S:
            return
        try:
            alive = engine.dialect.do_ping(dbapi_connection)
        except Exception as exc:  # the pool retries the checkout with a new connection
            raise DisconnectionError("stale pooled connection") from exc
        if not alive:
            raise DisconnectionError("stale pooled connection")
        record.info["used_at"] = time.monotonic()


def get_engine():
    global _engine, _SessionLocal
    if _engine is None:
        _engine = create_engine(get_settings().database_url, **engine_options(get_settings()))
        ping_when_idle(_engine)
        _SessionLocal = sessionmaker(bind=_engine, expire_on_commit=False)
    return _engine


def session_factory() -> sessionmaker[Session]:
    get_engine()
    assert _SessionLocal is not None
    return _SessionLocal


def get_db() -> Iterator[Session]:
    db = session_factory()()
    try:
        yield db
    finally:
        db.close()


@contextmanager
def session_scope() -> Iterator[Session]:
    db = session_factory()()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
