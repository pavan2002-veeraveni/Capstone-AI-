"""Central environment-driven configuration for OpsSentinel Agent Service."""

from __future__ import annotations

import os
from dataclasses import dataclass, field


def _bool_env(name: str, default: bool) -> bool:
    val = os.getenv(name)
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class PricingTable:
    """Configurable USD per 1M tokens pricing table."""

    prices: dict[str, tuple[float, float]] = field(
        default_factory=lambda: {
            "local": (0.0, 0.0),
            "openai": (
                float(os.getenv("OPENAI_INPUT_PRICE_PER_1M", "0.15")),
                float(os.getenv("OPENAI_OUTPUT_PRICE_PER_1M", "0.60")),
            ),
            "anthropic": (
                float(os.getenv("ANTHROPIC_INPUT_PRICE_PER_1M", "0.80")),
                float(os.getenv("ANTHROPIC_OUTPUT_PRICE_PER_1M", "4.00")),
            ),
            "gemini": (
                float(os.getenv("GEMINI_INPUT_PRICE_PER_1M", "0.10")),
                float(os.getenv("GEMINI_OUTPUT_PRICE_PER_1M", "0.40")),
            ),
        }
    )

    def calculate_cost(self, provider: str, prompt_tokens: int, completion_tokens: int) -> float:
        in_rate, out_rate = self.prices.get(provider.lower(), (0.0, 0.0))
        cost = (prompt_tokens / 1_000_000.0) * in_rate + (completion_tokens / 1_000_000.0) * out_rate
        return round(cost, 8)


@dataclass(frozen=True)
class Settings:
    database_url: str = field(
        default_factory=lambda: os.getenv("AGENT_DATABASE_URL")
        or os.getenv("DATABASE_URL")
        or ("sqlite:////tmp/opssentinel_agent.db" if os.getenv("VERCEL") else "sqlite:///./runtime_agent.db")
    )
    internal_service_secret: str = field(default_factory=lambda: os.getenv("INTERNAL_SERVICE_SECRET", ""))
    default_max_steps: int = field(default_factory=lambda: int(os.getenv("DEFAULT_MAX_STEPS", "12")))
    default_tool_timeout_seconds: float = field(
        default_factory=lambda: float(os.getenv("DEFAULT_TOOL_TIMEOUT_SECONDS", "5.0"))
    )
    default_daily_budget_usd: float = field(
        default_factory=lambda: float(os.getenv("DEFAULT_TENANT_DAILY_BUDGET_USD", "5.00"))
    )
    default_monthly_budget_usd: float = field(
        default_factory=lambda: float(os.getenv("DEFAULT_TENANT_MONTHLY_BUDGET_USD", "50.00"))
    )
    llm_provider: str = field(default_factory=lambda: os.getenv("LLM_PROVIDER", "local").lower())
    llm_model: str = field(default_factory=lambda: os.getenv("LLM_MODEL", "local-react-v1"))
    evidence_replan_gate: bool = field(default_factory=lambda: _bool_env("EVIDENCE_REPLAN_GATE", True))
    max_tool_retries: int = 2
    loop_repeat_threshold: int = 2
    pricing: PricingTable = field(default_factory=PricingTable)


def get_settings() -> Settings:
    return Settings()
