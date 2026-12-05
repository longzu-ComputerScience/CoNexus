import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime

from sqlalchemy import CheckConstraint, DateTime, MetaData, String, create_engine, func
from sqlalchemy.dialects.postgresql import UUID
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
    """Pool and driver options from settings (see Settings.db_*)."""
    opts: dict = {"pool_pre_ping": True}
    if s.db_pool_size == 0:
        opts["poolclass"] = NullPool
    else:
        opts.update(pool_size=s.db_pool_size, max_overflow=s.db_max_overflow)
    if not s.db_prepared_statements:
        # psycopg 3 prepares a statement server-side after 5 runs; transaction poolers cannot route those.
        opts["connect_args"] = {"prepare_threshold": None}
    return opts


def get_engine():
    global _engine, _SessionLocal
    if _engine is None:
        _engine = create_engine(get_settings().database_url, **engine_options(get_settings()))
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
