"""GitHub evidence extraction from user-selected public repositories (static analysis only).

What counts as evidence and how strong it is:
- present_in_project: a technology appears in the repository (manifest, config file, language bytes, imports).
- used_by_user: present AND the user authored a substantial share of the repository's commits.
- demonstrated: used_by_user AND the repository shows engineering practice around it (tests or CI) AND the user
  authored most commits.
Language byte share, stars and commit counts are never turned into proficiency numbers.
Code is never executed; files that may hold secrets are never fetched; nothing is sent to an AI provider.
"""

from __future__ import annotations

import fnmatch
import json
import logging
import re
import secrets
import tomllib
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime

import httpx
import yaml
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from conexus import jobs
from conexus.config import get_settings
from conexus.db import utcnow
from conexus.models import ConnectedAccount, GithubRepo, Project, Skill, SkillEvidence
from conexus.skills.taxonomy import Taxonomy, load_taxonomy

log = logging.getLogger(__name__)
API = "https://api.github.com"
RAW = "https://raw.githubusercontent.com"
METHOD = "github-static-v2"

IGNORED_DIRS = (
    "node_modules/",
    "vendor/",
    "dist/",
    "build/",
    ".venv/",
    "venv/",
    "third_party/",
    "site-packages/",
    "bower_components/",
    ".next/",
    "out/",
    "target/",
    "Pods/",
    ".git/",
    "__pycache__/",
    "coverage/",
)
GENERATED = (
    "*.min.js",
    "*.min.css",
    "*.map",
    "*.lock",
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "poetry.lock",
    "*.pb.go",
    "*_pb2.py",
    "*.generated.*",
)
SECRET_LIKE = (
    ".env",
    ".env.*",
    "*.pem",
    "*.key",
    "id_rsa*",
    "*credentials*",
    "*secret*",
    "*.p12",
    "*.keystore",
    "*.sqlite",
    "*.db",
)
MANIFESTS = {
    "package.json": "npm",
    "requirements.txt": "pypi",
    "pyproject.toml": "pypi",
    "Pipfile": "pypi",
    "environment.yml": "pypi",
    "go.mod": "go",
    "Cargo.toml": "cargo",
    "pom.xml": "maven",
    "build.gradle": "maven",
    "build.gradle.kts": "maven",
    "composer.json": "composer",
    "pubspec.yaml": "pub",
    "Gemfile": "gem",
}
SOURCE_EXT = {".py": "pypi", ".js": "npm", ".jsx": "npm", ".ts": "npm", ".tsx": "npm", ".ipynb": "pypi"}
MAX_MANIFESTS = 8
MAX_SOURCE_FILES = 12
MAX_FILE_BYTES = 150_000


class GitHubRateLimited(jobs.RetryableError):
    pass


def _client() -> httpx.Client:
    headers = {
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "CoNexus-skill-analysis",
    }
    token = get_settings().github_token
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return httpx.Client(headers=headers, timeout=20)


def _get(client: httpx.Client, url: str, **params) -> httpx.Response:
    try:
        r = client.get(url, params=params or None)
    except httpx.HTTPError as exc:
        raise jobs.RetryableError(f"GitHub request failed: {exc.__class__.__name__}") from exc
    if r.status_code in (403, 429) and r.headers.get("x-ratelimit-remaining") == "0":
        raise GitHubRateLimited(f"GitHub rate limit; resets at {r.headers.get('x-ratelimit-reset')}")
    return r


# ----------------------------------------------------------------------------------------------- ownership
def new_verification_code() -> str:
    return "conexus-" + secrets.token_hex(4)


def fetch_user(login: str) -> dict:
    with _client() as c:
        r = _get(c, f"{API}/users/{login}")
    if r.status_code == 404:
        raise ValueError("GitHub user not found")
    r.raise_for_status()
    return r.json()


