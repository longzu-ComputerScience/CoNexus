"""Skill taxonomy: loading, alias normalisation, dictionary matching and database synchronisation."""

from __future__ import annotations

import fnmatch
import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import yaml
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from conexus.text import fold, nfc, strip_diacritics

TAXONOMY_PATH = Path(__file__).parent / "data" / "taxonomy.yaml"

# Tokens whose punctuation carries meaning and would be destroyed by fold().
_TECH_TOKENS = [
    (re.compile(r"c\+\+", re.I), " cplusplus "),
    (re.compile(r"c#", re.I), " csharp "),
    (re.compile(r"(?<!\w)\.net\b", re.I), " dotnet "),
    (re.compile(r"\b(node|next|vue|react|express|nest|d3|chart)\.js\b", re.I), r" \1js "),
    (re.compile(r"\bui\s*/\s*ux\b", re.I), " ui ux "),
    (re.compile(r"\bci\s*/\s*cd\b", re.I), " ci cd "),
    (re.compile(r"\bhtml\s*/\s*css\b", re.I), " html css "),
    (re.compile(r"\bai\s*/\s*ps\b", re.I), " ai ps "),
]


def _tech(text: str) -> str:
    for pattern, repl in _TECH_TOKENS:
        text = pattern.sub(repl, text)
    return text


def normalize_term(text: str) -> str:
    """Diacritic-free normal form (used for ASCII aliases and unaccented input)."""
    return fold(_tech(text))


_NON_WORD = re.compile(r"[^\w\s]", re.UNICODE)


def normalize_keep(text: str) -> str:
    """Lowercase normal form that keeps Vietnamese diacritics ('toán' and 'toàn' stay distinct)."""
    text = _NON_WORD.sub(" ", nfc(_tech(text)).lower())
    return " ".join(text.split())


def has_diacritics(text: str) -> bool:
    return strip_diacritics(text) != text


@dataclass
class SkillDef:
    slug: str
    name_en: str
    name_vi: str | None
    domain: str
    kind: str
    parent: str | None
    aliases: list[str]
    signals: dict


@dataclass
class RoleDef:
    key: str
    name_en: str
    name_vi: str
    skills: dict[str, str]


@dataclass
class TopicDomain:
    key: str
    name_vi: str
    words: list[str]
    unless: list[str]
    role: str | None
    skills: dict[str, str]


@dataclass(frozen=True)
class Craft:
    """What an entry is, when the competition names it; see conexus/competitions/roles.py."""

    key: str
    name_vi: str
    words: tuple[str, ...]
    unless: tuple[str, ...]
    roles: tuple[str, ...]
    whole: bool
    only: frozenset[str]


@dataclass
class Taxonomy:
    version: str
    skills: dict[str, SkillDef]
    roles: dict[str, RoleDef]
    related: list[tuple[str, str, float]]
    children: dict[str, list[str]] = field(default_factory=dict)
    alias_index: dict[str, list[str]] = field(default_factory=dict)
    alias_index_vi: dict[str, list[str]] = field(default_factory=dict)
    package_index: dict[tuple[str, str], list[str]] = field(default_factory=dict)
    file_signals: list[tuple[str, str]] = field(default_factory=list)
    language_index: dict[str, list[str]] = field(default_factory=dict)
    blockers: set[str] = field(default_factory=set)
    topic_domains: list[TopicDomain] = field(default_factory=list)
    crafts: list[Craft] = field(default_factory=list)

    def ancestors(self, slug: str) -> list[str]:
        out, cur = [], self.skills[slug].parent
        while cur:
            out.append(cur)
            cur = self.skills[cur].parent
        return out

    def descendants(self, slug: str) -> list[str]:
        out, stack = [], list(self.children.get(slug, []))
        while stack:
            s = stack.pop()
            out.append(s)
            stack.extend(self.children.get(s, []))
        return out

    def skills_for_file(self, path: str) -> list[str]:
        name = path.rsplit("/", 1)[-1]
        hits = []
        for pattern, slug in self.file_signals:
            if fnmatch.fnmatch(path, pattern) or fnmatch.fnmatch(name, pattern):
                hits.append(slug)
        return hits


def _walk(node: dict, parent: str | None, domain: str | None, out: list[SkillDef]) -> None:
    dom = node.get("domain", domain)
    if dom is None:
        raise ValueError(f"skill {node['slug']} has no domain")
    out.append(
        SkillDef(
            slug=node["slug"],
            name_en=node["en"],
            name_vi=node.get("vi"),
            domain=dom,
            kind=node.get("kind", "area"),
            parent=parent,
            aliases=list(node.get("aliases", [])),
            signals=node.get("signals", {}),
        )
    )
    for child in node.get("children", []):
        _walk(child, node["slug"], dom, out)


