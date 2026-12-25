"""Provider-independent LLM adapter (local transparent engine + OpenAI / Anthropic / Gemini)."""

from __future__ import annotations

import os
import time
from dataclasses import dataclass
from typing import Any

from app.config import Settings, get_settings


def estimate_tokens(text: str) -> int:
    """Deterministic ~4 chars/token estimator for transparent local accounting."""
    if not text:
        return 0
    return max(1, (len(text) + 3) // 4)


@dataclass
class LLMResponse:
    text: str
    provider: str
    model_name: str
    pricing_mode: str
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    cost_usd: float
    latency_ms: int


class LLMAdapter:
    """Unified interface supporting local reasoning mode and external LLM APIs via env keys."""

    def __init__(self, settings: Settings | None = None, provider: str | None = None) -> None:
        self.settings = settings or get_settings()
        self.provider = (provider or self.settings.llm_provider).lower()
        self.model_name = self.settings.llm_model

    def synthesize(self, *, system_prompt: str, user_prompt: str, structured_summary: str) -> LLMResponse:
        start = time.perf_counter()

        # Use real external provider only when explicitly configured AND API key is present.
        if self.provider == "openai" and os.getenv("OPENAI_API_KEY"):
            try:
                from openai import OpenAI

                client = OpenAI(api_key=os.getenv("OPENAI_API_KEY"))
                model = self.model_name if self.model_name != "local-react-v1" else "gpt-4o-mini"
                resp = client.chat.completions.create(
                    model=model,
                    messages=[
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    temperature=0.1,
                    max_tokens=450,
                )
                text = resp.choices[0].message.content or structured_summary
                p_tok = resp.usage.prompt_tokens if resp.usage else estimate_tokens(system_prompt + user_prompt)
                c_tok = resp.usage.completion_tokens if resp.usage else estimate_tokens(text)
                cost = self.settings.pricing.calculate_cost("openai", p_tok, c_tok)
                elapsed = int((time.perf_counter() - start) * 1000)
                return LLMResponse(
                    text=text,
                    provider="openai",
                    model_name=model,
                    pricing_mode="live-api-usage",
                    prompt_tokens=p_tok,
                    completion_tokens=c_tok,
                    total_tokens=p_tok + c_tok,
                    cost_usd=cost,
                    latency_ms=elapsed,
                )
            except Exception as exc:  # Fallback cleanly without fabricating API usage
                structured_summary = f"{structured_summary}\n(Note: live OpenAI call unavailable: {type(exc).__name__}; used local synthesis.)"

        if self.provider == "anthropic" and os.getenv("ANTHROPIC_API_KEY"):
            import httpx

            model = self.model_name if self.model_name != "local-react-v1" else "claude-3-5-haiku-latest"
            try:
                r = httpx.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={
                        "x-api-key": os.environ["ANTHROPIC_API_KEY"],
                        "anthropic-version": "2023-06-01",
                        "content-type": "application/json",
                    },
                    json={
                        "model": model,
                        "max_tokens": 450,
                        "system": system_prompt,
                        "messages": [{"role": "user", "content": user_prompt}],
                    },
                    timeout=15.0,
                )
                r.raise_for_status()
                data: dict[str, Any] = r.json()
                text = "".join(b.get("text", "") for b in data.get("content", [])) or structured_summary
                usage = data.get("usage", {})
                p_tok = int(usage.get("input_tokens", estimate_tokens(system_prompt + user_prompt)))
                c_tok = int(usage.get("output_tokens", estimate_tokens(text)))
                cost = self.settings.pricing.calculate_cost("anthropic", p_tok, c_tok)
                elapsed = int((time.perf_counter() - start) * 1000)
                return LLMResponse(
                    text=text,
                    provider="anthropic",
                    model_name=model,
                    pricing_mode="live-api-usage",
                    prompt_tokens=p_tok,
                    completion_tokens=c_tok,
                    total_tokens=p_tok + c_tok,
                    cost_usd=cost,
                    latency_ms=elapsed,
                )
            except Exception as exc:
                structured_summary = f"{structured_summary}\n(Note: live Anthropic call unavailable: {type(exc).__name__}; used local synthesis.)"

        if self.provider == "gemini" and os.getenv("GEMINI_API_KEY"):
            import httpx

            model = self.model_name if self.model_name != "local-react-v1" else "gemini-2.0-flash"
            try:
                url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
                r = httpx.post(
                    url,
                    params={"key": os.environ["GEMINI_API_KEY"]},
                    json={
                        "system_instruction": {"parts": [{"text": system_prompt}]},
                        "contents": [{"parts": [{"text": user_prompt}]}],
                    },
                    timeout=15.0,
                )
                r.raise_for_status()
                data = r.json()
                text = data["candidates"][0]["content"]["parts"][0]["text"]
                usage = data.get("usageMetadata", {})
                p_tok = int(usage.get("promptTokenCount", estimate_tokens(system_prompt + user_prompt)))
                c_tok = int(usage.get("candidatesTokenCount", estimate_tokens(text)))
                cost = self.settings.pricing.calculate_cost("gemini", p_tok, c_tok)
                elapsed = int((time.perf_counter() - start) * 1000)
                return LLMResponse(
                    text=text,
                    provider="gemini",
                    model_name=model,
                    pricing_mode="live-api-usage",
                    prompt_tokens=p_tok,
                    completion_tokens=c_tok,
                    total_tokens=p_tok + c_tok,
                    cost_usd=cost,
                    latency_ms=elapsed,
                )
            except Exception as exc:
                structured_summary = f"{structured_summary}\n(Note: live Gemini call unavailable: {type(exc).__name__}; used local synthesis.)"

        # Transparent local synthesis mode (no fabricated external billing or API calls).
        p_tok = estimate_tokens(system_prompt + user_prompt)
        c_tok = estimate_tokens(structured_summary)
        elapsed = max(1, int((time.perf_counter() - start) * 1000))
        return LLMResponse(
            text=structured_summary,
            provider="local",
            model_name="local-react-v1",
            pricing_mode="local-zero-cost",
            prompt_tokens=p_tok,
            completion_tokens=c_tok,
            total_tokens=p_tok + c_tok,
            cost_usd=0.0,
            latency_ms=elapsed,
        )
