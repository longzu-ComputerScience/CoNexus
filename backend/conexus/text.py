"""Text normalisation shared by search, extraction and entity resolution (Vietnamese + English)."""

import re
import unicodedata

_WS = re.compile(r"\s+")
_NON_WORD = re.compile(r"[^\w\s]", re.UNICODE)


def strip_diacritics(text: str) -> str:
    """'Cuộc thi Đổi mới' -> 'Cuoc thi Doi moi'. đ/Đ are not decomposed by NFD, so map them explicitly."""
    text = text.replace("đ", "d").replace("Đ", "D")
    decomposed = unicodedata.normalize("NFD", text)
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")


def fold(text: str) -> str:
    """Lowercase, diacritic-free, punctuation-free, single-spaced form used for matching."""
    text = strip_diacritics(unicodedata.normalize("NFC", text)).lower()
    text = _NON_WORD.sub(" ", text)
    return _WS.sub(" ", text).strip()


def nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


def squash_ws(text: str) -> str:
    return _WS.sub(" ", text).strip()


def slugify(text: str, max_len: int = 80) -> str:
    slug = fold(text).replace(" ", "-")
    # URLs stay ASCII: scripts without a Latin transliteration (e.g. Chinese) are dropped from the slug.
    slug = re.sub(r"[^a-z0-9-]", "", slug)
    slug = re.sub(r"-+", "-", slug).strip("-")
    return slug[:max_len].rstrip("-") or "item"


def contains_phrase(folded_text: str, folded_phrase: str) -> bool:
    """Whole-word phrase containment on folded strings."""
    if not folded_phrase:
        return False
    return re.search(rf"(?<!\w){re.escape(folded_phrase)}(?!\w)", folded_text) is not None


_KEEP_NON_WORD = re.compile(r"[^\w\s]", re.UNICODE)


def keep_norm(text: str) -> str:
    """Lowercase, punctuation-free text that keeps Vietnamese diacritics."""
    return _WS.sub(" ", _KEEP_NON_WORD.sub(" ", unicodedata.normalize("NFC", text).lower())).strip()


def is_accented(text: str) -> bool:
    return strip_diacritics(text) != text


class CueSet:
    """Weighted cue phrases matched diacritic-aware.

    Accented text is matched against the accented cue (so 'những' never matches 'nhúng'); unaccented text is
    matched against the folded cue only when that is unambiguous (ASCII cue or multi-syllable cue). Cues starting
    with '=' are case-sensitive exact tokens on the original text (e.g. '=AI', because 'ai' means 'who').
    """

    def __init__(self, cues: list[tuple[str, float]]):
        self.cues = []
        for cue, w in cues:
            if cue.startswith("="):
                self.cues.append((cue, w, cue[1:], None, True, True))
                continue
            k, f = keep_norm(cue), fold(cue)
            self.cues.append((cue, w, k, f, k == f, len(f.split()) >= 2))

    def hits(self, raw: str, keep: str, folded: str, accented: bool) -> list[tuple[str, float, int]]:
        out = []
        for cue, w, k, f, ascii_cue, multi in self.cues:
            if f is None:
                n = len(re.findall(rf"(?<![\w]){re.escape(k)}(?![\w])", raw))
            elif accented:
                n = len(re.findall(rf"(?<!\w){re.escape(k)}(?!\w)", keep))
            elif ascii_cue or multi:
                n = len(re.findall(rf"(?<!\w){re.escape(f)}(?!\w)", folded))
            else:
                n = 0
            if n:
                out.append((cue, w, n))
        return out
