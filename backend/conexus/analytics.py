"""First-party product analytics.

Two kinds of numbers, kept apart on purpose:

* Business events come from the tables that already record them (watches, teams, applications, review items,
  competitions). They are the source of truth and need no tracking.
* Interest signals that only the browser sees (a competition page actually shown, a click on the organiser's
  registration or rules link, a search with no result) are sent by the page as `analytics_events`. A click on a
  registration link is not a registration: what happens on the organiser's site is unknown.

Collected per event: name, competition, day/time, whether the visitor was signed in, whether it was staff. Not
collected: user id, IP, user agent, URL, query text, referrer. Bots, prefetches and staff traffic are dropped or
flagged; repeated views of one competition by one tab or account on one day count once (keyed hash, rotated daily).
"""

from __future__ import annotations

import hashlib
import hmac
import re
from datetime import date, datetime, timedelta

from sqlalchemy import Date, cast, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from conexus.config import get_settings
from conexus.db import utcnow
from conexus.models import (
    AnalyticsEvent,
    Competition,
    ReviewItem,
    Team,
    TeamApplication,
    TeamMember,
    User,
    Watch,
)
from conexus.models.competitions import CATEGORIES

BOT_UA = re.compile(
    r"bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|headless|lighthouse|pingdom|monitor|curl|wget|"
    r"python-requests|httpx|node-fetch|axios",
    re.I,
)
DEDUPED = {"competition_view", "registration_click", "rules_click"}
STAFF = {"moderator", "admin"}
TZ_OFFSET = timedelta(hours=7)  # days are counted in Vietnam time


def _key() -> bytes:
    s = get_settings()
    return hashlib.sha256(b"conexus-analytics|" + (s.token_encryption_key or s.database_url).encode()).digest()


def dedupe_key(name: str, competition_id, day: date, who: str) -> str:
    msg = f"{name}|{competition_id}|{day.isoformat()}|{who}".encode()
    return hmac.new(_key(), msg, hashlib.sha256).hexdigest()[:40]


def is_automated(user_agent: str | None, headers) -> bool:
    """Crawlers, link previews, test browsers and router prefetches are not visits."""
    if not user_agent or BOT_UA.search(user_agent):
        return True
    purpose = (headers.get("sec-purpose") or headers.get("purpose") or "").lower()
    return "prefetch" in purpose or headers.get("next-router-prefetch") is not None


def record(
    db: Session,
    name: str,
    *,
    competition: Competition | None,
    user: User | None,
    visit: str | None,
    props: dict | None = None,
) -> bool:
    """Store one event; False if it was a duplicate of one already counted today."""
    local_day = (utcnow() + TZ_OFFSET).date()
    key = None
    if name in DEDUPED:
        who = f"u:{user.id}" if user else f"v:{visit}" if visit else None
        key = dedupe_key(name, competition.id if competition else None, local_day, who) if who else None
    stmt = insert(AnalyticsEvent).values(
        name=name,
        competition_id=competition.id if competition else None,
        signed_in=user is not None,
        internal=bool(user and user.role in STAFF),
        dedupe_key=key,
        props=props or {},
    )
    if key:
        stmt = stmt.on_conflict_do_nothing(
            index_elements=["name", "dedupe_key"], index_where=AnalyticsEvent.dedupe_key.isnot(None)
        )
    inserted = db.execute(stmt.returning(AnalyticsEvent.id)).first() is not None
    db.commit()
    return inserted


def clean_search_props(raw: dict | None) -> dict:
    """Only whether the search came back empty and which category filter was on; never the query text."""
    raw = raw or {}
    cat = raw.get("category")
    return {
        "empty": bool(raw.get("empty")),
        "has_query": bool(raw.get("has_query")),
        **({"category": cat} if cat in CATEGORIES else {}),
    }


# ------------------------------------------------------------------------------------------------- aggregation
def _day(col):
    return cast(func.timezone("Asia/Ho_Chi_Minh", col), Date)


