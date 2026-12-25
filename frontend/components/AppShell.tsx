"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  Bot,
  Brain,
  ClipboardCheck,
  FileSearch,
  GitCompare,
  History,
  LayoutDashboard,
  Lock,
  LogOut,
  Settings,
  Shield,
  Wrench,
} from "lucide-react";
import { getStoredUser, getToken, setStoredUser, setToken } from "@/services/api";
import { canAccessRoute, hasPermission, MODULE_RULES, primaryRole, type StoredUser } from "@/services/permissions";

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  "/dashboard": LayoutDashboard,
  "/agent-workspace": Bot,
  "/executions": History,
  "/tools": Wrench,
  "/memory": Brain,
  "/evaluations": ClipboardCheck,
  "/baseline-comparison": GitCompare,
  "/analytics": BarChart3,
  "/security": Shield,
  "/audit": FileSearch,
  "/settings": Settings,
};

export function AppShell({
  children,
  title,
  subtitle,
  requiredPermission,
}: {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
  requiredPermission?: string | string[];
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<StoredUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.replace("/login");
      return;
    }
    setUser(getStoredUser());
    setReady(true);
  }, [router]);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-400">
        Loading OpsSentinel workspace...
      </div>
    );
  }

  const visibleModules = MODULE_RULES.filter((m) => hasPermission(user, m.requiredPermission));
  const routeCheck = requiredPermission
    ? { allowed: hasPermission(user, requiredPermission), required: requiredPermission }
    : canAccessRoute(user, pathname);
  const roleLabel = primaryRole(user);

  const roleBadgeColor: Record<string, string> = {
    admin: "bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/30",
    sre_operator: "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30",
    analyst: "bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30",
    viewer: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30",
  };

  return (
    <div className="flex min-h-screen bg-slate-950 text-slate-100">
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-900/80">
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-5 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/30">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight text-white">OpsSentinel</div>
            <div className="text-[11px] text-slate-400">
              {visibleModules.length} of {MODULE_RULES.length} modules enabled
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {visibleModules.map((item) => {
            const Icon = ICON_MAP[item.href] || LayoutDashboard;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition ${
                  active
                    ? "bg-indigo-600/20 font-medium text-indigo-300 ring-1 ring-indigo-500/30"
                    : "text-slate-400 hover:bg-slate-800/80 hover:text-slate-100"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4">
          <div className="mb-3 text-xs text-slate-400">
            <div className="truncate font-medium text-slate-200">{user?.fullName || "Operator"}</div>
            <div className="truncate">{user?.email}</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                tenant: {user?.tenantSlug || "demo"}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                  roleBadgeColor[roleLabel] || "bg-slate-700 text-slate-200"
                }`}
              >
                {roleLabel}
              </span>
            </div>
          </div>
          <button
            onClick={() => {
              setToken(null);
              setStoredUser(null);
              router.replace("/login");
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/40 px-8 py-5">
          <div>
            <h1 className="text-xl font-semibold text-white">{title}</h1>
            {subtitle && <p className="mt-0.5 text-sm text-slate-400">{subtitle}</p>}
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
              roleBadgeColor[roleLabel] || "bg-slate-700 text-slate-200"
            }`}
          >
            Role: {roleLabel}
          </span>
        </header>

        <div className="p-8">
          {routeCheck.allowed ? (
            children
          ) : (
            <div className="mx-auto max-w-lg rounded-2xl border border-rose-500/30 bg-rose-500/10 p-8 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-rose-500/20 text-rose-400">
                <Lock className="h-6 w-6" />
              </div>
              <h2 className="text-lg font-semibold text-white">Access Restricted (403)</h2>
              <p className="mt-2 text-sm text-slate-300">
                Your role (<code className="text-rose-300">{roleLabel}</code>) does not have permission to access{" "}
                <strong className="text-white">{title}</strong>.
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Required permission:{" "}
                <code className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-300">
                  {Array.isArray(routeCheck.required) ? routeCheck.required.join(" OR ") : routeCheck.required}
                </code>
              </p>
              <Link
                href="/dashboard"
                className="mt-5 inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
              >
                Return to Dashboard
              </Link>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    completed: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
    ok: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
    healthy: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
    passing: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
    awaiting_confirmation: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
    confirmation_required: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
    alert: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
    blocked: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
    policy_blocked: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
    failed: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
    stopped: "bg-orange-500/15 text-orange-300 ring-orange-500/30",
    cancelled: "bg-slate-600/20 text-slate-300 ring-slate-500/30",
    running: "bg-indigo-500/15 text-indigo-300 ring-indigo-500/30",
    queued: "bg-sky-500/15 text-sky-300 ring-sky-500/30",
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${
        styles[status] || "bg-slate-700/40 text-slate-300 ring-slate-600/40"
      }`}
    >
      {status}
    </span>
  );
}
