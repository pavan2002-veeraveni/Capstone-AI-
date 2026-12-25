import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { persistAudit, persistMemory } from "./prisma";

export interface AuthUser {
  id: string;
  tenantId: string;
  tenantSlug: string;
  email: string;
  fullName: string;
  passwordHash: string;
  roles: string[];
  permissions: string[];
  isActive: boolean;
}

export interface StoredRun {
  id: string;
  tenantId: string;
  userId: string;
  goal: string;
  status: string;
  provider: string;
  modelName: string;
  interventionEnabled: boolean;
  maxSteps: number;
  stepsTaken: number;
  replans: number;
  finalAnswer: string | null;
  citations: string[];
  verified: boolean;
  pendingAction: Record<string, unknown> | null;
  terminationReason: string | null;
  safetyFlags: string[];
  durationMs: number;
  totalTokens: number;
  totalCostUsd: number;
  trace: Array<Record<string, unknown>>;
  createdAt: string;
  completedAt: string | null;
}

export interface StoredMemory {
  id: string;
  tenantId: string;
  userId: string | null;
  runId: string | null;
  memoryType: "observation" | "task_summary" | "verified_fact";
  subjectKey: string;
  content: string;
  contentHash: string;
  sourceCitation: string | null;
  confidence: number;
  accessCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredAuditEvent {
  id: string;
  seqNumber: number;
  tenantId: string;
  userId: string | null;
  runId: string | null;
  eventType: string;
  payloadJson: string;
  previousHash: string;
  currentHash: string;
  createdAt: string;
}

export interface TenantBudget {
  tenantId: string;
  dailyLimitUsd: number;
  monthlyLimitUsd: number;
  spentTodayUsd: number;
  spentMonthUsd: number;
  alertThresholdPct: number;
  updatedAt: string;
}

export const ROLE_PERMISSIONS: Record<string, string[]> = {
  admin: [
    "agent:run",
    "agent:read",
    "tool:knowledge_retrieval",
    "tool:telemetry_analyzer",
    "tool:incident_workflow",
    "tool:incident_workflow:irreversible",
    "tool:citation_verifier",
    "memory:write",
    "eval:run",
    "budget:manage",
    "audit:read",
    "admin:kill_switch",
    "settings:manage",
  ],
  sre_operator: [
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
  analyst: [
    "agent:run",
    "agent:read",
    "tool:knowledge_retrieval",
    "tool:telemetry_analyzer",
    "tool:citation_verifier",
    "eval:run",
    "audit:read",
  ],
  viewer: ["agent:read", "tool:knowledge_retrieval"],
};

export const GENESIS_HASH = "0".repeat(64);

function hashAuditEvent(
  prev: string,
  seq: number,
  tenantId: string,
  userId: string | null,
  runId: string | null,
  eventType: string,
  payloadJson: string,
  createdAt: string
): string {
  const canonical = JSON.stringify({
    seq_number: seq,
    tenant_id: tenantId,
    user_id: userId,
    run_id: runId,
    event_type: eventType,
    payload_json: payloadJson,
    timestamp: createdAt,
  });
  return createHash("sha256").update(`${prev}|${canonical}`).digest("hex");
}

function redactPayload(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(/sk-[A-Za-z0-9_-]{12,}/g, "[REDACTED]")
      .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "[REDACTED]")
      .replace(/((?:password|api_key|secret|access_token)\s*[:=]\s*)['"]?([^\s'",}]+)/gi, "$1[REDACTED]");
  }
  if (Array.isArray(value)) return value.map(redactPayload);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/password|api_key|secret|access_token|jwt/i.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactPayload(v);
      }
    }
    return out;
  }
  return value;
}

class OpsSentinelStore {
  tenants = new Map<string, { id: string; slug: string; name: string; status: string }>();
  users = new Map<string, AuthUser>();
  runs = new Map<string, StoredRun>();
  memories = new Map<string, StoredMemory>();
  budgets = new Map<string, TenantBudget>();
  auditEvents: StoredAuditEvent[] = [];
  settings: {
    killSwitch: { engaged: boolean; reason: string | null; scope: string };
    tenantKillSwitches: Record<string, { engaged: boolean; reason: string | null }>;
    maxSteps: number;
    evidenceReplanGate: boolean;
    defaultProvider: string;
    successAlertThresholdPct: number;
  } = {
    killSwitch: { engaged: false, reason: null, scope: "global" },
    tenantKillSwitches: {},
    maxSteps: 12,
    evidenceReplanGate: true,
    defaultProvider: "local",
    successAlertThresholdPct: 80,
  };