_SINGLE_LETTER_ALIASES = {"r"}  # the R language; still needs an upper-case "R" in the text (case rule below)


def _min_alias_ok(alias_norm: str) -> bool:
    return len(alias_norm) >= 2 or alias_norm in _SINGLE_LETTER_ALIASES


@lru_cache
def load_taxonomy(path: Path = TAXONOMY_PATH) -> Taxonomy:
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    defs: list[SkillDef] = []
    for root in raw["skills"]:
        _walk(root, None, None, defs)
    skills: dict[str, SkillDef] = {}
    for d in defs:
        if d.slug in skills:
            raise ValueError(f"duplicate skill slug {d.slug}")
        skills[d.slug] = d
    roles = {
        r["key"]: RoleDef(key=r["key"], name_en=r["en"], name_vi=r["vi"], skills=dict(r["skills"]))
        for r in raw.get("roles", [])
    }
    for role in roles.values():
        for slug, importance in role.skills.items():
            if slug not in skills:
                raise ValueError(f"role {role.key} references unknown skill {slug}")
            if importance not in ("critical", "important", "nice"):
                raise ValueError(f"role {role.key}: bad importance {importance}")
    related = []
    for a, b, w in raw.get("related", []):
        if a not in skills or b not in skills:
            raise ValueError(f"related pair references unknown skill: {a}, {b}")
        related.append((a, b, float(w)))

    tax = Taxonomy(version=str(raw["version"]), skills=skills, roles=roles, related=related)
    for d in raw.get("topic_domains", []):
        dom = TopicDomain(
            key=d["key"],
            name_vi=d["vi"],
            words=list(d["words"]),
            unless=list(d.get("unless", [])),
            role=d.get("role"),
            skills=dict(d.get("skills") or {}),
        )
        if dom.role is not None and dom.role not in roles:
            raise ValueError(f"topic domain {dom.key} references unknown role {dom.role}")
        if dom.role is None and not dom.skills:
            raise ValueError(f"topic domain {dom.key} needs a role or skills")
        for slug, importance in dom.skills.items():
            if slug not in skills or importance not in ("critical", "important", "nice"):
                raise ValueError(f"topic domain {dom.key}: bad skill {slug}: {importance}")
        tax.topic_domains.append(dom)
    for k in raw.get("crafts", []):
        if unknown := set(k["roles"]) - roles.keys():
            raise ValueError(f"craft {k['key']} references unknown roles {sorted(unknown)}")
        tax.crafts.append(
            Craft(
                key=k["key"],
                name_vi=k["vi"],
                words=tuple(k["words"]),
                unless=tuple(k.get("unless", [])),
                roles=tuple(k["roles"]),
                whole=bool(k.get("whole")),
                only=frozenset(k.get("instead_of", [])),
            )
        )
    for phrase in raw.get("blockers", []):
        tax.blockers.add(normalize_keep(phrase))
        tax.blockers.add(normalize_term(phrase))
    for d in defs:
        if d.parent:
            tax.children.setdefault(d.parent, []).append(d.slug)
        names = {d.name_en, d.slug.replace("-", " "), *d.aliases}
        if d.name_vi:
            names.add(d.name_vi)
        for name in names:
            norm = normalize_term(name)
            if not _min_alias_ok(norm):
                continue
            targets = []
            if has_diacritics(name):
                targets.append(tax.alias_index_vi.setdefault(normalize_keep(name), []))
                # Unaccented input can only be trusted for multi-syllable Vietnamese aliases.
                if len(norm.split()) >= 2:
                    targets.append(tax.alias_index.setdefault(norm, []))
            else:
                targets.append(tax.alias_index.setdefault(norm, []))
            for bucket in targets:
                if d.slug not in bucket:
                    bucket.append(d.slug)
        for eco, pkgs in d.signals.get("packages", {}).items():
            for pkg in pkgs:
                tax.package_index.setdefault((eco, pkg.lower()), []).append(d.slug)
        for pattern in d.signals.get("files", []):
            tax.file_signals.append((pattern, d.slug))
        for lang in d.signals.get("languages", []):
            tax.language_index.setdefault(lang, []).append(d.slug)
    return tax


@dataclass
class SkillMention:
    slug: str
    alias: str
    start: int
    end: int


