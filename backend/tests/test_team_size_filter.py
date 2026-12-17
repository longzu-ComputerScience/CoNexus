import uuid
from collections import Counter

import pytest

from conexus.competitions.service import refresh_search
from conexus.models import Competition


@pytest.fixture
def sizes(db):
    prefix = f"sizes{uuid.uuid4().hex[:8]}"
    combinations = [
        (None, None, False),
        (None, None, True),
        (1, 1, True),
        (1, 5, False),
        (2, 4, False),
        (3, None, False),
        (None, 4, False),
        (3, 5, True),
    ]
    competitions = []
    for i, (minimum, maximum, solo) in enumerate(combinations):
        competition = Competition(
            slug=f"{prefix}-{i}",
            title=f"{prefix} {i}",
            data_origin="moderator",
            publication_state="published",
            categories=["startup"],
            participation_mode="online",
            fee_vnd=0,
            team_min=minimum,
            team_max=maximum,
            solo_allowed=solo,
        )
        competitions.append(competition)
        db.add(competition)
        db.flush()
        refresh_search(db, competition, with_embedding=False)
    db.commit()
    yield prefix
    for competition in competitions:
        db.delete(competition)
    db.commit()


@pytest.mark.parametrize(
    ("size", "expected"),
    [
        (None, range(8)),
        ("1", [2, 3, 6, 7]),
        ("2", [3, 4, 6]),
        ("3", [3, 4, 5, 6, 7]),
        ("4", [3, 4, 5, 6, 7]),
        ("5", [3, 5, 7]),
        ("unknown", [0, 1]),
    ],
)
def test_team_size_results(anon, sizes, size, expected):
    params = {"status": "all", "q": sizes, "category": "startup", "mode": "online", "free": "true"}
    if size is not None:
        params["team_size"] = size
    response = anon.get("/api/competitions", params=params)
    assert response.status_code == 200, response.text
    payload = response.json()
    assert {item["slug"] for item in payload["items"]} == {f"{sizes}-{i}" for i in expected}
    browse = {"status": "all", "mode": "online", "free": "true", "page_size": 50}
    if size is not None:
        browse["team_size"] = size
    unqueried = anon.get("/api/competitions", params=browse).json()
    items = list(unqueried["items"])
    for page in range(2, (unqueried["total"] + 49) // 50 + 1):
        items.extend(anon.get("/api/competitions", params={**browse, "page": page}).json()["items"])
    assert unqueried["total"] == len(items)
    assert unqueried["category_counts"] == Counter(category for item in items for category in item["categories"])


def test_natural_language_individual_filter(anon, sizes):
    response = anon.get("/api/competitions", params={"status": "all", "q": f"{sizes} thi cá nhân"})
    assert response.status_code == 200, response.text
    assert {item["slug"] for item in response.json()["items"]} == {f"{sizes}-{i}" for i in (2, 3, 6, 7)}


@pytest.mark.parametrize("size", ["abc", "0", "21"])
def test_invalid_team_size(anon, size):
    assert anon.get("/api/competitions", params={"team_size": size}).status_code == 422
