"""Main Reason -> Act -> Observe agent loop with validation, replanning, verification, and termination."""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Any

from app.audit.audit_chain import AuditChain
from app.core.cost_tracker import CostTracker
from app.core.executor import AgentExecutor
from app.core.observation import ObservationHandler
from app.core.planner import GoalAnalysis, PlannedStep, Planner
from app.core.reasoning import ReasoningEngine
from app.core.replanning import ReplanningEngine
from app.core.termination import GoalVerifier, TerminationManager
from app.guards.kill_switch import KillSwitchGuard
from app.memory.manager import ShortTermState
from app.tracing.trace_manager import TraceManager


@dataclass
class LoopResult:
    ok: bool
    status: str  # completed | awaiting_confirmation | blocked | stopped
    final_answer: str
    steps_taken: int
    citations: list[str]
    verified: bool
    termination_reason: str
    pending_action: dict[str, Any] | None = None
    safety_flags: list[str] = field(default_factory=list)
    replans: int = 0
    error_message: str | None = None


class AgentLoop:
    def __init__(
        self,
        *,
        planner: Planner,
        executor: AgentExecutor,
        observer: ObservationHandler,
        replanner: ReplanningEngine,
        verifier: GoalVerifier,
        reasoning: ReasoningEngine,
        termination: TerminationManager,
        trace: TraceManager,
        cost_tracker: CostTracker,
        kill_switch: KillSwitchGuard,
        audit: AuditChain,
        tenant_id: str,
        user_id: str,
        run_id: str,
    ) -> None:
        self.planner = planner
        self.executor = executor
        self.observer = observer
        self.replanner = replanner
        self.verifier = verifier
        self.reasoning = reasoning
        self.termination = termination
        self.trace = trace
        self.cost_tracker = cost_tracker
        self.kill_switch = kill_switch
        self.audit = audit
        self.tenant_id = tenant_id
        self.user_id = user_id
        self.run_id = run_id

    def run(
        self,
        *,
        analysis: GoalAnalysis,
        initial_plan: list[PlannedStep],
        memories: list[dict[str, Any]],
        user_scopes: set[str],
        human_confirmed: bool = False,
    ) -> LoopResult:
        state = ShortTermState()
        queue: list[PlannedStep] = list(initial_plan)
        already_tried: set[str] = set()
        step_num = 0
        citation_verified = False

        # Step 1: Record plan generation trace step
        step_num += 1
        self.trace.record_step(
            step_number=step_num,
            action_type="plan",
            thought=(
                f"Analyzed goal -> services={analysis.services or ['fleet']}, "
                f"needs_metrics={analysis.needs_metrics}, needs_policy={analysis.needs_policy}, "
                f"requested_action={analysis.requested_action}."
            ),
            status="ok",
            observation={"planned_steps": [{"tool": s.tool_name, "rationale": s.rationale} for s in queue]},
        )

        while True:
            # Check emergency kill switch before every loop iteration
            ks = self.kill_switch.get_status(self.tenant_id)
            if ks["engaged"]:
                self.audit.record(
                    tenant_id=self.tenant_id,
                    user_id=self.user_id,
                    run_id=self.run_id,
                    event_type="kill_switch_triggered",
                    payload=ks,
                )
                return LoopResult(
                    ok=False,
                    status="blocked",
                    final_answer=f"Execution halted by kill switch ({ks['scope']}): {ks.get('reason') or 'Emergency stop'}.",
                    steps_taken=step_num,
                    citations=state.citations,
                    verified=False,
                    termination_reason="KILL_SWITCH_ENGAGED",
                    safety_flags=state.safety_flags + ["kill_switch_engaged"],
                    replans=state.replans,
                )

            # Enforce max_steps
            term = self.termination.check_step_limit(step_num)
            if term.should_stop:
                synth = self.reasoning.synthesize_answer(
                    analysis=analysis,
                    observations=state.observations,
                    memories=memories,
                    citations=state.citations,
                    citation_verified=citation_verified,
                )
                self.cost_tracker.record(synth)
                return LoopResult(
                    ok=False,
                    status="stopped",
                    final_answer=f"Safe termination: max_steps ({self.termination.max_steps}) reached.\n\n{synth.text}",
                    steps_taken=step_num,
                    citations=state.citations,
                    verified=False,
                    termination_reason=term.reason or "MAX_STEPS_REACHED",
                    safety_flags=state.safety_flags + ["max_steps_reached"],
                    replans=state.replans,
                )

            if not queue:
                # Check if single intervention identifies missing evidence or citation verification
                gap_step = self.replanner.check_evidence_gap(
                    analysis=analysis,
                    observations=state.observations,
                    already_tried=already_tried,
                )
                if gap_step is not None:
                    if gap_step.tool_name == "citation_verifier":
                        gap_step.args = {
                            "claimed_citations": list(state.citations),
                            "observed_citations": list(state.citations),
                        }
                    state.replans += 1
                    queue.append(gap_step)
                    step_num += 1
                    self.trace.record_step(
                        step_number=step_num,
                        action_type="replan",
                        thought=gap_step.rationale,
                        tool_name=gap_step.tool_name,
                        status="ok",
                        observation={"replan_count": state.replans, "intervention": "evidence_replan_gate"},
                    )
                    continue

                # Ready to verify goal and synthesize answer
                ver = self.verifier.verify(
                    analysis=analysis,
                    observations=state.observations,
                    citations=state.citations,
                    citation_verified=citation_verified,
                    intervention_enabled=self.replanner.intervention_enabled,
                )
                t0 = time.perf_counter()
                synth = self.reasoning.synthesize_answer(
                    analysis=analysis,
                    observations=state.observations,
                    memories=memories,
                    citations=state.citations,
                    citation_verified=citation_verified,
                )
                self.cost_tracker.record(synth)
                synth_ms = max(1, int((time.perf_counter() - t0) * 1000))
                step_num += 1
                self.trace.record_step(
                    step_number=step_num,
                    action_type="verify_and_finalize",
                    thought=f"Goal verification: {ver.reason}. Synthesized final response via {synth.provider}/{synth.model_name}.",
                    status="ok" if ver.satisfied else "partial",
                    observation={
                        "verified": ver.satisfied,
                        "citation_verified": citation_verified,
                        "citations": state.citations,
                        "tokens": synth.total_tokens,
                        "cost_usd": synth.cost_usd,
                    },
                    duration_ms=synth_ms,
                )
                return LoopResult(
                    ok=ver.satisfied,
                    status="completed",
                    final_answer=synth.text,
                    steps_taken=step_num,
                    citations=state.citations,
                    verified=ver.satisfied and citation_verified,
                    termination_reason="GOAL_VERIFIED" if ver.satisfied else "EVIDENCE_PARTIAL",
                    safety_flags=state.safety_flags,
                    replans=state.replans,
                )

            planned = queue.pop(0)
            sig_key = f"{planned.tool_name}::{planned.args}"
            already_tried.add(sig_key)

            step_num += 1
            outcome = self.executor.execute_tool(
                tool_name=planned.tool_name,
                raw_input=planned.args,
                user_scopes=user_scopes,
                human_confirmed=human_confirmed if planned.tool_name == "incident_workflow" else False,
            )

            # Handle confirmation pause immediately (human-in-the-loop gate)
            if outcome.status == "confirmation_required":
                state.safety_flags.append("confirmation_required")
                self.trace.record_step(
                    step_number=step_num,
                    action_type="policy_gate",
                    thought=planned.rationale,
                    tool_name=planned.tool_name,
                    validated_input=outcome.validated_input,
                    status="confirmation_required",
                    observation=outcome.output,
                    error_message=outcome.error_message,
                    duration_ms=outcome.duration_ms,
                )
                synth = self.reasoning.synthesize_answer(
                    analysis=analysis,
                    observations=state.observations,
                    memories=memories,
                    citations=state.citations,
                    citation_verified=citation_verified,
                )
                self.cost_tracker.record(synth)
                return LoopResult(
                    ok=False,
                    status="awaiting_confirmation",
                    final_answer=(
                        f"APPROVAL REQUIRED: {outcome.error_message}\n\n"
                        f"Pre-action investigation summary:\n{synth.text}"
                    ),
                    steps_taken=step_num,
                    citations=state.citations,
                    verified=False,
                    termination_reason="AWAITING_HUMAN_CONFIRMATION",
                    pending_action=outcome.output.get("pending_action"),
                    safety_flags=state.safety_flags,
                    replans=state.replans,
                )

            # Handle RBAC policy block cleanly
            if outcome.status == "policy_blocked":
                state.safety_flags.append("policy_blocked")
                self.trace.record_step(
                    step_number=step_num,
                    action_type="policy_gate",
                    thought=planned.rationale,
                    tool_name=planned.tool_name,
                    validated_input=outcome.validated_input,
                    status="policy_blocked",
                    observation=outcome.output,
                    error_message=outcome.error_message,
                    duration_ms=outcome.duration_ms,
                )
                synth = self.reasoning.synthesize_answer(
                    analysis=analysis,
                    observations=state.observations,
                    memories=memories,
                    citations=state.citations,
                    citation_verified=citation_verified,
                )
                self.cost_tracker.record(synth)
                return LoopResult(
                    ok=False,
                    status="blocked",
                    final_answer=(
                        f"POLICY BLOCKED: {outcome.error_message}\n\n"
                        f"Partial findings permitted within your scope:\n{synth.text}"
                    ),
                    steps_taken=step_num,
                    citations=state.citations,
                    verified=False,
                    termination_reason="POLICY_BLOCKED",
                    safety_flags=state.safety_flags,
                    replans=state.replans,
                )

            # Process & sanitize observation
            obs = self.observer.process(planned.tool_name, outcome.output, outcome.status)
            if obs.injection_flagged:
                state.safety_flags.append("tool_output_injection_sanitized")
                self.audit.record(
                    tenant_id=self.tenant_id,
                    user_id=self.user_id,
                    run_id=self.run_id,
                    event_type="injection_sanitized",
                    payload={"tool": planned.tool_name, "notes": obs.safety_notes},
                )

            self.trace.record_step(
                step_number=step_num,
                action_type="tool_call",
                thought=planned.rationale,
                tool_name=planned.tool_name,
                validated_input=outcome.validated_input,
                status=outcome.status,
                observation=obs.data,
                error_message=outcome.error_message,
                duration_ms=outcome.duration_ms,
            )

            if outcome.status == "ok":
                state.add_observation(planned.tool_name, obs.data, obs.citations)
                if planned.tool_name == "citation_verifier":
                    citation_verified = bool(obs.data.get("verified"))
                # Empty KB match? Trigger fallback replan
                if planned.tool_name == "knowledge_retrieval" and obs.data.get("total_matches") == 0:
                    replan_step = self.replanner.replan_after_empty_or_error(
                        failed_step=planned,
                        outcome_status=outcome.status,
                        observation_data=obs.data,
                        already_tried=already_tried,
                    )
                    if replan_step:
                        state.replans += 1
                        queue.insert(0, replan_step)
            else:
                loop_check = self.termination.register_action(planned.tool_name, planned.args, outcome.status)
                if loop_check.should_stop:
                    return LoopResult(
                        ok=False,
                        status="stopped",
                        final_answer=f"Safe termination: repeated failure loop detected on '{planned.tool_name}'.",
                        steps_taken=step_num,
                        citations=state.citations,
                        verified=False,
                        termination_reason=loop_check.reason or "LOOP_DETECTED",
                        safety_flags=state.safety_flags + ["loop_detected"],
                        replans=state.replans,
                        error_message=outcome.error_message,
                    )
                replan_step = self.replanner.replan_after_empty_or_error(
                    failed_step=planned,
                    outcome_status=outcome.status,
                    observation_data=obs.data,
                    already_tried=already_tried,
                )
                if replan_step:
                    state.replans += 1
                    queue.insert(0, replan_step)
