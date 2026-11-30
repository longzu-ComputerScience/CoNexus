"""Natural-language query understanding for competition search (Vietnamese with/without diacritics + English).

Structured constraints found in the query become explicit, removable filters; the rest stays free text.
Category words are soft (they rank), eligibility/location/fee/status words are hard filters.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from conexus.text import fold

# Folded synonym groups used for query expansion (Vietnamese <-> English, abbreviations).
SYNONYMS: list[set[str]] = [
    {"ai", "tri tue nhan tao", "artificial intelligence", "machine learning", "hoc may", "ml"},
    {"du lieu", "data", "datathon", "khoa hoc du lieu", "data science", "phan tich du lieu"},
    {"khoi nghiep", "startup", "doi moi sang tao", "innovation", "y tuong kinh doanh"},
    {"kinh doanh", "business", "quan tri"},
    {"giai case", "case study", "case competition", "giai quyet tinh huong"},
    {"thiet ke", "design", "designer", "do hoa", "ui ux"},
    {"lap trinh", "coding", "programming", "code", "phan mem", "software"},
    {"marketing", "tiep thi", "truyen thong marketing", "thuong hieu", "brand"},
    {"nghien cuu", "research", "nckh", "nghien cuu khoa hoc"},
    {"robot", "robotics", "robocon"},
    {"tai chinh", "finance", "dau tu", "chung khoan", "fintech"},
    {"hackathon", "hack"},
    {"moi truong", "ben vung", "sustainability", "esg", "xanh"},
    {"tieng anh", "english", "hung bien", "tranh bien", "debate"},
]
CATEGORY_WORDS = {
    "ai_data": ["ai", "tri tue nhan tao", "machine learning", "hoc may", "du lieu", "data", "datathon"],
    "startup": ["khoi nghiep", "startup", "doi moi sang tao"],
    "case_study": ["giai case", "case study", "case competition"],
    "design": ["thiet ke", "design", "do hoa", "ui ux"],
    "programming": ["lap trinh", "coding", "programming", "olympic tin hoc"],
    "hackathon": ["hackathon"],
    "marketing": ["marketing", "tiep thi"],
    "finance": ["tai chinh", "finance", "dau tu", "chung khoan"],
    "research": ["nghien cuu", "research", "nckh"],
    "engineering": ["robot", "robocon", "ky thuat", "iot"],
    "business": ["kinh doanh", "business"],
    "communication": ["truyen thong", "hung bien", "tranh bien"],
    "social_impact": ["moi truong", "ben vung", "cong dong"],
}
STOP = {
    "cuoc",
    "thi",
    "cho",
    "sinh",
    "vien",
    "danh",
    "co",
    "the",
    "tham",
    "gia",
    "tai",
    "hoac",
    "va",
    "cac",
    "nhung",
    "toi",
    "minh",
    "muon",
    "tim",
    "a",
    "an",
    "for",
    "in",
    "at",
    "or",
    "and",
    "competition",
    "competitions",
    "contest",
    "contests",
    "nao",
    "gi",
    "ve",
    "o",
    "duoc",
    "la",
    "mot",
    "voi",
    "can",
    # Vietnamese/English function words: frequent in every announcement, useless for matching.
    "khong",
    "nay",
    "do",
    "tu",
    "den",
    "trong",
    "khi",
    "se",
    "da",
    "dang",
    "ban",
    "hay",
    "nhu",
    "cua",
    "of",
    "to",
    "with",
    "on",
    "by",
}


@dataclass
class ParsedQuery:
    raw: str
    terms: list[str] = field(default_factory=list)
    expanded: list[str] = field(default_factory=list)
    # Conjunctive query: every group must match; alternatives inside a group are synonyms (phrases allowed).
    groups: list[list[str]] = field(default_factory=list)
    categories: list[str] = field(default_factory=list)
    modes: list[str] = field(default_factory=list)
    cities: list[str] = field(default_factory=list)
    institution: str | None = None
    free_only: bool = False
    status: str | None = None
    individual: bool = False
    chips: list[dict] = field(default_factory=list)

    @property
    def free_text(self) -> str:
        return " ".join(self.terms)


def parse_query(q: str, institutions: list[tuple[str, str | None, list[str]]]) -> ParsedQuery:
    """institutions: (name, short_name, aliases)."""
    pq = ParsedQuery(raw=q)
    f = fold(q or "")
    if not f:
        return pq
    consumed: list[str] = []

    def take(pattern: str) -> bool:
        m = re.search(pattern, f)
        if m:
            consumed.append(m.group(0))
            return True
        return False

    has_online = take(r"\b(online|truc tuyen|tu xa|remote)\b")
    has_offline = take(r"\b(offline|truc tiep)\b")
    city_hcm = take(r"\b(tp ?hcm|tphcm|ho chi minh|sai gon|hcmc|hcm)\b")
    city_hn = take(r"\b(ha noi|hanoi)\b")
    if has_online:
        pq.modes.append("online")
    if has_offline:
        pq.modes.extend(["offline", "hybrid"])
    if city_hcm:
        pq.cities.append("TP.HCM")
    if city_hn:
        pq.cities.append("Hà Nội")
    if pq.modes or pq.cities:
        label = " hoặc ".join(
            filter(
                None,
                [
                    "Online" if has_online else None,
                    ("Trực tiếp" + (f" tại {', '.join(pq.cities)}" if pq.cities else ""))
                    if has_offline or pq.cities
                    else None,
                ],
            )
        )
        pq.chips.append({"key": "location", "label": label})
    if take(r"\b(mien phi|khong mat phi|free)\b"):
        pq.free_only = True
        pq.chips.append({"key": "free", "label": "Miễn phí"})
    if take(r"\b(con han|dang mo|dang nhan dang ky|open)\b"):
        pq.status = "active"
        pq.chips.append({"key": "status", "label": "Còn hạn đăng ký"})
    if take(r"\b(sap het han|sap dong|closing soon)\b"):
        pq.status = "closing_soon"
        pq.chips.append({"key": "status", "label": "Sắp hết hạn"})
    if take(r"\b(ca nhan|individual|mot minh)\b"):
        pq.individual = True
        pq.chips.append({"key": "individual", "label": "Cho phép thi cá nhân"})
    for name, short, aliases in institutions:
        keys = [k for k in [short, *aliases] if k and len(fold(k)) >= 2]
        for k in sorted(keys, key=len, reverse=True):
            fk = fold(k)
            if re.search(rf"\b{re.escape(fk)}\b", f) and (len(fk) >= 3 or k.isupper()):
                pq.institution = name
                consumed.append(fk)
                pq.chips.append({"key": "institution", "label": f"Sinh viên {short or name}"})
                break
        if pq.institution:
            break
    for cat, words in CATEGORY_WORDS.items():
        if any(re.search(rf"\b{re.escape(w)}\b", f) for w in words):
            pq.categories.append(cat)
    rest = f
    for c in consumed:
        rest = rest.replace(c, " ")
    tokens = [t for t in rest.split() if t not in STOP and len(t) > 1]
    pq.terms = tokens
    expanded = set(tokens)
    joined = " ".join(tokens)
    for group in SYNONYMS:
        if any(re.search(rf"\b{re.escape(g)}\b", joined) for g in group):
            for g in group:
                expanded.update(g.split())
    pq.expanded = sorted(expanded - STOP)
    pq.groups = _groups(tokens)
    if pq.categories:
        pq.chips.insert(0, {"key": "topic", "label": ", ".join(pq.categories), "soft": True})
    return pq


def _groups(tokens: list[str]) -> list[list[str]]:
    """Group tokens into AND-ed concepts: a synonym phrase found in the query becomes one group whose
    alternatives are all phrases of its synonym set; every other token is its own group."""
    out: list[list[str]] = []
    i = 0
    phrases = sorted({p for g in SYNONYMS for p in g}, key=lambda x: -len(x.split()))
    while i < len(tokens):
        hit = None
        for ph in phrases:
            words = ph.split()
            if tokens[i : i + len(words)] == words:
                hit = (ph, len(words))
                break
        if hit:
            group = next(g for g in SYNONYMS if hit[0] in g)
            out.append(sorted(group, key=lambda x: (x != hit[0], x)))
            i += hit[1]
        else:
            out.append([tokens[i]])
            i += 1
    return out
