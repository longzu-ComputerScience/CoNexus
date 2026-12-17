"""Competition lifecycle status, derived from dates at read time (never stored, so it cannot go stale)."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import and_, case, literal, or_

from conexus.models import Competition

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")
CLOSING_SOON_DAYS = 7

STATUSES = ("cancelled", "postponed", "upcoming", "open", "closing_soon", "closed", "ended", "unknown")


def local_now() -> datetime:
    return datetime.now(VN_TZ)


def compute_status(
    *,
    lifecycle_flag: str,
    opens_on: date | None,
    deadline_on: date | None,
    deadline_time: time | None,
    event_ends_on: date | None,
    edition_year: int | None = None,
    now: datetime | None = None,
) -> str:
    now = now or local_now()
    today = now.date()
    if lifecycle_flag in ("cancelled", "postponed"):
        return lifecycle_flag
    if deadline_on is not None:
        if opens_on is not None and today < opens_on:
            return "upcoming"
        passed = today > deadline_on or (
            today == deadline_on and deadline_time is not None and now.time() > deadline_time
        )
        if not passed:
            return "closing_soon" if (deadline_on - today).days <= CLOSING_SOON_DAYS else "open"
        if event_ends_on is not None and today <= event_ends_on:
            return "closed"
        return "ended" if event_ends_on is not None or (today - deadline_on).days > 90 else "closed"
    if event_ends_on is not None and today > event_ends_on:
        return "ended"
    if opens_on is not None and today < opens_on:
        return "upcoming"
    if opens_on is None and event_ends_on is None and edition_year is not None and edition_year < today.year - 1:
        return "ended"  # no date on the page, but the edition itself ("... Tết 2018") is years old
    return "unknown"


def status_of(c: Competition, now: datetime | None = None) -> str:
    return compute_status(
        lifecycle_flag=c.lifecycle_flag,
        opens_on=c.registration_opens_on,
        deadline_on=c.registration_deadline_on,
        deadline_time=c.registration_deadline_time,
        event_ends_on=c.event_ends_on,
        edition_year=c.edition_year,
        now=now,
    )


def status_sql(today: date | None = None):
    """Mirror compute_status, including explicit closing times for today's listings."""
    now = local_now()
    today = today or now.date()
    t = literal(today)
    c = Competition
    in_time = t <= c.registration_deadline_on
    if today == now.date():
        in_time = or_(
            t < c.registration_deadline_on,
            and_(
                t == c.registration_deadline_on,
                or_(c.registration_deadline_time.is_(None), c.registration_deadline_time >= now.time()),
            ),
        )
    return case(
        (c.lifecycle_flag.in_(("cancelled", "postponed")), c.lifecycle_flag),
        (
            and_(
                c.registration_deadline_on.is_not(None),
                c.registration_opens_on.is_not(None),
                t < c.registration_opens_on,
            ),
            literal("upcoming"),
        ),
        (
            and_(
                c.registration_deadline_on.is_not(None),
                in_time,
                c.registration_deadline_on - t <= CLOSING_SOON_DAYS,
            ),
            literal("closing_soon"),
        ),
        (in_time, literal("open")),
        (
            and_(c.registration_deadline_on.is_not(None), c.event_ends_on.is_not(None), t <= c.event_ends_on),
            literal("closed"),
        ),
        (
            and_(
                c.registration_deadline_on.is_not(None),
                or_(c.event_ends_on.is_not(None), t - c.registration_deadline_on > 90),
            ),
            literal("ended"),
        ),
        (c.registration_deadline_on.is_not(None), literal("closed")),
        (and_(c.event_ends_on.is_not(None), t > c.event_ends_on), literal("ended")),
        (and_(c.registration_opens_on.is_not(None), t < c.registration_opens_on), literal("upcoming")),
        (
            and_(c.registration_opens_on.is_(None), c.event_ends_on.is_(None), c.edition_year < today.year - 1),
            literal("ended"),
        ),
        else_=literal("unknown"),
    )


ACTIVE_STATUSES = ("upcoming", "open", "closing_soon")

# A competition is "new" for this long after it first became public, while one can still take part in it.
NEW_DAYS = 7


def new_since():
    """The publication time after which a competition counts as new."""
    return datetime.now(UTC) - timedelta(days=NEW_DAYS)


def is_new(first_published_at, status: str) -> bool:
    return first_published_at is not None and first_published_at >= new_since() and status in ACTIVE_STATUSES
