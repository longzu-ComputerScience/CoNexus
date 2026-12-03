"""Team chat cost: latency and database statements of a poll and a send, in-process against the development DB.

    python -m eval.chat [--n 60]

Uses the fixture leader's team (`python -m conexus.cli dev-fixtures`), posts --n messages tagged "[eval]" and deletes
them afterwards. Request rates per open tab are derived from the client's polling schedule, not measured on users.
"""

from __future__ import annotations

import argparse
import time
import uuid

from fastapi.testclient import TestClient
from sqlalchemy import delete, event, select

from conexus.db import get_engine, session_factory
from conexus.devdata import DEV_PASSWORD
from conexus.main import app
from conexus.models import Team, TeamMember, TeamMessage, User
from eval.common import summary_ms, write_result

LEADER = "ngochan@example.com"


class Counter:
    def __init__(self):
        self.n = 0

    def __call__(self, *args, **kwargs):
        self.n += 1


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=60)
    n = ap.parse_args().n
    with session_factory()() as db:
        uid = db.scalar(select(User.id).where(User.email == LEADER))
        team_id = db.scalar(
            select(Team.id)
            .join(TeamMember, TeamMember.team_id == Team.id)
            .where(TeamMember.user_id == uid, TeamMember.status == "active", Team.owner_id == uid)
        )
    assert team_id, "load the development fixtures first"
    client = TestClient(app, headers={"X-Requested-With": "conexus"})
    assert client.post("/api/auth/login", json={"email": LEADER, "password": DEV_PASSWORD}).status_code == 200
    base = f"/api/teams/{team_id}/messages"
    last = client.get(base).json()["messages"]
    after = last[-1]["seq"] if last else 0

    counter = Counter()
    event.listen(get_engine(), "before_cursor_execute", counter)
    poll, send, poll_q, send_q = [], [], [], []
    try:
        for i in range(n):
            counter.n = 0
            t0 = time.perf_counter()
            r = client.get(base, params={"after": after})
            poll.append((time.perf_counter() - t0) * 1000)
            poll_q.append(counter.n)
            assert r.status_code == 200
            counter.n = 0
            t0 = time.perf_counter()
            r = client.post(base, json={"body": f"[eval] {i}", "client_id": str(uuid.uuid4())})
            send.append((time.perf_counter() - t0) * 1000)
            send_q.append(counter.n)
            assert r.status_code == 201, r.text
            after = r.json()["seq"]
    finally:
        event.remove(get_engine(), "before_cursor_execute", counter)
        with session_factory()() as db:
            db.execute(delete(TeamMessage).where(TeamMessage.team_id == team_id, TeamMessage.body.like("[eval] %")))
            db.commit()
    result = {
        "poll_empty": summary_ms(poll),
        "send": summary_ms(send),
        "statements_per_poll": max(poll_q),
        "statements_per_send": max(send_q),
        "requests_per_minute_per_open_tab": {
            "fixed_4s": 15,
            "adaptive (4 s, 12 s after 60 s without new messages, none while hidden)": "15 active, 5 idle, 0 hidden",
        },
        "delivery_delay_s": "at most the poll interval plus one request: about 4 s active, 12 s idle; "
        "immediate when the reader returns to the tab",
    }
    print(result)
    print("wrote", write_result("chat.json", result))


if __name__ == "__main__":
    main()
