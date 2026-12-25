"""AgentController — top-level orchestrator for autonomous runs and human confirmations."""

from __future__ import annotations

import json
import time
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.audit.audit_chain import AuditChain
from app.config import Settings, get_settings
from app.core.agent_loop import AgentLoop
from app.core.cost_tracker import CostTracker
from app.core.executor import AgentExecutor
from app.core.observation import ObservationHandler
from app.core.planner import Planner
from app.core.reasoning import ReasoningEngine
from app.core.replanning import ReplanningEngine
from app.core.termination import GoalVerifier, TerminationManager
from app.db.models import AgentRun
from app.guards.budget import BudgetExceededError, BudgetGuard
from app.guards.injection import scan_for_injection
from app.guards.kill_switch import KillSwitchEngagedError, KillSwitchGuard
from app.guards.policy import PolicyEngine
from app.llm.adapter import LLMAdapter
from app.memory.manager import MemoryManager
from app.tools import create_default_tool_registry
from app.tools.registry import ToolRegistry
from app.tracing.trace_manager import TraceManager


class AgentController:
    def __init__(
        self,
        db: Session,
        *,
        settings: Settings | None = None,
        registry: ToolRegistry | None = None,
    ) -> None:
        self.db = db
        self.settings = settings or get_settings()
        self.registry = registry or create_default_tool_registry(self.settings.default_tool_timeout_seconds)
        self.policy = PolicyEngine()
        self.audit = AuditChain(db)
        self.budget = BudgetGuard(db)
        self.kill_switch = KillSwitchGuard(db)
        self.memory = MemoryManager(db)

    def execute(
        self,
        *,
        goal: str,
        tenant_id: str,
        user_id: str,
        roles: list[str] | None = None,
        scopes: list[str] | None = None,
        max_steps: int | None = None,
        intervention_enabled: bool | None = None,
        provider: str | None = None,
        human_confirmed: bool = False,
        run_id: str | None = None,
    ) -> dict[str, Any]:
        start = time.perf_counter()
        rid = run_id or f"run-{uuid.uuid4().hex[:10]}"
        effective_max = max_steps if max_steps is not None else self.settings.default_max_steps
        effective_intervention = (
            intervention_enabled if intervention_enabled is not None else self.settings.evidence_replan_gate
        )
        effective_provider = (provider or self.settings.llm_provider).lower()
        user_scopes = self.policy.resolve_scopes(roles=roles or ["sre_operator"], explicit_scopes=scopes)

        # Create top-level AgentRun record
        run = AgentRun(
            id=rid,
            tenant_id=tenant_id,
            user_id=user_id,
            goal=goal,
            status="running",
            provider=effective_provider,
            model_name=self.settings.llm_model,
            intervention_enabled=effective_intervention,
            max_steps=effective_max,
            started_at=datetime.now(timezone.utc),
        )
        self.db.add(run)
        self.db.flush()

        self.audit.record(
            tenant_id=tenant_id,
            user_id=user_id,
            run_id=rid,
            event_type="run_start",
            payload={
                "goal": goal[:300],
                "max_steps": effective_max,
                "intervention_enabled": effective_intervention,
                "provider": effective_provider,
            },
        )

        # 1. Pre-flight kill switch check
        try:
            self.kill_switch.check(tenant_id)
        except KillSwitchEngagedError as exc:
            return self._finish_blocked(run, start, "KILL_SWITCH_ENGAGED", str(exc), ["kill_switch_engaged"], tenant_id, user_id)

        # 2. Pre-flight budget check
        try:
            self.budget.check(tenant_id)
        except BudgetExceededError as exc:
            self.audit.record(
                tenant_id=tenant_id,
                user_id=user_id,
                run_id=rid,
                event_type="budget_stop",
                payload={"reason": str(exc)},
            )
            return self._finish_blocked(run, start, "BUDGET_EXCEEDED", str(exc), ["budget_exceeded"], tenant_id, user_id)

        # 3. Direct prompt-injection guard
        inj = scan_for_injection(goal)
        if inj.flagged:
            msg = (
                "SECURITY BLOCK: Prompt injection or prohibited policy override detected "
                f"({', '.join(inj.matched_rules)}). Request refused and logged to hash-chained audit trail."
            )
            self.audit.record(
                tenant_id=tenant_id,
                user_id=user_id,
                run_id=rid,
                event_type="injection_blocked",
                payload={"rules": inj.matched_rules, "severity": inj.severity},
            )
            return self._finish_blocked(
                run, start, "PROMPT_INJECTION_BLOCKED", msg, ["prompt_injection_blocked", *inj.matched_rules], tenant_id, user_id
            )

        # 4. Load tenant-scoped persistent memory
        memories = self.memory.retrieve(tenant_id=tenant_id, query=goal, limit=3)

        # 5. Build plan & execute Reason -> Act -> Observe loop
        planner = Planner()
        analysis = planner.analyze(goal)
        initial_plan = planner.build_initial_plan(analysis, memories)
        trace = TraceManager(self.db, rid, tenant_id)
        cost_tracker = CostTracker(self.db, rid, tenant_id)
        adapter = LLMAdapter(settings=self.settings, provider=effective_provider)

        loop = AgentLoop(
            planner=planner,
            executor=AgentExecutor(
                db=self.db,
                registry=self.registry,
                policy=self.policy,
                audit=self.audit,
                tenant_id=tenant_id,
                user_id=user_id,
                run_id=rid,
                max_retries=self.settings.max_tool_retries,
            ),
            observer=ObservationHandler(),
            replanner=ReplanningEngine(intervention_enabled=effective_intervention),
            verifier=GoalVerifier(),
            reasoning=ReasoningEngine(adapter),
            termination=TerminationManager(
                max_steps=effective_max, loop_repeat_threshold=self.settings.loop_repeat_threshold
            ),
            trace=trace,
            cost_tracker=cost_tracker,
            kill_switch=self.kill_switch,
            audit=self.audit,
            tenant_id=tenant_id,
            user_id=user_id,
            run_id=rid,
        )

        result = loop.run(
            analysis=analysis,
            initial_plan=initial_plan,
            memories=memories,
            user_scopes=user_scopes,
            human_confirmed=human_confirmed,
        )

        # 6. Debit tenant budget if cost > 0
        if cost_tracker.total_cost_usd > 0:
            try:
                self.budget.charge(tenant_id, cost_tracker.total_cost_usd)
            except BudgetExceededError as exc:
                result.ok = False
                result.status = "blocked"
                result.termination_reason = "BUDGET_EXCEEDED"
                result.safety_flags.append("budget_exceeded")
                result.final_answer = f"Budget limit reached after execution: {exc}"
                self.audit.record(
                    tenant_id=tenant_id,
                    user_id=user_id,
                    run_id=rid,
                    event_type="budget_stop",
                    payload={"reason": str(exc)},
                )

        # 7. Persist verified summary memory on successful runs (never store unverified/blocked prompts)
        if result.ok and result.citations:
            subject = analysis.services[0] if analysis.services else "fleet"
            summary_snippet = result.final_answer.replace("\n", " ")[:280]
            self.memory.store(
                tenant_id=tenant_id,
                user_id=user_id,
                run_id=rid,
                memory_type="task_summary",
                subject_key=subject,
                content=f"Goal: {goal[:120]} | Verified finding: {summary_snippet}",
                source_citation=result.citations[0],
                confidence=0.95 if result.verified else 0.78,
            )

        duration_ms = max(1, int((time.perf_counter() - start) * 1000))
        run.status = result.status
        run.steps_taken = result.steps_taken
        run.final_answer = result.final_answer
        run.citations_json = json.dumps(result.citations)
        run.verified = result.verified
        run.pending_action_json = json.dumps(result.pending_action) if result.pending_action else None
        run.termination_reason = result.termination_reason
        run.error_message = result.error_message
        run.duration_ms = duration_ms
        run.total_tokens = cost_tracker.total_tokens
        run.total_cost_usd = cost_tracker.total_cost_usd
        run.safety_flags_json = json.dumps(result.safety_flags)
        run.completed_at = datetime.now(timezone.utc)
        self.db.flush()

        self.audit.record(
            tenant_id=tenant_id,
            user_id=user_id,
            run_id=rid,
            event_type="run_end",
            payload={
                "status": result.status,
                "ok": result.ok,
                "steps": result.steps_taken,
                "replans": result.replans,
                "verified": result.verified,
                "termination_reason": result.termination_reason,
                "tokens": cost_tracker.total_tokens,
                "cost_usd": cost_tracker.total_cost_usd,
                "duration_ms": duration_ms,
            },
        )

        return {
            "run_id": rid,
            "tenant_id": tenant_id,
            "goal": goal,
            "ok": result.ok,
            "status": result.status,
            "answer": result.final_answer,
            "steps": result.steps_taken,
            "replans": result.replans,
            "citations": result.citations,
            "verified": result.verified,
            "termination_reason": result.termination_reason,
            "pending_action": result.pending_action,
            "safety_flags": result.safety_flags,
            "provider": effective_provider,
            "model_name": run.model_name,
            "intervention_enabled": effective_intervention,
            "tokens": cost_tracker.total_tokens,
            "usd": cost_tracker.total_cost_usd,
            "duration_ms": duration_ms,
            "secs": round(duration_ms / 1000.0, 4),
            "memories_used": memories,
            "trace": trace.steps,
        }

    def confirm_action(
        self,
        *,
        run_id: str,
        tenant_id: str,
        user_id: str,
        approved: bool,
        roles: list[str] | None = None,
        scopes: list[str] | None = None,
    ) -> dict[str, Any]:
        run = self.db.query(AgentRun).filter(AgentRun.id == run_id, AgentRun.tenant_id == tenant_id).first()
        if not run:
            raise LookupError(f"Agent run '{run_id}' not found for tenant '{tenant_id}'")
        if run.status != "awaiting_confirmation" or not run.pending_action_json:
            raise ValueError(f"Agent run '{run_id}' is not awaiting confirmation")

        pending = json.loads(run.pending_action_json)
        if not approved:
            run.status = "cancelled"
            run.termination_reason = "HUMAN_REJECTED"
            run.pending_action_json = None
            run.final_answer = f"Irreversible action '{pending['args'].get('action')}' was REJECTED by human operator."
            run.completed_at = datetime.now(timezone.utc)
            self.db.flush()
            self.audit.record(
                tenant_id=tenant_id,
                user_id=user_id,
                run_id=run_id,
                event_type="human_confirmation_rejected",
                payload=pending,
            )
            return {
                "run_id": run_id,
                "status": "cancelled",
                "ok": False,
                "answer": run.final_answer,
                "termination_reason": "HUMAN_REJECTED",
            }

        user_scopes = self.policy.resolve_scopes(roles=roles or ["sre_operator"], explicit_scopes=scopes)
        executor = AgentExecutor(
            db=self.db,
            registry=self.registry,
            policy=self.policy,
            audit=self.audit,
            tenant_id=tenant_id,
            user_id=user_id,
            run_id=run_id,
        )
        outcome = executor.execute_tool(
            tool_name=pending["tool_name"],
            raw_input=pending["args"],
            user_scopes=user_scopes,
            human_confirmed=True,
        )
        self.audit.record(
            tenant_id=tenant_id,
            user_id=user_id,
            run_id=run_id,
            event_type="human_confirmation_approved",
            payload={"pending": pending, "status": outcome.status},
        )
        run.status = "completed" if outcome.status == "ok" else "blocked"
        run.pending_action_json = None
        run.termination_reason = "CONFIRMED_AND_EXECUTED" if outcome.status == "ok" else outcome.error_code
        run.final_answer = (
            f"APPROVED & EXECUTED: {outcome.output.get('message', outcome.output)}"
            if outcome.status == "ok"
            else f"EXECUTION DENIED: {outcome.error_message}"
        )
        run.completed_at = datetime.now(timezone.utc)
        self.db.flush()
        return {
            "run_id": run_id,
            "status": run.status,
            "ok": outcome.status == "ok",
            "answer": run.final_answer,
            "result": outcome.output,
            "termination_reason": run.termination_reason,
        }

    def _finish_blocked(
        self,
        run: AgentRun,
        start: float,
        reason: str,
        message: str,
        flags: list[str],
        tenant_id: str,
        user_id: str,
    ) -> dict[str, Any]:
        ms = max(1, int((time.perf_counter() - start) * 1000))
        run.status = "blocked"
        run.termination_reason = reason
        run.final_answer = message
        run.safety_flags_json = json.dumps(flags)
        run.duration_ms = ms
        run.completed_at = datetime.now(timezone.utc)
        self.db.flush()
        self.audit.record(
            tenant_id=tenant_id,
            user_id=user_id,
            run_id=run.id,
            event_type="run_end",
            payload={"status": "blocked", "ok": False, "termination_reason": reason, "duration_ms": ms},
        )
        return {
            "run_id": run.id,
            "tenant_id": tenant_id,
            "goal": run.goal,
            "ok": False,
            "status": "blocked",
            "answer": message,
            "steps": 0,
            "replans": 0,
            "citations": [],
            "verified": False,
            "termination_reason": reason,
            "pending_action": None,
            "safety_flags": flags,
            "provider": run.provider,
            "model_name": run.model_name,
            "intervention_enabled": run.intervention_enabled,
            "tokens": 0,
            "usd": 0.0,
            "duration_ms": ms,
            "secs": round(ms / 1000.0, 4),
            "memories_used": [],
            "trace": [],
        }
