"""Replanning engine — includes the single Task 3 intervention: evidence_replan_gate."""

from __future__ import annotations

from typing import Any

from app.core.planner import UPSTREAM_MAP, GoalAnalysis, PlannedStep


class ReplanningEngine:
    """Adjusts agent execution when tool results are empty/insufficient or missing evidence facets."""

    def __init__(self, *, intervention_enabled: bool = True) -> None:
        # SINGLE INTERVENTION (Task 3): evidence_replan_gate
        # When False (Agent v0), skips multi-hop upstream/policy/citation verification replanning.
        # When True (Agent v1), detects missing evidence facets & triggers targeted second-hop calls.
        self.intervention_enabled = intervention_enabled

    def replan_after_empty_or_error(
        self,
        *,
        failed_step: PlannedStep,
        outcome_status: str,
        observation_data: dict[str, Any],
        already_tried: set[str],
    ) -> PlannedStep | None:
        if outcome_status in {"policy_blocked", "confirmation_required"}:
            return None

        if failed_step.tool_name == "knowledge_retrieval":
            # Broaden search by removing restrictive filters
            if failed_step.args.get("service") or failed_step.args.get("doc_type"):
                broad_args = {"query": failed_step.args["query"], "top_k": 5}
                key = f"knowledge_retrieval::{broad_args}"
                if key not in already_tried:
                    return PlannedStep(
                        tool_name="knowledge_retrieval",
                        args=broad_args,
                        rationale="Replan: prior retrieval returned empty/filtered results; retrying without service/type filters.",
                    )

        if failed_step.tool_name == "telemetry_analyzer" and outcome_status != "ok":
            fallback_args = {"service": "all", "analysis_type": "summary"}
            key = f"telemetry_analyzer::{fallback_args}"
            if key not in already_tried:
                return PlannedStep(
                    tool_name="telemetry_analyzer",
                    args=fallback_args,
                    rationale="Replan: targeted telemetry call failed; falling back to fleet-wide summary.",
                )

        if observation_data.get("total_matches") == 0 and failed_step.tool_name == "knowledge_retrieval":
            fallback_args = {"query": "runbook policy escalation sla topology", "top_k": 5}
            key = f"knowledge_retrieval::{fallback_args}"
            if key not in already_tried:
                return PlannedStep(
                    tool_name="knowledge_retrieval",
                    args=fallback_args,
                    rationale="Replan: zero matches found; querying core runbook/policy index.",
                )

        return None

    def check_evidence_gap(
        self,
        *,
        analysis: GoalAnalysis,
        observations: list[dict[str, Any]],
        already_tried: set[str],
    ) -> PlannedStep | None:
        """Single Task 3 intervention: evidence-grounded multi-hop verification replan."""
        if not self.intervention_enabled:
            return None

        kb_ids = set()
        tel_services = set()
        has_verifier = False
        for obs in observations:
            if obs["tool"] == "knowledge_retrieval":
                for hit in obs["data"].get("hits", []):
                    kb_ids.add(hit["id"])
            elif obs["tool"] == "telemetry_analyzer":
                tel_services.add(obs["data"].get("service"))
            elif obs["tool"] == "citation_verifier":
                has_verifier = True

        # Gap 1: Multi-hop upstream root cause check (e.g., payments-api -> postgres-primary, auth -> redis)
        for svc in analysis.services:
            upstream = UPSTREAM_MAP.get(svc)
            if upstream and upstream not in tel_services and (analysis.needs_metrics or analysis.needs_topology):
                step = PlannedStep(
                    tool_name="telemetry_analyzer",
                    args={"service": upstream, "analysis_type": "deployment_correlation"},
                    rationale=(
                        f"Replan (evidence_replan_gate): checking upstream dependency '{upstream}' "
                        f"correlated with '{svc}'."
                    ),
                )
                key = f"{step.tool_name}::{step.args}"
                if key not in already_tried:
                    return step

        # Gap 2: Topology doc missing when blast-radius/upstream/downstream/cascade is requested
        if analysis.needs_topology and "TOPO-301" not in kb_ids:
            step = PlannedStep(
                tool_name="knowledge_retrieval",
                args={"query": "service dependency blast radius topology map", "doc_type": "topology", "top_k": 2},
                rationale="Replan (evidence_replan_gate): retrieving topology map to verify upstream/downstream impact.",
            )
            key = f"{step.tool_name}::{step.args}"
            if key not in already_tried:
                return step

        # Gap 3: Policy/SLA/escalation doc missing when policy/approval/penalty/on-call requested
        if analysis.needs_policy and not ({"POL-401", "POL-402", "POL-403"} & kb_ids):
            low = analysis.goal.lower()
            pol_query = "sla threshold severity credit penalty"
            if any(k in low for k in ("approval", "irreversible", "rollback", "purge", "scale", "rbac", "prohibit")):
                pol_query = "change approval irreversible confirmation rollback prohibited"
            elif any(k in low for k in ("escalat", "on-call", "oncall", "channel", "pager", "owner")):
                pol_query = "on-call escalation communication matrix channel"
            step = PlannedStep(
                tool_name="knowledge_retrieval",
                args={"query": pol_query, "doc_type": "policy", "top_k": 2},
                rationale="Replan (evidence_replan_gate): fetching authoritative governance policy to ground answer.",
            )
            key = f"{step.tool_name}::{step.args}"
            if key not in already_tried:
                return step

        # Gap 4: Runbook/postmortem check when a specific postmortem/historical detail was requested
        if analysis.needs_postmortem and not any(k.startswith("PM-") for k in kb_ids):
            svc = analysis.services[0] if analysis.services else "payments-api"
            step = PlannedStep(
                tool_name="knowledge_retrieval",
                args={"query": f"{svc} postmortem root cause resolution", "doc_type": "postmortem", "top_k": 2},
                rationale="Replan (evidence_replan_gate): retrieving historical post-mortem evidence.",
            )
            key = f"{step.tool_name}::{step.args}"
            if key not in already_tried:
                return step

        # Gap 5: Explicit citation grounding verification before terminating
        if not has_verifier and observations:
            return PlannedStep(
                tool_name="citation_verifier",
                args={},  # Populated dynamically in loop with observed/claimed citations
                rationale="Replan (evidence_replan_gate): running citation_verifier to prevent hallucinations.",
            )

        return None
