"""CostTracker persisting ModelUsage rows and aggregating real token/USD accounting."""

from __future__ import annotations

import uuid

from sqlalchemy.orm import Session

from app.db.models import ModelUsage
from app.llm.adapter import LLMResponse


class CostTracker:
    def __init__(self, db: Session, run_id: str, tenant_id: str) -> None:
        self.db = db
        self.run_id = run_id
        self.tenant_id = tenant_id
        self.total_prompt_tokens = 0
        self.total_completion_tokens = 0
        self.total_tokens = 0
        self.total_cost_usd = 0.0

    def record(self, resp: LLMResponse) -> None:
        self.total_prompt_tokens += resp.prompt_tokens
        self.total_completion_tokens += resp.completion_tokens
        self.total_tokens += resp.total_tokens
        self.total_cost_usd = round(self.total_cost_usd + resp.cost_usd, 8)
        row = ModelUsage(
            id=f"mus-{uuid.uuid4().hex[:12]}",
            run_id=self.run_id,
            tenant_id=self.tenant_id,
            provider=resp.provider,
            model_name=resp.model_name,
            pricing_mode=resp.pricing_mode,
            prompt_tokens=resp.prompt_tokens,
            completion_tokens=resp.completion_tokens,
            total_tokens=resp.total_tokens,
            cost_usd=resp.cost_usd,
            latency_ms=resp.latency_ms,
        )
        self.db.add(row)
        self.db.flush()