def verify_by_profile_token(account: ConnectedAccount) -> bool:
    """Ownership proof without OAuth: the one-time code must appear in the public profile bio."""
    if not account.verification_code:
        return False
    data = fetch_user(account.login)
    bio = (data.get("bio") or "") + " " + (data.get("blog") or "")
    if str(data.get("id")) != account.external_id:
        return False
    return account.verification_code in bio


def list_public_repos(login: str) -> list[dict]:
    out = []
    with _client() as c:
        for page in range(1, 4):
            r = _get(c, f"{API}/users/{login}/repos", type="owner", sort="pushed", per_page=100, page=page)
            r.raise_for_status()
            batch = r.json()
            out.extend(batch)
            if len(batch) < 100:
                break
    return out


def sync_repo_list(db: Session, user_id: uuid.UUID, account: ConnectedAccount) -> int:
    repos = list_public_repos(account.login)
    existing = {r.full_name: r for r in db.scalars(select(GithubRepo).where(GithubRepo.user_id == user_id))}
    for r in repos:
        row = existing.get(r["full_name"]) or GithubRepo(user_id=user_id, full_name=r["full_name"])
        row.github_id = r["id"]
        row.description = r.get("description")
        row.html_url = r["html_url"]
        row.is_fork, row.is_archived = bool(r.get("fork")), bool(r.get("archived"))
        row.is_template, row.is_private = bool(r.get("is_template")), bool(r.get("private"))
        row.owner_login = r["owner"]["login"]
        row.default_branch = r.get("default_branch")
        row.pushed_at = datetime.fromisoformat(r["pushed_at"].replace("Z", "+00:00")) if r.get("pushed_at") else None
        db.add(row)
    account.last_synced_at = utcnow()
    db.commit()
    return len(repos)


# ----------------------------------------------------------------------------------------------- parsing
def _is_ignored(path: str) -> bool:
    p = path + ("/" if not path.endswith("/") else "")
    if any(f"/{d}" in f"/{p}" for d in IGNORED_DIRS):
        return True
    name = path.rsplit("/", 1)[-1]
    return any(fnmatch.fnmatch(name, g) for g in GENERATED)


def _is_secret_like(path: str) -> bool:
    name = path.rsplit("/", 1)[-1].lower()
    return any(fnmatch.fnmatch(name, g) for g in SECRET_LIKE)


_PEP508 = re.compile(r"^\s*([A-Za-z0-9][A-Za-z0-9._-]*)")


def parse_manifest(name: str, content: str) -> set[str]:
    deps: set[str] = set()
    try:
        if name in ("package.json", "composer.json"):
            data = json.loads(content)
            for key in ("dependencies", "devDependencies", "peerDependencies", "require", "require-dev"):
                deps |= set((data.get(key) or {}).keys())
        elif name.startswith("requirements") and name.endswith(".txt"):
            for line in content.splitlines():
                line = line.split("#")[0].strip()
                if line and not line.startswith(("-", "git+", "http")):
                    m = _PEP508.match(line)
                    if m:
                        deps.add(m.group(1))
        elif name in ("pyproject.toml", "Pipfile", "Cargo.toml"):
            data = tomllib.loads(content)
            proj = data.get("project", {})
            for spec in proj.get("dependencies", []):
                m = _PEP508.match(spec)
                if m:
                    deps.add(m.group(1))
            for group in list(proj.get("optional-dependencies", {}).values()) + list(
                data.get("dependency-groups", {}).values()
            ):
                for spec in group:
                    if isinstance(spec, str) and (m := _PEP508.match(spec)):
                        deps.add(m.group(1))
            poetry = data.get("tool", {}).get("poetry", {})
            deps |= set(poetry.get("dependencies", {}).keys()) | set(poetry.get("dev-dependencies", {}).keys())
            deps |= set(data.get("packages", {}).keys()) | set(data.get("dev-packages", {}).keys())
            deps |= set(data.get("dependencies", {}).keys()) if name == "Cargo.toml" else set()
        elif name == "environment.yml":
            data = yaml.safe_load(content) or {}
            for d in data.get("dependencies", []):
                if isinstance(d, str) and (m := _PEP508.match(d)):
                    deps.add(m.group(1))
                elif isinstance(d, dict):
                    for spec in d.get("pip", []):
                        if m := _PEP508.match(spec):
                            deps.add(m.group(1))
        elif name == "pubspec.yaml":
            data = yaml.safe_load(content) or {}
            deps |= set((data.get("dependencies") or {}).keys())
        elif name == "go.mod":
            deps |= set(re.findall(r"^\s*(?:require\s+)?([\w.\-]+/[\w./\-]+)\s+v", content, re.M))
        elif name == "pom.xml":
            deps |= set(re.findall(r"<artifactId>\s*([\w.\-]+)\s*</artifactId>", content))
        elif name.startswith("build.gradle"):
            deps |= {m.split(":")[1] for m in re.findall(r"['\"]([\w.\-]+:[\w.\-]+)(?::[\w.\-]+)?['\"]", content)}
        elif name == "Gemfile":
            deps |= set(re.findall(r"^\s*gem\s+['\"]([\w\-]+)['\"]", content, re.M))
    except (json.JSONDecodeError, tomllib.TOMLDecodeError, yaml.YAMLError, AttributeError):
        return set()
    return {d.lower() for d in deps}


