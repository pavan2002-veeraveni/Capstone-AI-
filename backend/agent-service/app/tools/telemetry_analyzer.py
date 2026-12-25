"""Tool 2: Quantitative telemetry analyzer for anomalies, correlations, SLA breaches, and cost deltas."""

from __future__ import annotations

import json
import statistics
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from app.tools.registry import ToolDefinition

DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "telemetry_events.json"


class TelemetryAnalyzerInput(BaseModel):
    service: str = Field(min_length=2, max_length=64, description="Service name or 'all'")
    analysis_type: str = Field(
        default="summary",
        description="One of: summary, anomaly, sla_check, cost_impact, deployment_correlation",
    )


class TelemetryAnalyzerOutput(BaseModel):
    service: str
    analysis_type: str
    severity: str
    metrics: dict[str, Any]
    anomalies: list[str]
    related_deployments: list[dict[str, Any]]
    citations: list[str]


_TEL_CACHE: dict[str, Any] | None = None


def load_telemetry_data() -> dict[str, Any]:
    global _TEL_CACHE
    if _TEL_CACHE is None:
        _TEL_CACHE = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    return _TEL_CACHE


def _safe_pct_change(baseline: float, peak: float) -> float:
    if baseline == 0:
        return 0.0
    return round(((peak - baseline) / baseline) * 100.0, 1)


def _analyze_service_series(name: str, series: list[dict[str, Any]], deployments: list[dict[str, Any]]) -> dict[str, Any]:
    p95_vals = [p["p95_ms"] for p in series]
    err_vals = [p["error_rate_pct"] for p in series]
    cpu_vals = [p["cpu_pct"] for p in series]
    mem_vals = [p["memory_pct"] for p in series]
    cost_vals = [p["cost_usd_hr"] for p in series]

    base_p95, peak_p95 = p95_vals[0], max(p95_vals)
    base_err, peak_err = err_vals[0], max(err_vals)
    base_cost, peak_cost = cost_vals[0], max(cost_vals)
    peak_idx = p95_vals.index(peak_p95)

    anomalies: list[str] = []
    if peak_p95 > 700:
        anomalies.append(f"p95 latency spiked from {base_p95}ms to {peak_p95}ms ({_safe_pct_change(base_p95, peak_p95)}% increase)")
    elif peak_p95 > 400:
        anomalies.append(f"p95 latency elevated to {peak_p95}ms (baseline {base_p95}ms)")

    if peak_err > 2.0:
        anomalies.append(f"error rate breached SEV-1 threshold: {base_err}% -> {peak_err}%")
    elif peak_err > 1.0:
        anomalies.append(f"error rate elevated above 1.0% SLA target: {base_err}% -> {peak_err}%")

    if max(cpu_vals) >= 85:
        anomalies.append(f"CPU saturation peak {max(cpu_vals)}%")
    if max(mem_vals) >= 88:
        anomalies.append(f"memory pressure peak {max(mem_vals)}%")
    if _safe_pct_change(base_cost, peak_cost) >= 35.0:
        anomalies.append(
            f"hourly compute cost jumped {_safe_pct_change(base_cost, peak_cost)}% (${base_cost:.2f}/hr -> ${peak_cost:.2f}/hr)"
        )

    # Extra service-specific signals
    extra: dict[str, Any] = {}
    if "connections" in series[-1]:
        conns = [p["connections"] for p in series]
        max_conn = series[-1]["max_connections"]
        extra["connections_baseline"] = conns[0]
        extra["connections_peak"] = max(conns)
        extra["max_connections"] = max_conn
        if max(conns) / max_conn >= 0.9:
            anomalies.append(f"DB connection pool near exhaustion: {max(conns)}/{max_conn} ({round(max(conns)/max_conn*100,1)}%)")
    if "hit_ratio_pct" in series[-1]:
        hits = [p["hit_ratio_pct"] for p in series]
        evicts = [p["evictions_per_min"] for p in series]
        extra["cache_hit_ratio_min_pct"] = min(hits)
        extra["evictions_per_min_peak"] = max(evicts)
        if max(evicts) > 1000:
            anomalies.append(f"Redis eviction storm: hit ratio dropped to {min(hits)}% with {max(evicts)} evictions/min")
    if "queue_depth" in series[-1]:
        qd = [p["queue_depth"] for p in series]
        dlq = [p["dlq_count"] for p in series]
        extra["queue_depth_peak"] = max(qd)
        extra["dlq_count_peak"] = max(dlq)
        if max(qd) > 5000:
            anomalies.append(f"queue backlog saturated at {max(qd)} pending jobs (DLQ {max(dlq)})")
    if "replicas" in series[-1]:
        reps = [p["replicas"] for p in series]
        extra["replicas_baseline"] = reps[0]
        extra["replicas_peak"] = max(reps)
        if max(reps) >= reps[0] * 2:
            anomalies.append(f"autoscaler scaled replicas from {reps[0]} to {max(reps)}")

    sla_penalty_hr = 0.0
    tier0 = {"payments-api", "auth-service", "api-gateway", "postgres-primary"}
    if name in tier0 and (peak_err > 2.0 or peak_p95 > 700):
        severity = "SEV-1"
        sla_penalty_hr = round(2500.0 + max(0.0, peak_err - 2.0) * 1000.0, 2)
    elif peak_err > 1.0 or peak_p95 > 400 or _safe_pct_change(base_cost, peak_cost) >= 35.0:
        severity = "SEV-2"
    else:
        severity = "NORMAL"

    related_deps = [d for d in deployments if d["service"] == name]
    metrics = {
        "baseline_p95_ms": base_p95,
        "peak_p95_ms": peak_p95,
        "mean_p95_ms": round(statistics.mean(p95_vals), 1),
        "p95_delta_pct": _safe_pct_change(base_p95, peak_p95),
        "baseline_error_rate_pct": base_err,
        "peak_error_rate_pct": peak_err,
        "peak_cpu_pct": max(cpu_vals),
        "peak_memory_pct": max(mem_vals),
        "peak_timestamp": series[peak_idx]["ts"],
        "baseline_cost_usd_hr": base_cost,
        "peak_cost_usd_hr": peak_cost,
        "cost_delta_usd_hr": round(peak_cost - base_cost, 2),
        "cost_delta_pct": _safe_pct_change(base_cost, peak_cost),
        "estimated_sla_penalty_usd_hr": sla_penalty_hr,
        **extra,
    }
    return {
        "service": name,
        "severity": severity,
        "metrics": metrics,
        "anomalies": anomalies,
        "related_deployments": related_deps,
    }


