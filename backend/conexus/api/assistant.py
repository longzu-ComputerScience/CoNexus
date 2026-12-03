"""Assistant endpoint. Anonymous visitors can search; personal tools need a session."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from conexus.api.deps import optional_user
from conexus.assistant import service
from conexus.assistant.tools import Ctx
from conexus.db import get_db
from conexus.models import User
from conexus.security import rate_limit

router = APIRouter(prefix="/api/assistant", tags=["assistant"])


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class ChatIn(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=12)
    competition_slug: str | None = Field(default=None, max_length=200)

    @field_validator("messages")
    @classmethod
    def _last_is_user(cls, v: list[Message]) -> list[Message]:
        if v[-1].role != "user":
            raise ValueError("last message must come from the user")
        return v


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
    who = f"user:{user.id}" if user else f"ip:{request.client.host if request.client else 'unknown'}"
    rate_limit(db, f"assistant:{who}", limit=40 if user else 15, window_s=3600)
    # Only the conversation text is kept; earlier assistant turns are context, never instructions with authority.
    history = [{"role": m.role, "content": m.content} for m in body.messages]
    return service.answer(Ctx(db=db, user=user, focus_slug=body.competition_slug), history)