_PY_IMPORT = re.compile(r"^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.]+))", re.M)
_JS_IMPORT = re.compile(r"""(?:from\s+['"]([^'"./][^'"]*)['"]|require\(\s*['"]([^'"./][^'"]*)['"]\s*\))""")
_PY_IMPORT_TO_PKG = {
    "sklearn": "scikit-learn",
    "cv2": "opencv-python",
    "torch": "torch",
    "tensorflow": "tensorflow",
    "keras": "keras",
    "transformers": "transformers",
    "pandas": "pandas",
    "numpy": "numpy",
    "fastapi": "fastapi",
    "flask": "flask",
    "django": "django",
    "sqlalchemy": "sqlalchemy",
    "langchain": "langchain",
    "openai": "openai",
    "anthropic": "anthropic",
    "xgboost": "xgboost",
    "lightgbm": "lightgbm",
    "matplotlib": "matplotlib",
    "seaborn": "seaborn",
    "plotly": "plotly",
    "streamlit": "streamlit",
    "scrapy": "scrapy",
    "bs4": "beautifulsoup4",
    "pytest": "pytest",
    "ultralytics": "ultralytics",
    "gymnasium": "gymnasium",
    "librosa": "librosa",
    "statsmodels": "statsmodels",
    "pyspark": "pyspark",
    "selenium": "selenium",
    "boto3": "boto3",
    "psycopg": "psycopg",
    "psycopg2": "psycopg2",
    "pymongo": "pymongo",
    "redis": "redis",
}


def imports_in(path: str, content: str) -> set[str]:
    if path.endswith(".ipynb"):
        try:
            nb = json.loads(content)
            content = "\n".join(
                "".join(c.get("source", [])) for c in nb.get("cells", []) if c.get("cell_type") == "code"
            )
        except json.JSONDecodeError:
            return set()
        path = path[:-6] + ".py"
    out = set()
    if path.endswith(".py"):
        for a, b in _PY_IMPORT.findall(content):
            top = (a or b).split(".")[0]
            if top in _PY_IMPORT_TO_PKG:
                out.add(_PY_IMPORT_TO_PKG[top])
    else:
        for a, b in _JS_IMPORT.findall(content):
            spec = a or b
            pkg = "/".join(spec.split("/")[:2]) if spec.startswith("@") else spec.split("/")[0]
            out.add(pkg.lower())
    return out


