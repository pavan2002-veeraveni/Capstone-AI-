import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { store } from "../src/config/store";

const app = createApp();

describe("OpsSentinel Express Backend Security & API", () => {
  it("exposes /health and /ready", async () => {
    const h = await request(app).get("/health");
    expect(h.status).toBe(200);
    expect(h.body.status).toBe("ok");

    const r = await request(app).get("/ready");
    expect(r.status).toBe(200);
    expect(r.body.tenantsLoaded).toBeGreaterThanOrEqual(2);
  });

  it("rejects unauthenticated requests with 401", async () => {
    const res = await request(app).get("/api/agent-runs");
    expect(res.status).toBe(401);
  });

  it("authenticates admin, reads dashboard, verifies audit chain, and isolates tenants", async () => {
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@opssentinel.local", password: process.env.SEED_DEMO_PASSWORD || "OpsSentinel!2026" });
    expect(login.status).toBe(200);
    const token = login.body.token as string;

    const dash = await request(app).get("/api/analytics/dashboard").set("Authorization", `Bearer ${token}`);
    expect(dash.status).toBe(200);
    expect(dash.body.totalRuns).toBeGreaterThanOrEqual(0);

    const verify = await request(app).get("/api/audit/verify").set("Authorization", `Bearer ${token}`);
    expect(verify.status).toBe(200);
    expect(verify.body.valid).toBe(true);

    // Ensure beta tenant cannot read demo memories
    const betaLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "ops@northwind.local", password: process.env.SEED_DEMO_PASSWORD || "OpsSentinel!2026" });
    expect(betaLogin.status).toBe(200);
    const betaMem = await request(app)
      .get("/api/memory")
      .set("Authorization", `Bearer ${betaLogin.body.token}`);
    expect(betaMem.status).toBe(200);
    expect(betaMem.body.memories).toHaveLength(0);
  });

  it("enforces RBAC: viewer cannot submit agent runs or toggle kill switch", async () => {
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: "viewer@opssentinel.local", password: process.env.SEED_DEMO_PASSWORD || "OpsSentinel!2026" });
    expect(login.status).toBe(200);
    const token = login.body.token as string;

    const runRes = await request(app)
      .post("/api/agent-runs")
      .set("Authorization", `Bearer ${token}`)
      .send({ goal: "Check payments-api latency" });
    expect(runRes.status).toBe(403);

    const ksRes = await request(app)
      .post("/api/security/kill-switch")
      .set("Authorization", `Bearer ${token}`)
      .send({ engaged: true, scope: "tenant" });
    expect(ksRes.status).toBe(403);
  });

  it("never leaks stack traces on malformed JSON", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{bad json");
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(res.body)).not.toContain("node_modules");
  });

  it("detects audit chain integrity via store helper", () => {
    const check = store.verifyAuditChain();
    expect(check.valid).toBe(true);
  });
});
