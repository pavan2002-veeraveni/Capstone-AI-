"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { apiFetch, getStoredUser } from "@/services/api";
import { hasPermission } from "@/services/permissions";

interface MemoryItem {
  id: string;
  subjectKey: string;
  memoryType: string;
  content: string;
  sourceCitation: string | null;
  confidence: number;
  accessCount: number;
  updatedAt: string;
}

export default function MemoryPage() {
  const qc = useQueryClient();
  const [subjectKey, setSubjectKey] = useState("payments-api");
  const [content, setContent] = useState("");
  const [citation, setCitation] = useState("RB-101");
  const [err, setErr] = useState<string | null>(null);
  const [canWrite, setCanWrite] = useState(false);

  useEffect(() => {
    setCanWrite(hasPermission(getStoredUser(), "memory:write"));
  }, []);

  const { data } = useQuery<{ memories: MemoryItem[] }>({
    queryKey: ["memory"],
    queryFn: () => apiFetch("/api/memory"),
  });

  const addMutation = useMutation({
    mutationFn: () =>
      apiFetch("/api/memory", {
        method: "POST",
        body: JSON.stringify({ subjectKey, content, sourceCitation: citation || undefined, memoryType: "verified_fact", confidence: 0.95 }),
      }),
    onSuccess: () => {
      setContent("");
      setErr(null);
      qc.invalidateQueries({ queryKey: ["memory"] });
    },
    onError: (e: Error) => setErr(e.message),
  });

  const delMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/memory/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["memory"] }),
  });

  return (
    <AppShell title="Persistent Memory Manager" subtitle="Tenant-isolated, deduplicated long-term memory records">
      {canWrite ? (
        <div className="mb-6 rounded-xl border border-slate-800 bg-slate-900/70 p-6">
          <h2 className="mb-3 text-sm font-semibold text-white">Store Verified Memory</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <input value={subjectKey} onChange={(e) => setSubjectKey(e.target.value)} placeholder="Subject key" className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
            <input value={citation} onChange={(e) => setCitation(e.target.value)} placeholder="Source citation" className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white" />
            <input value={content} onChange={(e) => setContent(e.target.value)} placeholder="Verified operational fact..." className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white md:col-span-2" />
          </div>
          {err && <div className="mt-2 text-xs text-rose-400">{err}</div>}
          <button onClick={() => addMutation.mutate()} disabled={!content.trim()} className="mt-3 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-50">
            Add Memory
          </button>
        </div>
      ) : (
        <div className="mb-6 rounded-lg border border-slate-800 bg-slate-900/50 px-4 py-3 text-xs text-slate-400">
          Read-only view: writing or deleting persistent memories requires <code className="text-slate-200">memory:write</code> permission.
        </div>
      )}

      <div className="space-y-3">
        {(data?.memories || []).map((m) => (
          <div key={m.id} className="flex items-start justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded bg-indigo-500/15 px-2 py-0.5 font-mono text-indigo-300">{m.subjectKey}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">{m.memoryType}</span>
                {m.sourceCitation && <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-emerald-300">{m.sourceCitation}</span>}
                <span className="text-slate-400">confidence {Math.round(m.confidence * 100)}% · hits {m.accessCount}</span>
              </div>
              <p className="mt-2 text-sm text-slate-200">{m.content}</p>
            </div>
            {canWrite && (
              <button onClick={() => delMutation.mutate(m.id)} className="rounded p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400" title="Delete memory">
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
        {(data?.memories || []).length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-sm text-slate-400">
            No persistent memories stored for this tenant yet.
          </div>
        )}
      </div>
    </AppShell>
  );
}