@dataclass
class RepoFacts:
    full_name: str
    sha: str
    files: list[str]
    languages: dict[str, int]
    manifests: dict[str, set[str]] = field(default_factory=dict)
    code_imports: dict[str, set[str]] = field(default_factory=dict)
    contributors: list[dict] = field(default_factory=list)
    is_fork: bool = False
    is_template: bool = False
    is_archived: bool = False
    owner_login: str = ""
    description: str | None = None
    truncated: bool = False


def collect_repo_facts(full_name: str, *, known_sha: str | None = None) -> RepoFacts | None:
    """Fetch repository facts. Returns None when the default branch HEAD equals known_sha (nothing changed)."""
    with _client() as c:
        r = _get(c, f"{API}/repos/{full_name}")
        if r.status_code == 404:
            raise jobs.PermanentError("repository not found or not public")
        r.raise_for_status()
        meta = r.json()
        if meta.get("private"):
            raise jobs.PermanentError("private repositories are not analysed")
        branch = meta.get("default_branch") or "main"
        r = _get(c, f"{API}/repos/{full_name}/commits/{branch}")
        if r.status_code == 409:  # empty repository
            raise jobs.PermanentError("repository is empty")
        r.raise_for_status()
        sha = r.json()["sha"]
        if known_sha and sha == known_sha:
            return None
        r = _get(c, f"{API}/repos/{full_name}/git/trees/{sha}", recursive="1")
        r.raise_for_status()
        tree = r.json()
        files = [
            t["path"]
            for t in tree.get("tree", [])
            if t.get("type") == "blob" and not _is_ignored(t["path"]) and t.get("size", 0) <= 5_000_000
        ]
        langs = _get(c, f"{API}/repos/{full_name}/languages").json()
        cr = _get(c, f"{API}/repos/{full_name}/contributors", per_page=100)
        contributors = cr.json() if cr.status_code == 200 else []
        facts = RepoFacts(
            full_name=full_name,
            sha=sha,
            files=files,
            languages=langs if isinstance(langs, dict) else {},
            contributors=[
                {"login": x.get("login"), "contributions": x.get("contributions", 0)}
                for x in contributors
                if isinstance(x, dict)
            ],
            is_fork=bool(meta.get("fork")),
            is_template=bool(meta.get("is_template")),
            is_archived=bool(meta.get("archived")),
            owner_login=meta["owner"]["login"],
            description=meta.get("description"),
            truncated=bool(tree.get("truncated")),
        )
        manifest_paths = sorted(
            (
                p
                for p in files
                if p.rsplit("/", 1)[-1] in MANIFESTS or re.fullmatch(r"(.*/)?requirements[\w\-]*\.txt", p)
            ),
            key=lambda p: p.count("/"),
        )[:MAX_MANIFESTS]
        for p in manifest_paths:
            content = _raw(c, full_name, sha, p)
            if content is not None:
                facts.manifests[p] = parse_manifest(p.rsplit("/", 1)[-1], content)
        sources = sorted(
            (
                p
                for p in files
                if any(p.endswith(ext) for ext in SOURCE_EXT) and not _is_secret_like(p) and "test" not in p.lower()
            ),
            key=lambda p: (p.count("/"), len(p)),
        )[:MAX_SOURCE_FILES]
        for p in sources:
            content = _raw(c, full_name, sha, p)
            if content is not None:
                imps = imports_in(p, content)
                if imps:
                    facts.code_imports[p] = imps
    return facts


def _raw(c: httpx.Client, full_name: str, sha: str, path: str) -> str | None:
    if _is_secret_like(path):
        return None
    try:
        r = c.get(f"{RAW}/{full_name}/{sha}/{path}", headers={"Accept": "text/plain"})
    except httpx.HTTPError:
        return None
    if r.status_code != 200 or len(r.content) > MAX_FILE_BYTES:
        return None
    return r.text


# ----------------------------------------------------------------------------------------------- evidence
@dataclass
class EvidenceItem:
    slug: str
    source_type: str
    locator: str
    strength: str
    detail: dict
    excerpt: str | None


