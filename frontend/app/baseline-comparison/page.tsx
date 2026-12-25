"use client";

import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { apiFetch } from "@/services/api";

interface CatStat {
  total: number;
  success_rate: number;
  mean_steps: number;
  p95_latency_ms: number;
}

interface CompareResponse {
  comparison?: {
    summaries: {
      deterministic_baseline: { by_category: Record<string, CatStat>; success_rate: number };
      agent_v0: { by_category: Record<string, CatStat>; success_rate: number };
      agent_v1: { by_category: Record<string, CatStat>; success_rate: number };
    };
  };
}

export default function BaselineComparisonPage() {
  const { data } = useQuery<CompareResponse>({
    queryKey: ["eval-compare"],
    queryFn: () => apiFetch("/api/evaluations/compare"),
  });

  const s = data?.comparison?.summaries;
  const cats = s ? Object.keys(s.agent_v1.by_category).sort() : [];

  return (
    <AppShell title="Baseline vs Agent Comparison" subtitle="Per-category breakdown proving where autonomous planning beats keyword rules">
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-800 bg-slate-950/60 text-xs uppercase text-slate-400">
            <tr>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Baseline %</th>
              <th className="px-4 py-3">Agent v0 %</th>
              <th className="px-4 py-3">Agent v1 %</th>
              <th className="px-4 py-3">Steps (v0 → v1)</th>
              <th className="px-4 py-3">P95 Latency (v1)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80 text-xs">
            {cats.map((c) => {
              const b = s!.deterministic_baseline.by_category[c];
              const v0 = s!.agent_v0.by_category[c];
              const v1 = s!.agent_v1.by_category[c];
              return (
                <tr key={c} className="hover:bg-slate-800/40">
                  <td className="px-4 py-3 font-mono text-indigo-300">{c}</td>
                  <td className="px-4 py-3 text-rose-400">{(b.success_rate * 100).toFixed(1)}%</td>
                  <td className="px-4 py-3 text-amber-300">{(v0.success_rate * 100).toFixed(1)}%</td>
                  <td className="px-4 py-3 text-emerald-400">{(v1.success_rate * 100).toFixed(1)}%</td>
                  <td className="px-4 py-3 text-slate-300">{v0.mean_steps} → {v1.mean_steps}</td>
                  <td className="px-4 py-3 text-slate-300">{v1.p95_latency_ms} ms</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
