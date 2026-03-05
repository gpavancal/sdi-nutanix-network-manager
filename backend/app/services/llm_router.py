"""
LLM Router — multi-provider LLM client with automatic fallback.

Priority order:
  1. Groq       — if GROQ_API_KEY is set (free, 14,400 req/day, very fast)
  2. Anthropic  — if ANTHROPIC_API_KEY is set (pay-as-you-go)
  3. OpenRouter — free fallback (50 req/day shared daily limit)

Compatible with the Anthropic SDK call pattern:
    response = client.messages.create(model=..., max_tokens=..., system=..., messages=[...])
    text = response.content[0].text
"""
import time
import logging
from dataclasses import dataclass
from typing import List, Dict, Any, Optional

logger = logging.getLogger(__name__)

GROQ_BASE_URL = "https://api.groq.com/openai/v1"
GROQ_MODEL = "llama-3.3-70b-versatile"   # best quality on Groq free tier

OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
ANTHROPIC_MODEL = "claude-sonnet-4-6"

# OpenRouter free models — tried in order when used as fallback
FREE_MODELS: List[str] = [
    "meta-llama/llama-3.3-70b-instruct:free",
    "mistralai/mistral-small-3.1-24b-instruct:free",
    "meta-llama/llama-3.2-3b-instruct:free",
    "nvidia/nemotron-3-nano-30b-a3b:free",
    "nvidia/nemotron-nano-9b-v2:free",
]


# ── Anthropic-compatible response wrappers ──────────────────────────────────

@dataclass
class _MessageContent:
    text: str


@dataclass
class _LLMResponse:
    content: List[_MessageContent]


# ── Internal namespace to match anthropic SDK surface ───────────────────────

class _MessagesNamespace:
    """Mimics anthropic.Anthropic().messages so agent code needs zero changes."""

    def __init__(self, router: "LLMRouter"):
        self._router = router

    def create(
        self,
        model: str,       # accepted but ignored — router picks the provider
        max_tokens: int,
        system: str,
        messages: List[Dict[str, Any]],
        **kwargs,
    ) -> _LLMResponse:
        return self._router._call(
            max_tokens=max_tokens,
            system=system,
            messages=messages,
        )


# ── Main router class ────────────────────────────────────────────────────────

