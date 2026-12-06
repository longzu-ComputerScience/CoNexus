"""Quality of the competition records as they are now (read-only).

    python -m eval.data_audit [--out data_audit.json]

Coverage of the facts a student decides on, freshness of the source check, calls already closed, possible duplicate
editions, registration links, where records come from, and cover images. Registration links are not requested here
(no network): "present" is not "working".
"""

from __future__ import annotations

import argparse
from collections import Counter
from datetime import timedelta

from sqlalchemy import func, select

from conexus.cli import poster_counts
from conexus.competitions.status import local_now, status_of
from conexus.db import session_factory, utcnow
from conexus.models import Competition, EligibilityRule, ReviewItem, Source, SourceDocument
from eval.common import write_result

CORE = {
    "registration_deadline_on": "hạn đăng ký",
    "registration_url": "link đăng ký",
    "participation_mode": "hình thức",
    "team_max": "quy mô đội",
    "fee_vnd": "lệ phí",
    "prize_text": "giải thưởng",
    "organizer_name": "ban tổ chức",
    "official_url": "trang chính thức",
    "rules_url": "thể lệ",
    "target_participants": "đối tượng",
    "deliverables": "sản phẩm dự thi",
    "judging_criteria": "tiêu chí chấm",
}


def main(argv: list[str] | None = None) -> dict:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data_audit.json")
    args = ap.parse_args(argv)
    now = utcnow()
    with session_factory()() as db:
        everything = db.scalars(select(Competition)).all()
        live = [c for c in everything if c.publication_state in ("published", "disputed")]
        n = len(live)
        coverage = {
            label: {"present": sum(1 for c in live if getattr(c, col, None) not in (None, "", [], "unknown")), "of": n}
            for col, label in CORE.items()
            if hasattr(Competition, col)
        }
        from conexus.competitions.awards import award_tiers

        for label, present in (
            ("tổng quan có nguồn", lambda c: bool(c.overview)),
            ("giải có hạng", lambda c: bool(award_tiers(c.prize_text))),
            ("có đường đăng ký theo đối tượng hoặc chung", lambda c: bool(c.entry_forms or c.registration_url)),
            ("hướng dẫn theo mốc", lambda c: any(r.instructions for r in c.rounds)),
        ):
            coverage[label] = {"present": sum(present(c) for c in live), "of": n}
        with_rules = set(db.scalars(select(EligibilityRule.competition_id).distinct()))
        coverage["điều kiện (luật có cấu trúc)"] = {"present": sum(1 for c in live if c.id in with_rules), "of": n}
        statuses = Counter(status_of(c) for c in live)
        ages = [(now - c.last_checked_at).days for c in live if c.last_checked_at]
        series = Counter((c.series_key, c.edition_year) for c in live if c.series_key)
        same_series = Counter(c.series_key for c in live if c.series_key)
        docs_per_comp = dict(
            db.execute(
                select(SourceDocument.competition_id, func.count())
                .where(SourceDocument.competition_id.isnot(None))
                .group_by(SourceDocument.competition_id)
            ).all()
        )
        reliability = Counter()
        for c in live:
            rel = db.scalars(
                select(Source.reliability)
                .join(SourceDocument, SourceDocument.source_id == Source.id)
                .where(SourceDocument.competition_id == c.id)
                .distinct()
            ).all()
            reliability[
                "official_or_semi"
                if {"official", "semi_official"} & set(rel)
                else "aggregator_only"
                if rel
                else "no_source_document"
            ] += 1
        result = {
            "as_of": local_now().isoformat(timespec="minutes"),
            "competitions": {
                "total": len(everything),
                "live": n,
                "by_state": dict(Counter(c.publication_state for c in everything)),
            },
            "live_by_status": dict(statuses),
            "live_closed_or_ended": statuses["closed"] + statuses["ended"],
            "coverage": coverage,
            "freshness_days_since_check": {
                "checked": len(ages),
                "median": sorted(ages)[len(ages) // 2] if ages else None,
                "over_14_days": sum(1 for a in ages if a > 14),
            },
            "possible_duplicate_editions": sum(1 for k, v in series.items() if v > 1),
            "series_with_several_editions_live": sum(1 for v in same_series.values() if v > 1),
            "source_documents_per_live_competition": {
                "one": sum(1 for c in live if docs_per_comp.get(c.id, 0) == 1),
                "several": sum(1 for c in live if docs_per_comp.get(c.id, 0) > 1),
                "none": sum(1 for c in live if docs_per_comp.get(c.id, 0) == 0),
            },
            "live_by_best_source": dict(reliability),
            "registration_links": {
                "present": sum(1 for c in live if c.registration_url),
                "checked_for_reachability": False,
            },
            "review_items_open": dict(
                db.execute(
                    select(ReviewItem.kind, func.count()).where(ReviewItem.status == "open").group_by(ReviewItem.kind)
                ).all()
            ),
            "sources": dict(db.execute(select(Source.status, func.count()).group_by(Source.status)).all()),
            "posters": poster_counts(db),
            "stale_threshold_days": timedelta(days=14).days,
        }
    write_result(args.out, result)
    print({k: v for k, v in result.items() if k not in ("coverage",)})
    for k, v in result["coverage"].items():
        print(f"  {k:28} {v['present']}/{v['of']}")
    return result


if __name__ == "__main__":
    main()
