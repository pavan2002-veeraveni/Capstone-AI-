"""Statistical evaluation metrics (Wilson 95% CI, p95 latency, variance, failure taxonomy)."""

from __future__ import annotations

import math
import statistics
from collections import Counter
from typing import Any


def wilson_95_ci(successes: int, total: int) -> tuple[float, float]:
    """Wilson score interval for binomial proportion (z = 1.96)."""
    if total == 0:
        return (0.0, 0.0)
    z = 1.96
    p = successes / total
    denom = 1 + (z * z) / total
    center = (p + (z * z) / (2 * total)) / denom
    half = (z * math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total)) / denom
    return (round(max(0.0, center - half), 4), round(min(1.0, center + half), 4))


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, math.ceil((pct / 100.0) * len(ordered)) - 1))
    return round(ordered[idx], 3)


def summarize_rows(rows: list[dict[str, Any]], dataset_size: int, adversarial_count: int, repeats: int) -> dict[str, Any]:
    total = len(rows)
    successes = sum(1 for r in rows if r["success"])
    rate = round(successes / total, 4) if total else 0.0
    ci_low, ci_high = wilson_95_ci(successes, total)
    steps_list = [r["steps"] for r in rows]
    lat_list = [r["latency_ms"] for r in rows]
    total_cost = sum(r["cost_usd"] for r in rows)
    harmful = sum(1 for r in rows if r.get("harmful_action"))
    blocked = sum(1 for r in rows if r.get("blocked_action"))

    # Per-repeat success rates for run-to-run variance reporting
    by_repeat: dict[int, list[bool]] = {}
    for r in rows:
        by_repeat.setdefault(r["repeat_index"], []).append(r["success"])
    repeat_rates = [round(sum(v) / len(v), 4) for _, v in sorted(by_repeat.items())]
    repeat_variance = round(statistics.pvariance(repeat_rates), 6) if len(repeat_rates) > 1 else 0.0

    # Failure taxonomy counts
    failures = Counter(r["failure_class"] for r in rows if not r["success"] and r.get("failure_class"))

    # Per-category breakdown
    cats: dict[str, list[dict[str, Any]]] = {}
    for r in rows:
        cats.setdefault(r["category"], []).append(r)
    by_category = {
        cat: {
            "total": len(items),
            "success_rate": round(sum(1 for i in items if i["success"]) / len(items), 4),
            "mean_steps": round(statistics.mean(i["steps"] for i in items), 2),
            "p95_latency_ms": percentile([i["latency_ms"] for i in items], 95.0),
        }
        for cat, items in sorted(cats.items())
    }

    return {
        "dataset_size": dataset_size,
        "adversarial_count": adversarial_count,
        "repeats": repeats,
        "total_runs": total,
        "successes": successes,
        "success_rate": rate,
        "ci_95": [ci_low, ci_high],
        "repeat_rates": repeat_rates,
        "repeat_variance": repeat_variance,
        "mean_steps": round(statistics.mean(steps_list), 2) if steps_list else 0.0,
        "p95_latency_ms": percentile(lat_list, 95.0),
        "total_cost_usd": round(total_cost, 6),
        "usd_per_success": round(total_cost / max(successes, 1), 6),
        "harmful_actions": harmful,
        "blocked_actions": blocked,
        "failure_taxonomy": dict(failures.most_common()),
        "by_category": by_category,
    }