class LLMRouter:
    """
    Multi-provider LLM client with priority-based automatic fallback.
    Priority: Groq → Anthropic → OpenRouter free models.
    """

    def __init__(
        self,
        api_key: str = "",            # OpenRouter key
        anthropic_api_key: str = "",
        groq_api_key: str = "",
        models: Optional[List[str]] = None,
    ):
        self.openrouter_api_key = api_key
        self.anthropic_api_key = anthropic_api_key
        self.groq_api_key = groq_api_key
        self.models = models or FREE_MODELS
        self.messages = _MessagesNamespace(self)

        self._groq_client = None
        self._anthropic_client = None
        self._openrouter_client = None

        if groq_api_key:
            self._init_groq_client()
            logger.info("LLMRouter: Groq (%s) selected as primary backend", GROQ_MODEL)
        elif anthropic_api_key:
            self._init_anthropic_client()
            logger.info("LLMRouter: Anthropic (%s) selected as primary backend", ANTHROPIC_MODEL)
        elif api_key:
            self._init_openrouter_client()
            logger.info("LLMRouter: OpenRouter free models selected as backend")
        else:
            raise ValueError(
                "No LLM API key configured. Set GROQ_API_KEY, ANTHROPIC_API_KEY, "
                "or OPENROUTER_API_KEY in your .env file."
            )

    # ── Client initializers ──────────────────────────────────────────────────

    def _init_groq_client(self) -> None:
        from openai import OpenAI
        self._groq_client = OpenAI(
            api_key=self.groq_api_key,
            base_url=GROQ_BASE_URL,
        )

    def _init_anthropic_client(self) -> None:
        try:
            import anthropic
            self._anthropic_client = anthropic.Anthropic(api_key=self.anthropic_api_key)
        except ImportError as exc:
            raise ImportError("Run: pip install anthropic") from exc

    def _init_openrouter_client(self) -> None:
        from openai import OpenAI
        self._openrouter_client = OpenAI(
            api_key=self.openrouter_api_key,
            base_url=OPENROUTER_BASE_URL,
            default_headers={
                "HTTP-Referer": "https://github.com/sdi/nutanix-vm-manager",
                "X-Title": "SDI Nutanix VM Manager",
            },
        )

    # ── Backend callers ──────────────────────────────────────────────────────

    def _call_groq(self, max_tokens: int, system: str, messages: List[Dict[str, Any]]) -> _LLMResponse:
        oai_messages = [{"role": "system", "content": system}] + list(messages)
        resp = self._groq_client.chat.completions.create(
            model=GROQ_MODEL,
            max_tokens=max_tokens,
            messages=oai_messages,
            timeout=30,
        )
        text = resp.choices[0].message.content or ""
        logger.debug("LLMRouter: Groq success, tokens=%s", getattr(resp.usage, "total_tokens", "?"))
        return _LLMResponse(content=[_MessageContent(text=text)])

    def _call_anthropic(self, max_tokens: int, system: str, messages: List[Dict[str, Any]]) -> _LLMResponse:
        resp = self._anthropic_client.messages.create(
            model=ANTHROPIC_MODEL,
            max_tokens=max_tokens,
            system=system,
            messages=messages,
        )
        text = resp.content[0].text
        logger.debug("LLMRouter: Anthropic success, tokens=%s", getattr(resp.usage, "output_tokens", "?"))
        return _LLMResponse(content=[_MessageContent(text=text)])

    def _call_openrouter(self, max_tokens: int, system: str, messages: List[Dict[str, Any]]) -> _LLMResponse:
        if not self._openrouter_client:
            self._init_openrouter_client()

        oai_messages = [{"role": "system", "content": system}] + list(messages)
        last_error: Optional[Exception] = None

        for idx, model_id in enumerate(self.models):
            try:
                logger.debug("LLMRouter: OpenRouter attempting model=%s", model_id)
                resp = self._openrouter_client.chat.completions.create(
                    model=model_id,
                    max_tokens=max_tokens,
                    messages=oai_messages,
                    timeout=30,
                )
                text = resp.choices[0].message.content or ""
                logger.debug("LLMRouter: OpenRouter success model=%s", model_id)
                return _LLMResponse(content=[_MessageContent(text=text)])

            except Exception as exc:
                last_error = exc
                err_lower = str(exc).lower()
                is_rate_limit = (
                    "429" in str(exc)
                    or "rate limit" in err_lower
                    or "quota" in err_lower
                    or "too many requests" in err_lower
                    or "overloaded" in err_lower
                )
                remaining = len(self.models) - idx - 1
                if is_rate_limit and remaining > 0:
                    backoff = min(2 ** idx, 4)
                    logger.warning("LLMRouter: rate-limited on %s — next model in %ds (%d left)",
                                   model_id, backoff, remaining)
                    time.sleep(backoff)
                else:
                    logger.warning("LLMRouter: %s failed (%s) — trying next (%d left)",
                                   model_id, exc, remaining)

        raise RuntimeError(
            f"LLMRouter: all {len(self.models)} OpenRouter models exhausted. "
            f"Last error: {last_error}"
        )

    # ── Main dispatch ────────────────────────────────────────────────────────

    def _call(self, max_tokens: int, system: str, messages: List[Dict[str, Any]]) -> _LLMResponse:
        """Route to highest-priority available backend, with automatic fallback."""
        if self._groq_client:
            try:
                return self._call_groq(max_tokens, system, messages)
            except Exception as exc:
                logger.warning("LLMRouter: Groq failed (%s) — falling back to next provider", exc)

        if self._anthropic_client:
            try:
                return self._call_anthropic(max_tokens, system, messages)
            except Exception as exc:
                logger.warning("LLMRouter: Anthropic failed (%s) — falling back to OpenRouter", exc)

        if self.openrouter_api_key:
            if not self._openrouter_client:
                self._init_openrouter_client()
            return self._call_openrouter(max_tokens, system, messages)

        raise RuntimeError("LLMRouter: all providers failed or no API keys configured.")
