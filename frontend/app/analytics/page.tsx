"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, getStoredUser } from "@/services/api";
import { hasPermission } from "@/services/permissions";

interface UsageData {
  runs: Array<{ id: string; provider: string; tokens: number; costUsd: number; durationMs: number; status: string }>;
  byProvider: Record<string, { runs: number; tokens: number; costUsd: number }>;
}

interface BudgetData {
  budget: { dailyLimitUsd: number; monthlyLimitUsd: number; spentTodayUsd: number; spentMonthUsd: number; alertThresholdPct: number };
}

export default function AnalyticsPage() {
  const qc = useQueryClient();
  const { data: usage } = useQuery<UsageData>({ queryKey: ["usage"], queryFn: () => apiFetch("/api/analytics/usage") });
  const { data: budgetData } = useQuery<BudgetData>({ queryKey: ["budgets"], queryFn: () => apiFetch("/api/budgets") });
  const [daily, setDaily] = useState("5");
  const [monthly, setMonthly] = useState("50");
  const [msg, setMsg] = useState<string | null>(null);
  const [canManageBudget, setCanManageBudget] = useState(false);

  useEffect(() => {
    setCanManageBudget(hasPermission(getStoredUser(), "budget:manage"));
  }, []);

  const updateBudget = useMutation({
    mutationFn: () =>
      apiFetch("/api/budgets", { method: "PUT", body: JSON.stringify({ dailyLimitUsd: Number(daily), monthlyLimitUsd: Number(monthly), alertThresholdPct: 80 }) }),
    onSuccess: () => {
      setMsg("Tenant budget updated.");
      qc.invalidateQueries({ queryKey: ["budgets"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const b = budgetData?.budget;

  return (
    <AppShell title="Cost & Usage Analytics" subtitle="Real token accounting, provider breakdown, and per-tenant budget caps">
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
          <h2 className="text-sm font-semibold text-white">Tenant Budget Enforcement</h2>
          {b && (
            <div className="mt-4 space-y-2 text-xs text-slate-300">
              <div className="flex justify-between"><span>Daily Spend / Limit</span><span>${b.spentTodayUsd.toFixed(6)} / ${b.dailyLimitUsd.toFixed(2)}</span></div>
              <div className="flex justify-between"><span>Monthly Spend / Limit</span><span>${b.spentMonthUsd.toFixed(6)} / ${b.monthlyLimitUsd.toFixed(2)}</span></div>
              <div className="flex justify-between"><span>Alert Threshold</span><span>{b.alertThresholdPct}%</span></div>
            </div>
          )}
          {canManageBudget ? (
            <>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <input value={daily} onChange={(e) => setDaily(e.target.value)} type="number" step="0.5" className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white" placeholder="Daily USD" />
                <input value={monthly} onChange={(e) => setMonthly(e.target.value)} type="number" step="1" className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white" placeholder="Monthly USD" />
              </div>
              <button onClick={() => updateBudget.mutate()} className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500">
                Update Limits
              </button>
              {msg && <p className="mt-2 text-xs text-slate-400">{msg}</p>}
            </>
          ) : (
            <p className="mt-4 rounded border border-slate-800 bg-slate-950/50 px-3 py-2 text-xs text-slate-400">
              Read-only: modifying budget caps requires <code className="text-slate-200">budget:manage</code>.
            </p>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
          <h2 className="text-sm font-semibold text-white">Usage by LLM Provider</h2>
          <div className="mt-4 space-y-3 text-xs">
            {Object.entries(usage?.byProvider || {}).map(([prov, stats]) => (
              <div key={prov} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <div className="flex justify-between font-medium text-indigo-300">
                  <span>{prov}</span>
                  <span>{stats.runs} runs</span>
                </div>
                <div className="mt-1 flex justify-between text-slate-400">
                  <span>{stats.tokens.toLocaleString()} tokens</span>
                  <span>${stats.costUsd.toFixed(6)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-6 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <h2 className="mb-3 text-sm font-semibold text-white">Per-Run Token Utilization</h2>
        <div className="space-y-2">
          {(usage?.runs || []).map((r) => (
            <div key={r.id} className="flex items-center gap-3 text-xs">
              <span className="w-28 font-mono text-indigo-300">{r.id}</span>
              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                <div className="h-full bg-indigo-500" style={{ width: `${Math.min(100, (r.tokens / 1500) * 100)}%` }} />
              </div>
              <span className="w-24 text-right text-slate-300">{r.tokens} tok</span>
              <span className="w-20 text-right text-slate-400">{r.durationMs}ms</span>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
