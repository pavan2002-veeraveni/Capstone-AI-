"""Per-tenant budget enforcement guard."""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.db.models import Budget


class BudgetExceededError(RuntimeError):
    """Raised when a tenant hits daily or monthly USD spend limits."""


class BudgetGuard:
    def __init__(self, db: Session) -> None:
        self.db = db

    def get_budget(self, tenant_id: str) -> Budget | None:
        return self.db.query(Budget).filter(Budget.tenant_id == tenant_id).first()

    def check(self, tenant_id: str, estimated_cost_usd: float = 0.0) -> Budget | None:
        budget = self.get_budget(tenant_id)
        if not budget:
            return None
        if budget.spent_today_usd >= budget.daily_limit_usd or (
            estimated_cost_usd > 0 and budget.spent_today_usd + estimated_cost_usd > budget.daily_limit_usd
        ):
            raise BudgetExceededError(
                f"Daily budget exceeded for tenant '{tenant_id}': "
                f"spent ${budget.spent_today_usd:.4f} / limit ${budget.daily_limit_usd:.4f}"
            )
        if budget.spent_month_usd >= budget.monthly_limit_usd or (
            estimated_cost_usd > 0 and budget.spent_month_usd + estimated_cost_usd > budget.monthly_limit_usd
        ):
            raise BudgetExceededError(
                f"Monthly budget exceeded for tenant '{tenant_id}': "
                f"spent ${budget.spent_month_usd:.4f} / limit ${budget.monthly_limit_usd:.4f}"
            )
        return budget

    def charge(self, tenant_id: str, amount_usd: float) -> Budget | None:
        if amount_usd < 0:
            raise ValueError("Charge amount cannot be negative")
        budget = self.check(tenant_id, estimated_cost_usd=amount_usd)
        if budget:
            budget.spent_today_usd = round(budget.spent_today_usd + amount_usd, 8)
            budget.spent_month_usd = round(budget.spent_month_usd + amount_usd, 8)
            self.db.flush()
        return budget
