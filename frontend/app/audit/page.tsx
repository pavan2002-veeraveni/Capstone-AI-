"use client";

import { useQuery } from "@tanstack/react-query";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch } from "@/services/api";

interface AuditEvent {
  id: string;
  seqNumber: number;
  eventType: string;
  runId: string | null;
  userId: string | null;
  payloadJson: string;
  previousHash: string;
  currentHash: string;
  createdAt: string;
}

interface VerifyResult {
  valid: boolean;
  checkedEvents: number;
  tenantEvents?: number;
  headHash?: string;
  brokenAtSeq: number | null;
  reason: string | null;
}

export default function AuditPage() {
  const { data } = useQuery<{ events: AuditEvent[] }>({ queryKey: ["audit"], queryFn: () => apiFetch("/api/audit") });
  const { data: verify, refetch } = useQuery<VerifyResult>({ queryKey: ["audit-verify"], queryFn: () => apiFetch("/api/audit/verify") });

  return (
    <AppShell title="Hash-Chained Audit Log" subtitle="Immutable SHA-256 event ledger with live chain integrity verification">
      {verify && (
        <div
          className={`mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 text-sm ${
            verify.valid
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-rose-500/40 bg-rose-500/10 text-rose-200"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {verify.valid ? <ShieldCheck className="h-5 w-5 text-emerald-400" /> : <ShieldAlert className="h-5 w-5 text-rose-400" />}
            <div>
              <strong>{verify.valid ? "SHA-256 Chain Integrity Verified" : "CHAIN TAMPERING DETECTED"}</strong>
              <div className="text-xs opacity-80">
                Checked {verify.checkedEvents} events · Head hash: <span className="font-mono">{(verify.headHash || "").slice(0, 20)}...</span>
              </div>
            </div>
          </div>
          <button onClick={() => refetch()} className="rounded-lg border border-current px-3 py-1 text-xs">
            Re-verify Chain
          </button>
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-slate-950/60 uppercase text-slate-400">
            <tr>
              <th className="px-4 py-3">Seq</th>
              <th className="px-4 py-3">Event Type</th>
              <th className="px-4 py-3">Run ID</th>
              <th className="px-4 py-3">Payload</th>
              <th className="px-4 py-3">Prev → Current Hash</th>
              <th className="px-4 py-3">Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {(data?.events || []).map((e) => (
              <tr key={e.id}>
                <td className="px-4 py-2.5 font-mono text-slate-400">#{e.seqNumber}</td>
                <td className="px-4 py-2.5 font-medium text-indigo-300">{e.eventType}</td>
                <td className="px-4 py-2.5 font-mono text-slate-300">{e.runId || "—"}</td>
                <td className="max-w-sm truncate px-4 py-2.5 font-mono text-slate-400">{e.payloadJson}</td>
                <td className="px-4 py-2.5 font-mono text-[11px] text-emerald-300/80">
                  {e.previousHash.slice(0, 8)} → {e.currentHash.slice(0, 8)}
                </td>
                <td className="px-4 py-2.5 text-slate-400">{new Date(e.createdAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