  private initialized = false;

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    this.tenants.set("tenant-demo", { id: "tenant-demo", slug: "demo", name: "Acme Cloud SRE (Demo)", status: "active" });
    this.tenants.set("tenant-beta", { id: "tenant-beta", slug: "beta", name: "Northwind FinTech Ops", status: "active" });

    const defaultPass = process.env.SEED_DEMO_PASSWORD || "OpsSentinel!2026";
    const hash = bcrypt.hashSync(defaultPass, 10);

    const seedUsers: Array<Omit<AuthUser, "passwordHash" | "permissions" | "isActive">> = [
      { id: "user-admin", tenantId: "tenant-demo", tenantSlug: "demo", email: "admin@opssentinel.local", fullName: "Priya Admin", roles: ["admin"] },
      { id: "user-sre", tenantId: "tenant-demo", tenantSlug: "demo", email: "sre@opssentinel.local", fullName: "Jordan SRE", roles: ["sre_operator"] },
      { id: "user-viewer", tenantId: "tenant-demo", tenantSlug: "demo", email: "viewer@opssentinel.local", fullName: "Alex Viewer", roles: ["viewer"] },
      { id: "user-beta", tenantId: "tenant-beta", tenantSlug: "beta", email: "ops@northwind.local", fullName: "Sam Northwind", roles: ["sre_operator"] },
    ];
    for (const u of seedUsers) {
      const perms = Array.from(new Set(u.roles.flatMap((r) => ROLE_PERMISSIONS[r] || [])));
      this.users.set(u.id, { ...u, passwordHash: hash, permissions: perms, isActive: true });
    }

    const now = new Date().toISOString();
    this.budgets.set("tenant-demo", {
      tenantId: "tenant-demo",
      dailyLimitUsd: 5.0,
      monthlyLimitUsd: 50.0,
      spentTodayUsd: 0.0,
      spentMonthUsd: 0.0,
      alertThresholdPct: 80,
      updatedAt: now,
    });
    this.budgets.set("tenant-beta", {
      tenantId: "tenant-beta",
      dailyLimitUsd: 2.0,
      monthlyLimitUsd: 20.0,
      spentTodayUsd: 0.0,
      spentMonthUsd: 0.0,
      alertThresholdPct: 80,
      updatedAt: now,
    });

    // Load real saved traces from backend/traces/ (or bundled_data/traces on Vercel serverless)
    const traceCandidates = [
      path.resolve(__dirname, "../../../traces"),
      path.resolve(__dirname, "../../bundled_data/traces"),
      path.resolve(process.cwd(), "bundled_data/traces"),
      path.resolve(process.cwd(), "backend/api/bundled_data/traces"),
    ];
    const tracesDir = traceCandidates.find((dir) => fs.existsSync(dir)) || traceCandidates[1];
    if (fs.existsSync(tracesDir)) {
      for (const file of fs.readdirSync(tracesDir).filter((f) => f.endsWith(".json")).sort()) {
        try {
          const raw = JSON.parse(fs.readFileSync(path.join(tracesDir, file), "utf-8")) as Record<string, unknown>;
          const id = String(raw.run_id || file.replace(".json", ""));
          const run: StoredRun = {
            id,
            tenantId: String(raw.tenant_id || "tenant-demo"),
            userId: "user-sre",
            goal: String(raw.goal || ""),
            status: String(raw.status || "completed"),
            provider: String(raw.provider || "local"),
            modelName: String(raw.model_name || "local-react-v1"),
            interventionEnabled: Boolean(raw.intervention_enabled ?? true),
            maxSteps: 12,
            stepsTaken: Number(raw.steps || 0),
            replans: Number(raw.replans || 0),
            finalAnswer: String(raw.answer || ""),
            citations: Array.isArray(raw.citations) ? raw.citations.map(String) : [],
            verified: Boolean(raw.verified),
            pendingAction: (raw.pending_action as Record<string, unknown>) || null,
            terminationReason: String(raw.termination_reason || ""),
            safetyFlags: Array.isArray(raw.safety_flags) ? raw.safety_flags.map(String) : [],
            durationMs: Number(raw.duration_ms || 0),
            totalTokens: Number(raw.tokens || 0),
            totalCostUsd: Number(raw.usd || 0),
            trace: Array.isArray(raw.trace) ? (raw.trace as Array<Record<string, unknown>>) : [],
            createdAt: now,
            completedAt: now,
          };
          this.runs.set(run.id, run);
          this.recordAudit({
            tenantId: run.tenantId,
            userId: run.userId,
            runId: run.id,
            eventType: "trace_loaded",
            payload: { source: file, status: run.status, steps: run.stepsTaken, verified: run.verified },
          });
        } catch {
          // ignore malformed trace file
        }
      }
    }

