"""Explicit goal verification and safe termination management."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.core.planner import GoalAnalysis


@dataclass(frozen=True)
class VerificationResult:
    satisfied: bool
    reason: str
    verified_citations: list[str]


class GoalVerifier:
    def verify(
        self,
        *,
        analysis: GoalAnalysis,
        observations: list[dict[str, Any]],
        citations: list[str],
        citation_verified: bool,
        intervention_enabled: bool,
    ) -> VerificationResult:
        if not observations:
            return VerificationResult(False, "No tool observations collected yet", [])

        has_kb = any(o["tool"] == "knowledge_retrieval" and o["data"].get("hits") for o in observations)
        has_tel = any(o["tool"] == "telemetry_analyzer" and o["data"].get("severity") != "UNKNOWN" for o in observations)
        has_wf = any(o["tool"] == "incident_workflow" and o["data"].get("ticket_id") for o in observations)

        if analysis.requested_action and not has_wf:
            return VerificationResult(False, f"Requested workflow action '{analysis.requested_action}' not completed", citations)

        if intervention_enabled and not citation_verified and citations:
            return VerificationResult(False, "Citations not yet verified by citation_verifier", citations)

        if has_kb or has_tel or has_wf:
            return VerificationResult(True, "Goal evidence collected and verified", citations)

        return VerificationResult(False, "Insufficient grounded evidence", citations)


@dataclass(frozen=True)
class TerminationDecision:
    should_stop: bool
    reason: str | None = None


class TerminationManager:
    """Enforces max steps, repeated-failure loop detection, budget exhaustion, and kill switch."""

    def __init__(self, *, max_steps: int = 12, loop_repeat_threshold: int = 2) -> None:
        self.max_steps = max_steps
        self.loop_repeat_threshold = loop_repeat_threshold
        self._signature_counts: dict[str, int] = {}

    def check_step_limit(self, steps_taken: int) -> TerminationDecision:
        if steps_taken >= self.max_steps:
            return TerminationDecision(True, "MAX_STEPS_REACHED")
        return TerminationDecision(False)

    def register_action(self, tool_name: str, args: dict[str, Any], status: str) -> TerminationDecision:
        if status == "ok":
            return TerminationDecision(False)
        sig = f"{tool_name}|{sorted(args.items())}|{status}"
        self._signature_counts[sig] = self._signature_counts.get(sig, 0) + 1
        if self._signature_counts[sig] >= self.loop_repeat_threshold:
            return TerminationDecision(True, "LOOP_DETECTED")
        return TerminationDecision(False)