def _ecosystem_of(path: str) -> str:
    name = path.rsplit("/", 1)[-1]
    if name in MANIFESTS:
        return MANIFESTS[name]
    return "pypi" if name.startswith("requirements") else "npm"


def derive_evidence(facts: RepoFacts, user_login: str, tax: Taxonomy | None = None) -> tuple[list[EvidenceItem], dict]:
    tax = tax or load_taxonomy()
    total = sum(c["contributions"] for c in facts.contributors) or 0
    mine = next(
        (c["contributions"] for c in facts.contributors if (c.get("login") or "").lower() == user_login.lower()), 0
    )
    share = (mine / total) if total else 0.0
    has_tests = any(
        re.search(r"(^|/)(tests?|__tests__|spec)/|(_test|\.test|\.spec)\.\w+$|test_\w+\.py$", p) for p in facts.files
    )
    has_ci = any(p.startswith(".github/workflows/") or p == ".gitlab-ci.yml" for p in facts.files)
    authored = share >= 0.2 and mine > 0
    level = "present_in_project"
    if authored:
        level = "used_by_user"
        if share >= 0.5 and (has_tests or has_ci) and not facts.is_template and not facts.is_fork:
            level = "demonstrated"
    attribution = {
        "your_commits": mine,
        "total_commits": total,
        "commit_share": round(share, 2) if total else None,
        "contributors": len(facts.contributors),
        "is_fork": facts.is_fork,
        "is_template": facts.is_template,
        "is_archived": facts.is_archived,
        "has_tests": has_tests,
        "has_ci": has_ci,
    }
    items: dict[tuple[str, str, str], EvidenceItem] = {}

    def add(slug: str, source_type: str, locator: str, detail: dict, excerpt: str | None, strength: str) -> None:
        key = (slug, source_type, locator)
        if key not in items:
            items[key] = EvidenceItem(slug, source_type, locator, strength, {**detail, **attribution}, excerpt)

    if facts.is_fork and mine == 0:
        return [], {**attribution, "skipped": "fork without your commits"}
    imported_skills = {
        slug
        for path, imports in facts.code_imports.items()
        for name in imports
        for slug in tax.package_index.get(("pypi" if path.endswith((".py", ".ipynb")) else "npm", name), [])
    }
    for path, deps in facts.manifests.items():
        eco = _ecosystem_of(path)
        for dep in sorted(deps):
            for slug in tax.package_index.get((eco, dep), []):
                add(
                    slug,
                    "github_manifest",
                    f"repo:{facts.full_name}:{path}",
                    {"package": dep, "file": path},
                    f"{path}: {dep}",
                    level if slug in imported_skills else "present_in_project",
                )
    for path, imps in facts.code_imports.items():
        eco = "pypi" if path.endswith((".py", ".ipynb")) else "npm"
        for imp in sorted(imps):
            for slug in tax.package_index.get((eco, imp), []):
                add(
                    slug,
                    "github_code",
                    f"repo:{facts.full_name}:{path}",
                    {"import": imp, "file": path},
                    f"{path}: import {imp}",
                    level,
                )
    for path in facts.files:
        for slug in tax.skills_for_file(path):
            add(slug, "github_config", f"repo:{facts.full_name}:{slug}", {"file": path}, path, level)
    total_bytes = sum(facts.languages.values()) or 1
    for lang, nbytes in facts.languages.items():
        # Only languages that make up a meaningful part of the repo; the byte share itself is not a skill level.
        if nbytes / total_bytes < 0.1:
            continue
        for slug in tax.language_index.get(lang, []):
            add(
                slug,
                "github_language",
                f"repo:{facts.full_name}:lang:{lang}",
                {"language": lang},
                None,
                "present_in_project" if level == "present_in_project" else "used_by_user",
            )
    if has_tests and authored:
        add("unit-testing", "github_config", f"repo:{facts.full_name}:tests", {"tests": True}, None, level)
    if has_ci and authored:
        add("ci-cd", "github_config", f"repo:{facts.full_name}:ci", {"ci": True}, None, level)
    return list(items.values()), attribution