# Short aliases collide with ordinary words ("go", "ai" inside Vietnamese text), so they only match when the
# original text uses the canonical uppercase/brand casing.
_CASE_SENSITIVE_MAX_LEN = 3


def match_skills(text: str, tax: Taxonomy | None = None) -> list[SkillMention]:
    """Longest-match dictionary tagging. Returns non-overlapping mentions.

    Accented text is matched diacritic-exactly against Vietnamese aliases and fold-matched only against ASCII
    aliases on unaccented tokens, so "hoàn toàn" never matches "toán" and "ai cũng" never matches "AI".
    """
    tax = tax or load_taxonomy()
    keep_tokens = normalize_keep(text).split()
    if not keep_tokens:
        return []
    fold_tokens = [strip_diacritics(t) for t in keep_tokens]
    accented = has_diacritics(text)
    raw_tokens = re.findall(r"[^\W_]+|[+#]+", text, re.UNICODE)
    raw_upperish = {t for t in raw_tokens if t.isupper() or t in ("Go", "Figma", "Canva", "Git")}
    max_len = 6
    mentions: list[SkillMention] = []
    i = 0
    while i < len(keep_tokens):
        found = None
        for n in range(min(max_len, len(keep_tokens) - i), 0, -1):
            keep_phrase = " ".join(keep_tokens[i : i + n])
            fold_phrase = " ".join(fold_tokens[i : i + n])
            if n > 1 and (keep_phrase in tax.blockers or (not accented and fold_phrase in tax.blockers)):
                found = (n, fold_phrase, [])
                break
            slugs: list[str] = []
            if accented:
                slugs = list(tax.alias_index_vi.get(keep_phrase, []))
                if keep_phrase == fold_phrase:
                    slugs += [x for x in tax.alias_index.get(fold_phrase, []) if x not in slugs]
            else:
                slugs = list(tax.alias_index.get(fold_phrase, []))
            if not slugs:
                continue
            if len(fold_phrase) <= _CASE_SENSITIVE_MAX_LEN and not any(fold(t) == fold_phrase for t in raw_upperish):
                continue
            found = (n, fold_phrase, slugs)
            break
        if found:
            n, phrase, slugs = found
            for slug in slugs:
                mentions.append(SkillMention(slug=slug, alias=phrase, start=i, end=i + n))
            i += n
        else:
            i += 1
    return mentions


def sync_taxonomy(db: Session, tax: Taxonomy | None = None) -> dict[str, int]:
    """Upsert skills/aliases/relations by slug. Skill ids stay stable across taxonomy versions."""
    from conexus.models import Skill, SkillAlias, SkillRelation

    tax = tax or load_taxonomy()
    existing = {s.slug: s for s in db.scalars(select(Skill))}
    # Parents first so parent_id can be resolved.
    order = sorted(tax.skills.values(), key=lambda d: len(tax.ancestors(d.slug)))
    for d in order:
        row = existing.get(d.slug)
        if row is None:
            row = Skill(slug=d.slug)
            db.add(row)
            existing[d.slug] = row
        row.name_en, row.name_vi, row.domain, row.kind = d.name_en, d.name_vi, d.domain, d.kind
        row.taxonomy_version = tax.version
        db.flush()
        row.parent_id = existing[d.parent].id if d.parent else None
    db.flush()
    ids = {slug: s.id for slug, s in existing.items()}
    db.execute(delete(SkillAlias))
    alias_rows = []
    for d in tax.skills.values():
        names = {(d.name_en, "en"), *((a, "vi" if a != fold(a) else "en") for a in d.aliases)}
        if d.name_vi:
            names.add((d.name_vi, "vi"))
        seen = set()
        for alias, lang in names:
            norm = normalize_term(alias)
            if norm and norm not in seen:
                seen.add(norm)
                alias_rows.append({"skill_id": ids[d.slug], "alias": alias, "normalized": norm, "lang": lang})
    if alias_rows:
        db.execute(insert(SkillAlias), alias_rows)
    db.execute(delete(SkillRelation))
    rel_rows = []
    for a, b, w in tax.related:
        rel_rows.append({"skill_id": ids[a], "related_id": ids[b], "weight": w})
        rel_rows.append({"skill_id": ids[b], "related_id": ids[a], "weight": w})
    if rel_rows:
        db.execute(insert(SkillRelation).on_conflict_do_nothing(), rel_rows)
    db.commit()
    return {"skills": len(tax.skills), "aliases": len(alias_rows), "relations": len(rel_rows)}
