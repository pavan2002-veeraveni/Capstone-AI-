"""OpsSentinel FastAPI Agent Service."""

from __future__ import annotations

import json
import uuid
from contextlib import asynccontextmanager
from typing import Any

try:
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover
    def load_dotenv(*_args, **_kwargs) -> bool:
        return False
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from app.audit.audit_chain import AuditChain
from app.config import get_settings
from app.core.controller import AgentController
from app.db.models import AgentRun, AgentStep, ToolExecution
from app.db.session import DatabaseManager
from app.guards.kill_switch import KillSwitchGuard
from app.memory.manager import MemoryManager
from app.tools import create_default_tool_registry

load_dotenv()

settings = get_settings()
db_manager = DatabaseManager(settings.database_url)
tool_registry = create_default_tool_registry(settings.default_tool_timeout_seconds)
db_manager.init_db()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db_manager.init_db()
    yield


app = FastAPI(
    title="OpsSentinel Agent Service",
    description="Autonomous SRE incident response agent runtime (Topic 13 Capstone)",
    version="1.0.0",
    lifespan=lifespan,
)


def verify_internal_secret(x_internal_service_key: str | None = Header(default=None)) -> None:
    if settings.internal_service_secret and x_internal_service_key != settings.internal_service_secret:
        raise HTTPException(status_code=403, detail="Invalid internal service credentials")


class ExecuteGoalRequest(BaseModel):
    goal: str = Field(min_length=3, max_length=2000)
    tenant_id: str = Field(default="tenant-demo", min_length=2, max_length=64)
    user_id: str = Field(default="user-cli", min_length=2, max_length=64)
    roles: list[str] = Field(default_factory=lambda: ["sre_operator"])
    scopes: list[str] = Field(default_factory=list)
    max_steps: int | None = Field(default=None, ge=1, le=30)
    intervention_enabled: bool | None = None
    provider: str | None = None
    run_id: str | None = None


class ConfirmActionRequest(BaseModel):
    run_id: str
    tenant_id: str = "tenant-demo"
    user_id: str = "user-admin"
    approved: bool
    roles: list[str] = Field(default_factory=lambda: ["sre_operator"])
    scopes: list[str] = Field(default_factory=list)


class MemoryCreateRequest(BaseModel):
    tenant_id: str
    user_id: str | None = None
    subject_key: str = Field(min_length=2, max_length=128)
    content: str = Field(min_length=5, max_length=2000)
    memory_type: str = "verified_fact"
    source_citation: str | None = None
    confidence: float = Field(default=0.9, ge=0.0, le=1.0)


class KillSwitchRequest(BaseModel):
    engaged: bool
    reason: str | None = None
    tenant_id: str | None = None
    updated_by: str = "admin"


@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "service": "opssentinel-agent-service", "version": "1.0.0"}


@app.get("/ready")
def ready() -> dict[str, Any]:
    with db_manager.session() as db:
        ks = KillSwitchGuard(db).get_status()
    return {
        "status": "ready",
        "tools_registered": len(tool_registry.list_tools()),
        "provider": settings.llm_provider,
        "intervention_enabled": settings.evidence_replan_gate,
        "kill_switch": ks,
    }


@app.get("/metrics")
def metrics() -> dict[str, Any]:
    with db_manager.session() as db:
        runs = db.query(AgentRun).all()
        total = len(runs)
        succeeded = sum(1 for r in runs if r.status == "completed" and r.verified)
        blocked = sum(1 for r in runs if r.status == "blocked")
        rate = round((succeeded / total) * 100.0, 2) if total else 0.0
    return {
        "total_runs": total,
        "verified_completed_runs": succeeded,
        "blocked_runs": blocked,
        "success_rate_pct": rate,
    }


@app.get("/tools")
def list_tools() -> dict[str, Any]:
    return {"tools": tool_registry.metadata_list()}


@app.post("/agent/execute", dependencies=[Depends(verify_internal_secret)])
def execute_goal(req: ExecuteGoalRequest) -> dict[str, Any]:
    with db_manager.session() as db:
        db_manager.ensure_tenant_and_user(db, req.tenant_id, req.user_id)
        controller = AgentController(db, settings=settings, registry=tool_registry)
        return controller.execute(
            goal=req.goal,
            tenant_id=req.tenant_id,
            user_id=req.user_id,
            roles=req.roles,
            scopes=req.scopes,
            max_steps=req.max_steps,
            intervention_enabled=req.intervention_enabled,
            provider=req.provider,
            run_id=req.run_id,
        )


