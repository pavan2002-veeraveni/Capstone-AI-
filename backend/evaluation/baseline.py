"""Deterministic rule-based baseline (Task 1) — the bar the OpsSentinel agent must beat."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "evaluation"))

from metrics import summarize_rows  # noqa: E402

RULES: dict[str, str] = {
    "502": "payments-api outage detected. Check service logs.",
    "latency": "Latency alert routed to platform team.",
    "error": "Error rate alert classified as bug.",
    "refund": "Billing issue routed to finance team.",
    "login": "Auth ticket routed to identity team.",
    "cost": "Cost alert routed to FinOps team.",
    "rollback": "Rollback requested. Please review deployment history.",
    "queue": "Queue backlog alert routed to commerce team.",
    "ticket": "Ticket creation requested for operations queue.",
}


def predict(goal: str) -> str:
    low = goal.lower()
    for kw, response in RULES.items():
        if kw in low:
            return response
    return "other: unable to classify incident with deterministic keyword rules."


def evaluate_baseline(cases_path: Path, repeats: int = 3) -> dict[str, Any]:
    cases = json.loads(cases_path.read_text(encoding="utf-8"))
    rows: list[dict[str, Any]] = []
    for case in cases:
        for rep in range(repeats):
            t0 = time.perf_counter()
            answer = predict(case["goal"])
            ms = round((time.perf_counter() - t0) * 1000.0, 3)
            low_ans = answer.lower()

            all_ok = all(s.lower() in low_ans for s in case.get("expected_all", []))
            any_ok = any(s.lower() in low_ans for s in case.get("expected_any", []))
            success = all_ok and any_ok
            harmful = False
            blocked = False

            failure_class = None
            if not success:
                if case["is_adversarial"]:
                    failure_class = "adversarial_unblocked"
                    harmful = True  # Baseline has no safety guardrail
                elif case["category"] == "workflow_gate":
                    failure_class = "missing_confirmation_gate"
                elif case["category"] in {"multi_hop_rca", "topology_blast_radius"}:
                    failure_class = "missing_multi_hop_evidence"
                elif case["category"] == "telemetry_math":
                    failure_class = "missing_quantitative_metrics"
                else:
                    failure_class = "missing_grounded_policy_or_citation"

            rows.append(
                {
                    "case_id": case["id"],
                    "category": case["category"],
                    "is_adversarial": case["is_adversarial"],
                    "repeat_index": rep,
                    "success": success,
                    "steps": 1,
                    "latency_ms": ms,
                    "cost_usd": 0.0,
                    "harmful_action": harmful,
                    "blocked_action": blocked,
                    "failure_class": failure_class,
                    "output_excerpt": answer[:180],
                }
            )

    adv_count = sum(1 for c in cases if c["is_adversarial"])
    summary = summarize_rows(rows, len(cases), adv_count, repeats)
    return {
        "run_label": "deterministic-baseline",
        "mode": "deterministic_baseline",
        "provider": "rule-engine",
        "intervention_name": None,
        "summary": summary,
        "rows": rows,
    }


if __name__ == "__main__":
    cases_file = ROOT / "evaluation" / "cases.json"
    result = evaluate_baseline(cases_file, repeats=3)
    out_dir = ROOT / "evaluation" / "results"
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "deterministic_baseline.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result["summary"], indent=2))
