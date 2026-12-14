import hashlib
import json
from datetime import timedelta

import pytest

from conexus.ingestion.extract import Extraction
from conexus.ingestion.fetch import FetchError
from eval.common import load_gold
from eval.fields import predictions, run, sample, verdict


def test_known_cases_and_syndicated_announcements_are_development_only():
    gold = load_gold("fields_20261214.yaml")
    docs = sample(gold, "development")["documents"]
    assert len(docs) == 42
    archived = sample(gold, "archive")["documents"]
    assert len(archived) == 17
    assert all(d["sha256"] == d["archive_sha256"] for d in archived)
    assert len(sample(gold, "development")["documents"]) == 42
    assert len({d["event"] for d in docs}) == 38
    assert all(d["fields"].keys() == predictions(Extraction()).keys() for d in docs)
    # The training cutoff (December 6) still permits later entries.
    deadlines = [d["fields"]["entry_deadline"] for d in docs if d["event"] == "khong-mot-minh-2026"]
    assert deadlines == ["2026-12-21"] * 2
    women = next(d["fields"] for d in docs if d["event"] == "women-biosphere-2027")
    assert (women["entry_deadline"], women["submission_deadline"]) == ("2027-01-20", "2027-01-21")
    with pytest.raises(ValueError, match="No frozen"):
        sample(gold, "heldout")


def test_future_split_rejects_overlapping_dates_events_and_sources():
    gold = load_gold("fields_20261214.yaml")
    dev = gold["development"]
    one, two = dev["documents"][:2]
    gold["development"] = {**dev, "documents": [one]}
    hold = gold["heldout"] = {**dev, "documents": [two]}
    with pytest.raises(ValueError, match="after development"):
        sample(gold, "heldout")
    hold["collected_on"] += timedelta(days=1)
    assert sample(gold, "heldout") == hold
    for key in ("event", "sha256", "url"):
        hold["documents"] = [{**two, key: one[key]}]
        with pytest.raises(ValueError, match="overlap"):
            sample(gold, "heldout")


def test_missing_input_ends_evaluation_without_a_partial_score(tmp_path, monkeypatch):
    from conexus.config import get_settings

    monkeypatch.setattr(get_settings(), "fetch_cache_dir", str(tmp_path))
    with pytest.raises(FetchError, match="replay"):
        run(load_gold("fields_20261214.yaml"), "development")
    assert not list(tmp_path.iterdir())

    gold = load_gold("fields_20261214.yaml")
    first = gold["development"]["documents"][0]
    key = hashlib.sha256(first["url"].encode()).hexdigest()
    base = tmp_path / key[:2]
    base.mkdir()
    metadata = {"final_url": first["url"], "content_type": "text/html", "status": 200}
    (base / f"{key}.json").write_text(json.dumps(metadata), encoding="utf-8")
    (base / f"{key}.bin").write_bytes(b"truncated")
    with pytest.raises(ValueError, match="Unverified replay input"):
        run(gold, "development")


def test_false_is_a_label_and_separate_milestones_are_not_registration_deadlines():
    assert verdict("solo", False, None) == "missed"
    assert verdict("solo", None, False) == "invented"
    assert verdict("solo", False, False) == "correct"
    sample_event = load_gold("fields_20261214.yaml")["development"]["documents"]
    fields = next(d["fields"] for d in sample_event if d["event"] == "all-around-the-world-2026")
    ex = Extraction(rounds=[{"kind": "submission", "ends_on": fields["submission_deadline"]}])
    result = predictions(ex)
    assert result["submission_deadline"] == "2026-12-17"
    assert result["entry_deadline"] is None


def test_result_writing_is_exclusive_and_semantic_reuse_never_builds_a_client(tmp_path, monkeypatch):
    from eval import common, llm_extract, semantic_dossier

    monkeypatch.setattr(common, "RESULTS", tmp_path)
    immutable = common.write_result("fixture.json", {"rows": []}, exclusive=True)
    with pytest.raises(FileExistsError):
        common.write_result("fixture.json", {"rows": ["replaced"]}, exclusive=True)
    assert json.loads(immutable.read_text()) == {"rows": []}

    def fail(*args):
        pytest.fail("model access during replay")

    monkeypatch.setattr(semantic_dossier, "build", fail)
    monkeypatch.setattr(llm_extract, "build", fail)
    with pytest.raises(SystemExit):
        llm_extract.main([])
    monkeypatch.setattr(semantic_dossier, "cached", lambda url: (_ for _ in ()).throw(FetchError("missing")))
    replay = semantic_dossier.main(["--split", "heldout", "--reuse", str(immutable)])
    assert replay["usage"]["calls"] == 0 and replay["errors"]
