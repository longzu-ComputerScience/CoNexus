"""Poster-candidate filtering on the labelled declared images (eval/gold/image_candidates.yaml).

    python -m eval.images

Compares keeping every declared image (the behaviour before 2026-12-03) with the URL rules in ingestion/parse.py,
and reports, for information only, what an extra pixel-size rule (a large 3:2 camera photo) would add; that rule
needs the image downloaded, which the pipeline does not do. Figures come from the set the rules were derived on.
"""

from __future__ import annotations

from urllib.parse import urlsplit

from conexus.ingestion.parse import _NOT_A_POSTER
from eval.common import load_gold, write_result


def scores(kept: list[dict], total_posters: int) -> dict:
    tp = sum(1 for c in kept if c["label"] == "poster")
    return {
        "kept": len(kept),
        "precision": round(tp / len(kept), 3) if kept else None,
        "recall": round(tp / total_posters, 3),
    }


def main() -> None:
    cands = load_gold("image_candidates.yaml")["candidates"]
    posters = sum(1 for c in cands if c["label"] == "poster")
    url_rule = [c for c in cands if not _NOT_A_POSTER.search(urlsplit(c["url"]).path)]
    camera = [c for c in url_rule if not (c["width"] >= 2000 and abs(c["width"] / c["height"] - 1.5) < 0.02)]
    rest = [c["label"] for c in camera if c["label"] != "poster"]
    out = {
        "candidates": len(cands),
        "posters": posters,
        "keep_all": scores(cands, posters),
        "url_rules": scores(url_rule, posters),
        "url_rules_plus_camera_photo_size": scores(camera, posters),
        "remaining_non_posters": {k: rest.count(k) for k in sorted(set(rest))},
    }
    print(out)
    print("wrote", write_result("images.json", out))


if __name__ == "__main__":
    main()
