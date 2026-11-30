"""Visibility rules shared by every endpoint that exposes another user's data."""

from __future__ import annotations

import uuid

from sqlalchemy import and_, exists, or_, select
from sqlalchemy.orm import Session, aliased

from conexus.models import Block, Connection, Profile, TeamMember, User


def is_blocked(db: Session, a: uuid.UUID, b: uuid.UUID) -> bool:
    return bool(
        db.scalar(
            select(
                exists().where(
                    or_(
                        and_(Block.blocker_id == a, Block.blocked_id == b),
                        and_(Block.blocker_id == b, Block.blocked_id == a),
                    )
                )
            )
        )
    )


def share_active_team(db: Session, a: uuid.UUID, b: uuid.UUID) -> bool:
    m1, m2 = aliased(TeamMember), aliased(TeamMember)
    return bool(
        db.scalar(
            select(
                exists().where(
                    m1.team_id == m2.team_id,
                    m1.user_id == a,
                    m2.user_id == b,
                    m1.status == "active",
                    m2.status == "active",
                )
            )
        )
    )


def connected(db: Session, a: uuid.UUID, b: uuid.UUID) -> bool:
    return bool(
        db.scalar(
            select(
                exists().where(
                    Connection.status == "accepted",
                    or_(
                        and_(Connection.requester_id == a, Connection.addressee_id == b),
                        and_(Connection.requester_id == b, Connection.addressee_id == a),
                    ),
                )
            )
        )
    )


def can_view_profile(db: Session, viewer: User | None, profile: Profile) -> bool:
    if viewer is not None and viewer.id == profile.user_id:
        return True
    if viewer is not None and is_blocked(db, viewer.id, profile.user_id):
        return False
    if profile.visibility == "public":
        return True
    if profile.visibility == "members":
        return viewer is not None
    # Hidden profiles stay visible to people already working with the user.
    return viewer is not None and (
        share_active_team(db, viewer.id, profile.user_id) or connected(db, viewer.id, profile.user_id)
    )


def can_view_contact(db: Session, viewer: User | None, target_id: uuid.UUID) -> bool:
    if viewer is None:
        return False
    if viewer.id == target_id:
        return True
    if is_blocked(db, viewer.id, target_id):
        return False
    return share_active_team(db, viewer.id, target_id) or connected(db, viewer.id, target_id)
