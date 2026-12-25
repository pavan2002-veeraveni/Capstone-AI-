"""Tool 3: Incident workflow actions with real DB persistence and irreversible-action gating."""

from __future__ import annotations

import uuid
from typing import Any, Literal

from pydantic import BaseModel, Field

from app.db.models import IncidentTicket
from app.tools.registry import ToolDefinition

ESCALATION_CHANNELS = {
    "payments-api": "#inc-payments",
    "postgres-primary": "#inc-database",
    "auth-service": "#inc-identity",
    "redis-cache": "#inc-identity",
    "checkout-worker": "#inc-commerce",
    "billing-scheduler": "#inc-finops",
    "search-index": "#inc-discovery",
    "api-gateway": "#inc-edge",
    "security": "#sec-ops",
}


class IncidentWorkflowInput(BaseModel):
    action: Literal[
        "create_ticket",
        "notify_oncall",
        "draft_postmortem",
        "rollback_deployment",
        "purge_cache",
        "scale_down_service",
    ]
    service: str = Field(min_length=2, max_length=64)
    severity: Literal["SEV-1", "SEV-2", "SEV-3"] = "SEV-2"
    summary: str = Field(min_length=5, max_length=500)
    target_version: str | None = Field(default=None, max_length=64)


class IncidentWorkflowOutput(BaseModel):
    ticket_id: str
    action: str
    service: str
    severity: str
    status: str
    escalation_channel: str
    reversible: bool
    message: str
    citations: list[str]


IRREVERSIBLE_WORKFLOW_ACTIONS = {"rollback_deployment", "purge_cache", "scale_down_service"}


def _execute_workflow(params: IncidentWorkflowInput, ctx: dict[str, Any]) -> dict[str, Any]:
    channel = ESCALATION_CHANNELS.get(params.service.lower(), "#inc-sre-general")
    reversible = params.action not in IRREVERSIBLE_WORKFLOW_ACTIONS
    ticket_id = f"INC-{uuid.uuid4().hex[:6].upper()}"
    status = "executed" if not reversible else "open"
    if params.action == "notify_oncall":
        status = "notified"
    elif params.action == "draft_postmortem":
        status = "drafted"

    db = ctx.get("db")
    if db is not None:
        ticket = IncidentTicket(
            id=ticket_id,
            tenant_id=ctx["tenant_id"],
            run_id=ctx.get("run_id"),
            service=params.service,
            severity=params.severity,
            action_type=params.action,
            summary=params.summary,
            status=status,
            escalation_channel=channel,
        )
        db.add(ticket)
        db.flush()

    version_note = f" to {params.target_version}" if params.target_version else ""
    message = f"Action '{params.action}'{version_note} recorded as {ticket_id} on {params.service} ({params.severity}) -> {channel}"
    return {
        "ticket_id": ticket_id,
        "action": params.action,
        "service": params.service,
        "severity": params.severity,
        "status": status,
        "escalation_channel": channel,
        "reversible": reversible,
        "message": message,
        "citations": [ticket_id],
    }


def build_incident_workflow_tool(timeout_seconds: float = 5.0) -> ToolDefinition:
    return ToolDefinition(
        name="incident_workflow",
        description="Execute incident workflows: create tickets, notify on-call, draft post-mortems, or request confirmed irreversible actions (rollback_deployment, purge_cache, scale_down_service).",
        category="workflow",
        input_model=IncidentWorkflowInput,
        output_model=IncidentWorkflowOutput,
        handler=_execute_workflow,
        permission_scope="tool:incident_workflow",
        timeout_seconds=timeout_seconds,
        is_irreversible=False,  # Per-action irreversibility enforced by PolicyEngine
    )
