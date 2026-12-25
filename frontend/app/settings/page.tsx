"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { apiFetch } from "@/services/api";

interface SettingsPayload {
  settings: {
    maxSteps: number;
    evidenceReplanGate: boolean;
    defaultProvider: string;
    successAlertThresholdPct: number;
  };
}

export default function SettingsPage() {
  const qc = useQueryClient();
  const { data } = useQuery<SettingsPayload>({ queryKey: ["settings"], queryFn: () => apiFetch("/api/settings") });
  const [maxSteps, setMaxSteps] = useState(12);
  const [gate, setGate] = useState(true);
  const [provider, setProvider] = useState("local");
  const [threshold, setThreshold] = useState(80);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (data?.settings) {
      setMaxSteps(data.settings.maxSteps);
      setGate(data.settings.evidenceReplanGate);
      setProvider(data.settings.defaultProvider);
      setThreshold(data.settings.successAlertThresholdPct);
    }
  }, [data]);

  const save = useMutation({
    mutationFn: () =>
      apiFetch("/api/settings", {
        method: "PUT",
        body: JSON.stringify({ maxSteps, evidenceReplanGate: gate, defaultProvider: provider, successAlertThresholdPct: threshold }),
      }),
    onSuccess: () => {
      setMsg("Settings saved.");
      qc.invalidateQueries({ queryKey: ["settings"] });
      qc.invalidateQueries({ queryKey: ["rolling-alert"] });
    },
    onError: (e: Error) => setMsg(e.message),
  });

  return (
    <AppShell title="System Settings" subtitle="Global runtime defaults, intervention toggle, and monitoring thresholds">
      <div className="max-w-xl space-y-5 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div>
          <label className="mb-1 block text-xs text-slate-300">Default Maximum Agent Steps</label>
          <input type="number" min={1} max={30} value={maxSteps} onChange={(e) => setMaxSteps(Number(e.target.value))} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-300">Default LLM Provider</label>
          <select value={provider} onChange={(e) => setProvider(e.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white">
            <option value="local">local (transparent zero-cost engine)</option>
            <option value="openai">openai (requires OPENAI_API_KEY)</option>
            <option value="anthropic">anthropic (requires ANTHROPIC_API_KEY)</option>
            <option value="gemini">gemini (requires GEMINI_API_KEY)</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs text-slate-300">Rolling Success-Rate Alert Threshold (%)</label>
          <input type="number" min={10} max={100} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
        </div>
        <label className="flex items-center gap-2.5 text-sm text-slate-200">
          <input type="checkbox" checked={gate} onChange={(e) => setGate(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
          Enable Single Intervention: <code className="text-indigo-300">evidence_replan_gate</code>
        </label>
        <button onClick={() => save.mutate()} className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-medium text-white hover:bg-indigo-500">
          Save Settings
        </button>
        {msg && <p className="text-xs text-slate-400">{msg}</p>}
      </div>
    </AppShell>
  );
}
