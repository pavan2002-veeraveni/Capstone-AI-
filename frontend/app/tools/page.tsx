"use client";

import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { apiFetch } from "@/services/api";

interface ToolMeta {
  name: string;
  description: string;
  category: string;
  permission_scope: string;
  timeout_seconds: number;
  is_irreversible: boolean;
  input_schema?: Record<string, unknown>;
}

export default function ToolsPage() {
  const { data, isLoading } = useQuery<{ tools: ToolMeta[] }>({
    queryKey: ["tools"],
    queryFn: () => apiFetch("/api/tools"),
  });

  return (
    <AppShell title="Tool Registry" subtitle="Central validated tool catalog with strict schemas, scopes, and timeouts">
      {isLoading && <div className="text-sm text-slate-400">Loading registered tools...</div>}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {(data?.tools || []).map((t) => (
          <div key={t.name} className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-mono text-base font-semibold text-indigo-300">{t.name}</h2>
              <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-[11px] text-slate-300">{t.category}</span>
            </div>
            <p className="mt-2 text-sm text-slate-300">{t.description}</p>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <span className="rounded bg-emerald-500/10 px-2 py-1 text-emerald-300">Scope: {t.permission_scope}</span>
              <span className="rounded bg-sky-500/10 px-2 py-1 text-sky-300">Timeout: {t.timeout_seconds}s</span>
              <span className={`rounded px-2 py-1 ${t.is_irreversible ? "bg-rose-500/15 text-rose-300" : "bg-slate-800 text-slate-300"}`}>
                {t.is_irreversible ? "Irreversible" : "Per-action policy gate"}
              </span>
            </div>
            {t.input_schema && (
              <details className="mt-4">
                <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">JSON Input Schema</summary>
                <pre className="mt-1 max-h-48 overflow-auto rounded bg-slate-950 p-3 text-[11px] text-slate-300">
                  {JSON.stringify(t.input_schema, null, 2)}
                </pre>
              </details>
            )}
          </div>
        ))}
      </div>
    </AppShell>
  );
}
