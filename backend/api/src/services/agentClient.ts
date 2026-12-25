import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import { env } from "../config/env";
import { store, type StoredRun } from "../config/store";

interface AgentExecutePayload {
  runId: string;
  goal: string;
  tenantId: string;
  userId: string;
  roles: string[];
  permissions: string[];
  maxSteps: number;
  interventionEnabled: boolean;
  provider: string;
}

export async function callAgentService(payload: AgentExecutePayload): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (env.internalServiceSecret) {
    headers["x-internal-service-key"] = env.internalServiceSecret;
  }
  const resp = await fetch(`${env.agentServiceUrl}/agent/execute`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      run_id: payload.runId,
      goal: payload.goal,
      tenant_id: payload.tenantId,
      user_id: payload.userId,
      roles: payload.roles,
      scopes: payload.permissions,
      max_steps: payload.maxSteps,
      intervention_enabled: payload.interventionEnabled,
      provider: payload.provider,
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Agent service HTTP ${resp.status}: ${body.slice(0, 200)}`);
  }
  return (await resp.json()) as Record<string, unknown>;
}

export async function confirmAgentAction(args: {
  runId: string;
  tenantId: string;
  userId: string;
  approved: boolean;
  roles: string[];
  permissions: string[];
}): Promise<Record<string, unknown>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (env.internalServiceSecret) {
    headers["x-internal-service-key"] = env.internalServiceSecret;
  }
  const resp = await fetch(`${env.agentServiceUrl}/agent/confirm`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      run_id: args.runId,
      tenant_id: args.tenantId,
      user_id: args.userId,
      approved: args.approved,
      roles: args.roles,
      scopes: args.permissions,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) {
    const body = await resp.text();
    throw new Error(`Agent confirm HTTP ${resp.status}: ${body.slice(0, 200)}`);
  }
  return (await resp.json()) as Record<string, unknown>;
}

let queue: Queue<AgentExecutePayload> | null = null;
let worker: Worker<AgentExecutePayload> | null = null;

export function applyAgentResultToStore(runId: string, result: Record<string, unknown>): StoredRun | undefined {
  const existing = store.runs.get(runId);
  if (!existing) return undefined;
  existing.status = String(result.status || "completed");
  existing.stepsTaken = Number(result.steps || 0);
  existing.replans = Number(result.replans || 0);
  existing.finalAnswer = String(result.answer || "");
  existing.citations = Array.isArray(result.citations) ? result.citations.map(String) : [];
  existing.verified = Boolean(result.verified);
  existing.pendingAction = (result.pending_action as Record<string, unknown>) || null;
  existing.terminationReason = String(result.termination_reason || "");
  existing.safetyFlags = Array.isArray(result.safety_flags) ? result.safety_flags.map(String) : [];
  existing.durationMs = Number(result.duration_ms || 0);
  existing.totalTokens = Number(result.tokens || 0);
  existing.totalCostUsd = Number(result.usd || 0);
  existing.trace = Array.isArray(result.trace) ? (result.trace as Array<Record<string, unknown>>) : [];
  existing.completedAt = new Date().toISOString();

  const budget = store.budgets.get(existing.tenantId);
  if (budget && existing.totalCostUsd > 0) {
    budget.spentTodayUsd = Number((budget.spentTodayUsd + existing.totalCostUsd).toFixed(6));
    budget.spentMonthUsd = Number((budget.spentMonthUsd + existing.totalCostUsd).toFixed(6));
    budget.updatedAt = new Date().toISOString();
  }
  store.recordAudit({
    tenantId: existing.tenantId,
    userId: existing.userId,
    runId: existing.id,
    eventType: "agent_run_completed",
    payload: {
      status: existing.status,
      steps: existing.stepsTaken,
      verified: existing.verified,
      terminationReason: existing.terminationReason,
      costUsd: existing.totalCostUsd,
    },
  });
  return existing;
}

export function initBullMqIfEnabled(): boolean {
  if (!env.enableBullmq) return false;
  try {
    const connection = new IORedis(env.redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
    queue = new Queue<AgentExecutePayload>("opssentinel-agent-runs", { connection });
    worker = new Worker<AgentExecutePayload>(
      "opssentinel-agent-runs",
      async (job) => {
        const result = await callAgentService(job.data);
        applyAgentResultToStore(job.data.runId, result);
        return result;
      },
      { connection, concurrency: 2 }
    );
    worker.on("error", () => {
      // Suppress noisy reconnect logs when Redis is absent in standalone dev
    });
    return true;
  } catch {
    queue = null;
    worker = null;
    return false;
  }
}

export function getQueue(): Queue<AgentExecutePayload> | null {
  return queue;
}