def store_evidence(db: Session, user_id: uuid.UUID, repo: GithubRepo, items: list[EvidenceItem]) -> int:
    project = db.scalar(select(Project).where(Project.user_id == user_id, Project.github_repo_id == repo.id))
    if project is None:
        project = Project(
            user_id=user_id,
            title=repo.full_name.split("/")[-1],
            description=repo.description,
            url=repo.html_url,
            source="github",
            github_repo_id=repo.id,
        )
        db.add(project)
        db.flush()
    ids = dict(db.execute(select(Skill.slug, Skill.id)).all())
    n = 0
    prefix = f"repo:{repo.full_name}:"
    seen_keys = set()
    for it in items:
        sid = ids.get(it.slug)
        if sid is None:
            continue
        seen_keys.add((sid, it.source_type, it.locator))
        stmt = (
            insert(SkillEvidence)
            .values(
                id=uuid.uuid4(),
                user_id=user_id,
                skill_id=sid,
                project_id=project.id,
                source_type=it.source_type,
                locator=it.locator,
                strength=it.strength,
                detail=it.detail,
                excerpt=it.excerpt,
                extraction_method=METHOD,
                status="suggested",
            )
            .on_conflict_do_update(
                index_elements=["user_id", "skill_id", "source_type", "locator"],
                set_={
                    "strength": it.strength,
                    "extraction_method": METHOD,
                    "detail": it.detail,
                    "excerpt": it.excerpt,
                    "project_id": project.id,
                    "updated_at": utcnow(),
                },
            )
        )
        db.execute(stmt)
        n += 1
    # Evidence from this repo that no longer appears (dependency removed) is dropped unless the user confirmed it.
    for ev in db.scalars(
        select(SkillEvidence).where(SkillEvidence.user_id == user_id, SkillEvidence.locator.startswith(prefix))
    ):
        if (ev.skill_id, ev.source_type, ev.locator) not in seen_keys and ev.status == "suggested":
            db.delete(ev)
    return n


@jobs.handler("github.analyze_repo")
def analyze_repo_job(db: Session, payload: dict) -> dict:
    repo = db.get(GithubRepo, uuid.UUID(payload["repo_id"]))
    if repo is None or not repo.selected:
        return {"skipped": "repo not selected"}
    account = db.scalar(
        select(ConnectedAccount).where(ConnectedAccount.user_id == repo.user_id, ConnectedAccount.provider == "github")
    )
    if account is None:
        return {"skipped": "account disconnected"}
    repo.analysis_status = "running"
    db.commit()
    try:
        up_to_date = (repo.analysis_summary or {}).get("method") == METHOD and not payload.get("force")
        facts = collect_repo_facts(repo.full_name, known_sha=repo.analyzed_sha if up_to_date else None)
    except jobs.PermanentError as exc:
        repo.analysis_status, repo.analysis_error = "failed", str(exc)
        db.commit()
        raise
    except Exception as exc:
        repo.analysis_status, repo.analysis_error = "queued", f"retrying: {exc}"
        db.commit()
        raise
    if facts is None:
        repo.analysis_status = "done"
        db.commit()
        return {"unchanged": True}
    items, attribution = derive_evidence(facts, account.login)
    n = store_evidence(db, repo.user_id, repo, items)
    repo.analyzed_sha, repo.analyzed_at = facts.sha, datetime.now(UTC)
    repo.analysis_status, repo.analysis_error = "done", None
    repo.analysis_summary = {
        "method": METHOD,
        "languages": facts.languages,
        "manifests": sorted(facts.manifests),
        "files_scanned": len(facts.code_imports),
        "evidence_items": n,
        "attribution": attribution,
        "tree_truncated": facts.truncated,
    }
    db.commit()
    return {"evidence": n}
