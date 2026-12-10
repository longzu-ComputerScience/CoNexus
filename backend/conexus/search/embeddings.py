"""Optional dense embeddings (multilingual MiniLM via ONNX/fastembed). Every caller must handle None."""

from __future__ import annotations

import logging
import threading

from conexus.config import get_settings

log = logging.getLogger(__name__)
_model = None
_failed = False
_lock = threading.Lock()


def _load():
    global _model, _failed
    if _model is not None or _failed:
        return _model
    with _lock:
        if _model is not None or _failed:
            return _model
        s = get_settings()
        if not s.embeddings_enabled:
            _failed = True
            return None
        try:
            from fastembed import TextEmbedding

            _model = TextEmbedding(model_name=s.embedding_model, cache_dir=s.embedding_cache_dir)
        except Exception as exc:  # model download or runtime unavailable: degrade to lexical search
            log.warning("embedding model unavailable: %s", exc)
            _failed = True
    return _model


def model_name() -> str:
    return get_settings().embedding_model


def available() -> bool:
    return _load() is not None


def embed(texts: list[str]) -> list[list[float]] | None:
    model = _load()
    if model is None or not texts:
        return None
    return [vec.tolist() for vec in model.embed(texts, batch_size=16)]


def embed_one(text: str) -> list[float] | None:
    out = embed([text])
    return out[0] if out else None


def warm() -> None:
    """Load the model and run one inference, so the first search does not wait for it (about 6 s on a laptop).
    Called in a background thread when the API starts; a no-op when embeddings are off."""
    try:
        embed_one("khởi động")
    except Exception as exc:  # the first real search reports the same problem
        log.warning("embedding warm-up failed: %s", exc)
