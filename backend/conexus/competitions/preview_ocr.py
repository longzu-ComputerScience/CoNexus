"""One optional, offline identity check on a declared preview with an opaque file name."""

import io
import os
import re
import subprocess
import sys
import tempfile
from importlib.util import find_spec
from pathlib import Path

from PIL import Image
from rapidfuzz.distance import Levenshtein

from conexus.text import fold

_SCRIPT = Path(__file__).with_suffix(".ps1")
_SHELL = Path(os.environ.get("SYSTEMROOT", r"C:\Windows")) / "System32/WindowsPowerShell/v1.0/powershell.exe"


def _tessdata() -> Path | None:
    if os.name != "posix" or find_spec("tesserocr") is None:
        return None
    directory = Path(os.environ.get("TESSDATA_PREFIX") or "/usr/share/tesseract-ocr/5/tessdata")
    return directory if directory.is_absolute() and (directory / "eng.traineddata").is_file() else None


def available() -> bool:
    if os.name == "posix":
        return _tessdata() is not None
    return os.name == "nt" and _SHELL.is_file() and _SCRIPT.is_file()


def read(data: bytes) -> str:
    """Only called after render() checked size/format. No source text, URLs or secrets passed to a shell."""
    if not available():
        return ""
    try:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "preview.png"
            with Image.open(io.BytesIO(data)) as im:
                im.thumbnail((700, 1200) if im.height > im.width else (1600, 1600))
                im.convert("RGB").save(path)
            if os.name == "posix":
                result = subprocess.run(  # noqa: S603 - static program, data passed only as file arguments
                    [
                        sys.executable,
                        "-B",
                        "-c",
                        "import sys, tesserocr; from PIL import Image; "
                        "print(tesserocr.image_to_text(Image.open(sys.argv[1]), path=sys.argv[2], lang='eng')[:4096])",
                        str(path),
                        str(_tessdata()),
                    ],
                    cwd=tmp,
                    env={k: os.environ[k] for k in ("PATH", "PYTHONPATH", "LANG") if k in os.environ},
                    capture_output=True,
                    timeout=12,
                    check=True,
                )
                return result.stdout.decode("utf8", errors="replace")[:4096]
            result = subprocess.run(  # noqa: S603 - fixed executable and script, generated absolute filename
                [str(_SHELL), "-NoProfile", "-NonInteractive", "-File", str(_SCRIPT), str(path)],
                capture_output=True,
                timeout=12,
                check=True,
                creationflags=subprocess.CREATE_NO_WINDOW,
                env={"SystemRoot": str(_SHELL.parents[3]), "TEMP": tmp, "TMP": tmp},
            )
            return result.stdout.decode("utf8", errors="replace")[:4096]
    except (ImportError, RuntimeError, OSError, subprocess.SubprocessError):
        return ""


def matches(comp, text: str) -> bool:
    """Require a distinctive phrase with edition evidence. Never infer dates from pixels."""
    title, seen = fold(comp.title).split(), fold(text)
    year = comp.edition_year
    if not year or not seen:
        return False
    years = {int(y) for y in re.findall(r"\b20\d{2}\b", seen)}
    deadline = comp.registration_deadline_on
    if years - {year, deadline.year if deadline else year}:
        return False
    # Annual posters often have an almost identical name. Match the actual year or exact closing day.
    dated = year in years or (deadline and deadline.strftime("%d %m %Y") in seen)
    for n in (5, 4, 3):
        for i in range(len(title) - n + 1):
            phrase = title[i : i + n]
            if not any(
                len(w) >= 6
                and w
                not in {
                    "competition",
                    "contest",
                    "challenge",
                    "international",
                    "student",
                    "global",
                    "online",
                    "national",
                }
                for w in phrase
            ):
                continue
            if " " + " ".join(phrase) + " " in f" {seen} " and dated:
                return True
    # Stylised single-word names: one OCR substitution needs the publisher's acronym AND year.
    acronyms = re.findall(r"\(([A-Z]{4,10})\)", comp.organizer_name or "")
    return (
        year in years
        and any(a.lower() in seen.split() for a in acronyms)
        and any(
            len(word) >= 9
            and word not in {"challenge", "competition", "international", "university"}
            and len(word) == len(token)
            and Levenshtein.distance(word, token, score_cutoff=1) <= 1
            for word in title
            for token in seen.split()
        )
    )
