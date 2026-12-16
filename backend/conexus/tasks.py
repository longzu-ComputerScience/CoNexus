"""Job handlers outside ingestion: reminders, housekeeping, e-mail delivery, GitHub analysis."""

from __future__ import annotations

import logging
import re
import smtplib
import ssl
import uuid
from datetime import timedelta
from email.message import EmailMessage

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

import conexus.skills.github  # noqa: F401  (registers github.* handlers)
from conexus import jobs
from conexus.competitions.status import local_now
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.models import (
    AnalyticsEvent,
    AuthToken,
    Competition,
    EmailOutbox,
    OAuthFlow,
    RateLimitBucket,
    TeamApplication,
    UserSession,
    Watch,
    WorkerHeartbeat,
)
from conexus.models.ops import FetchCooldown, SourceSyncRun
from conexus.notify import notify

log = logging.getLogger(__name__)
REMINDER_DAYS = (7, 3, 1)


@jobs.handler("reminders.deadlines")
def deadline_reminders(db: Session, payload: dict) -> dict:
    today = local_now().date()
    sent = 0
    for days in REMINDER_DAYS:
        target = today + timedelta(days=days)
        rows = db.execute(
            select(Watch.user_id, Competition)
            .join(Competition, Competition.id == Watch.competition_id)
            .where(
                Watch.notify_deadline.is_(True),
                Competition.registration_deadline_on == target,
                Competition.publication_state.in_(("published", "disputed")),
                Competition.lifecycle_flag == "none",
            )
        ).all()
        for user_id, comp in rows:
            when = comp.registration_deadline_on.strftime("%d/%m/%Y")
            if comp.registration_deadline_time:
                when = f"{comp.registration_deadline_time.strftime('%H:%M')} {when}"
            sent += notify(
                db,
                user_id,
                kind="deadline_reminder",
                title=f"Còn {days} ngày: {comp.title}",
                body=f"Hạn đăng ký {when}.",
                link=f"/competitions/{comp.slug}",
                dedupe_key=f"deadline:{comp.id}:{days}",
                data={"competition_id": str(comp.id), "days": days},
            )
    db.commit()
    return {"sent": sent}


MAIL_KEEP_DAYS = 7


@jobs.handler("housekeeping")
def housekeeping(db: Session, payload: dict) -> dict:
    now = utcnow()
    s = db.execute(delete(UserSession).where(UserSession.expires_at < now)).rowcount
    t = db.execute(delete(AuthToken).where(AuthToken.expires_at < now - timedelta(days=7))).rowcount
    # Finished or abandoned sign-in attempts: the encrypted PKCE verifier has no use after the ten-minute window.
    o = db.execute(delete(OAuthFlow).where(OAuthFlow.expires_at < now - timedelta(days=1))).rowcount
    r = db.execute(delete(RateLimitBucket).where(RateLimitBucket.window_start < now - timedelta(days=1))).rowcount
    a = db.execute(
        update(TeamApplication)
        .where(TeamApplication.status == "pending", TeamApplication.expires_at < now)
        .values(status="expired", responded_at=now)
    ).rowcount
    j = jobs.prune_finished(db)
    db.execute(delete(SourceSyncRun).where(SourceSyncRun.finished_at < now - timedelta(days=90)))
    db.execute(delete(FetchCooldown).where(FetchCooldown.retry_at <= now))
    ev = db.execute(
        delete(AnalyticsEvent).where(
            AnalyticsEvent.occurred_at < now - timedelta(days=get_settings().analytics_retention_days)
        )
    ).rowcount
    hb = db.execute(delete(WorkerHeartbeat).where(WorkerHeartbeat.last_seen_at < now - timedelta(days=7))).rowcount
    # Every link a message carries expires within two days; after a week the copy (address, subject, body) has no use.
    mail = db.execute(delete(EmailOutbox).where(EmailOutbox.created_at < now - timedelta(days=MAIL_KEEP_DAYS))).rowcount
    # Messages delivered before links were redacted on delivery.
    m = db.execute(
        update(EmailOutbox)
        .where(EmailOutbox.status.in_(("sent", "logged")), EmailOutbox.body_text.regexp_match(r"[?&]token=[^\[\s]"))
        .values(body_text=func.regexp_replace(EmailOutbox.body_text, r"([?&]token=)[^\s&]+", r"\1" + REDACTED, "g"))
    ).rowcount
    db.commit()
    return {
        "sessions": s,
        "tokens": t,
        "oauth_flows": o,
        "rate_buckets": r,
        "expired_applications": a,
        "old_jobs": j,
        "old_analytics_events": ev,
        "old_heartbeats": hb,
        "redacted_mail": m,
        "old_mail": mail,
    }


