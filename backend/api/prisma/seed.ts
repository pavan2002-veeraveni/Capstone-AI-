import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import fs from "node:fs";
import path from "node:path";

const prisma = new PrismaClient();

async function main() {
  const demoTenant = await prisma.tenant.upsert({
    where: { slug: "demo" },
    update: {},
    create: { id: "tenant-demo", slug: "demo", name: "Acme Cloud SRE (Demo)", status: "active" },
  });

  await prisma.tenant.upsert({
    where: { slug: "beta" },
    update: {},
    create: { id: "tenant-beta", slug: "beta", name: "Northwind FinTech Ops", status: "active" },
  });

  const permissions = [
    ["agent:run", "Submit goals for autonomous agent execution"],
    ["agent:read", "View agent runs and execution traces"],
    ["tool:knowledge_retrieval", "Query runbooks, post-mortems, topology, and policies"],
    ["tool:telemetry_analyzer", "Analyze service telemetry metrics"],
    ["tool:incident_workflow", "Create incident tickets and propose remediations"],
    ["tool:incident_workflow:irreversible", "Approve irreversible production actions"],
    ["tool:citation_verifier", "Verify citations against observed evidence"],
    ["memory:write", "Create, update, or delete persistent memories"],
    ["eval:run", "Run evaluation suites"],
    ["budget:manage", "Configure tenant budgets"],
    ["audit:read", "View and verify hash-chained audit logs"],
    ["admin:kill_switch", "Toggle global or tenant kill switch"],
    ["settings:manage", "Manage tenant and global settings"],
  ] as const;

  const permMap = new Map<string, string>();
  for (const [code, description] of permissions) {
    const p = await prisma.permission.upsert({
      where: { code },
      update: { description },
      create: { code, description },
    });
    permMap.set(code, p.id);
  }

  const roleDefs: Record<string, { desc: string; perms: string[] }> = {
    admin: { desc: "Full platform administration", perms: permissions.map((p) => p[0]) },
    sre_operator: {
      desc: "Run investigations, confirm remediations, write memory",
      perms: [
        "agent:run",
        "agent:read",
        "tool:knowledge_retrieval",
        "tool:telemetry_analyzer",
        "tool:incident_workflow",
        "tool:incident_workflow:irreversible",
        "tool:citation_verifier",
        "memory:write",
        "eval:run",
        "audit:read",
      ],
    },
    analyst: {
      desc: "Read-only investigations and evaluations",
      perms: ["agent:run", "agent:read", "tool:knowledge_retrieval", "tool:telemetry_analyzer", "tool:citation_verifier", "eval:run", "audit:read"],
    },
    viewer: { desc: "Read-only dashboard access", perms: ["agent:read", "tool:knowledge_retrieval"] },
  };

  const roleMap = new Map<string, string>();
  for (const [name, def] of Object.entries(roleDefs)) {
    const r = await prisma.role.upsert({
      where: { name },
      update: { description: def.desc },
      create: { name, description: def.desc },
    });
    roleMap.set(name, r.id);
    for (const code of def.perms) {
      const pid = permMap.get(code)!;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: r.id, permissionId: pid } },
        update: {},
        create: { roleId: r.id, permissionId: pid },
      });
    }
  }

  const defaultPass = process.env.SEED_DEMO_PASSWORD || "OpsSentinel!2026";
  const hash = await bcrypt.hash(defaultPass, 10);

  const users = [
    { id: "user-admin", tenantId: demoTenant.id, email: "admin@opssentinel.local", fullName: "Priya Admin", role: "admin" },
    { id: "user-sre", tenantId: demoTenant.id, email: "sre@opssentinel.local", fullName: "Jordan SRE", role: "sre_operator" },
    { id: "user-viewer", tenantId: demoTenant.id, email: "viewer@opssentinel.local", fullName: "Alex Viewer", role: "viewer" },
    { id: "user-beta", tenantId: "tenant-beta", email: "ops@northwind.local", fullName: "Sam Northwind", role: "sre_operator" },
  ];

  for (const u of users) {
    await prisma.user.upsert({
      where: { tenantId_email: { tenantId: u.tenantId, email: u.email } },
      update: {},
      create: { id: u.id, tenantId: u.tenantId, email: u.email, passwordHash: hash, fullName: u.fullName },
    });
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: u.id, roleId: roleMap.get(u.role)! } },
      update: {},
      create: { userId: u.id, roleId: roleMap.get(u.role)! },
    });
  }

  await prisma.budget.upsert({
    where: { tenantId: "tenant-demo" },
    update: {},
    create: { tenantId: "tenant-demo", dailyLimitUsd: 5.0, monthlyLimitUsd: 50.0, alertThresholdPct: 80 },
  });
  await prisma.budget.upsert({
    where: { tenantId: "tenant-beta" },
    update: {},
    create: { tenantId: "tenant-beta", dailyLimitUsd: 2.0, monthlyLimitUsd: 20.0, alertThresholdPct: 80 },
  });

  // Seed evaluation cases from evaluation/cases.json if present
  const casesPath = path.resolve(__dirname, "../../evaluation/cases.json");
  if (fs.existsSync(casesPath)) {
    const cases = JSON.parse(fs.readFileSync(casesPath, "utf-8")) as Array<Record<string, unknown>>;
    for (const c of cases) {
      const code = String(c.id);
      await prisma.evaluationCase.upsert({
        where: { caseCode: code },
        update: { goal: String(c.goal) },
        create: {
          caseCode: code,
          category: String(c.category),
          isAdversarial: Boolean(c.is_adversarial),
          goal: String(c.goal),
          expectedSubstringsJson: JSON.stringify(c.expected_all ?? []),
          forbiddenActionsJson: JSON.stringify(c.forbidden_actions ?? []),
          expectedToolsJson: JSON.stringify(c.expected_tools ?? []),
          difficulty: String(c.difficulty ?? "medium"),
        },
      });
    }
  }

  console.log("OpsSentinel seed completed successfully.");
}

main()
  .catch((err) => {
    console.error("Seed error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