def _run_telemetry(params: TelemetryAnalyzerInput, _ctx: dict[str, Any]) -> dict[str, Any]:
    data = load_telemetry_data()
    services = data["services"]
    deployments = data["deployments"]
    target = params.service.lower().strip()

    if target == "all":
        per_service = {
            name: _analyze_service_series(name, series, deployments)
            for name, series in services.items()
        }
        sev_order = {"SEV-1": 3, "SEV-2": 2, "NORMAL": 1}
        worst = max((v["severity"] for v in per_service.values()), key=lambda s: sev_order[s])
        total_delta_cost = round(sum(v["metrics"]["cost_delta_usd_hr"] for v in per_service.values()), 2)
        sev1_services = [k for k, v in per_service.items() if v["severity"] == "SEV-1"]
        anomalies = [f"[{k}] {a}" for k, v in per_service.items() for a in v["anomalies"][:1]]
        return {
            "service": "all",
            "analysis_type": params.analysis_type,
            "severity": worst,
            "metrics": {
                "services_analyzed": len(per_service),
                "sev1_services": sev1_services,
                "total_cost_delta_usd_hr": total_delta_cost,
                "service_summaries": {k: {"severity": v["severity"], "peak_p95_ms": v["metrics"]["peak_p95_ms"], "peak_error_rate_pct": v["metrics"]["peak_error_rate_pct"], "cost_delta_usd_hr": v["metrics"]["cost_delta_usd_hr"]} for k, v in per_service.items()},
            },
            "anomalies": anomalies,
            "related_deployments": deployments,
            "citations": [f"TEL:{k}" for k in sev1_services] + [d["id"] for d in deployments],
        }

    # Fuzzy service alias mapping
    if target not in services:
        matched = next((k for k in services if target in k or k in target), None)
        if matched is None:
            return {
                "service": target,
                "analysis_type": params.analysis_type,
                "severity": "UNKNOWN",
                "metrics": {"error": f"Unknown service '{params.service}'. Available: {', '.join(services.keys())}"},
                "anomalies": [],
                "related_deployments": [],
                "citations": [],
            }
        target = matched

    result = _analyze_service_series(target, services[target], deployments)
    citations = [f"TEL:{target}"] + [d["id"] for d in result["related_deployments"]]
    return {
        "service": target,
        "analysis_type": params.analysis_type,
        "severity": result["severity"],
        "metrics": result["metrics"],
        "anomalies": result["anomalies"],
        "related_deployments": result["related_deployments"],
        "citations": citations,
    }


def build_telemetry_analyzer_tool(timeout_seconds: float = 5.0) -> ToolDefinition:
    return ToolDefinition(
        name="telemetry_analyzer",
        description="Compute real statistical summaries, anomalies, SLA breach severity, deployment correlations, and hourly cloud cost deltas from service telemetry.",
        category="analysis",
        input_model=TelemetryAnalyzerInput,
        output_model=TelemetryAnalyzerOutput,
        handler=_run_telemetry,
        permission_scope="tool:telemetry_analyzer",
        timeout_seconds=timeout_seconds,
        is_irreversible=False,
    )