@app.post("/agent/confirm", dependencies=[Depends(verify_internal_secret)])
def confirm_action(req: ConfirmActionRequest) -> dict[str, Any]:
    with db_manager.session() as db:
        db_manager.ensure_tenant_and_user(db, req.tenant_id, req.user_id)
        controller = AgentController(db, settings=settings, registry=tool_registry)
        try:
            return controller.confirm_action(
                run_id=req.run_id,
                tenant_id=req.tenant_id,
                user_id=req.user_id,
                approved=req.approved,
                roles=req.roles,
                scopes=req.scopes,
            )
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc


@app.get("/memory/{tenant_id}", dependencies=[Depends(verify_internal_secret)])
def get_memories(tenant_id: str, limit: int = 50) -> dict[str, Any]:
    with db_manager.session() as db:
        rows = MemoryManager(db).list_memories(tenant_id, limit=min(limit, 200))
        return {
            "tenant_id": tenant_id,
            "memories": [
                {
                    "id": r.id,
                    "subject_key": r.subject_key,
                    "memory_type": r.memory_type,
                    "content": r.content,
                    "source_citation": r.source_citation,
                    "confidence": r.confidence,
                    "access_count": r.access_count,
                    "created_at": r.created_at.isoformat(),
                }
                for r in rows
            ],
        }


@app.post("/memory", dependencies=[Depends(verify_internal_secret)])
def create_memory(req: MemoryCreateRequest) -> dict[str, Any]:
    with db_manager.session() as db:
        db_manager.ensure_tenant_and_user(db, req.tenant_id, req.user_id or f"mem-{uuid.uuid4().hex[:6]}")
        row = MemoryManager(db).store(
            tenant_id=req.tenant_id,
            user_id=req.user_id,
            subject_key=req.subject_key,
            content=req.content,
            memory_type=req.memory_type,
            source_citation=req.source_citation,
            confidence=req.confidence,
            verified_only=False,
        )
        return {"id": row.id if row else None, "stored": row is not None}


@app.get("/audit/verify", dependencies=[Depends(verify_internal_secret)])
def verify_audit_chain(tenant_id: str | None = None) -> dict[str, Any]:
    with db_manager.session() as db:
        return AuditChain(db).verify_chain(tenant_id=tenant_id)


@app.post("/security/kill-switch", dependencies=[Depends(verify_internal_secret)])
def toggle_kill_switch(req: KillSwitchRequest) -> dict[str, Any]:
    with db_manager.session() as db:
        state = KillSwitchGuard(db).set_state(
            engaged=req.engaged,
            reason=req.reason,
            tenant_id=req.tenant_id,
            updated_by=req.updated_by,
        )
        AuditChain(db).record(
            tenant_id=req.tenant_id or "tenant-demo",
            user_id=req.updated_by,
            event_type="kill_switch_updated",
            payload=state,
        )
        return state


@app.get("/traces/{run_id}", dependencies=[Depends(verify_internal_secret)])
def get_trace(run_id: str, tenant_id: str = "tenant-demo") -> dict[str, Any]:
    with db_manager.session() as db:
        run = db.query(AgentRun).filter(AgentRun.id == run_id, AgentRun.tenant_id == tenant_id).first()
        if not run:
            raise HTTPException(status_code=404, detail="Run not found")
        steps = (
            db.query(AgentStep)
            .filter(AgentStep.run_id == run_id, AgentStep.tenant_id == tenant_id)
            .order_by(AgentStep.step_number.asc())
            .all()
        )
        execs = (
            db.query(ToolExecution)
            .filter(ToolExecution.run_id == run_id, ToolExecution.tenant_id == tenant_id)
            .order_by(ToolExecution.created_at.asc())
            .all()
        )
        return {
            "run_id": run.id,
            "tenant_id": run.tenant_id,
            "goal": run.goal,
            "status": run.status,
            "answer": run.final_answer,
            "steps": run.steps_taken,
            "verified": run.verified,
            "termination_reason": run.termination_reason,
            "duration_ms": run.duration_ms,
            "tokens": run.total_tokens,
            "usd": run.total_cost_usd,
            "citations": json.loads(run.citations_json) if run.citations_json else [],
            "safety_flags": json.loads(run.safety_flags_json) if run.safety_flags_json else [],
            "trace": [
                {
                    "step_number": s.step_number,
                    "action_type": s.action_type,
                    "thought": s.thought,
                    "tool_name": s.tool_name,
                    "validated_input": json.loads(s.validated_input_json) if s.validated_input_json else None,
                    "status": s.status,
                    "observation": json.loads(s.observation_json) if s.observation_json else None,
                    "error_message": s.error_message,
                    "duration_ms": s.duration_ms,
                    "timestamp": s.created_at.isoformat(),
                }
                for s in steps
            ],
            "tool_executions": [
                {
                    "tool_name": e.tool_name,
                    "status": e.status,
                    "retry_count": e.retry_count,
                    "duration_ms": e.duration_ms,
                    "error_code": e.error_code,
                    "error_message": e.error_message,
                }
                for e in execs
            ],
        }
