"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Activity, ShieldCheck } from "lucide-react";
import { z } from "zod";
import { apiFetch, setStoredUser, setToken } from "@/services/api";

const schema = z.object({
  email: z.string().email("Enter a valid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

type FormValues = z.infer<typeof schema>;

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { isSubmitting },
  } = useForm<FormValues>({ defaultValues: { email: "admin@opssentinel.local", password: "" } });

  const onSubmit = async (values: FormValues) => {
    setError(null);
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    try {
      const data = await apiFetch<{ token: string; user: Record<string, unknown> }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify(parsed.data),
      });
      setToken(data.token);
      setStoredUser(data.user);
      router.replace("/dashboard");
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/30">
            <Activity className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">OpsSentinel</h1>
            <p className="text-xs text-slate-400">Agentic Incident Response &amp; SRE Platform</p>
          </div>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Work Email</label>
            <input
              {...register("email")}
              type="email"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
              placeholder="admin@opssentinel.local"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Password</label>
            <input
              {...register("password")}
              type="password"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
              placeholder="Enter password (seeded dev default in README)"
            />
          </div>
          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
          <button
            disabled={isSubmitting}
            type="submit"
            className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
          >
            {isSubmitting ? "Signing in..." : "Sign in to OpsSentinel"}
          </button>
        </form>

        {process.env.NEXT_PUBLIC_SHOW_DEMO_CREDENTIALS !== "false" && (
        <div className="mt-6 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs text-slate-400">
          <div className="mb-2 flex items-center justify-between gap-2 font-medium text-slate-300">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Seeded Demo Accounts (Tenant-Isolated)
            </span>
            <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-amber-300">
              Password: OpsSentinel!2026
            </span>
          </div>
          <div className="space-y-1.5">
            {[
              { email: "admin@opssentinel.local", role: "admin · demo · 11 modules" },
              { email: "sre@opssentinel.local", role: "sre_operator · demo · 10 modules" },
              { email: "viewer@opssentinel.local", role: "viewer · demo · 3 modules" },
              { email: "ops@northwind.local", role: "sre_operator · beta · 10 modules" },
            ].map((item) => (
              <button
                key={item.email}
                type="button"
                onClick={() => {
                  setValue("email", item.email);
                  setValue("password", "OpsSentinel!2026");
                }}
                className="flex w-full items-center justify-between rounded-md border border-slate-800 bg-slate-900/70 px-2.5 py-2 text-left transition hover:border-indigo-500/60 hover:bg-slate-900"
              >
                <div>
                  <div className="font-mono text-[11px] text-slate-200">{item.email}</div>
                  <div className="text-[10px] text-slate-400">{item.role}</div>
                </div>
                <span className="font-mono text-[10px] text-emerald-300">OpsSentinel!2026</span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-[10px] text-slate-500">Click any account above to auto-fill email and password.</p>
        </div>
        )}
      </div>
    </div>
  );
}
