"""Assistant endpoint. Anonymous visitors can search; personal tools need a session."""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.api.deps import client_key, optional_user
from conexus.assistant import service
from conexus.assistant.tools import Ctx
from conexus.db import get_db
from conexus.models import Competition, Team, User
from conexus.security import rate_limit
from conexus.services import teams as team_svc

router = APIRouter(prefix="/api/assistant", tags=["assistant"])


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


SLUG = r"^[a-z0-9]+(?:-[a-z0-9]+)*$"


class PageContext(BaseModel):
    """What the page the question was asked from is about. A claim by the client, checked before use."""

    kind: Literal["competition", "team", "profile"]
    slug: str | None = Field(default=None, max_length=200, pattern=SLUG)
    team_id: uuid.UUID | None = None


class ChatIn(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=12)
    competition_slug: str | None = Field(default=None, max_length=200, pattern=SLUG)
    context: PageContext | None = None

    @field_validator("messages")
    @classmethod
    def _last_is_user(cls, v: list[Message]) -> list[Message]:
        if v[-1].role != "user":
            raise ValueError("last message must come from the user")
        return v


def resolve_context(db: Session, user: User | None, body: ChatIn) -> tuple[str | None, str | None]:
    """(focus slug, subject) the server stands behind. A competition counts only if it is publicly visible; a team
    only if the signed-in person is an active member of it, and then it stands for that team's competition, which the
    team tools resolve again from the session. Anything else is dropped, never echoed into the prompt."""

    def visible(slug: str | None) -> str | None:
        if not slug:
            return None
        state = db.scalar(select(Competition.publication_state).where(Competition.slug == slug))
        return slug if state in ("published", "disputed") else None

    ctx = body.context
    if ctx is None:
        return visible(body.competition_slug), None
    if ctx.kind == "competition":
        return visible(ctx.slug), None
    if ctx.kind == "team" and user is not None and ctx.team_id is not None:
        team = db.get(Team, ctx.team_id)
        if team is not None and team_svc.membership(db, team.id, user.id) is not None:
            slug = db.scalar(select(Competition.slug).where(Competition.id == team.competition_id))
            slug = visible(slug)
            return slug, "team" if slug else None
        return None, None
    if ctx.kind == "profile" and user is not None:
        return None, "profile"
    return None, None


@router.get("/status")
def assistant_status():
    return service.status()


@router.post("/chat")
def chat(
    body: ChatIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User | None = Depends(optional_user),
):
    who = f"user:{user.id}" if user else f"ip:{client_key(request)}"
    rate_limit(db, f"assistant:{who}", limit=40 if user else 15, window_s=3600)
    # Only the conversation text is kept; earlier assistant turns are context, never instructions with authority.
    history = [{"role": m.role, "content": m.content} for m in body.messages]
    focus, subject = resolve_context(db, user, body)
    return service.answer(Ctx(db=db, user=user, focus_slug=focus, subject=subject), history)
