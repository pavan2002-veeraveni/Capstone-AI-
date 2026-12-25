export interface StoredUser {
  sub: string;
  tenantId: string;
  tenantSlug: string;
  email: string;
  fullName: string;
  roles: string[];
  permissions: string[];
}

export function hasPermission(user: StoredUser | null, required?: string | string[]): boolean {
  if (!required) return true;
  if (!user) return false;
  if (user.roles?.includes("admin")) return true;
  const userPerms = new Set(user.permissions || []);
  const reqList = Array.isArray(required) ? required : [required];
  return reqList.some((p) => userPerms.has(p));
}

export function primaryRole(user: StoredUser | null): string {
  if (!user || !user.roles?.length) return "viewer";
  if (user.roles.includes("admin")) return "admin";
  if (user.roles.includes("sre_operator")) return "sre_operator";
  if (user.roles.includes("analyst")) return "analyst";
  return user.roles[0];
}

export interface ModuleDefinition {
  href: string;
  label: string;
  requiredPermission?: string | string[];
}

export const MODULE_RULES: ModuleDefinition[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/agent-workspace", label: "Agent Workspace", requiredPermission: "agent:run" },
  { href: "/executions", label: "Execution History", requiredPermission: "agent:read" },
  { href: "/tools", label: "Tool Registry", requiredPermission: "tool:knowledge_retrieval" },
  { href: "/memory", label: "Persistent Memory", requiredPermission: ["memory:write", "eval:run"] },
  { href: "/evaluations", label: "Evaluation Centre", requiredPermission: "eval:run" },
  { href: "/baseline-comparison", label: "Baseline Comparison", requiredPermission: "eval:run" },
  { href: "/analytics", label: "Cost & Usage", requiredPermission: ["budget:manage", "eval:run"] },
  { href: "/security", label: "Security & RBAC", requiredPermission: ["admin:kill_switch", "audit:read"] },
  { href: "/audit", label: "Audit Trail", requiredPermission: "audit:read" },
  { href: "/settings", label: "System Settings", requiredPermission: "settings:manage" },
];

export function canAccessRoute(user: StoredUser | null, pathname: string): { allowed: boolean; required?: string | string[] } {
  const rule = MODULE_RULES.find((m) => pathname === m.href || pathname.startsWith(`${m.href}/`));
  if (!rule || !rule.requiredPermission) return { allowed: true };
  return { allowed: hasPermission(user, rule.requiredPermission), required: rule.requiredPermission };
}
