"""Shared pytest fixtures for OpsSentinel agent tests."""

from __future__ import annotations

import pytest

from app.db.session import DatabaseManager


@pytest.fixture()
def db_session(tmp_path):
    db_file = tmp_path / "test_opssentinel.db"
    manager = DatabaseManager(f"sqlite:///{db_file}")
    manager.init_db()
    with manager.session() as db:
        manager.ensure_tenant_and_user(db, "tenant-demo", "user-sre", daily_budget_usd=5.0, monthly_budget_usd=50.0)
        manager.ensure_tenant_and_user(db, "tenant-beta", "user-beta", daily_budget_usd=1.0, monthly_budget_usd=10.0)
        yield db
