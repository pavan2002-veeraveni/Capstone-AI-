"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { AppShell, StatusBadge } from "@/components/AppShell";
import { apiFetch, getStoredUser } from "@/services/api";
import { hasPermission, type StoredUser } from "@/services/permissions";

interface DashboardData {
  totalRuns: number;
  successfulRuns: number;
  failedRuns: number;
  awaitingRuns: number;
  successPct: number;
  avgExecutionMs: number;
  p95LatencyMs: number;
  totalTokens: number;
  estimatedCostUsd: number;
  toolExecutionCount: number;
  safetyViolationCount: number;
  memoryCount: number;
  auditEventCount: number;
  budget: { dailyLimitUsd: number; spentTodayUsd: number; monthlyLimitUsd: number; spentMonthUsd: number } | null;
  killSwitch: { engaged: boolean; scope: string; reason: string | null };
}

interface AlertData {
  windowSize: number;
  rollingSuccessPct: number;
  thresholdPct: number;
  status: string;
  message: string;
}

export default function DashboardPage() {
  const [user, setUser] = useState<StoredUser | null>(null);
  useEffect(() => {
    setUser(getStoredUser());
  }, []);
  const { data, isLoading, error } = useQuery<DashboardData>({
    queryKey: ["dashboard"],
    queryFn: () => apiFetch("/api/analytics/dashboard"),
  });
  const { data: alert } = useQuery<AlertData>({
    queryKey: ["rolling-alert"],
    queryFn: () => apiFetch("/api/analytics/alerts"),
  });

  const kpis = data
    ? [
        { label: "Total Agent Runs", value: data.totalRuns },
        { label: "Successful Runs", value: data.successfulRuns, accent: "text-emerald-400" },
        { label: "Failed / Blocked Runs", value: data.failedRuns, accent: "text-rose-400" },
        { label: "Success Rate", value: `${data.successPct}%`, accent: "text-indigo-400" },
        { label: "Avg Execution Time", value: `${data.avgExecutionMs} ms` },
        { label: "P95 Latency", value: `${data.p95LatencyMs} ms` },
        { label: "Total Token Usage", value: data.totalTokens.toLocaleString() },
        { label: "Estimated LLM Cost", value: `$${data.estimatedCostUsd.toFixed(6)}` },
        { label: "Tool Executions", value: data.toolExecutionCount },
        {
          label: "Daily Budget Used",
          value: data.budget ? `$${data.budget.spentTodayUsd.toFixed(4)} / $${data.budget.dailyLimitUsd.toFixed(2)}` : "N/A",
        },
        { label: "Safety Violations", value: data.safetyViolationCount, accent: data.safetyViolationCount > 0 ? "text-amber-400" : "text-emerald-400" },
        { label: "Persistent Memories", value: data.memoryCount },
      ]
    : [];

  return (
    <AppShell title="Operations Dashboard" subtitle="Real-time metrics sourced from Express API & structured agent traces">
      {isLoading && <div className="text-sm text-slate-400">Loading real backend telemetry...</div>}
      {error && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">{(error as Error).message}</div>}

      {data?.killSwitch.engaged && (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
          <ShieldAlert className="h-5 w-5 shrink-0 text-rose-400" />
          <span>
            <strong>KILL SWITCH ENGAGED ({data.killSwitch.scope}):</strong> {data.killSwitch.reason || "All agent executions halted."}
          </span>
        </div>
      )}

      {alert && (
        <div
          className={`mb-6 flex items-center justify-between rounded-xl border p-4 text-sm ${
            alert.status === "alert"
              ? "border-amber-500/40 bg-amber-500/10 text-amber-200"
              : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {alert.status === "alert" ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
            <span>
              <strong>Rolling Window Monitor (n={alert.windowSize}):</strong> {alert.message}
            </span>
          </div>
          <StatusBadge status={alert.status} />
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{k.label}</div>
            <div className={`mt-2 text-2xl font-semibold ${k.accent || "text-white"}`}>{k.value}</div>
          </div>
        ))}
      </div>

      <div className="mt-8 grid grid-cols-1 gap-4 md:grid-cols-3">
        {hasPermission(user, "agent:run") && (
          <Link href="/agent-workspace" className="rounded-xl border border-indigo-500/30 bg-indigo-600/10 p-5 hover:bg-indigo-600/20">
            <div className="font-medium text-indigo-300">Launch Agent Workspace →</div>
            <p className="mt-1 text-xs text-slate-400">Run live SRE goals, inspect replanning, and approve irreversible actions.</p>
          </Link>
        )}
        {hasPermission(user, "eval:run") && (
          <Link href="/evaluations" className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 hover:border-slate-700">
            <div className="font-medium text-white">Evaluation Centre →</div>
            <p className="mt-1 text-xs text-slate-400">View 36 labelled cases (6 adversarial) and 3-repeat benchmark scores.</p>
          </Link>
        )}
        {hasPermission(user, "audit:read") && (
          <Link href="/audit" className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 hover:border-slate-700">
            <div className="font-medium text-white">Verify Hash-Chained Audit →</div>
            <p className="mt-1 text-xs text-slate-400">Cryptographically validate all {data?.auditEventCount ?? 0} tenant audit events.</p>
          </Link>
        )}
        {!hasPermission(user, "agent:run") && (
          <Link href="/executions" className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 hover:border-slate-700">
            <div className="font-medium text-white">View Execution History →</div>
            <p className="mt-1 text-xs text-slate-400">Read-only access to completed runs and step-by-step traces.</p>
          </Link>
        )}
        {!hasPermission(user, "agent:run") && (
          <Link href="/tools" className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 hover:border-slate-700">
            <div className="font-medium text-white">Inspect Tool Registry →</div>
            <p className="mt-1 text-xs text-slate-400">Read-only catalog of validated tools and RBAC scopes.</p>
          </Link>
        )}
      </div>
    </AppShell>
  );
}