    // Seed initial verified memory derived from real runbook RB-101 / PM-201
    this.createMemory({
      tenantId: "tenant-demo",
      userId: "user-sre",
      memoryType: "verified_fact",
      subjectKey: "payments-api",
      content: "Release v2.14.4 leaked DB connections causing postgres-primary saturation (198/200). Rollback target is v2.14.3 with human approval.",
      sourceCitation: "PM-201",
      confidence: 0.96,
    });
  }

  recordAudit(args: {
    tenantId: string;
    userId?: string | null;
    runId?: string | null;
    eventType: string;
    payload: Record<string, unknown>;
  }): StoredAuditEvent {
    const seqNumber = this.auditEvents.length + 1;
    const previousHash = this.auditEvents.length > 0 ? this.auditEvents[this.auditEvents.length - 1].currentHash : GENESIS_HASH;
    const payloadJson = JSON.stringify(redactPayload(args.payload));
    const createdAt = new Date().toISOString();
    const currentHash = hashAuditEvent(
      previousHash,
      seqNumber,
      args.tenantId,
      args.userId ?? null,
      args.runId ?? null,
      args.eventType,
      payloadJson,
      createdAt
    );
    const ev: StoredAuditEvent = {
      id: `aud-${randomUUID().slice(0, 12)}`,
      seqNumber,
      tenantId: args.tenantId,
      userId: args.userId ?? null,
      runId: args.runId ?? null,
      eventType: args.eventType,
      payloadJson,
      previousHash,
      currentHash,
      createdAt,
    };
    this.auditEvents.push(ev);
    void persistAudit(ev);
    return ev;
  }

  verifyAuditChain(tenantId?: string) {
    let expectedPrev = GENESIS_HASH;
    let checked = 0;
    for (const ev of this.auditEvents) {
      if (ev.previousHash !== expectedPrev) {
        return { valid: false, checkedEvents: checked, brokenAtSeq: ev.seqNumber, reason: "previous_hash_mismatch" };
      }
      const recomputed = hashAuditEvent(
        ev.previousHash,
        ev.seqNumber,
        ev.tenantId,
        ev.userId,
        ev.runId,
        ev.eventType,
        ev.payloadJson,
        ev.createdAt
      );
      if (ev.currentHash !== recomputed) {
        return { valid: false, checkedEvents: checked, brokenAtSeq: ev.seqNumber, reason: "current_hash_tampered" };
      }
      expectedPrev = ev.currentHash;
      checked++;
    }
    const tenantEvents = tenantId ? this.auditEvents.filter((e) => e.tenantId === tenantId).length : checked;
    return { valid: true, checkedEvents: checked, tenantEvents, headHash: expectedPrev, brokenAtSeq: null, reason: null };
  }

  createMemory(args: {
    tenantId: string;
    userId?: string | null;
    runId?: string | null;
    memoryType: "observation" | "task_summary" | "verified_fact";
    subjectKey: string;
    content: string;
    sourceCitation?: string | null;
    confidence?: number;
  }): StoredMemory {
    const contentHash = createHash("sha256")
      .update(`${args.subjectKey.trim().toLowerCase()}::${args.content.trim().toLowerCase().replace(/\s+/g, " ")}`)
      .digest("hex");
    for (const existing of this.memories.values()) {
      if (existing.tenantId === args.tenantId && existing.contentHash === contentHash) {
        existing.accessCount += 1;
        existing.updatedAt = new Date().toISOString();
        return existing;
      }
    }
    const now = new Date().toISOString();
    const mem: StoredMemory = {
      id: `mem-${randomUUID().slice(0, 12)}`,
      tenantId: args.tenantId,
      userId: args.userId ?? null,
      runId: args.runId ?? null,
      memoryType: args.memoryType,
      subjectKey: args.subjectKey.trim().toLowerCase(),
      content: args.content.trim(),
      contentHash,
      sourceCitation: args.sourceCitation ?? null,
      confidence: args.confidence ?? 0.9,
      accessCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.memories.set(mem.id, mem);
    void persistMemory(mem);
    return mem;
  }

  isKillSwitchEngaged(tenantId: string): { engaged: boolean; scope: string; reason: string | null } {
    if (this.settings.killSwitch.engaged) {
      return { engaged: true, scope: "global", reason: this.settings.killSwitch.reason };
    }
    const tState = this.settings.tenantKillSwitches[tenantId];
    if (tState?.engaged) {
      return { engaged: true, scope: tenantId, reason: tState.reason };
    }
    return { engaged: false, scope: tenantId, reason: null };
  }
}

export const store = new OpsSentinelStore();
store.init();
