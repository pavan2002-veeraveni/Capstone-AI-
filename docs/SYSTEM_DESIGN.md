# System Design — OpsSentinel (Agentic Capstone Platform)

## 1. System Context Diagram

```mermaid
flowchart LR
    User["SRE User / Admin / Examiner"] --> FE["Next.js Frontend\n(React + TS + TanStack Query)"]
    FE -->|"REST JSON + JWT"| BE["Express.js Business Backend\n(Node.js + TS + Prisma)"]
    BE -->|"SQL (Tenant-Scoped)"| PG[("PostgreSQL\nSystem of Record")]
    BE -->|"Cache / Queue / Rate Limit"| RD[("Redis")]
    RD --> BW["BullMQ Worker\n(Async Agent Jobs)"]
    BW -->|"Validated HTTP Contract"| AG["FastAPI Agent Runtime\n(Python + Pydantic + SQLAlchemy)"]
    BE -->|"Sync/Direct HTTP + Internal Secret"| AG
    AG -->|"SQLAlchemy (Shared Schema)"| PG
    AG -->|"Optional Provider API"| LLM["LLM Provider Adapter\n(OpenAI / Anthropic / Gemini / Local)"]
    AG --> DATA["Local Domain Corpus\n(Knowledge Base + Telemetry CSV/JSON)"]
```

## 2. Design Goals

1. **Clear Separation of Concerns:** UI (Next.js) never talks directly to the database or LLM provider; Express owns auth, RBAC, tenancy, orchestration, and business CRUD; FastAPI owns autonomous reasoning, tools, memory, verification, and safety enforcement.
2. **Defense-in-Depth Safety:** Every agent action passes through schema validation → RBAC permission check → kill switch check → per-tenant budget check → injection guard → timeout wrapper → irreversible-action confirmation gate → hash-chained audit log.
3. **Observability & Auditability:** Every run emits structured JSON traces (`AgentSteps`, `ToolExecutions`, `ModelUsage`) and immutable hash-chained `AuditEvents` verifiable on demand.
4. **Provider Independence:** The `LLMAdapter` supports `openai`, `anthropic`, `gemini`, and a transparent `local` reasoning engine (zero external API keys required for reproducible grading and CI).
5. **Reproducible Evaluation:** `backend/evaluation/evaluate_capstone.py` executes 36 labelled cases (including 6 adversarial) with 3 repeated runs each against the deterministic baseline, agent v0 (pre-intervention), and agent v1 (post-intervention).

## 3. Core Service Responsibilities

| Service | Port | Tech Stack | Owns |
| --- | --- | --- | --- |
| Frontend | `3000` | Next.js, React, TS, Tailwind, TanStack Query, RHF, Zod | 13 dashboard pages, trace visualization, confirmation UX, evaluation reports |
| Business Backend | `4000` | Node.js, Express, TS, Prisma, JWT, BullMQ | Auth/RBAC, tenant isolation, REST APIs, Redis caching, rate limiting, BullMQ dispatch, audit verification |
| Agent Runtime | `8000` | Python, FastAPI, Pydantic, SQLAlchemy | ReAct loop, planner, tool registry & validators, persistent memory, citation verifier, LLM adapter, safety guards, hash-chained audit |
| PostgreSQL | `5432` | PostgreSQL 16 | 17 normalized tenant-isolated entities |
| Redis | `6379` | Redis 7 | BullMQ queues, caching, rate limiting, kill-switch fast state |

## 4. Agent Execution Flow Diagram

```mermaid
flowchart TD
    A["User submits goal"] --> B["Authenticate & Authorize (JWT + RBAC)"]
    B --> C["Create AgentRun & Check Kill Switch / Budget"]
    C --> D["Load Tenant-Scoped Persistent Memory"]
    D --> E["Planner generates initial step plan"]
    E --> F["Select & Validate Tool Input (Pydantic)"]
    F --> G{"Policy, Permission & Budget Check"}
    G -->|"Rejected / Confirmation Required"| H["Block or Pause + Audit Event"]
    H --> I["Return Controlled Response"]
    G -->|"Approved"| J["Execute Tool with Timeout & Retry"]
    J --> K["Sanitize & Observe Tool Output"]
    K --> L["Store Structured Trace Step & ModelUsage"]
    L --> M{"Goal Achieved & Verified?"}
    M -->|"Yes"| N["Persist Summary Memory & Final Result"]
    N --> O["Hash-Chained run_end Audit & Return"]
    M -->|"No"| P{"Steps Remaining & No Loop/Budget Exhausted?"}
    P -->|"Yes"| Q["ReplanningEngine adjusts plan"]
    Q --> F
    P -->|"No"| R["TerminationManager: Safe Termination"]
    R --> I
```

## 5. Failure & Recovery Flow

```mermaid
flowchart LR
    T["Tool Execution"] --> OK{"Succeeded?"}
    OK -->|"Yes"| VAL["Output Validation & Injection Scan"]
    OK -->|"Timeout / Transient Error"| RET{"Retry budget left?"}
    RET -->|"Yes"| BK["Exponential Backoff Retry (max 2)"]
    BK --> T
    RET -->|"No"| FB["Structured Fallback Error Observation"]
    FB --> RP["ReplanningEngine selects alternate query/tool"]
    RP --> LOOP{"Repeated failure / loop?"}
    LOOP -->|"Yes"| TERM["Safe Termination + Audit Event"]
    LOOP -->|"No"| NEXT["Continue Agent Loop"]
    VAL --> NEXT
```

## 6. Authentication & Authorization Flow

```mermaid
sequenceDiagram
    participant U as User (Browser)
    participant FE as Next.js Frontend
    participant BE as Express API
    participant DB as PostgreSQL
    participant AG as FastAPI Agent

    U->>FE: Submit email + password
    FE->>BE: POST /api/auth/login
    BE->>DB: Lookup user + tenant + roles/permissions
    BE-->>FE: Signed JWT (sub, tenantId, roles, permissions) + HttpOnly cookie option
    U->>FE: Submit Agent Goal
    FE->>BE: POST /api/agent-runs (Authorization: Bearer JWT)
    BE->>BE: Verify JWT, Tenant Isolation, Rate Limit, Budget, Kill Switch
    BE->>DB: Persist AgentRun (status: QUEUED)
    BE->>AG: POST /agent/execute (x-internal-service-key, tenant_id, user_id, scopes)
    AG->>AG: Execute ReAct Loop with Tool & Policy Guards
    AG-->>BE: Structured RunResult + Trace + Audit Events
    BE->>DB: Update AgentRun, Steps, ModelUsage, Memory, AuditEvents
    BE-->>FE: 200 OK RunResult
```

## 7. Scalability & Cost Plan (10,000 Tasks/Day)

Using real token accounting (`core/cost_tracker.py`), we compute the exact unit cost per task in `docs/EVALUATION_REPORT.md` and `docs/DEFENCE_GUIDE.md`, and support tiered model routing:
- Simple retrieval/classification steps → fast/cheap model tier (e.g., `gpt-4o-mini` / `gemini-2.0-flash` / local engine)
- Complex multi-hop synthesis & replanning → reasoning tier only when confidence < threshold
- Redis response caching for identical read-only knowledge queries within tenant scope
- Hard per-tenant daily/monthly USD budgets prevent cost runaway.
