"""LLM providers for the assistant, behind one small interface.

A provider turns (system prompt, conversation, tool schemas) into either text or tool calls. It never executes
anything: tools are run by the orchestrator with the signed-in user's own permissions.

Two adapters cover the supported providers:
- Anthropic, through the official SDK (optional dependency `conexus[llm]`).
- OpenAI chat-completions over HTTPS, which OpenAI, Google Gemini (its OpenAI-compatible endpoint) and
  OpenAI-compatible gateways all accept. Base URLs are fixed server-side; a client can never choose one.

Failures are mapped to a small set of kinds so the orchestrator can decide whether a fallback makes sense.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx

from conexus.config import Settings

OPENAI_BASE_URLS = {
    "openai": "https://api.openai.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
}
# Models that accept Anthropic's server-side refusal fallback (see docs/architecture.md, Assistant).
_ANTHROPIC_SERVER_FALLBACK_PREFIXES = ("claude-opus-5", "claude-fable-5", "claude-sonnet-5-5")


class ProviderError(Exception):
    """kind: not_configured | auth | rate_limit | quota | timeout | unavailable | unsupported | bad_request |
    refused | invalid_output"""

    def __init__(self, kind: str, detail: str = ""):
        super().__init__(f"{kind}: {detail}" if detail else kind)
        self.kind = kind


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict | None  # None when the model produced arguments that are not a JSON object


@dataclass
class Turn:
    text: str
    calls: list[ToolCall]
    native: Any  # the assistant message in the provider's own format, appended back unchanged
    input_tokens: int = 0
    output_tokens: int = 0


@dataclass
class ToolSpec:
    name: str
    description: str
    parameters: dict


class Provider(Protocol):
    name: str
    model: str

    def start(self, history: list[dict]) -> list: ...
    def call(
        self, system: str, messages: list, tools: list[ToolSpec], max_tokens: int, *, schema: dict | None = None
    ) -> Turn: ...
    def add_results(self, messages: list, turn: Turn, results: list[tuple[str, str, bool]]) -> None: ...


@dataclass
class AnthropicProvider:
    api_key: str
    model: str
    timeout_s: float
    name: str = "anthropic"
    _client: Any = field(default=None, repr=False)

    def _get(self):
        if self._client is None:
            try:
                import anthropic
            except ImportError as exc:  # optional dependency
                raise ProviderError("not_configured", "install conexus[llm]") from exc
            self._client = anthropic.Anthropic(api_key=self.api_key, timeout=self.timeout_s, max_retries=1)
        return self._client

    def start(self, history: list[dict]) -> list:
        return [{"role": m["role"], "content": m["content"]} for m in history]

    def call(
        self, system: str, messages: list, tools: list[ToolSpec], max_tokens: int, *, schema: dict | None = None
    ) -> Turn:
        import anthropic

        if schema is not None:
            system += "\n\nAnswer with one JSON object matching this JSON Schema, and nothing else:\n"
            system += json.dumps(schema)

        client = self._get()
        params: dict = {
            "model": self.model,
            "max_tokens": max_tokens,
            "system": system,
            "messages": messages,
        }
        if tools:  # a plain text generation sends no tool list at all
            params["tools"] = [
                {"name": t.name, "description": t.description, "input_schema": t.parameters} for t in tools
            ]
        try:
            if self.model.startswith(_ANTHROPIC_SERVER_FALLBACK_PREFIXES):
                resp = client.beta.messages.create(
                    **params, betas=["server-side-fallback-2026-07-01"], fallbacks="default"
                )
            else:
                resp = client.messages.create(**params)
        except anthropic.AuthenticationError as exc:
            raise ProviderError("auth") from exc
        except anthropic.PermissionDeniedError as exc:
            raise ProviderError("auth") from exc
        except anthropic.NotFoundError as exc:
            raise ProviderError("unsupported", "model not found") from exc
        except anthropic.RateLimitError as exc:
            raise ProviderError("rate_limit") from exc
        except anthropic.BadRequestError as exc:
            raise ProviderError("bad_request") from exc
        except anthropic.InternalServerError as exc:
            raise ProviderError("unavailable") from exc
        except anthropic.APITimeoutError as exc:
            raise ProviderError("timeout") from exc
        except anthropic.APIConnectionError as exc:
            raise ProviderError("unavailable") from exc
        except anthropic.APIStatusError as exc:
            raise ProviderError("unavailable", str(exc.status_code)) from exc
        if resp.stop_reason == "refusal":
            raise ProviderError("refused")
        text = "".join(b.text for b in resp.content if b.type == "text")
        calls = [
            ToolCall(b.id, b.name, b.input if isinstance(b.input, dict) else None)
            for b in resp.content
            if b.type == "tool_use"
        ]
        return Turn(text, calls, resp.content, resp.usage.input_tokens, resp.usage.output_tokens)

    def add_results(self, messages: list, turn: Turn, results: list[tuple[str, str, bool]]) -> None:
        # The assistant content goes back unchanged (thinking blocks included); all results in one user message.
        messages.append({"role": "assistant", "content": turn.native})
        messages.append(
            {
                "role": "user",
                "content": [
                    {"type": "tool_result", "tool_use_id": cid, "content": content, "is_error": err}
                    for cid, content, err in results
                ],
            }
        )


@dataclass
class OpenAIChatProvider:
    name: str
    base_url: str
    api_key: str
    model: str
    timeout_s: float
    transport: httpx.BaseTransport | None = None

    def start(self, history: list[dict]) -> list:
        return [{"role": m["role"], "content": m["content"]} for m in history]

    def call(
        self, system: str, messages: list, tools: list[ToolSpec], max_tokens: int, *, schema: dict | None = None
    ) -> Turn:
        body: dict = {"model": self.model, "messages": [{"role": "system", "content": system}, *messages]}
        if schema is not None:
            # Structured output: the reply is JSON valid against the schema (shape only; meaning is checked later).
            body["response_format"] = {"type": "json_schema", "json_schema": {"name": "answer", "schema": schema}}
        if tools:
            body["tools"] = [
                {
                    "type": "function",
                    "function": {"name": t.name, "description": t.description, "parameters": t.parameters},
                }
                for t in tools
            ]
            body["tool_choice"] = "auto"
        # OpenAI's current models take max_completion_tokens; Gemini and most gateways take max_tokens.
        body["max_completion_tokens" if self.name == "openai" else "max_tokens"] = max_tokens
        try:
            with httpx.Client(timeout=self.timeout_s, transport=self.transport) as client:
                r = client.post(
                    f"{self.base_url.rstrip('/')}/chat/completions",
                    json=body,
                    headers={"Authorization": f"Bearer {self.api_key}"},
                )
        except httpx.TimeoutException as exc:
            raise ProviderError("timeout") from exc
        except httpx.HTTPError as exc:
            raise ProviderError("unavailable") from exc
        if r.status_code >= 400:
            raise ProviderError(_openai_error_kind(r))
        try:
            data = r.json()
            choice = data["choices"][0]
            msg = choice["message"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise ProviderError("invalid_output") from exc
        if choice.get("finish_reason") == "content_filter":
            raise ProviderError("refused")
        calls = []
        for tc in msg.get("tool_calls") or []:
            fn = tc.get("function") or {}
            try:
                args = json.loads(fn.get("arguments") or "{}")
            except ValueError:
                args = None
            calls.append(ToolCall(str(tc.get("id")), str(fn.get("name")), args if isinstance(args, dict) else None))
        usage = data.get("usage") or {}
        native = {"role": "assistant", "content": msg.get("content")}
        if msg.get("tool_calls"):
            native["tool_calls"] = msg["tool_calls"]
        return Turn(
            msg.get("content") or "", calls, native, usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0)
        )

    def add_results(self, messages: list, turn: Turn, results: list[tuple[str, str, bool]]) -> None:
        messages.append(turn.native)
        for cid, content, _err in results:
            messages.append({"role": "tool", "tool_call_id": cid, "content": content})


def _openai_error_kind(r: httpx.Response) -> str:
    code = None
    try:
        err = r.json().get("error")
        code = err.get("code") if isinstance(err, dict) else None
    except (ValueError, AttributeError):
        pass
    if r.status_code in (401, 403):
        return "auth"
    if r.status_code == 429:
        return "quota" if code == "insufficient_quota" else "rate_limit"
    if r.status_code == 404:
        return "unsupported"
    if r.status_code >= 500:
        return "unavailable"
    return "bad_request"


def build(settings: Settings, which: str) -> Provider | None:
    """The configured primary or fallback provider, or None when it is not fully configured."""
    name = settings.llm_provider if which == "primary" else settings.llm_fallback_provider
    model = settings.llm_model if which == "primary" else settings.llm_fallback_model
    if name == "none" or not model:
        return None
    t = settings.llm_timeout_s
    if name == "anthropic":
        return AnthropicProvider(settings.anthropic_api_key, model, t) if settings.anthropic_api_key else None
    if name == "openai":
        key = settings.openai_api_key
        return OpenAIChatProvider("openai", OPENAI_BASE_URLS["openai"], key, model, t) if key else None
    if name == "gemini":
        key = settings.gemini_api_key
        return OpenAIChatProvider("gemini", OPENAI_BASE_URLS["gemini"], key, model, t) if key else None
    if name == "openai_compatible":
        base, key = settings.llm_base_url, settings.llm_api_key
        if base and base.startswith("https://") and key:
            return OpenAIChatProvider("openai_compatible", base, key, model, t)
    return None


def generate(settings: Settings, system: str, prompt: str, max_tokens: int = 800) -> tuple[str, str, dict] | None:
    """One plain text generation with the configured provider chain. Returns (text, provider, usage) or None when no
    provider is configured or all failed; callers then use their deterministic path."""
    for which in ("primary", "fallback"):
        p = build(settings, which)
        if p is None:
            continue
        try:
            turn = p.call(system, p.start([{"role": "user", "content": prompt}]), [], max_tokens)
        except ProviderError:
            continue
        if turn.text.strip():
            return turn.text.strip(), p.name, {"input_tokens": turn.input_tokens, "output_tokens": turn.output_tokens}
    return None
