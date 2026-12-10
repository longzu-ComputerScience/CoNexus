"""E-mail delivery: sent right after the response, exactly once even with the worker running, retried by the
worker after an SMTP failure, and the stored copy no longer carries a usable link. No real mail is sent: SMTP is
replaced by a recorder."""

import smtplib
import uuid

import pytest
from sqlalchemy import select

from conexus import jobs
from conexus.config import get_settings
from conexus.models import EmailOutbox, Job


@pytest.fixture
def smtp(monkeypatch):
    """Pretend SMTP is configured and record what would be sent."""
    import conexus.tasks as tasks

    sent: list[tuple[str, str]] = []
    state = {"fail": False}

    def fake_send(s, mail):
        if state["fail"]:
            raise smtplib.SMTPServerDisconnected("connection unexpectedly closed")
        sent.append((mail.to_address, mail.body_text))

    monkeypatch.setattr(get_settings(), "smtp_host", "smtp.invalid")
    monkeypatch.setattr(tasks, "_smtp_send", fake_send)
    return sent, state


def outbox_for(db, address: str) -> list[EmailOutbox]:
    db.expire_all()
    return list(db.scalars(select(EmailOutbox).where(EmailOutbox.to_address == address)))


def job_for(db, mail: EmailOutbox) -> Job:
    return db.scalar(select(Job).where(Job.kind == "email.send", Job.payload["outbox_id"].astext == str(mail.id)))


def test_reset_mail_is_sent_after_the_response_and_once(make_user, anon, db, smtp):
    sent, _ = smtp
    user = make_user()
    sent.clear()
    r = anon.post("/api/auth/forgot-password", json={"email": user.email})
    assert r.status_code == 200
    (mail,) = [m for m in outbox_for(db, user.email) if "mật khẩu" in m.subject]
    assert mail.status == "sent" and len(sent) == 1
    assert "token=" in sent[0][1] and "[đã ẩn]" not in sent[0][1]  # the person got a working link
    assert "token=[đã ẩn]" in mail.body_text  # the stored copy is not a credential any more

    # The queued worker job finds it delivered and does not send it again.
    job = job_for(db, mail)
    from conexus.worker import run_one

    claimed = jobs.claim(db, "test", kinds=["email.send"])
    while claimed is not None and claimed.id != job.id:
        run_one(db, claimed)
        claimed = jobs.claim(db, "test", kinds=["email.send"])
    run_one(db, claimed)
    db.refresh(job)
    assert job.status == "succeeded" and job.result == {"skipped": True}
    assert len(sent) == 1


def test_smtp_failure_is_left_to_the_worker(make_user, anon, db, smtp):
    sent, state = smtp
    user = make_user()
    sent.clear()
    state["fail"] = True
    assert anon.post("/api/auth/forgot-password", json={"email": user.email}).status_code == 200
    (mail,) = [m for m in outbox_for(db, user.email) if "mật khẩu" in m.subject]
    assert mail.status == "queued" and "token=[đã ẩn]" not in mail.body_text
    job = job_for(db, mail)
    assert job.status == "queued"

    state["fail"] = False
    import conexus.tasks as tasks

    assert tasks.send_email(db, job.payload) == {"sent": True}
    assert len(sent) == 1


def test_unknown_address_queues_nothing_and_answers_the_same(anon, db, smtp):
    sent, _ = smtp
    address = f"nobody-{uuid.uuid4().hex[:8]}@example.com"
    r = anon.post("/api/auth/forgot-password", json={"email": address})
    assert r.status_code == 200 and r.json() == {"ok": True}
    assert outbox_for(db, address) == [] and sent == []


def test_a_message_being_delivered_elsewhere_is_not_sent_twice(make_user, db, smtp):
    from conexus.db import session_factory
    from conexus.services.accounts import queue_email
    from conexus.tasks import deliver_email

    sent, _ = smtp
    user = make_user()
    sent.clear()
    queue_email(db, user.email, "Thử", "Nội dung")
    db.commit()
    mail = outbox_for(db, user.email)[-1]
    holder = session_factory()()
    try:
        holder.scalar(select(EmailOutbox).where(EmailOutbox.id == mail.id).with_for_update())
        other = session_factory()()
        try:
            assert deliver_email(other, mail.id, from_worker=False) == {"skipped": True}
            with pytest.raises(jobs.RetryableError):
                deliver_email(other, mail.id)  # the worker backs off and checks again later
        finally:
            other.close()
    finally:
        holder.rollback()
        holder.close()
    assert sent == []


