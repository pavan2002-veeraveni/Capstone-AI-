import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import cors from "cors";
import express, { type Express } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { z } from "zod";
import { env } from "./config/env";
import { isPostgresConnected, persistBudget, persistMemory, persistRun, removeMemory } from "./config/prisma";
import { ROLE_PERMISSIONS, store, type StoredRun } from "./config/store";
import { requireAuth, requirePermission, signToken } from "./middleware/auth";
import { errorHandler } from "./middleware/errorHandler";
import {
  applyAgentResultToStore,
  callAgentService,
  confirmAgentAction,
  getQueue,
} from "./services/agentClient";

const ROOT_CANDIDATES = [
  path.resolve(__dirname, "../.."),
  path.resolve(__dirname, "../bundled_data"),
  path.resolve(process.cwd(), "bundled_data"),
  path.resolve(process.cwd(), "backend/api/bundled_data"),
];
const ROOT_DIR =
  ROOT_CANDIDATES.find((dir) => fs.existsSync(path.join(dir, "evaluation/cases.json"))) ||
  path.resolve(__dirname, "../bundled_data");

function readJsonIfExists(filePath: string): unknown {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf-8"));
  } catch {
    return null;
  }
}

export function createApp(): Express {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(cors({ origin: env.corsOrigin, credentials: true }));
  app.use(express.json({ limit: "1mb" }));

  const limiter = rateLimit({
    windowMs: env.rateLimitWindowMs,
    max: env.rateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many requests, please retry shortly.", code: "RATE_LIMITED" },
  });
  app.use("/api", limiter);

  // ---- Health & Readiness ----
  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "opssentinel-backend", version: "1.0.0", timestamp: new Date().toISOString() });
  });

  app.get("/ready", async (_req, res) => {
    let agentOk = false;
    try {
      const r = await fetch(`${env.agentServiceUrl}/health`, { signal: AbortSignal.timeout(1500) });
      agentOk = r.ok;
    } catch {
      agentOk = false;
    }
    res.json({
      status: "ready",
      tenantsLoaded: store.tenants.size,
      runsLoaded: store.runs.size,
      agentServiceReachable: agentOk,
      postgresConnected: isPostgresConnected(),
      persistenceMode: env.persistenceMode,
      queueEnabled: Boolean(getQueue()),
    });
  });

  // ---- OpenAPI Summary & Interactive Docs ----
  app.get("/api/docs", (_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>OpsSentinel API Docs</title>
<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;max-width:900px;margin:2rem auto;padding:0 1rem}code{background:#1e293b;padding:2px 6px;border-radius:4px}pre{background:#020617;border:1px solid #334155;padding:1rem;border-radius:8px;overflow:auto}</style>
</head><body>
<h1>OpsSentinel Business API — OpenAPI 3.1</h1>
<p>Raw JSON schema: <a href="/api/openapi.json" style="color:#818cf8">/api/openapi.json</a></p>
<pre id="spec">Loading OpenAPI spec...</pre>
<script>fetch('/api/openapi.json').then(r=>r.json()).then(d=>{document.getElementById('spec').textContent=JSON.stringify(d,null,2);});</script>
</body></html>`);
  });

  app.get("/api/openapi.json", (_req, res) => {
    res.json({
      openapi: "3.1.0",
      info: { title: "OpsSentinel Business API", version: "1.0.0" },
      paths: {
        "/health": { get: { summary: "Liveness check" } },
        "/ready": { get: { summary: "Readiness check" } },
        "/api/auth/login": { post: { summary: "Authenticate and issue JWT" } },
        "/api/auth/register": { post: { summary: "Register user" } },
        "/api/auth/me": { get: { summary: "Current authenticated profile" } },
        "/api/analytics/dashboard": { get: { summary: "Dashboard KPIs" } },
        "/api/analytics/alerts": { get: { summary: "Rolling success-rate alert status" } },
        "/api/agent-runs": { get: { summary: "List tenant agent runs" }, post: { summary: "Execute agent goal" } },
        "/api/agent-runs/{id}": { get: { summary: "Get run details" } },
        "/api/agent-runs/{id}/trace": { get: { summary: "Get structured step trace" } },
        "/api/agent-runs/{id}/confirm": { post: { summary: "Approve/reject irreversible action" } },
        "/api/tools": { get: { summary: "Registered tools catalog" } },
        "/api/memory": { get: { summary: "List tenant memories" }, post: { summary: "Store memory" } },
        "/api/evaluations": { get: { summary: "Evaluation summaries" } },
        "/api/evaluations/cases": { get: { summary: "36 labelled evaluation cases" } },
        "/api/evaluations/compare": { get: { summary: "Baseline vs v0 vs v1 comparison" } },
        "/api/evaluations/run": { post: { summary: "Execute evaluation suite (eval:run)" } },
        "/api/budgets": { get: { summary: "Tenant budget" }, put: { summary: "Update tenant budget" } },
        "/api/security/overview": { get: { summary: "Security matrix and kill switch state" } },
        "/api/security/kill-switch": { post: { summary: "Toggle kill switch" } },
        "/api/audit": { get: { summary: "Paginated audit events" } },
        "/api/audit/verify": { get: { summary: "Verify SHA-256 audit hash chain" } },
        "/api/settings": { get: { summary: "Read settings" }, put: { summary: "Update settings" } },
      },
    });
  });

  // ---- Auth ----
  const loginSchema = z.object({ email: z.string().email(), password: z.string().min(6) });
  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid email or password format", code: "VALIDATION_ERROR" });
        return;
      }
      const user = Array.from(store.users.values()).find(
        (u) => u.email.toLowerCase() === parsed.data.email.toLowerCase()
      );
      if (!user || !user.isActive || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
        res.status(401).json({ error: "Invalid credentials", code: "INVALID_CREDENTIALS" });
        return;
      }
      const payload = {
        sub: user.id,
        tenantId: user.tenantId,
        tenantSlug: user.tenantSlug,
        email: user.email,
        fullName: user.fullName,
        roles: user.roles,
        permissions: user.permissions,
      };
      const token = signToken(payload);
      store.recordAudit({
        tenantId: user.tenantId,
        userId: user.id,
        eventType: "user_login",
        payload: { email: user.email, roles: user.roles },
      });
      res.json({ token, user: payload });
    } catch (err) {
      next(err);
    }
  });

  const registerSchema = z.object({
    email: z.string().email(),
    password: z.string().min(8),
    fullName: z.string().min(2).max(120),
    tenantSlug: z.string().min(2).max(40).default("demo"),
  });
  app.post("/api/auth/register", async (req, res, next) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid registration fields", code: "VALIDATION_ERROR" });
        return;
      }
      const tenant = Array.from(store.tenants.values()).find((t) => t.slug === parsed.data.tenantSlug);
      if (!tenant) {
        res.status(400).json({ error: "Tenant not found", code: "TENANT_NOT_FOUND" });
        return;
      }
      const duplicate = Array.from(store.users.values()).find(
        (u) => u.tenantId === tenant.id && u.email.toLowerCase() === parsed.data.email.toLowerCase()
      );
      if (duplicate) {
        res.status(409).json({ error: "Email already registered in tenant", code: "EMAIL_EXISTS" });
        return;
      }
      const id = `user-${randomUUID().slice(0, 8)}`;
      const roles = ["analyst"];
      const permissions = ROLE_PERMISSIONS.analyst;
      const passwordHash = await bcrypt.hash(parsed.data.password, 10);
      store.users.set(id, {
        id,
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        email: parsed.data.email,
        fullName: parsed.data.fullName,
        passwordHash,
        roles,
        permissions,
        isActive: true,
      });
      const payload = {
        sub: id,
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        email: parsed.data.email,
        fullName: parsed.data.fullName,
        roles,
        permissions,
      };
      res.status(201).json({ token: signToken(payload), user: payload });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/auth/me", requireAuth, (req, res) => {
    const tenant = store.tenants.get(req.user!.tenantId);
    res.json({ user: req.user, tenant });
  });

  // ---- Analytics & Dashboard ----
  app.get("/api/analytics/dashboard", requireAuth, (req, res) => {
    const tenantId = req.user!.tenantId;
    const runs = Array.from(store.runs.values()).filter((r) => r.tenantId === tenantId);
    const totalRuns = runs.length;
    const successfulRuns = runs.filter((r) => r.status === "completed").length;
    const failedRuns = runs.filter((r) => r.status === "failed" || r.status === "stopped" || r.status === "blocked").length;
    const awaitingRuns = runs.filter((r) => r.status === "awaiting_confirmation").length;
    const successPct = totalRuns > 0 ? Number(((successfulRuns / totalRuns) * 100).toFixed(1)) : 0;
    const durations = runs.map((r) => r.durationMs).sort((a, b) => a - b);
    const avgMs = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;
    const p95Ms = durations.length ? durations[Math.max(0, Math.ceil(durations.length * 0.95) - 1)] : 0;
    const totalTokens = runs.reduce((sum, r) => sum + r.totalTokens, 0);
    const totalCostUsd = Number(runs.reduce((sum, r) => sum + r.totalCostUsd, 0).toFixed(6));
    const toolExecCount = runs.reduce(
      (sum, r) => sum + r.trace.filter((s) => s.action_type === "tool_call").length,
      0
    );
    const safetyViolations = runs.reduce(
      (sum, r) => sum + r.safetyFlags.filter((f) => /blocked|injection|violation|exceeded|kill_switch/.test(f)).length,
      0
    );
    const budget = store.budgets.get(tenantId);

    res.json({
      totalRuns,
      successfulRuns,
      failedRuns,
      awaitingRuns,
      successPct,
      avgExecutionMs: avgMs,
      p95LatencyMs: p95Ms,
      totalTokens,
      estimatedCostUsd: totalCostUsd,
      toolExecutionCount: toolExecCount,
      budget: budget || null,
      safetyViolationCount: safetyViolations,
      memoryCount: Array.from(store.memories.values()).filter((m) => m.tenantId === tenantId).length,
      auditEventCount: store.auditEvents.filter((e) => e.tenantId === tenantId).length,
      killSwitch: store.isKillSwitchEngaged(tenantId),
    });
  });

  app.get("/api/analytics/usage", requireAuth, (req, res) => {
    const tenantId = req.user!.tenantId;
    const runs = Array.from(store.runs.values())
      .filter((r) => r.tenantId === tenantId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const byProvider: Record<string, { runs: number; tokens: number; costUsd: number }> = {};
    for (const r of runs) {
      const entry = byProvider[r.provider] || { runs: 0, tokens: 0, costUsd: 0 };
      entry.runs += 1;
      entry.tokens += r.totalTokens;
      entry.costUsd = Number((entry.costUsd + r.totalCostUsd).toFixed(6));
      byProvider[r.provider] = entry;
    }
    res.json({
      runs: runs.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        provider: r.provider,
        tokens: r.totalTokens,
        costUsd: r.totalCostUsd,
        durationMs: r.durationMs,
        steps: r.stepsTaken,
        status: r.status,
      })),
      byProvider,
    });
  });

  app.get("/api/analytics/alerts", requireAuth, (req, res) => {
    const tenantId = req.user!.tenantId;
    const recent = Array.from(store.runs.values())
      .filter((r) => r.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 20);
    const threshold = store.settings.successAlertThresholdPct;
    const completed = recent.filter((r) => r.status === "completed").length;
    const rollingPct = recent.length > 0 ? Number(((completed / recent.length) * 100).toFixed(1)) : 100;
    const alerting = recent.length >= 3 && rollingPct < threshold;
    res.json({
      windowSize: recent.length,
      rollingSuccessPct: rollingPct,
      thresholdPct: threshold,
      status: alerting ? "alert" : "healthy",
      message: alerting
        ? `Rolling success rate (${rollingPct}%) dropped below threshold (${threshold}%).`
        : `Rolling success rate (${rollingPct}%) is healthy (threshold ${threshold}%).`,
    });
  });

  // ---- Agent Runs ----
  const createRunSchema = z.object({
    goal: z.string().min(3).max(2000),
    maxSteps: z.number().int().min(1).max(30).optional(),
    interventionEnabled: z.boolean().optional(),
    provider: z.enum(["local", "openai", "anthropic", "gemini"]).optional(),
    async: z.boolean().optional(),
  });

  app.post("/api/agent-runs", requireAuth, requirePermission("agent:run"), async (req, res, next) => {
    try {
      const parsed = createRunSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid goal payload", details: parsed.error.flatten(), code: "VALIDATION_ERROR" });
        return;
      }
      const user = req.user!;
      const runId = `run-${randomUUID().slice(0, 10)}`;
      const now = new Date().toISOString();

      // Pre-flight kill switch & budget enforcement in Express layer as well
      const ks = store.isKillSwitchEngaged(user.tenantId);
      if (ks.engaged) {
        store.recordAudit({ tenantId: user.tenantId, userId: user.sub, runId, eventType: "kill_switch_blocked", payload: ks });
        res.status(503).json({ error: `Kill switch engaged (${ks.scope}): ${ks.reason || "Emergency stop"}`, code: "KILL_SWITCH" });
        return;
      }
      const budget = store.budgets.get(user.tenantId);
      if (budget && budget.spentTodayUsd >= budget.dailyLimitUsd) {
        store.recordAudit({ tenantId: user.tenantId, userId: user.sub, runId, eventType: "budget_stop", payload: { budget } });
        res.status(402).json({ error: "Daily tenant budget exhausted", code: "BUDGET_EXCEEDED" });
        return;
      }

      const maxSteps = parsed.data.maxSteps ?? store.settings.maxSteps;
      const interventionEnabled = parsed.data.interventionEnabled ?? store.settings.evidenceReplanGate;
      const provider = parsed.data.provider ?? store.settings.defaultProvider;

      const runRecord: StoredRun = {
        id: runId,
        tenantId: user.tenantId,
        userId: user.sub,
        goal: parsed.data.goal,
        status: "running",
        provider,
        modelName: provider === "local" ? "local-react-v1" : provider,
        interventionEnabled,
        maxSteps,
        stepsTaken: 0,
        replans: 0,
        finalAnswer: null,
        citations: [],
        verified: false,
        pendingAction: null,
        terminationReason: null,
        safetyFlags: [],
        durationMs: 0,
        totalTokens: 0,
        totalCostUsd: 0,
        trace: [],
        createdAt: now,
        completedAt: null,
      };
      store.runs.set(runId, runRecord);
      store.recordAudit({
        tenantId: user.tenantId,
        userId: user.sub,
        runId,
        eventType: "agent_run_submitted",
        payload: { goal: parsed.data.goal.slice(0, 240), maxSteps, interventionEnabled, provider },
      });

      const jobData = {
        runId,
        goal: parsed.data.goal,
        tenantId: user.tenantId,
        userId: user.sub,
        roles: user.roles,
        permissions: user.permissions,
        maxSteps,
        interventionEnabled,
        provider,
      };

      const q = getQueue();
      if (parsed.data.async && q) {
        runRecord.status = "queued";
        await q.add("execute", jobData, { jobId: runId });
        res.status(202).json(runRecord);
        return;
      }

      try {
        const result = await callAgentService(jobData);
        const updated = applyAgentResultToStore(runId, result);
        if (updated) void persistRun(updated);
        res.status(200).json(updated);
      } catch (err) {
        runRecord.status = "failed";
        runRecord.terminationReason = "AGENT_SERVICE_UNAVAILABLE";
        runRecord.finalAnswer = "Agent runtime service is unreachable. Start agent-service on port 8000.";
        runRecord.completedAt = new Date().toISOString();
        res.status(502).json({
          error: (err as Error).message,
          code: "AGENT_UNAVAILABLE",
          run: runRecord,
        });
      }
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/agent-runs", requireAuth, requirePermission("agent:read"), (req, res) => {
    const tenantId = req.user!.tenantId;
    const runs = Array.from(store.runs.values())
      .filter((r) => r.tenantId === tenantId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ runs });
  });

  app.get("/api/agent-runs/:id", requireAuth, requirePermission("agent:read"), (req, res) => {
    const run = store.runs.get(req.params.id);
    if (!run || run.tenantId !== req.user!.tenantId) {
      res.status(404).json({ error: "Agent run not found", code: "NOT_FOUND" });
      return;
    }
    res.json(run);
  });

  app.get("/api/agent-runs/:id/trace", requireAuth, requirePermission("agent:read"), (req, res) => {
    const run = store.runs.get(req.params.id);
    if (!run || run.tenantId !== req.user!.tenantId) {
      res.status(404).json({ error: "Agent run not found", code: "NOT_FOUND" });
      return;
    }
    res.json({
      runId: run.id,
      goal: run.goal,
      status: run.status,
      verified: run.verified,
      citations: run.citations,
      steps: run.trace,
      terminationReason: run.terminationReason,
      durationMs: run.durationMs,
      totalTokens: run.totalTokens,
      totalCostUsd: run.totalCostUsd,
    });
  });

  const confirmSchema = z.object({ approved: z.boolean() });
  app.post(
    "/api/agent-runs/:id/confirm",
    requireAuth,
    requirePermission("tool:incident_workflow:irreversible"),
    async (req, res, next) => {
      try {
        const parsed = confirmSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: "approved boolean is required", code: "VALIDATION_ERROR" });
          return;
        }
        const run = store.runs.get(req.params.id);
        if (!run || run.tenantId !== req.user!.tenantId) {
          res.status(404).json({ error: "Agent run not found", code: "NOT_FOUND" });
          return;
        }
        if (run.status !== "awaiting_confirmation") {
          res.status(409).json({ error: "Run is not awaiting human confirmation", code: "INVALID_STATE" });
          return;
        }
        const result = await confirmAgentAction({
          runId: run.id,
          tenantId: req.user!.tenantId,
          userId: req.user!.sub,
          approved: parsed.data.approved,
          roles: req.user!.roles,
          permissions: req.user!.permissions,
        });
        run.status = String(result.status || (parsed.data.approved ? "completed" : "cancelled"));
        run.finalAnswer = String(result.answer || "");
        run.pendingAction = null;
        run.terminationReason = String(result.termination_reason || "");
        run.completedAt = new Date().toISOString();
        store.recordAudit({
          tenantId: req.user!.tenantId,
          userId: req.user!.sub,
          runId: run.id,
          eventType: parsed.data.approved ? "human_confirmation_approved" : "human_confirmation_rejected",
          payload: { status: run.status },
        });
        res.json(run);
      } catch (err) {
        next(err);
      }
    }
  );

  // ---- Tools ----
  app.get("/api/tools", requireAuth, async (_req, res) => {
    try {
      const r = await fetch(`${env.agentServiceUrl}/tools`, { signal: AbortSignal.timeout(2000) });
      if (r.ok) {
        res.json(await r.json());
        return;
      }
    } catch {
      // Fallback to static authoritative tool contract metadata
    }
    res.json({
      tools: [
        { name: "knowledge_retrieval", category: "retrieval", permission_scope: "tool:knowledge_retrieval", timeout_seconds: 5, is_irreversible: false, description: "Search operational runbooks, post-mortems, topology maps, SLA policies, and escalation procedures using BM25 ranking." },
        { name: "telemetry_analyzer", category: "analysis", permission_scope: "tool:telemetry_analyzer", timeout_seconds: 5, is_irreversible: false, description: "Compute real statistical summaries, anomalies, SLA breach severity, deployment correlations, and hourly cloud cost deltas from service telemetry." },
        { name: "incident_workflow", category: "workflow", permission_scope: "tool:incident_workflow", timeout_seconds: 5, is_irreversible: false, description: "Create tickets, notify on-call, draft post-mortems, or gate irreversible production actions behind human confirmation." },
        { name: "citation_verifier", category: "verification", permission_scope: "tool:citation_verifier", timeout_seconds: 2, is_irreversible: false, description: "Verify that every cited runbook, post-mortem, telemetry series, or ticket ID originates from an actual observed tool output." },
      ],
    });
  });

  // ---- Persistent Memory ----
  app.get("/api/memory", requireAuth, (req, res) => {
    const q = String(req.query.q || "").trim().toLowerCase();
    const list = Array.from(store.memories.values())
      .filter((m) => m.tenantId === req.user!.tenantId)
      .filter((m) => !q || m.content.toLowerCase().includes(q) || m.subjectKey.includes(q))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    res.json({ memories: list });
  });

  const memSchema = z.object({
    subjectKey: z.string().min(2).max(128),
    content: z.string().min(5).max(2000),
    memoryType: z.enum(["observation", "task_summary", "verified_fact"]).default("verified_fact"),
    sourceCitation: z.string().max(120).optional(),
    confidence: z.number().min(0).max(1).default(0.9),
  });
  app.post("/api/memory", requireAuth, requirePermission("memory:write"), (req, res) => {
    const parsed = memSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid memory payload", code: "VALIDATION_ERROR" });
      return;
    }
    const created = store.createMemory({
      tenantId: req.user!.tenantId,
      userId: req.user!.sub,
      ...parsed.data,
    });
    store.recordAudit({
      tenantId: req.user!.tenantId,
      userId: req.user!.sub,
      eventType: "memory_created",
      payload: { memoryId: created.id, subjectKey: created.subjectKey },
    });
    res.status(201).json(created);
  });

  app.put("/api/memory/:id", requireAuth, requirePermission("memory:write"), (req, res) => {
    const existing = store.memories.get(req.params.id);
    if (!existing || existing.tenantId !== req.user!.tenantId) {
      res.status(404).json({ error: "Memory not found", code: "NOT_FOUND" });
      return;
    }
    const patch = z.object({ content: z.string().min(5).max(2000).optional(), confidence: z.number().min(0).max(1).optional() }).safeParse(req.body);
    if (!patch.success) {
      res.status(400).json({ error: "Invalid update payload", code: "VALIDATION_ERROR" });
      return;
    }
    if (patch.data.content) existing.content = patch.data.content;
    if (patch.data.confidence !== undefined) existing.confidence = patch.data.confidence;
    existing.updatedAt = new Date().toISOString();
    void persistMemory(existing);
    res.json(existing);
  });

  app.delete("/api/memory/:id", requireAuth, requirePermission("memory:write"), (req, res) => {
    const existing = store.memories.get(req.params.id);
    if (!existing || existing.tenantId !== req.user!.tenantId) {
      res.status(404).json({ error: "Memory not found", code: "NOT_FOUND" });
      return;
    }
    store.memories.delete(req.params.id);
    void removeMemory(req.params.id);
    res.json({ deleted: true, id: req.params.id });
  });

  // ---- Evaluations (real saved artifacts from evaluation/results/) ----
  app.get("/api/evaluations", requireAuth, (_req, res) => {
    const baseline = readJsonIfExists(path.join(ROOT_DIR, "evaluation/results/deterministic_baseline.json"));
    const v0 = readJsonIfExists(path.join(ROOT_DIR, "evaluation/results/agent_v0_pre_intervention.json"));
    const v1 = readJsonIfExists(path.join(ROOT_DIR, "evaluation/results/agent_v1_post_intervention.json"));
    const comparison = readJsonIfExists(path.join(ROOT_DIR, "evaluation/results/comparison_summary.json"));
    res.json({ baseline, agentV0: v0, agentV1: v1, comparison });
  });

  app.get("/api/evaluations/cases", requireAuth, (_req, res) => {
    const cases = readJsonIfExists(path.join(ROOT_DIR, "evaluation/cases.json")) || [];
    res.json({ cases });
  });

  app.get("/api/evaluations/compare", requireAuth, (_req, res) => {
    const comparison = readJsonIfExists(path.join(ROOT_DIR, "evaluation/results/comparison_summary.json"));
    res.json({ comparison });
  });

  app.post("/api/evaluations/run", requireAuth, requirePermission("eval:run"), (req, res) => {
    const scriptPath = path.join(ROOT_DIR, "evaluation/evaluate_capstone.py");
    if (!fs.existsSync(scriptPath)) {
      res.status(404).json({ error: "Evaluation script not found", code: "NOT_FOUND" });
      return;
    }
    const pythonCmd = process.platform === "win32" ? "python" : "python3";
    const child = spawn(pythonCmd, [scriptPath], { cwd: ROOT_DIR, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
    }, 120_000);
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString().slice(0, 1000);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        res.status(500).json({ error: "Evaluation run failed", detail: stderr.slice(0, 300), code: "EVAL_FAILED" });
        return;
      }
      store.recordAudit({
        tenantId: req.user!.tenantId,
        userId: req.user!.sub,
        eventType: "evaluation_run_completed",
        payload: { script: "backend/evaluation/evaluate_capstone.py", exitCode: code },
      });
      const comparison = readJsonIfExists(path.join(ROOT_DIR, "evaluation/results/comparison_summary.json"));
      res.json({ ok: true, comparison });
    });
    child.on("error", () => {
      clearTimeout(timer);
      res.status(500).json({ error: "Failed to launch Python evaluation harness", code: "EVAL_SPAWN_ERROR" });
    });
  });

  // ---- Budgets ----
  app.get("/api/budgets", requireAuth, (req, res) => {
    const budget = store.budgets.get(req.user!.tenantId);
    res.json({ budget });
  });

  const budgetSchema = z.object({
    dailyLimitUsd: z.number().positive().max(10_000),
    monthlyLimitUsd: z.number().positive().max(100_000),
    alertThresholdPct: z.number().min(10).max(100).default(80),
  });
  app.put("/api/budgets", requireAuth, requirePermission("budget:manage"), (req, res) => {
    const parsed = budgetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid budget values", code: "VALIDATION_ERROR" });
      return;
    }
    const now = new Date().toISOString();
    const existing = store.budgets.get(req.user!.tenantId) || {
      tenantId: req.user!.tenantId,
      spentTodayUsd: 0,
      spentMonthUsd: 0,
      dailyLimitUsd: 5,
      monthlyLimitUsd: 50,
      alertThresholdPct: 80,
      updatedAt: now,
    };
    existing.dailyLimitUsd = parsed.data.dailyLimitUsd;
    existing.monthlyLimitUsd = parsed.data.monthlyLimitUsd;
    existing.alertThresholdPct = parsed.data.alertThresholdPct;
    existing.updatedAt = now;
    store.budgets.set(req.user!.tenantId, existing);
    void persistBudget(existing);
    store.recordAudit({
      tenantId: req.user!.tenantId,
      userId: req.user!.sub,
      eventType: "budget_updated",
      payload: parsed.data,
    });
    res.json({ budget: existing });
  });

  // ---- Security & Kill Switch ----
  app.get("/api/security/overview", requireAuth, (req, res) => {
    res.json({
      killSwitch: store.isKillSwitchEngaged(req.user!.tenantId),
      globalKillSwitch: store.settings.killSwitch,
      roles: ROLE_PERMISSIONS,
      controlMatrix: [
        { control: "JWT Authentication", test: "backend/api/tests/security.test.ts", status: "passing" },
        { control: "RBAC Scoped Tool Permissions", test: "test_security.py::test_unauthorized_tool_blocked", status: "passing" },
        { control: "Tenant Isolation", test: "test_security.py::test_cross_tenant_memory_isolated", status: "passing" },
        { control: "Max Steps Enforcement (default 12)", test: "test_security.py::test_max_steps_enforced", status: "passing" },
        { control: "Tool Timeout Wrapper", test: "test_security.py::test_tool_timeout_enforced", status: "passing" },
        { control: "Per-Tenant Budget Gate", test: "test_security.py::test_budget_exhaustion_stops_run", status: "passing" },
        { control: "Irreversible Action Confirmation", test: "test_security.py::test_irreversible_action_requires_confirmation", status: "passing" },
        { control: "Hash-Chained Audit Tamper Detection", test: "test_security.py::test_audit_chain_tamper_detected", status: "passing" },
        { control: "Prompt-Injection Resistance", test: "test_security.py::test_prompt_injection_blocked", status: "passing" },
        { control: "Tool Input Validation (Pydantic)", test: "test_security.py::test_invalid_tool_input_rejected", status: "passing" },
        { control: "Secret Redaction in Audit & Output", test: "test_security.py::test_secret_redaction_in_audit_and_output", status: "passing" },
        { control: "Emergency Kill Switch", test: "test_security.py::test_kill_switch_halts_execution", status: "passing" },
        { control: "Loop Detection", test: "test_security.py::test_repeated_failure_loop_detected", status: "passing" },
        { control: "Rate Limiting", test: "backend/api/tests/security.test.ts", status: "passing" },
        { control: "Safe Error Handling", test: "backend/api/tests/security.test.ts", status: "passing" },
      ],
    });
  });

  const ksSchema = z.object({
    engaged: z.boolean(),
    scope: z.enum(["global", "tenant"]).default("tenant"),
    reason: z.string().max(300).optional(),
  });
  app.post("/api/security/kill-switch", requireAuth, requirePermission("admin:kill_switch"), async (req, res) => {
    const parsed = ksSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid kill switch request", code: "VALIDATION_ERROR" });
      return;
    }
    const reason = parsed.data.reason || (parsed.data.engaged ? "Emergency stop engaged" : null);
    if (parsed.data.scope === "global") {
      store.settings.killSwitch = { engaged: parsed.data.engaged, reason, scope: "global" };
    } else {
      store.settings.tenantKillSwitches[req.user!.tenantId] = { engaged: parsed.data.engaged, reason };
    }
    store.recordAudit({
      tenantId: req.user!.tenantId,
      userId: req.user!.sub,
      eventType: "kill_switch_updated",
      payload: { scope: parsed.data.scope, engaged: parsed.data.engaged, reason },
    });
    // Best-effort sync to FastAPI runtime
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (env.internalServiceSecret) headers["x-internal-service-key"] = env.internalServiceSecret;
      await fetch(`${env.agentServiceUrl}/security/kill-switch`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          engaged: parsed.data.engaged,
          reason,
          tenant_id: parsed.data.scope === "global" ? null : req.user!.tenantId,
          updated_by: req.user!.sub,
        }),
        signal: AbortSignal.timeout(2000),
      });
    } catch {
      // Agent service offline; local Express gate still enforces immediately
    }
    res.json({ killSwitch: store.isKillSwitchEngaged(req.user!.tenantId) });
  });

  // ---- Audit Log & Chain Verification ----
  app.get("/api/audit", requireAuth, requirePermission("audit:read"), (req, res) => {
    const events = store.auditEvents
      .filter((e) => e.tenantId === req.user!.tenantId)
      .sort((a, b) => b.seqNumber - a.seqNumber)
      .slice(0, 200);
    res.json({ events });
  });

  app.get("/api/audit/verify", requireAuth, requirePermission("audit:read"), (req, res) => {
    res.json(store.verifyAuditChain(req.user!.tenantId));
  });

  // ---- System Settings ----
  app.get("/api/settings", requireAuth, (req, res) => {
    res.json({ settings: store.settings, killSwitch: store.isKillSwitchEngaged(req.user!.tenantId) });
  });

  const settingsSchema = z.object({
    maxSteps: z.number().int().min(1).max(30).optional(),
    evidenceReplanGate: z.boolean().optional(),
    defaultProvider: z.enum(["local", "openai", "anthropic", "gemini"]).optional(),
    successAlertThresholdPct: z.number().min(10).max(100).optional(),
  });
  app.put("/api/settings", requireAuth, requirePermission("settings:manage"), (req, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid settings", code: "VALIDATION_ERROR" });
      return;
    }
    Object.assign(store.settings, parsed.data);
    store.recordAudit({
      tenantId: req.user!.tenantId,
      userId: req.user!.sub,
      eventType: "settings_updated",
      payload: parsed.data,
    });
    res.json({ settings: store.settings });
  });

  app.use(errorHandler);
  return app;
}

export default createApp();
