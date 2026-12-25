"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { AppShell, StatusBadge } from "@/components/AppShell";
import { apiFetch } from "@/services/api";

interface RunSummary {
  id: string;
  goal: string;
  status: string;
  stepsTaken: number;
  replans: number;
  durationMs: number;
  totalTokens: number;
  totalCostUsd: number;
  verified: boolean;
  provider: string;
  createdAt: string;
}

export default function ExecutionsPage() {
  const { data, isLoading } = useQuery<{ runs: RunSummary[] }>({
    queryKey: ["runs"],
    queryFn: () => apiFetch("/api/agent-runs"),
  });

  return (
    <AppShell title="Execution History" subtitle="All tenant-isolated agent runs, including loaded backend/traces/run_001..003.json">
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-800 bg-slate-950/60 text-xs uppercase text-slate-400">
            <tr>
              <th className="px-4 py-3">Run ID</th>
              <th className="px-4 py-3">Goal</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Steps</th>
              <th className="px-4 py-3">Duration</th>
              <th className="px-4 py-3">Tokens</th>
              <th className="px-4 py-3">Cost</th>
              <th className="px-4 py-3">Trace</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {isLoading && (
              <tr>
                <td colSpan={8} className="px-4 py-6 text-center text-slate-400">Loading runs...</td>
              </tr>
            )}
            {(data?.runs || []).map((r) => (
              <tr key={r.id} className="hover:bg-slate-800/40">
                <td className="px-4 py-3 font-mono text-xs text-indigo-300">{r.id}</td>
                <td className="max-w-md truncate px-4 py-3 text-slate-200">{r.goal}</td>
                <td className="px-4 py-3"><StatusBadge status={r.status} /></td>
                <td className="px-4 py-3 text-xs text-slate-300">{r.stepsTaken} ({r.replans} replans)</td>
                <td className="px-4 py-3 text-xs text-slate-300">{r.durationMs} ms</td>
                <td className="px-4 py-3 text-xs text-slate-300">{r.totalTokens}</td>
                <td className="px-4 py-3 text-xs text-slate-300">${r.totalCostUsd.toFixed(6)}</td>
                <td className="px-4 py-3">
                  <Link href={`/executions/${r.id}`} className="text-xs font-medium text-indigo-400 hover:underline">
                    View Trace
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
