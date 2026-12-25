"""Structured trace recorder persisting AgentSteps and exporting JSON traces."""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from sqlalchemy.orm import Session

from app.audit.audit_chain import redact_secrets
from app.db.models import AgentStep


class TraceManager:
    def __init__(self, db: Session, run_id: str, tenant_id: str) -> None:
        self.db = db
        self.run_id = run_id
        self.tenant_id = tenant_id
        self.steps: list[dict[str, Any]] = []

    def record_step(
        self,
        *,
        step_number: int,
        action_type: str,
        thought: str,
        status: str,
        tool_name: str | None = None,
        validated_input: dict[str, Any] | None = None,
        observation: dict[str, Any] | None = None,
        error_message: str | None = None,
        duration_ms: int = 0,
    ) -> dict[str, Any]:
        safe_in = redact_secrets(validated_input) if validated_input is not None else None
        safe_obs = redact_secrets(observation) if observation is not None else None
        safe_err = redact_secrets(error_message) if error_message else None
        now = datetime.now(timezone.utc)

        step_row = AgentStep(
            id=f"stp-{uuid.uuid4().hex[:12]}",
            run_id=self.run_id,
            tenant_id=self.tenant_id,
            step_number=step_number,
            action_type=action_type,
            thought=thought,
            tool_name=tool_name,
            validated_input_json=json.dumps(safe_in) if safe_in is not None else None,
            status=status,
            observation_json=json.dumps(safe_obs) if safe_obs is not None else None,
            error_message=safe_err,
            duration_ms=duration_ms,
            created_at=now,
        )
        self.db.add(step_row)
        self.db.flush()

        step_dict = {
            "step_number": step_number,
            "action_type": action_type,
            "thought": thought,
            "tool_name": tool_name,
            "validated_input": safe_in,
            "status": status,
            "observation": safe_obs,
            "error_message": safe_err,
            "duration_ms": duration_ms,
            "timestamp": now.isoformat(),
        }
        self.steps.append(step_dict)
        return step_dict

    @staticmethod
    def save_trace_file(path: Path, trace_payload: dict[str, Any]) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(trace_payload, indent=2), encoding="utf-8")
