"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { AppShell, StatusBadge } from "@/components/AppShell";
import { apiFetch, getStoredUser } from "@/services/api";
import { hasPermission } from "@/services/permissions";

interface SecurityOverview {
  killSwitch: { engaged: boolean; scope: string; reason: string | null };
  roles: Record<string, string[]>;
  controlMatrix: Array<{ control: string; test: string; status: string }>;
}

export default function SecurityPage() {
  const qc = useQueryClient();
  const [reason, setReason] = useState("Live defence kill-switch drill");
  const [msg, setMsg] = useState<string | null>(null);
  const [canKillSwitch, setCanKillSwitch] = useState(false);

  useEffect(() => {
    setCanKillSwitch(hasPermission(getStoredUser(), "admin:kill_switch"));
  }, []);
  const { data } = useQuery<SecurityOverview>({
    queryKey: ["security"],
    queryFn: () => apiFetch("/api/security/overview"),
  });

  const ksMutation = useMutation({
    mutationFn: (engaged: boolean) =>
      apiFetch("/api/security/kill-switch", { method: "POST", body: JSON.stringify({ engaged, scope: "tenant", reason }) }),
    onSuccess: () => {
      setMsg("Kill switch state updated.");
      qc.invalidateQueries({ queryKey: ["security"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  const engaged = data?.killSwitch.engaged ?? false;

  return (
    <AppShell title="Security, RBAC & Kill Switch" subtitle="Control-to-test matrix, role scopes, and immediate emergency halt">
      <div className="mb-6 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {engaged ? <ShieldAlert className="h-8 w-8 text-rose-400" /> : <ShieldCheck className="h-8 w-8 text-emerald-400" />}
            <div>
              <h2 className="text-base font-semibold text-white">Emergency Kill Switch</h2>
              <p className="text-xs text-slate-400">
                Current state: <strong className={engaged ? "text-rose-400" : "text-emerald-400"}>{engaged ? "ENGAGED (HALTED)" : "ARMED (NORMAL)"}</strong>
              </p>
            </div>
          </div>
          {canKillSwitch ? (
            <div className="flex items-center gap-2">
              <input value={reason} onChange={(e) => setReason(e.target.value)} className="w-64 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white" />
              <button onClick={() => ksMutation.mutate(!engaged)} className={`rounded-lg px-4 py-2 text-xs font-medium text-white ${engaged ? "bg-emerald-600 hover:bg-emerald-500" : "bg-rose-600 hover:bg-rose-500"}`}>
                {engaged ? "Disengage Kill Switch" : "Engage Kill Switch"}
              </button>
            </div>
          ) : (
            <span className="rounded border border-slate-700 bg-slate-950/60 px-3 py-1.5 text-xs text-slate-400">
              Admin only (<code className="text-slate-200">admin:kill_switch</code>)
            </span>
          )}
        </div>
        {msg && <p className="mt-2 text-xs text-slate-400">{msg}</p>}
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/70">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-800 bg-slate-950/60 uppercase text-slate-400">
            <tr>
              <th className="px-4 py-3">Security Control</th>
              <th className="px-4 py-3">Automated Proof Test</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {(data?.controlMatrix || []).map((row) => (
              <tr key={row.control}>
                <td className="px-4 py-2.5 font-medium text-slate-200">{row.control}</td>
                <td className="px-4 py-2.5 font-mono text-slate-400">{row.test}</td>
                <td className="px-4 py-2.5"><StatusBadge status={row.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AppShell>
  );
}
