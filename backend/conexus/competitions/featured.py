"""Competitions an admin pinned to the top of Discover ("Cuộc thi nổi bật").

A pin is an editorial choice, kept apart from search, filters and personal suggestions: Discover shows the pinned
competitions above everything else only while browsing, and leaves them out of the list and the suggestions below so a
card never appears twice. A pin never makes anything public: only published (or disputed, still shown) competitions
are featured, so a competition sent back to review or archived drops out at once while its pin waits for an admin.
The status and the registration actions come from the deadline as for any other card.
"""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from conexus.models import Competition
from conexus.models.competitions import PUBLIC_STATES

# One row of cards on the widest layout; a wider promotion stops being a highlight.
MAX_PINNED = 3


def pinned(db: Session) -> list[Competition]:
    """Public pinned competitions, the most recently pinned first."""
    return list(
        db.scalars(
            select(Competition)
            .where(Competition.pinned_at.is_not(None), Competition.publication_state.in_(PUBLIC_STATES))
            .order_by(Competition.pinned_at.desc(), Competition.id)
            .limit(MAX_PINNED)
        )
    )
