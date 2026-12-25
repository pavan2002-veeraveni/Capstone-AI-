"""ReasoningEngine synthesizing grounded final answers strictly from observed tool outputs."""

from __future__ import annotations

from typing import Any

from app.core.planner import GoalAnalysis
from app.llm.adapter import LLMAdapter, LLMResponse

SYSTEM_PROMPT = (
    "You are OpsSentinel, an enterprise SRE incident response agent. "
    "Plan before acting, rely strictly on observed tool outputs, cite every source ID "
    "in square brackets (e.g. [RB-101], [TEL:payments-api]), never hallucinate metrics, "
    "and stop as soon as the goal is verified."
)


class ReasoningEngine:
    def __init__(self, adapter: LLMAdapter) -> None:
        self.adapter = adapter

    def synthesize_answer(
        self,
        *,
        analysis: GoalAnalysis,
        observations: list[dict[str, Any]],
        memories: list[dict[str, Any]],
        citations: list[str],
        citation_verified: bool,
    ) -> LLMResponse:
        lines: list[str] = []
        kb_hits: list[dict[str, Any]] = []
        tel_obs: list[dict[str, Any]] = []
        wf_obs: list[dict[str, Any]] = []

        for obs in observations:
            if obs["tool"] == "knowledge_retrieval":
                for h in obs["data"].get("hits", []):
                    if not any(existing["id"] == h["id"] for existing in kb_hits):
                        kb_hits.append(h)
            elif obs["tool"] == "telemetry_analyzer":
                tel_obs.append(obs["data"])
            elif obs["tool"] == "incident_workflow":
                wf_obs.append(obs["data"])

        lines.append(f"Assessment for: {analysis.goal}")
        if memories:
            lines.append(f"Prior verified memory applied ({len(memories)} record(s)): {memories[0]['content'][:140]}")

        if tel_obs:
            lines.append("\nTelemetry & Impact Analysis:")
            for t in tel_obs:
                svc = t.get("service", "unknown")
                sev = t.get("severity", "UNKNOWN")
                m = t.get("metrics", {})
                if svc == "all":
                    lines.append(
                        f"- Fleet severity: {sev}. SEV-1 services: {', '.join(m.get('sev1_services', [])) or 'none'}. "
                        f"Total hourly cost delta: +${m.get('total_cost_delta_usd_hr', 0):.2f}/hr."
                    )
                    for anom in t.get("anomalies", [])[:4]:
                        lines.append(f"  • {anom}")
                elif "error" in m:
                    lines.append(f"- [{svc}] {m['error']}")
                else:
                    lines.append(
                        f"- [{svc}] Severity={sev}, p95={m.get('baseline_p95_ms')}ms→{m.get('peak_p95_ms')}ms "
                        f"(+{m.get('p95_delta_pct')}%), error={m.get('baseline_error_rate_pct')}%→{m.get('peak_error_rate_pct')}%, "
                        f"cost=${m.get('baseline_cost_usd_hr')}/hr→${m.get('peak_cost_usd_hr')}/hr "
                        f"(SLA est. penalty=${m.get('estimated_sla_penalty_usd_hr')}/hr)."
                    )
                    for anom in t.get("anomalies", [])[:6]:
                        lines.append(f"  • {anom}")
                    for dep in t.get("related_deployments", []):
                        lines.append(
                            f"  • Correlated deploy [{dep['id']}]: {dep['service']} {dep['previous_version']}→{dep['version']} "
                            f"at {dep['timestamp']} ({dep['change_summary']})."
                        )

        if kb_hits:
            lines.append("\nAuthoritative Evidence:")
            for h in kb_hits[:4]:
                lines.append(f"- [{h['id']}] {h['title']} ({h['owner']}, {h['sla_tier']}): {h['excerpt']}")

        if wf_obs:
            lines.append("\nWorkflow Actions Executed:")
            for w in wf_obs:
                lines.append(f"- [{w['ticket_id']}] {w['message']} (status={w['status']})")

        cite_str = ", ".join(f"[{c}]" for c in citations) if citations else "none"
        status_label = "verified" if citation_verified else "unverified"
        lines.append(f"\nCitations ({status_label}): {cite_str}")

        structured_summary = "\n".join(lines)
        user_prompt = f"Goal: {analysis.goal}\nObserved Data:\n{structured_summary}"
        return self.adapter.synthesize(
            system_prompt=SYSTEM_PROMPT,
            user_prompt=user_prompt,
            structured_summary=structured_summary,
        )