def test_dev_mode_logs_the_link_and_still_verifies(app, db):
    """Without SMTP outside production the message is logged; the dev link still verifies the address."""
    from fastapi.testclient import TestClient

    client = TestClient(app, headers={"X-Requested-With": "conexus"})
    address = f"dev-{uuid.uuid4().hex[:8]}@example.com"
    r = client.post("/api/auth/register", json={"email": address, "password": "correct-horse-42", "display_name": "A"})
    assert r.status_code == 201
    (mail,) = outbox_for(db, address)
    assert mail.status == "logged" and "token=[đã ẩn]" in mail.body_text
    token = r.json()["dev_link"].split("token=")[1]
    assert client.post("/api/auth/verify-email", json={"token": token}).json() == {"ok": True}
    assert client.post("/api/auth/verify-email", json={"token": token}).status_code == 400  # single use


def test_housekeeping_redacts_links_in_mail_sent_before_redaction(db):
    from conexus.tasks import housekeeping

    old = EmailOutbox(
        to_address="old@example.com",
        subject="Cũ",
        body_text="Mở http://x/verify-email?token=abcDEF_123-x&y=1 để xác nhận.",
        status="logged",
    )
    db.add(old)
    db.commit()
    assert housekeeping(db, {})["redacted_mail"] >= 1
    db.refresh(old)
    assert old.body_text == "Mở http://x/verify-email?token=[đã ẩn]&y=1 để xác nhận."
    assert housekeeping(db, {})["redacted_mail"] == 0  # idempotent


def test_without_mail_delivery_nothing_claims_a_message_was_sent(app, make_user, anon, db, monkeypatch):
    """Production with no SMTP server: a message would never arrive, so the actions whose only result is an e-mail
    are refused (the same answer for every address), registration queues nothing, and the site is told."""
    from fastapi.testclient import TestClient

    user = make_user()
    monkeypatch.setattr(get_settings(), "smtp_host", None)
    monkeypatch.setattr(get_settings(), "env", "production")
    assert anon.get("/api/auth/providers").json()["email"] is False

    unknown = f"nobody-{uuid.uuid4().hex[:8]}@example.com"
    for address in (user.email, unknown):
        r = anon.post("/api/auth/forgot-password", json={"email": address})
        assert r.status_code == 503 and r.json()["error"]["code"] == "email_unavailable"
    assert [m for m in outbox_for(db, user.email) if "mật khẩu" in m.subject] == []

    c = TestClient(app, headers={"X-Requested-With": "conexus"})
    address = f"new-{uuid.uuid4().hex[:8]}@example.com"
    r = c.post("/api/auth/register", json={"email": address, "password": "a-long-password-1", "display_name": "Mới"})
    assert r.status_code == 201 and "dev_link" not in r.json()
    assert outbox_for(db, address) == []
    assert c.post("/api/auth/resend-verification").status_code == 503
    assert c.post("/api/me/student-verification", json={"email": "mssv@st.ueh.edu.vn"}).status_code == 503


def test_mail_copies_are_kept_a_week_and_go_with_the_account(make_user, db):
    """A queued message holds an address (a student mailbox, too) and a link that expires within two days: the copy
    is removed after a week, and at once when the account it was sent to is deleted."""
    from datetime import timedelta

    from conexus.db import utcnow
    from conexus.services.accounts import delete_account
    from conexus.tasks import MAIL_KEEP_DAYS, housekeeping

    tag = uuid.uuid4().hex[:8]
    old = EmailOutbox(to_address=f"mssv-{tag}@st.example.edu.vn", subject="Cũ", body_text="x", status="sent")
    old.created_at = utcnow() - timedelta(days=MAIL_KEEP_DAYS, hours=1)
    recent = EmailOutbox(to_address=f"recent-{tag}@example.com", subject="Mới", body_text="x", status="sent")
    db.add_all([old, recent])
    db.commit()
    assert housekeeping(db, {})["old_mail"] >= 1
    assert outbox_for(db, old.to_address) == [] and len(outbox_for(db, recent.to_address)) == 1

    user = make_user()
    db.add(EmailOutbox(to_address=user.email, subject="Xác nhận", body_text="x", status="sent"))
    db.commit()
    from conexus.models import User

    delete_account(db, db.get(User, uuid.UUID(user.user["id"])))
    db.commit()
    assert outbox_for(db, user.email) == []
