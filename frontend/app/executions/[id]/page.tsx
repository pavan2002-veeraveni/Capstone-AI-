"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell, StatusBadge } from "@/components/AppShell";
import { apiFetch } from "@/services/api";

interface TraceStep {
  step_number: number;
  action_type: string;
  thought: string;
  tool_name: string | null;
  validated_input: Record<string, unknown> | null;
  status: string;
  observation: Record<string, unknown> | null;
  error_message: string | null;
  duration_ms: number;
  timestamp: string;
}

interface TracePayload {
  runId: string;
  goal: string;
  status: string;
  verified: boolean;
  citations: string[];
  terminationReason: string;
  durationMs: number;
  totalTokens: number;
  totalCostUsd: number;
  steps: TraceStep[];
}

export default function TraceViewerPage() {
  const params = useParams<{ id: string }>();
  const { data, isLoading, error } = useQuery<TracePayload>({
    queryKey: ["trace", params.id],
    queryFn: () => apiFetch(`/api/agent-runs/${params.id}/trace`),
  });

  return (
    <AppShell
      title={`Execution Trace — ${params.id}`}
      subtitle="Step-by-step Reason → Act → Observe trace viewer"
    >
      <Link href="/executions" className="mb-4 inline-block text-xs text-indigo-400 hover:underline">
        ← Back to Execution History
      </Link>
      {isLoading && <div className="text-sm text-slate-400">Loading structured trace...</div>}
      {error && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">{(error as Error).message}</div>}

      {data && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium text-white">{data.goal}</div>
              <StatusBadge status={data.status} />
            </div>
            <div className="mt-2 text-xs text-slate-400">
              Termination: <span className="text-slate-200">{data.terminationReason}</span> · Verified:{" "}
              <span className="text-slate-200">{data.verified ? "Yes" : "No"}</span> · Duration: {data.durationMs}ms · Tokens:{" "}
              {data.totalTokens} · Cost: ${data.totalCostUsd.toFixed(6)}
            </div>
          </div>

          <div className="space-y-4">
            {data.steps.map((s) => (
              <div key={s.step_number} className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600/20 text-xs font-semibold text-indigo-300">
                      {s.step_number}
                    </span>
                    <span className="text-sm font-semibold text-white">{s.action_type}</span>
                    {s.tool_name && (
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs text-sky-300">
                        {s.tool_name}
                      </span>
                    )}
                    <StatusBadge status={s.status} />
                  </div>
                  <div className="text-xs text-slate-400">
                    {s.duration_ms}ms · {s.timestamp}
                  </div>
                </div>
                <p className="mt-2 text-xs text-slate-300">{s.thought}</p>
                {s.error_message && (
                  <div className="mt-2 rounded border border-rose-500/30 bg-rose-500/10 p-2 text-xs text-rose-300">
                    {s.error_message}
                  </div>
                )}
                {s.validated_input && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Validated Input</summary>
                    <pre className="mt-1 overflow-x-auto rounded bg-slate-950 p-3 text-[11px] text-slate-300">
                      {JSON.stringify(s.validated_input, null, 2)}
                    </pre>
                  </details>
                )}
                {s.observation && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Observation Output</summary>
                    <pre className="mt-1 max-h-64 overflow-auto rounded bg-slate-950 p-3 text-[11px] text-slate-300">
                      {JSON.stringify(s.observation, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </AppShell>
  );
}
