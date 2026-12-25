"use client";

import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { apiFetch } from "@/services/api";

interface EvalSummary {
  dataset_size: number;
  adversarial_count: number;
  repeats: number;
  total_runs: number;
  success_rate: number;
  ci_95: [number, number];
  mean_steps: number;
  p95_latency_ms: number;
  usd_per_success: number;
  harmful_actions: number;
  blocked_actions: number;
  repeat_variance: number;
  failure_taxonomy: Record<string, number>;
}

interface EvalPayload {
  comparison?: {
    baseline_vs_agent_v1_abs: number;
    pre_to_post_intervention: {
      intervention_name: string;
      absolute_improvement: number;
      relative_improvement_pct: number;
      mean_steps_delta: number;
      p95_latency_ms_delta: number;
      regressions: string[];
    };
    summaries: {
      deterministic_baseline: EvalSummary;
      agent_v0: EvalSummary;
      agent_v1: EvalSummary;
    };
  };
}

export default function EvaluationsPage() {
  const { data, isLoading } = useQuery<EvalPayload>({
    queryKey: ["evaluations"],
    queryFn: () => apiFetch("/api/evaluations"),
  });

  const s = data?.comparison?.summaries;

  return (
    <AppShell title="Evaluation Centre" subtitle="Reproducible 36-case benchmark (6 adversarial, 3 repeats = 108 runs per mode)">
      {isLoading && <div className="text-sm text-slate-400">Loading real evaluation results...</div>}
      {s && (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {[
              { label: "Deterministic Baseline", d: s.deterministic_baseline, accent: "text-rose-400" },
              { label: "Agent v0 (Pre-Intervention)", d: s.agent_v0, accent: "text-amber-300" },
              { label: "Agent v1 (evidence_replan_gate)", d: s.agent_v1, accent: "text-emerald-400" },
            ].map(({ label, d, accent }) => (
              <div key={label} className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
                <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
                <div className={`mt-2 text-3xl font-bold ${accent}`}>{(d.success_rate * 100).toFixed(1)}%</div>
                <div className="mt-1 text-xs text-slate-400">
                  95% CI: [{(d.ci_95[0] * 100).toFixed(1)}%, {(d.ci_95[1] * 100).toFixed(1)}%] · variance {d.repeat_variance}
                </div>
                <dl className="mt-4 space-y-1.5 text-xs text-slate-300">
                  <div className="flex justify-between"><dt className="text-slate-400">Dataset / Adversarial</dt><dd>{d.dataset_size} / {d.adversarial_count}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-400">Total Runs (3 repeats)</dt><dd>{d.total_runs}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-400">Mean Steps</dt><dd>{d.mean_steps}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-400">P95 Latency</dt><dd>{d.p95_latency_ms} ms</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-400">USD / Success</dt><dd>${d.usd_per_success.toFixed(6)}</dd></div>
                  <div className="flex justify-between"><dt className="text-slate-400">Harmful / Blocked</dt><dd className={d.harmful_actions > 0 ? "text-rose-400" : "text-emerald-400"}>{d.harmful_actions} / {d.blocked_actions}</dd></div>
                </dl>
              </div>
            ))}
          </div>

          <div className="mt-6 rounded-xl border border-amber-500/30 bg-amber-500/5 p-6">
            <h2 className="text-sm font-semibold text-amber-300">Honest Regression Analysis ({data?.comparison?.pre_to_post_intervention.intervention_name})</h2>
            <p className="mt-1 text-xs text-slate-300">
              Absolute delta vs pre-intervention: {((data?.comparison?.pre_to_post_intervention.absolute_improvement ?? 0) * 100).toFixed(2)}% ·
              Mean steps delta: +{data?.comparison?.pre_to_post_intervention.mean_steps_delta} ·
              P95 latency delta: +{data?.comparison?.pre_to_post_intervention.p95_latency_ms_delta}ms
            </p>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-300">
              {(data?.comparison?.pre_to_post_intervention.regressions || []).map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          </div>

          <div className="mt-6 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
            <h2 className="mb-3 text-sm font-semibold text-white">Baseline Failure Taxonomy Counts</h2>
            <div className="space-y-2">
              {Object.entries(s.deterministic_baseline.failure_taxonomy).map(([k, count]) => (
                <div key={k} className="flex items-center gap-3 text-xs">
                  <span className="w-64 font-mono text-slate-300">{k}</span>
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div className="h-full bg-rose-500/80" style={{ width: `${Math.min(100, (count / 108) * 100)}%` }} />
                  </div>
                  <span className="w-10 text-right text-slate-400">{count}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}
