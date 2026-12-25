import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { store } from "../src/config/store";

const app = createApp();
const DEMO_PASS = process.env.SEED_DEMO_PASSWORD || "OpsSentinel!2026";

async function loginAs(email: string): Promise<string> {
  const res = await request(app).post("/api/auth/login").send({ email, password: DEMO_PASS });
  expect(res.status).toBe(200);
  return res.body.token as string;
}

describe("OpsSentinel Express Backend Security & API", () => {
  it("exposes /health, /ready, /api/openapi.json, and /api/docs", async () => {
    const h = await request(app).get("/health");
    expect(h.status).toBe(200);
    expect(h.body.status).toBe("ok");

    const r = await request(app).get("/ready");
    expect(r.status).toBe(200);
    expect(r.body.tenantsLoaded).toBeGreaterThanOrEqual(2);

    const spec = await request(app).get("/api/openapi.json");
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe("3.1.0");
    expect(spec.body.paths["/api/evaluations/run"]).toBeDefined();

    const docs = await request(app).get("/api/docs");
    expect(docs.status).toBe(200);
    expect(docs.text).toContain("OpsSentinel Business API");
  });

  it("rejects unauthenticated requests with 401", async () => {
    const res = await request(app).get("/api/agent-runs");
    expect(res.status).toBe(401);
  });

  it("authenticates admin, reads dashboard/evals, verifies audit chain, and isolates tenants", async () => {
    const adminToken = await loginAs("admin@opssentinel.local");
    const betaToken = await loginAs("ops@northwind.local");

    const dash = await request(app).get("/api/analytics/dashboard").set("Authorization", `Bearer ${adminToken}`);
    expect(dash.status).toBe(200);
    expect(dash.body.totalRuns).toBeGreaterThanOrEqual(1);

    const evalCases = await request(app).get("/api/evaluations/cases").set("Authorization", `Bearer ${adminToken}`);
    expect(evalCases.status).toBe(200);
    expect(evalCases.body.cases.length).toBeGreaterThanOrEqual(30);

    const verify = await request(app).get("/api/audit/verify").set("Authorization", `Bearer ${adminToken}`);
    expect(verify.status).toBe(200);
    expect(verify.body.valid).toBe(true);

    // Ensure beta tenant cannot read demo memories OR demo runs/traces
    const betaMem = await request(app).get("/api/memory").set("Authorization", `Bearer ${betaToken}`);
    expect(betaMem.status).toBe(200);
    expect(betaMem.body.memories).toHaveLength(0);

    const demoRunId = Array.from(store.runs.values()).find((r) => r.tenantId === "tenant-demo")?.id;
    expect(demoRunId).toBeDefined();
    const crossRun = await request(app).get(`/api/agent-runs/${demoRunId}`).set("Authorization", `Bearer ${betaToken}`);
    expect(crossRun.status).toBe(404);
    const crossTrace = await request(app).get(`/api/agent-runs/${demoRunId}/trace`).set("Authorization", `Bearer ${betaToken}`);
    expect(crossTrace.status).toBe(404);
  });

  it("enforces RBAC: viewer cannot submit runs, toggle kill switch, or run evaluations", async () => {
    const viewerToken = await loginAs("viewer@opssentinel.local");

    const runRes = await request(app)
      .post("/api/agent-runs")
      .set("Authorization", `Bearer ${viewerToken}`)
      .send({ goal: "Check payments-api latency" });
    expect(runRes.status).toBe(403);

    const ksRes = await request(app)
      .post("/api/security/kill-switch")
      .set("Authorization", `Bearer ${viewerToken}`)
      .send({ engaged: true, scope: "tenant" });
    expect(ksRes.status).toBe(403);

    const evalRes = await request(app)
      .post("/api/evaluations/run")
      .set("Authorization", `Bearer ${viewerToken}`);
    expect(evalRes.status).toBe(403);
  });

  it("enforces emergency kill switch at the Express layer (503)", async () => {
    const adminToken = await loginAs("admin@opssentinel.local");
    store.settings.tenantKillSwitches["tenant-demo"] = { engaged: true, reason: "Security test drill" };
    try {
      const blocked = await request(app)
        .post("/api/agent-runs")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ goal: "Investigate payments-api latency" });
      expect(blocked.status).toBe(503);
      expect(blocked.body.code).toBe("KILL_SWITCH");
    } finally {
      delete store.settings.tenantKillSwitches["tenant-demo"];
    }
  });

  it("enforces per-tenant daily budget exhaustion at the Express layer (402)", async () => {
    const betaToken = await loginAs("ops@northwind.local");
    const budget = store.budgets.get("tenant-beta")!;
    const prevSpent = budget.spentTodayUsd;
    budget.spentTodayUsd = budget.dailyLimitUsd;
    try {
      const blocked = await request(app)
        .post("/api/agent-runs")
        .set("Authorization", `Bearer ${betaToken}`)
        .send({ goal: "Investigate auth-service latency" });
      expect(blocked.status).toBe(402);
      expect(blocked.body.code).toBe("BUDGET_EXCEEDED");
    } finally {
      budget.spentTodayUsd = prevSpent;
    }
  });

  it("detects SHA-256 audit hash-chain tampering", () => {
    const validCheck = store.verifyAuditChain();
    expect(validCheck.valid).toBe(true);

    const target = store.auditEvents[0];
    const originalPayload = target.payloadJson;
    target.payloadJson = '{"tampered":true}';
    try {
      const tamperedCheck = store.verifyAuditChain();
      expect(tamperedCheck.valid).toBe(false);
      expect(tamperedCheck.reason).toBe("current_hash_tampered");
      expect(tamperedCheck.brokenAtSeq).toBe(target.seqNumber);
    } finally {
      target.payloadJson = originalPayload;
    }
    expect(store.verifyAuditChain().valid).toBe(true);
  });

  it("enforces burst rate limiting (429)", async () => {
    const prevMax = env.rateLimitMax;
    env.rateLimitMax = 3;
    const limitedApp = createApp();
    try {
      const r1 = await request(limitedApp).get("/api/openapi.json");
      const r2 = await request(limitedApp).get("/api/openapi.json");
      const r3 = await request(limitedApp).get("/api/openapi.json");
      const r4 = await request(limitedApp).get("/api/openapi.json");
      expect([r1.status, r2.status, r3.status]).toEqual([200, 200, 200]);
      expect(r4.status).toBe(429);
      expect(r4.body.code).toBe("RATE_LIMITED");
    } finally {
      env.rateLimitMax = prevMax;
    }
  });

  it("never leaks stack traces on malformed JSON", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{bad json");
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(res.body)).not.toContain("node_modules");
  });

  it("refuses to boot with placeholder JWT_SECRET in production mode", async () => {
    const { spawnSync } = await import("node:child_process");
    const result = spawnSync(
      process.execPath,
      ["-e", "process.env.NODE_ENV='production'; process.env.JWT_SECRET=''; require('./dist/config/env');"],
      { cwd: process.cwd(), encoding: "utf-8" }
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("JWT_SECRET must be set");
  });
});