_LINK_TOKEN = re.compile(r"([?&]token=)[^\s&]+")
REDACTED = "[đã ẩn]"


def redact_links(body: str) -> str:
    """Single-use links are bearer credentials; once delivered, the stored copy must not work."""
    return _LINK_TOKEN.sub(r"\1" + REDACTED, body)


def _smtp_send(s, mail: EmailOutbox) -> None:
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = s.smtp_from, mail.to_address, mail.subject
    msg.set_content(mail.body_text)
    if s.smtp_port == 465:  # implicit TLS
        smtp = smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, timeout=20, context=ssl.create_default_context())
    else:
        smtp = smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=20)
    with smtp:
        if s.smtp_port != 465:
            smtp.starttls(context=ssl.create_default_context())
        if s.smtp_user:
            smtp.login(s.smtp_user, s.smtp_password or "")
        smtp.send_message(msg)


def deliver_email(db: Session, outbox_id: uuid.UUID, *, from_worker: bool = True) -> dict:
    """Deliver one outbox message. The row lock keeps the worker and an immediate delivery after the request
    (deliver_after_response) from sending it concurrently, and a message marked sent is never sent again.
    Delivery is at-least-once, not exactly-once: if the process dies after the SMTP server accepted the message but
    before the commit below, the queued job sends it a second time."""
    mail = db.scalar(select(EmailOutbox).where(EmailOutbox.id == outbox_id).with_for_update(skip_locked=True))
    if mail is None:
        if from_worker and db.get(EmailOutbox, outbox_id) is not None:
            raise jobs.RetryableError("message is being delivered by another process")
        return {"skipped": True}
    if mail.status in ("sent", "logged", "expired"):
        db.commit()
        return {"skipped": True}
    # All current messages contain account links. The shortest validity window is one hour.
    if from_worker and mail.created_at <= utcnow() - timedelta(hours=1):
        mail.status, mail.body_text = "expired", redact_links(mail.body_text)
        db.commit()
        return {"skipped": "expired"}
    s = get_settings()
    mail.attempts += 1
    if not s.smtp_host:
        if s.env == "production":
            db.commit()
            raise jobs.PermanentError("SMTP is not configured")
        # Development: the message is logged so verification links can be followed locally.
        log.info("DEV MAIL to=%s subject=%s\n%s", mail.to_address, mail.subject, mail.body_text)
        mail.status, mail.sent_at, mail.body_text = "logged", utcnow(), redact_links(mail.body_text)
        db.commit()
        return {"logged": True}
    try:
        _smtp_send(s, mail)
    except (smtplib.SMTPException, OSError) as exc:
        db.commit()
        raise jobs.RetryableError(f"{exc.__class__.__name__}: {exc}") from exc
    mail.status, mail.sent_at, mail.body_text = "sent", utcnow(), redact_links(mail.body_text)
    db.commit()
    return {"sent": True}


@jobs.handler("email.send")
def send_email(db: Session, payload: dict) -> dict:
    return deliver_email(db, uuid.UUID(payload["outbox_id"]))


def deliver_after_response(outbox_ids: list[uuid.UUID]) -> None:
    """Background task for request handlers: send right away instead of waiting for a worker (a serverless
    deployment may have none running). A failure leaves the queued job for the worker to retry."""
    from conexus.db import session_factory

    for outbox_id in outbox_ids:
        with session_factory()() as db:
            try:
                deliver_email(db, outbox_id, from_worker=False)
            except Exception as exc:  # noqa: BLE001 - the queued job is the retry path
                db.rollback()
                log.warning("immediate delivery of %s failed, left for the worker: %s", outbox_id, exc)
