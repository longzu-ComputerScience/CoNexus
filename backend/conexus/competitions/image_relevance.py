"""Is a candidate cover image likely to be the competition's poster? Metadata only.

This never downloads the image and never sends it anywhere: it reads the image URL, the page it came from and how
many competitions share it. It ranks the moderator's review work (likely posters first, generic thumbnails flagged);
it does not decide whether the image may be shown, which is a separate question (image_rights).

Signals, each from the real candidates in the corpus (see docs/evaluation.md):
* a URL shared by several competitions is the site's default thumbnail (youth.com.vn/images/thumbnail.png);
* file names such as logo, icon, favicon, default, thumbnail, placeholder are site furniture;
* camera file names (DSC01234, IMG_1234) on a news site are event photos, not posters;
* "poster", "banner", "kv" (key visual) or the competition's own name in the file name point to a poster;
* "Gemini generated image" and the like are illustrations made with AI, never the organiser's poster;
* Canva's default name ("Thiết kế chưa có tên", "Untitled design") marks a designed graphic, usually the poster or
  a cover the listing site made for it ("anh-ybox" is the latter);
* a name repeated with a running number across competitions ("<design>-16", "-18", "-19") is one design file an editor
  keeps exporting covers from, the same evidence as Canva's default name (7 of 7 seen on 2026-12-17 were posters);
* an image path dated years before the competition's edition is probably a previous edition's poster.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from urllib.parse import unquote, urlparse

KINDS = ("likely_poster", "possible_poster", "event_photo", "ai_generated", "site_default", "unknown")

_FURNITURE = re.compile(
    r"(^|[-_./])(logo|icon|favicon|default|thumbnail|placeholder|no-?image|og-?image|share)([-_./]|$)", re.I
)
_CAMERA = re.compile(r"(^|[-_/])(dsc|dscf|img|imgp|pxl|dji)[-_]?\d{3,}", re.I)
_POSTER = re.compile(
    r"(poster|banner|key-?visual|(^|[-_])kv([-_]|$)|backdrop|cover|announce|thong-?bao|phat-?dong)", re.I
)
# Matched against the file name folded to lowercase ASCII without separators.
_GENERATED = re.compile(r"geminigenerated|chatgptimage|dalle|midjourney|aigenerated")
_DESIGNED = re.compile(r"thietkechuacoten|untitleddesign|canva")
_AGGREGATOR_MADE = re.compile(r"anhybox")
_UPLOAD_STAMP = re.compile(r"^(?:\d{10,}-)+")
_RUNNING_NUMBER = re.compile(r"[-_ ]?\(?\d{1,3}\)?$")
SERIES_MIN = 3  # two equal names happen by chance ("ybox-anh-tieu-chuan" was once a poster, once an AI illustration)
_YEAR_PATH = re.compile(r"/(20\d\d)/(\d{1,2})/")


@dataclass
class Assessment:
    kind: str
    reasons: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {"kind": self.kind, "reasons": self.reasons}


def _fold(text: str) -> str:
    text = unicodedata.normalize("NFKD", text.replace("đ", "d").replace("Đ", "D"))
    return re.sub(r"[^a-z0-9]+", "-", "".join(ch for ch in text if not unicodedata.combining(ch)).lower()).strip("-")


def design_series(image_url: str) -> str:
    """Host and file name without the upload stamp and running number: equal for exports of one design file."""
    at = urlparse(image_url)
    name = unquote(at.path).rsplit("/", 1)[-1].rsplit(".", 1)[0]
    return f"{at.hostname}/{_RUNNING_NUMBER.sub('', _UPLOAD_STAMP.sub('', name))}"


def series_size(image_url: str, others: list[str]) -> int:
    """How many different images, this one included, come from the same design file."""
    mine = design_series(image_url)
    return len({u for u in (*others, image_url) if design_series(u) == mine})


def assess(
    image_url: str,
    *,
    title: str = "",
    edition_year: int | None = None,
    shared_by: int = 1,
    page_reliability: str | None = None,
    series: int = 1,
) -> Assessment:
    path = unquote(urlparse(image_url).path)
    name = path.rsplit("/", 1)[-1]
    reasons: list[str] = []
    if shared_by > 1:
        return Assessment("site_default", [f"cùng một ảnh dùng cho {shared_by} cuộc thi"])
    if _FURNITURE.search(name):
        return Assessment("site_default", ["tên tệp giống ảnh chung của website (logo, thumbnail…)"])
    compact = _fold(name).replace("-", "")
    if _GENERATED.search(compact):
        return Assessment("ai_generated", ["tên tệp cho thấy ảnh tạo bằng AI: không phải poster chính thức"])
    if _CAMERA.search(name):
        reasons.append("tên tệp của máy ảnh: thường là ảnh chụp sự kiện")
        if page_reliability in (None, "aggregator", "community"):
            return Assessment("event_photo", reasons)
    stale = False
    if edition_year and (m := _YEAR_PATH.search(path)) and int(m.group(1)) < edition_year - 1:
        stale = True
        reasons.append(f"ảnh đăng năm {m.group(1)}, cuộc thi năm {edition_year}")
    words = [w for w in _fold(title).split("-") if len(w) >= 4 and not w.isdigit()]
    folded = _fold(name)
    hits = [w for w in words if w in folded]
    if _POSTER.search(name):
        reasons.append("tên tệp có dấu hiệu poster")
    if _DESIGNED.search(compact):
        reasons.append("ảnh thiết kế (Canva), thường là poster hoặc ảnh bìa")
    elif series >= SERIES_MIN:
        reasons.append(f"một trong {series} ảnh xuất từ cùng một tệp thiết kế, thường là poster hoặc ảnh bìa")
    if _AGGREGATOR_MADE.search(compact):
        reasons.append("ảnh do trang tổng hợp tự làm, không phải của ban tổ chức")
    if hits:
        reasons.append("tên tệp chứa tên cuộc thi: " + ", ".join(hits[:3]))
    if stale:
        return Assessment("possible_poster", reasons)
    if _POSTER.search(name) or len(hits) >= 1:
        return Assessment("likely_poster", reasons)
    if reasons:
        return Assessment("possible_poster", reasons)
    return Assessment("unknown", ["không có tín hiệu trong địa chỉ ảnh; cần xem ảnh"])
