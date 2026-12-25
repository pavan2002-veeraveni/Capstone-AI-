"""SQLAlchemy engine and session management supporting PostgreSQL and SQLite."""

from __future__ import annotations

from collections.abc import Generator
from contextlib import contextmanager

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.config import get_settings
from app.db.models import Base, Budget, Tenant, User


def create_db_engine(database_url: str | None = None) -> Engine:
    url = database_url or get_settings().database_url
    if url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg://", 1)
    connect_args = {"check_same_thread": False} if url.startswith("sqlite") else {}
    engine = create_engine(url, future=True, pool_pre_ping=True, connect_args=connect_args)
    if url.startswith("sqlite"):

        @event.listens_for(engine, "connect")
        def _set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return engine


class DatabaseManager:
    def __init__(self, database_url: str | None = None) -> None:
        self.engine = create_db_engine(database_url)
        self.SessionLocal = sessionmaker(bind=self.engine, autoflush=False, autocommit=False, future=True)

    def init_db(self) -> None:
        Base.metadata.create_all(bind=self.engine)

    @contextmanager
    def session(self) -> Generator[Session, None, None]:
        db = self.SessionLocal()
        try:
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def ensure_tenant_and_user(
        self,
        db: Session,
        tenant_id: str,
        user_id: str,
        daily_budget_usd: float | None = None,
        monthly_budget_usd: float | None = None,
    ) -> None:
        """Ensure tenant, user, and budget records exist for direct CLI/eval runs."""
        settings = get_settings()
        tenant = db.get(Tenant, tenant_id)
        if not tenant:
            slug = tenant_id.removeprefix("tenant-")
            tenant = Tenant(id=tenant_id, slug=slug, name=f"Tenant {slug}", status="active")
            db.add(tenant)
            db.flush()

        user = db.get(User, user_id)
        if not user:
            user = User(
                id=user_id,
                tenant_id=tenant_id,
                email=f"{user_id}@{tenant.slug}.local",
                password_hash="!service-account!",
                full_name=f"Operator {user_id}",
                is_active=True,
            )
            db.add(user)
            db.flush()

        budget = db.query(Budget).filter(Budget.tenant_id == tenant_id).first()
        if not budget:
            budget = Budget(
                id=f"budget-{tenant_id}",
                tenant_id=tenant_id,
                daily_limit_usd=daily_budget_usd if daily_budget_usd is not None else settings.default_daily_budget_usd,
                monthly_limit_usd=(
                    monthly_budget_usd if monthly_budget_usd is not None else settings.default_monthly_budget_usd
                ),
            )
            db.add(budget)
            db.flush()
