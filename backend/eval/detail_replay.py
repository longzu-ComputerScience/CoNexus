"""Replay new detail fields on unchanged cached public documents; default to a rolled-back preview."""

import argparse
from collections import Counter

from sqlalchemy import select
from sqlalchemy.engine import make_url

from conexus.config import get_settings
from conexus.db import session_factory
from conexus.ingestion.pipeline import _institutions
from conexus.ingestion.replay import replay_detail
from conexus.models import Competition


def run(apply: bool) -> Counter:
    url = make_url(get_settings().database_url)
    if url.host not in ("localhost", "127.0.0.1", "::1") or url.database != "conexus":
        raise SystemExit("This replay requires the local conexus database.")
    stats = Counter()
    with session_factory()() as db:
        query = select(Competition).where(Competition.publication_state.in_(("published", "disputed")))
        institutions = _institutions(db)
        for c in db.scalars(query.order_by(Competition.id).with_for_update()):
            stats.update(replay_detail(db, c, institutions, apply=apply))
        if apply:
            db.commit()
        else:
            db.rollback()
    return stats


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    print(dict(run(args.apply)))
