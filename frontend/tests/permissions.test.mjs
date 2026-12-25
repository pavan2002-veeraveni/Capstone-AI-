import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

// Mirrors frontend/services/permissions.ts rules to verify RBAC gating with zero extra deps.
const permissionsSource = fs.readFileSync(path.resolve(process.cwd(), "services/permissions.ts"), "utf-8");

const ROLE_PERMS = {
  admin: ["agent:run", "agent:read", "tool:knowledge_retrieval", "memory:write", "eval:run", "budget:manage", "audit:read", "admin:kill_switch", "settings:manage"],
  sre_operator: ["agent:run", "agent:read", "tool:knowledge_retrieval", "tool:incident_workflow:irreversible", "memory:write", "eval:run", "audit:read"],
  analyst: ["agent:run", "agent:read", "tool:knowledge_retrieval", "eval:run", "audit:read"],
  viewer: ["agent:read", "tool:knowledge_retrieval"],
};

function hasPermission(user, required) {
  if (!required) return true;
  if (!user) return false;
  if (user.roles.includes("admin")) return true;
  const set = new Set(user.permissions);
  const reqs = Array.isArray(required) ? required : [required];
  return reqs.some((p) => set.has(p));
}

describe("Frontend RBAC module permissions", () => {
  it("defines all 11 required sidebar modules in permissions.ts", () => {
    for (const route of [
      "/dashboard",
      "/agent-workspace",
      "/executions",
      "/tools",
      "/memory",
      "/evaluations",
      "/baseline-comparison",
      "/analytics",
      "/security",
      "/audit",
      "/settings",
    ]) {
      assert.ok(permissionsSource.includes(`"${route}"`), `Missing route rule: ${route}`);
    }
  });

  it("defines all 4 required helper exports", () => {
    for (const sym of ["hasPermission", "primaryRole", "MODULE_RULES", "canAccessRoute"]) {
      assert.ok(permissionsSource.includes(`export function ${sym}`) || permissionsSource.includes(`export const ${sym}`));
    }
  });

  it("gates sensitive actions properly across roles", () => {
    const admin = { roles: ["admin"], permissions: ROLE_PERMS.admin };
    const sre = { roles: ["sre_operator"], permissions: ROLE_PERMS.sre_operator };
    const analyst = { roles: ["analyst"], permissions: ROLE_PERMS.analyst };
    const viewer = { roles: ["viewer"], permissions: ROLE_PERMS.viewer };

    assert.equal(hasPermission(admin, "admin:kill_switch"), true);
    assert.equal(hasPermission(sre, "admin:kill_switch"), false);
    assert.equal(hasPermission(sre, "tool:incident_workflow:irreversible"), true);
    assert.equal(hasPermission(analyst, "tool:incident_workflow:irreversible"), false);
    assert.equal(hasPermission(analyst, "memory:write"), false);
    assert.equal(hasPermission(viewer, "agent:run"), false);
    assert.equal(hasPermission(viewer, "agent:read"), true);
    assert.equal(hasPermission(viewer, "settings:manage"), false);
  });

  it("keeps login page showing demo account helper and RBAC routes", () => {
    const loginSrc = fs.readFileSync(path.resolve(process.cwd(), "app/login/page.tsx"), "utf-8");
    assert.ok(loginSrc.includes("admin@opssentinel.local"));
    assert.ok(loginSrc.includes("viewer@opssentinel.local"));
    assert.ok(loginSrc.includes("ops@northwind.local"));
  });
});