def summary(db: Session, start: date, end: date) -> dict:
    """Numbers for the admin analytics page, [start, end] in Vietnam days. Staff traffic is excluded."""
    lo = datetime.combine(start, datetime.min.time()) - TZ_OFFSET
    hi = datetime.combine(end + timedelta(days=1), datetime.min.time()) - TZ_OFFSET
    lo, hi = lo.replace(tzinfo=utcnow().tzinfo), hi.replace(tzinfo=utcnow().tzinfo)
    ev = (AnalyticsEvent.occurred_at >= lo) & (AnalyticsEvent.occurred_at < hi) & AnalyticsEvent.internal.is_(False)

    def count(name: str) -> int:
        return db.scalar(select(func.count()).where(ev, AnalyticsEvent.name == name)) or 0

    day = _day(AnalyticsEvent.occurred_at)
    daily = {
        (d.isoformat(), n): c
        for d, n, c in db.execute(
            select(day, AnalyticsEvent.name, func.count()).where(ev).group_by(day, AnalyticsEvent.name)
        )
    }
    days = [(start + timedelta(days=i)).isoformat() for i in range((end - start).days + 1)]
    series = [
        {
            "day": d,
            "views": daily.get((d, "competition_view"), 0),
            "registration_clicks": daily.get((d, "registration_click"), 0),
        }
        for d in days
    ]

    views = func.count().filter(AnalyticsEvent.name == "competition_view")
    clicks = func.count().filter(AnalyticsEvent.name == "registration_click")
    top = [
        {"slug": slug, "title": title, "views": v, "registration_clicks": c}
        for slug, title, v, c in db.execute(
            select(Competition.slug, Competition.title, views, clicks)
            .join(AnalyticsEvent, AnalyticsEvent.competition_id == Competition.id)
            .where(ev)
            .group_by(Competition.id)
            .order_by(views.desc())
            .limit(10)
        )
    ]
    cat = func.unnest(Competition.categories).label("category")
    by_category = [
        {"category": k, "views": v}
        for k, v in db.execute(
            select(cat, func.count())
            .select_from(AnalyticsEvent)
            .join(Competition, AnalyticsEvent.competition_id == Competition.id)
            .where(ev, AnalyticsEvent.name == "competition_view")
            .group_by(cat)
            .order_by(func.count().desc())
        )
    ]
    searches = count("search")
    empty = db.scalar(
        select(func.count()).where(ev, AnalyticsEvent.name == "search", AnalyticsEvent.props["empty"].astext == "true")
    )

    def between(col):
        return (col >= lo) & (col < hi)

    staff_ids = select(User.id).where(User.role.in_(STAFF))
    funnel = {
        "competition_views": count("competition_view"),
        "registration_clicks": count("registration_click"),
        "rules_clicks": count("rules_click"),
        "watches_added": db.scalar(select(func.count()).select_from(Watch).where(between(Watch.created_at))),
        "teams_created": db.scalar(
            select(func.count()).select_from(Team).where(between(Team.created_at), Team.owner_id.not_in(staff_ids))
        ),
        "invitations_sent": db.scalar(
            select(func.count())
            .select_from(TeamApplication)
            .where(between(TeamApplication.created_at), TeamApplication.direction == "invite")
        ),
        "invitations_accepted": db.scalar(
            select(func.count())
            .select_from(TeamApplication)
            .where(
                between(TeamApplication.created_at),
                TeamApplication.direction == "invite",
                TeamApplication.status == "accepted",
            )
        ),
        # Joins other than the founder's own membership.
        "members_joined": db.scalar(
            select(func.count())
            .select_from(TeamMember)
            .join(Team, Team.id == TeamMember.team_id)
            .where(between(TeamMember.joined_at), TeamMember.user_id != Team.owner_id)
        ),
    }
    review_created = db.scalar(select(func.count()).select_from(ReviewItem).where(between(ReviewItem.created_at)))
    review_resolved = db.scalar(select(func.count()).select_from(ReviewItem).where(between(ReviewItem.resolved_at)))
    return {
        "range": {"start": start.isoformat(), "end": end.isoformat(), "timezone": "Asia/Ho_Chi_Minh"},
        "series": series,
        "top_competitions": top,
        "categories": by_category,
        "search": {"total": searches, "empty": empty or 0},
        "funnel": funnel,
        "review": {"created": review_created, "resolved": review_resolved},
        "events_stored": db.scalar(select(func.count()).select_from(AnalyticsEvent)),
    }
