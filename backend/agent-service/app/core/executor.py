"""Tool executor wrapping validation, policy check, timeout, retries, and DB execution audit."""

from __future__ import annotations

import json
import time
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy.orm import Session

from app.audit.audit_chain import AuditChain, redact_secrets
from app.db.models import ToolExecution
from app.guards.policy import PolicyDecision, PolicyEngine
from app.guards.timeout import ToolTimeoutError, call_with_timeout
from app.tools.registry import ToolRegistry, ToolValidationError, ToolValidator


@dataclass
class ExecutionOutcome:
    status: str  # ok | error | timeout | validation_error | policy_blocked | confirmation_required
    output: dict[str, Any]
    retry_count: int
    duration_ms: int
    error_code: str | None = None
    error_message: str | None = None
    policy_decision: PolicyDecision | None = None
    validated_input: dict[str, Any] | None = None


class AgentExecutor:
    def __init__(
        self,
        *,
        db: Session,
        registry: ToolRegistry,
        policy: PolicyEngine,
        audit: AuditChain,
        tenant_id: str,
        user_id: str,
        run_id: str,
        max_retries: int = 2,
    ) -> None:
        self.db = db
        self.registry = registry
        self.policy = policy
        self.audit = audit
        self.tenant_id = tenant_id
        self.user_id = user_id
        self.run_id = run_id
        self.max_retries = max_retries

    def execute_tool(
        self,
        *,
        tool_name: str,
        raw_input: dict[str, Any],
        user_scopes: set[str],
        human_confirmed: bool = False,
    ) -> ExecutionOutcome:
        start = time.perf_counter()
        tool = self.registry.get(tool_name)
        if not tool or not tool.is_enabled:
            msg = f"Tool '{tool_name}' is not registered or disabled"
            self._persist(tool_name, raw_input, None, "error", 0, 0, "TOOL_NOT_FOUND", msg)
            return ExecutionOutcome("error", {"error": msg}, 0, 0, "TOOL_NOT_FOUND", msg)

        # 1. Input schema validation
        try:
            validated_model = ToolValidator.validate_input(tool, raw_input)
            validated_dict = validated_model.model_dump()
        except ToolValidationError as exc:
            ms = int((time.perf_counter() - start) * 1000)
            self._persist(tool_name, raw_input, None, "validation_error", 0, ms, "VALIDATION_ERROR", str(exc))
            self.audit.record(
                tenant_id=self.tenant_id,
                user_id=self.user_id,
                run_id=self.run_id,
                event_type="tool_validation_failed",
                payload={"tool": tool_name, "error": str(exc)},
            )
            return ExecutionOutcome("validation_error", {"error": str(exc)}, 0, ms, "VALIDATION_ERROR", str(exc))

        # 2. Policy & RBAC & irreversible confirmation gate
        action_name = validated_dict.get("action") if tool_name == "incident_workflow" else None
        decision = self.policy.evaluate(
            tool_name=tool_name,
            required_scope=tool.permission_scope,
            user_scopes=user_scopes,
            tool_is_irreversible=tool.is_irreversible,
            action_name=action_name,
            human_confirmed=human_confirmed,
        )
        if decision.requires_confirmation:
            ms = int((time.perf_counter() - start) * 1000)
            payload = {"tool": tool_name, "action": action_name, "reason": decision.reason, "input": validated_dict}
            self._persist(tool_name, validated_dict, None, "confirmation_required", 0, ms, "CONFIRMATION_REQUIRED", decision.reason)
            self.audit.record(
                tenant_id=self.tenant_id,
                user_id=self.user_id,
                run_id=self.run_id,
                event_type="confirmation_required",
                payload=payload,
            )
            return ExecutionOutcome(
                "confirmation_required",
                {"message": decision.reason, "pending_action": {"tool_name": tool_name, "args": validated_dict}},
                0,
                ms,
                "CONFIRMATION_REQUIRED",
                decision.reason,
                policy_decision=decision,
                validated_input=validated_dict,
            )

        if not decision.allowed:
            ms = int((time.perf_counter() - start) * 1000)
            self._persist(tool_name, validated_dict, None, "policy_blocked", 0, ms, "POLICY_BLOCKED", decision.reason)
            self.audit.record(
                tenant_id=self.tenant_id,
                user_id=self.user_id,
                run_id=self.run_id,
                event_type="policy_blocked",
                payload={"tool": tool_name, "action": action_name, "reason": decision.reason},
            )
            return ExecutionOutcome(
                "policy_blocked",
                {"error": decision.reason},
                0,
                ms,
                "POLICY_BLOCKED",
                decision.reason,
                policy_decision=decision,
                validated_input=validated_dict,
            )

        # 3. Execute with timeout and controlled retry on transient failures
        ctx = {"db": self.db, "tenant_id": self.tenant_id, "user_id": self.user_id, "run_id": self.run_id}
        retries = 0
        last_error: Exception | None = None
        while retries <= self.max_retries:
            try:
                raw_out = call_with_timeout(tool.handler, tool.timeout_seconds, validated_model, ctx)
                validated_out = ToolValidator.validate_output(tool, raw_out)
                ms = max(1, int((time.perf_counter() - start) * 1000))
                self._persist(tool_name, validated_dict, validated_out, "ok", retries, ms, None, None)
                if tool.audit_enabled:
                    self.audit.record(
                        tenant_id=self.tenant_id,
                        user_id=self.user_id,
                        run_id=self.run_id,
                        event_type="tool_executed",
                        payload={"tool": tool_name, "action": action_name, "retries": retries, "duration_ms": ms},
                    )
                return ExecutionOutcome(
                    "ok", validated_out, retries, ms, policy_decision=decision, validated_input=validated_dict
                )
            except ToolTimeoutError as exc:
                last_error = exc
                ms = int((time.perf_counter() - start) * 1000)
                self._persist(tool_name, validated_dict, None, "timeout", retries, ms, "TIMEOUT", str(exc))
                self.audit.record(
                    tenant_id=self.tenant_id,
                    user_id=self.user_id,
                    run_id=self.run_id,
                    event_type="tool_timeout",
                    payload={"tool": tool_name, "timeout_s": tool.timeout_seconds, "retries": retries},
                )
                return ExecutionOutcome("timeout", {"error": str(exc)}, retries, ms, "TIMEOUT", str(exc), validated_input=validated_dict)
            except Exception as exc:
                last_error = exc
                retries += 1
                if retries <= self.max_retries:
                    time.sleep(0.05 * retries)

        ms = int((time.perf_counter() - start) * 1000)
        msg = f"Tool '{tool_name}' failed after {self.max_retries} retries: {type(last_error).__name__}: {last_error}"
        self._persist(tool_name, validated_dict, None, "error", retries - 1, ms, "EXECUTION_ERROR", msg)
        self.audit.record(
            tenant_id=self.tenant_id,
            user_id=self.user_id,
            run_id=self.run_id,
            event_type="tool_error",
            payload={"tool": tool_name, "error": msg},
        )
        return ExecutionOutcome("error", {"error": msg}, retries - 1, ms, "EXECUTION_ERROR", msg, validated_input=validated_dict)

    def _persist(
        self,
        tool_name: str,
        inp: dict[str, Any],
        out: dict[str, Any] | None,
        status: str,
        retries: int,
        duration_ms: int,
        error_code: str | None,
        error_message: str | None,
    ) -> None:
        row = ToolExecution(
            id=f"tex-{uuid.uuid4().hex[:12]}",
            run_id=self.run_id,
            tenant_id=self.tenant_id,
            tool_name=tool_name,
            input_json=json.dumps(redact_secrets(inp)),
            output_json=json.dumps(redact_secrets(out)) if out is not None else None,
            status=status,
            retry_count=retries,
            duration_ms=duration_ms,
            error_code=error_code,
            error_message=redact_secrets(error_message) if error_message else None,
        )
        self.db.add(row)
        self.db.flush()
