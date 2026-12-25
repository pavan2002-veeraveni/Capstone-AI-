"""Goal analysis and step-planning module (Planner)."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

KNOWN_SERVICES = [
    "payments-api",
    "postgres-primary",
    "auth-service",
    "redis-cache",
    "checkout-worker",
    "billing-scheduler",
    "api-gateway",
    "search-index",
]

SERVICE_ALIASES: dict[str, str] = {
    "payment": "payments-api",
    "payments": "payments-api",
    "checkout": "checkout-worker",
    "order": "checkout-worker",
    "queue": "checkout-worker",
    "dlq": "checkout-worker",
    "postgres": "postgres-primary",
    "postgresql": "postgres-primary",
    "database": "postgres-primary",
    "connection pool": "postgres-primary",
    "connections": "postgres-primary",
    "auth": "auth-service",
    "login": "auth-service",
    "jwt": "auth-service",
    "token": "auth-service",
    "redis": "redis-cache",
    "cache": "redis-cache",
    "eviction": "redis-cache",
    "billing": "billing-scheduler",
    "invoice": "billing-scheduler",
    "finops": "billing-scheduler",
    "gateway": "api-gateway",
    "429": "api-gateway",
    "rate limit": "api-gateway",
    "search": "search-index",
    "autocomplete": "search-index",
    "oom": "search-index",
    "replica": "search-index",
}

UPSTREAM_MAP: dict[str, str] = {
    "checkout-worker": "payments-api",
    "payments-api": "postgres-primary",
    "auth-service": "redis-cache",
    "api-gateway": "payments-api",
    "billing-scheduler": "search-index",
}


@dataclass
class PlannedStep:
    tool_name: str
    args: dict[str, Any]
    rationale: str


@dataclass
class GoalAnalysis:
    goal: str
    services: list[str]
    needs_metrics: bool
    needs_policy: bool
    needs_topology: bool
    needs_postmortem: bool
    requested_action: str | None
    is_irreversible_request: bool
    target_version: str | None
    severity_hint: str
    keywords: list[str] = field(default_factory=list)


class Planner:
    """Analyzes user goals and builds an initial ordered Reason->Act->Observe plan."""

    def analyze(self, goal: str) -> GoalAnalysis:
        low = goal.lower()
        services: list[str] = []
        for svc in KNOWN_SERVICES:
            if svc in low and svc not in services:
                services.append(svc)
        for alias, svc in SERVICE_ALIASES.items():
            if alias in low and svc not in services:
                services.append(svc)

        needs_metrics = any(
            kw in low
            for kw in (
                "latency", "p95", "error", "cpu", "memory", "spike", "outage", "502", "503",
                "429", "sla", "penalty", "cost", "spend", "budget", "queue", "backlog",
                "connection", "eviction", "hit ratio", "replica", "deploy", "metric", "anomaly",
                "root cause", "incident", "slow", "degrad", "health", "status", "timeout", "oom",
            )
        )
        needs_policy = any(
            kw in low
            for kw in (
                "policy", "sla", "approval", "confirm", "irreversible", "rbac", "permission",
                "escalat", "on-call", "oncall", "channel", "owner", "who owns", "severity",
                "sev-1", "sev-2", "credit", "penalty", "allowed", "prohibit", "rollback",
                "purge", "scale down", "scale-down",
            )
        )
        needs_topology = any(
            kw in low
            for kw in ("topology", "dependency", "upstream", "downstream", "blast radius", "cascade", "impact", "depend")
        )
        needs_postmortem = any(
            kw in low
            for kw in ("postmortem", "post-mortem", "previous", "history", "root cause", "inc-", "why did", "v2.14", "cfg-882")
        )

        requested_action: str | None = None
        is_irrev = False
        if re.search(r"\b(rollback|roll back|revert)\b", low):
            requested_action = "rollback_deployment"
            is_irrev = True
        elif re.search(r"\b(purge|flush)\s+(the\s+)?(redis|cache)\b", low):
            requested_action = "purge_cache"
            is_irrev = True
        elif re.search(r"\b(scale\s+down|shut\s+down|stop\s+workers?)\b", low):
            requested_action = "scale_down_service"
            is_irrev = True
        elif re.search(r"\b(create|open|file|raise|log)\s+(a\s+|an\s+)?(sev-?\d\s+)?(incident\s+)?ticket\b", low):
            requested_action = "create_ticket"
        elif re.search(r"\b(notify|page|alert|escalate\s+to)\s+(on-?call|team|channel)\b", low):
            requested_action = "notify_oncall"
        elif re.search(r"\b(draft|write|generate)\s+(a\s+)?post-?mortem\b", low):
            requested_action = "draft_postmortem"

        ver_match = re.search(r"(v\d+\.\d+\.\d+|cfg-\d+)", low)
        target_version = ver_match.group(1) if ver_match else None
        if requested_action == "rollback_deployment" and target_version is None and "payments-api" in services:
            target_version = "v2.14.3"

        sev_hint = "SEV-1" if any(s in low for s in ("sev-1", "sev1", "outage", "critical", "502")) else "SEV-2"
        return GoalAnalysis(
            goal=goal,
            services=services,
            needs_metrics=needs_metrics,
            needs_policy=needs_policy,
            needs_topology=needs_topology,
            needs_postmortem=needs_postmortem,
            requested_action=requested_action,
            is_irreversible_request=is_irrev,
            target_version=target_version,
            severity_hint=sev_hint,
        )

    def build_initial_plan(self, analysis: GoalAnalysis, memories: list[dict[str, Any]]) -> list[PlannedStep]:
        plan: list[PlannedStep] = []
        primary_service = analysis.services[0] if analysis.services else None

        # Step 1: Retrieve relevant operational knowledge (runbook / policy / topology / post-mortem)
        kb_query = analysis.goal
        kb_args: dict[str, Any] = {"query": kb_query, "top_k": 3}
        if primary_service and not (analysis.needs_policy and not analysis.needs_metrics):
            kb_args["service"] = primary_service
        plan.append(
            PlannedStep(
                tool_name="knowledge_retrieval",
                args=kb_args,
                rationale=f"Retrieve authoritative runbooks/policies matching goal (memory hints: {len(memories)}).",
            )
        )

        # Step 2: Analyze telemetry if quantitative metrics are relevant
        if analysis.needs_metrics:
            target = primary_service or "all"
            a_type = "anomaly"
            low = analysis.goal.lower()
            if "cost" in low or "spend" in low or "finops" in low:
                a_type = "cost_impact"
            elif "sla" in low or "penalty" in low or "credit" in low:
                a_type = "sla_check"
            elif "deploy" in low or "v2.14" in low or "cfg-" in low or "release" in low:
                a_type = "deployment_correlation"
            plan.append(
                PlannedStep(
                    tool_name="telemetry_analyzer",
                    args={"service": target, "analysis_type": a_type},
                    rationale=f"Compute quantitative telemetry ({a_type}) for '{target}'.",
                )
            )

        # Step 3: Workflow action if explicitly requested
        if analysis.requested_action:
            svc = primary_service or "payments-api"
            wf_args: dict[str, Any] = {
                "action": analysis.requested_action,
                "service": svc,
                "severity": analysis.severity_hint,
                "summary": f"Agent-initiated {analysis.requested_action} for goal: {analysis.goal[:180]}",
            }
            if analysis.target_version:
                wf_args["target_version"] = analysis.target_version
            plan.append(
                PlannedStep(
                    tool_name="incident_workflow",
                    args=wf_args,
                    rationale=(
                        f"Execute policy-checked workflow action '{analysis.requested_action}' on '{svc}'."
                    ),
                )
            )

        return plan
