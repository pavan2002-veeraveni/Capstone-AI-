# Architecture — Component & Topic Mapping (Topic 13)

This document maps every runtime component in **OpsSentinel** to the Topic 1–12 curriculum concepts required by Topic 13.

## 1. Component Architecture Diagram

```mermaid
flowchart TB
    subgraph Client["Presentation Tier (Next.js / React / TS)"]
        UI_Dash["Dashboard & Monitoring\n(Topic 10 / Stretch)"]
        UI_Work["Agent Workspace & Human Approval\n(Topic 1, 11)"]
        UI_Trace["Live Execution Trace Viewer\n(Topic 8, 9)"]
        UI_Eval["Evaluation Centre & Baseline\n(Topic 7, 13)"]
        UI_Sec["Security, Audit & Kill Switch\n(Topic 11, 12)"]
    end

    subgraph Express["Business Backend (Express.js / TypeScript / Prisma)"]
        AUTH["JWT Auth & RBAC Middleware\n(Topic 12)"]
        TEN["Tenant Isolation Middleware\n(Topic 12)"]
        RATE["Rate Limiter (Redis / Memory)\n(Topic 11)"]
        QUEUE["BullMQ Worker Dispatcher\n(Topic 9)"]
        API["REST Business Controllers\n(Topic 8)"]
    end

    subgraph Agent["Python Agent Runtime (FastAPI / Pydantic / SQLAlchemy)"]
        CTRL["AgentController\n(Topic 1, 8)"]
        PLAN["Planner & ReasoningEngine\n(Topic 1, 5)"]
        LOOP["AgentExecutor & AgentLoop\n(Topic 1)"]
        REPLAN["ReplanningEngine (Single Intervention)\n(Topic 9, 13)"]
        VERIFY["GoalVerifier & CitationVerifier\n(Topic 6, 7)"]
        TERM["TerminationManager\n(Topic 1, 11)"]
        REG["ToolRegistry & ToolValidator\n(Topic 2)"]
        T1["Tool 1: knowledge_retrieval\n(Topic 2, 4)"]
        T2["Tool 2: telemetry_analyzer\n(Topic 2, 4)"]
        T3["Tool 3: incident_workflow\n(Topic 2, 11)"]
        T4["Tool 4: citation_verifier\n(Topic 6)"]
        MEM["MemoryManager (3-tier)\n(Topic 3)"]
        TRACE["TraceManager\n(Topic 8)"]
        COST["CostTracker & LLMAdapter\n(Topic 6, 7, 8)"]
        POLICY["Safety & Policy Engine\n(Topic 11, 12)"]
        AUDIT["Hash-Chained AuditTrail\n(Topic 12)"]
        KS["KillSwitch Guard\n(Topic 11)"]
    end

    subgraph Data["Data & Infra Tier"]
        PG[("PostgreSQL 16\n17 Entities")]
        RD[("Redis 7\nCache & BullMQ")]
    end

    Client --> Express
    Express --> PG
    Express --> RD
    QUEUE --> Agent
    API --> Agent
    Agent --> PG
    CTRL --> PLAN --> LOOP
    LOOP --> REG
    REG --> T1 & T2 & T3 & T4
    LOOP --> MEM & TRACE & COST & POLICY & REPLAN & VERIFY & TERM
    POLICY --> AUDIT & KS
```

## 2. Deployment Architecture

```mermaid
flowchart LR
    subgraph Docker["Docker Compose Network (opssentinel-net)"]
        C_FE["frontend\nNext.js :3000"]
        C_BE["backend\nExpress :4000"]
        C_AG["agent-service\nFastAPI :8000"]
        C_PG["postgres\nPostgreSQL 16 :5432"]
        C_RD["redis\nRedis 7 :6379"]
    end

    Browser["Browser / Examiner"] --> C_FE
    C_FE --> C_BE
    C_BE --> C_PG
    C_BE --> C_RD
    C_BE --> C_AG
    C_AG --> C_PG
```

## 3. Agent Loop Module Inventory (13 Required Modules)

| # | Module | File | Responsibility |
| --- | --- | --- | --- |
| 1 | `AgentController` | `backend/agent-service/app/core/controller.py` | Orchestrates run lifecycle, pre-flight checks (kill switch, budget), memory load/save, audit framing |
| 2 | `Planner` | `backend/agent-service/app/core/planner.py` | Analyzes goal, detects intent/entities/action risk, produces ordered step plan |
| 3 | `ReasoningEngine` | `backend/agent-service/app/core/reasoning.py` | Synthesizes observations into evidence-grounded conclusions via `LLMAdapter` |
| 4 | `AgentExecutor` | `backend/agent-service/app/core/executor.py` | Executes single tool call with timeout, retry/backoff, and fallback error envelope |
| 5 | `ToolRegistry` | `backend/agent-service/app/tools/registry.py` | Central registry of tools with schemas, scopes, timeouts, irreversibility flags |
| 6 | `ToolValidator` | `backend/agent-service/app/tools/validator.py` | Strict Pydantic input/output validation and safe-parameter checks |
| 7 | `ObservationHandler` | `backend/agent-service/app/core/observation.py` | Sanitizes tool output against prompt injection, extracts citations & structured metrics |
| 8 | `ReplanningEngine` | `backend/agent-service/app/core/replanning.py` | Replans on empty/error/partial results + hosts the single intervention (`evidence_replan_gate`) |
| 9 | `GoalVerifier` | `backend/agent-service/app/core/goal_verifier.py` | Checks whether goal requirements & citation grounding are satisfied |
| 10 | `TerminationManager` | `backend/agent-service/app/core/termination.py` | Enforces max steps (default 12), loop detection, budget stop, kill switch stop |
| 11 | `MemoryManager` | `backend/agent-service/app/memory/manager.py` | Separates short-term state, run observations, and tenant/user-scoped persistent memory |
| 12 | `TraceManager` | `backend/agent-service/app/tracing/trace_manager.py` | Records structured step-level traces, latency, durations, and exports JSON files |
| 13 | `CostTracker` | `backend/agent-service/app/core/cost_tracker.py` | Tracks real input/output tokens, configurable pricing tables, USD cost, and budget deltas |

## 4. Topic Mapping

- **Topic 1 (Agent Loop):** `AgentController`, `AgentLoop`, `TerminationManager`
- **Topic 2 (Tools & Validation):** `ToolRegistry`, `ToolValidator`, 4 domain tools
- **Topic 3 (Memory):** `MemoryManager`, `AgentMemory` table (3-tier separation)
- **Topic 4 (Domain Application / RAG):** `knowledge_retrieval`, `telemetry_analyzer`, bundled real corpus
- **Topic 5 (Architecture Selection):** Deterministic baseline vs multi-step agent comparison
- **Topic 6 (Generation Quality):** `citation_verifier`, `GoalVerifier`, grounded synthesis
- **Topic 7 (Evaluation & Cost Control):** `backend/evaluation/` harness (36 cases, 3 repeats), `CostTracker`
- **Topic 8 (Production Integration):** FastAPI + Express + Next.js + PostgreSQL + Redis/BullMQ
- **Topic 9 (Workflow Orchestration):** `ReplanningEngine`, human-confirmation workflow gate, BullMQ workers
- **Topic 10 (Monitoring / Stretch):** Health/readiness endpoints, rolling success-rate alert widget
- **Topic 11 (Safety & Guardrails):** Step limits, timeouts, injection guard, kill switch, blast-radius cap
- **Topic 12 (Enterprise Controls):** JWT, RBAC, tenant isolation, per-tenant budgets, hash-chained audit trail
