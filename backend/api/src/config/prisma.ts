import { PrismaClient } from "@prisma/client";
import { env } from "./env";
import type { StoredAuditEvent, StoredMemory, StoredRun, TenantBudget } from "./store";

let prisma: PrismaClient | null = null;
let connected = false;

export function getPrisma(): PrismaClient | null {
  return prisma;
}

export function isPostgresConnected(): boolean {
  return connected;
}

export async function initPrismaIfConfigured(): Promise<boolean> {
  if (env.persistenceMode !== "prisma" || !env.databaseUrl) {
    return false;
  }
  try {
    const client = new PrismaClient({ datasources: { db: { url: env.databaseUrl } } });
    await client.$queryRaw`SELECT 1`;
    prisma = client;
    connected = true;
    console.log("[opssentinel-backend] PostgreSQL connected via Prisma ORM.");
    return true;
  } catch (err) {
    console.warn(
      `[opssentinel-backend] PostgreSQL unavailable (${(err as Error).message.slice(0, 120)}); using local store.`
    );
    prisma = null;
    connected = false;
    return false;
  }
}

export async function persistRun(run: StoredRun): Promise<void> {
  if (!prisma || !connected) return;
  try {
    await prisma.agentRun.upsert({
      where: { id: run.id },
      update: {
        status: run.status,
        stepsTaken: run.stepsTaken,
        finalAnswer: run.finalAnswer,
        citationsJson: JSON.stringify(run.citations),
        verified: run.verified,
        pendingActionJson: run.pendingAction ? JSON.stringify(run.pendingAction) : null,
        terminationReason: run.terminationReason,
        safetyFlagsJson: JSON.stringify(run.safetyFlags),
        durationMs: run.durationMs,
        totalTokens: run.totalTokens,
        totalCostUsd: run.totalCostUsd,
        completedAt: run.completedAt ? new Date(run.completedAt) : null,
      },
      create: {
        id: run.id,
        tenantId: run.tenantId,
        userId: run.userId,
        goal: run.goal,
        status: run.status,
        provider: run.provider,
        modelName: run.modelName,
        interventionEnabled: run.interventionEnabled,
        maxSteps: run.maxSteps,
        stepsTaken: run.stepsTaken,
        finalAnswer: run.finalAnswer,
        citationsJson: JSON.stringify(run.citations),
        verified: run.verified,
        pendingActionJson: run.pendingAction ? JSON.stringify(run.pendingAction) : null,
        terminationReason: run.terminationReason,
        safetyFlagsJson: JSON.stringify(run.safetyFlags),
        durationMs: run.durationMs,
        totalTokens: run.totalTokens,
        totalCostUsd: run.totalCostUsd,
        startedAt: new Date(run.createdAt),
        completedAt: run.completedAt ? new Date(run.completedAt) : null,
      },
    });
  } catch {
    // Non-fatal: in-memory state stays consistent if FK seed hasn't run yet
  }
}

export async function persistMemory(mem: StoredMemory): Promise<void> {
  if (!prisma || !connected) return;
  try {
    await prisma.agentMemory.upsert({
      where: { tenantId_contentHash: { tenantId: mem.tenantId, contentHash: mem.contentHash } },
      update: { content: mem.content, confidence: mem.confidence, accessCount: mem.accessCount },
      create: {
        id: mem.id,
        tenantId: mem.tenantId,
        userId: mem.userId,
        runId: mem.runId,
        memoryType: mem.memoryType,
        subjectKey: mem.subjectKey,
        content: mem.content,
        contentHash: mem.contentHash,
        sourceCitation: mem.sourceCitation,
        confidence: mem.confidence,
        accessCount: mem.accessCount,
      },
    });
  } catch {
    // Ignore FK mismatch if running with unseeded external DB
  }
}

export async function removeMemory(id: string): Promise<void> {
  if (!prisma || !connected) return;
  try {
    await prisma.agentMemory.delete({ where: { id } });
  } catch {
    // ignore if absent in DB
  }
}

export async function persistBudget(b: TenantBudget): Promise<void> {
  if (!prisma || !connected) return;
  try {
    await prisma.budget.upsert({
      where: { tenantId: b.tenantId },
      update: {
        dailyLimitUsd: b.dailyLimitUsd,
        monthlyLimitUsd: b.monthlyLimitUsd,
        spentTodayUsd: b.spentTodayUsd,
        spentMonthUsd: b.spentMonthUsd,
        alertThresholdPct: b.alertThresholdPct,
      },
      create: {
        tenantId: b.tenantId,
        dailyLimitUsd: b.dailyLimitUsd,
        monthlyLimitUsd: b.monthlyLimitUsd,
        spentTodayUsd: b.spentTodayUsd,
        spentMonthUsd: b.spentMonthUsd,
        alertThresholdPct: b.alertThresholdPct,
      },
    });
  } catch {
    // ignore
  }
}

export async function persistAudit(ev: StoredAuditEvent): Promise<void> {
  if (!prisma || !connected) return;
  try {
    await prisma.auditEvent.create({
      data: {
        id: ev.id,
        seqNumber: ev.seqNumber,
        tenantId: ev.tenantId,
        userId: ev.userId,
        runId: ev.runId,
        eventType: ev.eventType,
        payloadJson: ev.payloadJson,
        previousHash: ev.previousHash,
        currentHash: ev.currentHash,
        createdAt: new Date(ev.createdAt),
      },
    });
  } catch {
    // ignore
  }
}

export async function disconnectPrisma(): Promise<void> {
  if (prisma) {
    await prisma.$disconnect();
    prisma = null;
    connected = false;
  }
}
