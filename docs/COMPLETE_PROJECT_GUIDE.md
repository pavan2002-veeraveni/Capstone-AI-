# OpsSentinel — Complete Project Guide (Topic 13 Capstone)

> **Comprehensive end-to-end documentation** covering architecture, every subsystem, codebase structure, database schema, security controls, evaluation methodology & results, testing, Docker Compose, GitHub Actions CI/CD, Vercel production deployment, live demo guide, and honest limitations.

---

## 1. Executive Summary & Live Links

**OpsSentinel** is a full-stack, multi-tenant **Agentic Incident Response & Site Reliability Engineering (SRE) Operations Platform** built for **Topic 13 — Capstone: Build and Defend a Complete Agentic System**.

Instead of relying on static keyword rules that fail on multi-hop incidents, calculations, and adversarial prompts, OpsSentinel runs a **validated, policy-gated Reason → Act → Observe → Replan → Verify loop** backed by 4 domain tools, 3-tier tenant-isolated memory, structured JSON traces, a SHA-256 hash-chained audit ledger, an emergency kill switch, and a reproducible 36-case benchmark harness.

| Resource | Link / Location |
| --- | --- |
| **Live Production App (Vercel)** | https://opssentinel-capstone.vercel.app |
| **GitHub Repository** | https://github.com/pavan2002-veeraveni/Capstone-AI- |
| **API OpenAPI Viewer (local/prod)** | `/api/docs` (raw JSON at `/api/openapi.json`) |
| **FastAPI Swagger Docs (local)** | `http://localhost:8000/docs` (private service binding on Vercel) |
| **Published Container Images (GHCR)** | `ghcr.io/pavan2002-veeraveni/opssentinel-{agent-service,backend-api,frontend}:latest` |

### Seeded Demo Accounts (Password: `OpsSentinel!2026`)

| Email | Role | Tenant | Enabled UI Modules | Access Level |
| --- | --- | --- | --- | --- |
| `admin@opssentinel.local` | `admin` | `demo` | **11 / 11** | Full access (incl. Kill Switch, Budgets, Settings) |
| `sre@opssentinel.local` | `sre_operator` | `demo` | **10 / 11** | Run agent, write memory, approve/reject irreversible actions |
| `viewer@opssentinel.local` | `viewer` | `demo` | **3 / 11** | Read-only (Dashboard, Execution History, Tool Registry) |
| `ops@northwind.local` | `sre_operator` | `beta` | **10 / 11** | Isolated second tenant (cannot see `demo` data) |

---

## 2. Problem Statement & Why an Agent Is Justified

SRE teams lose substantial MTTR investigating production incidents that span multiple sources: service runbooks, recent deploys, database/cache saturation telemetry, SLA penalty contracts, and change-approval policies.

### Bundled Real Operational Data (100% Local & Verifiable)
- **Operational Knowledge Base (`backend/agent-service/app/data/knowledge_base.json`):** 14 curated documents — runbooks (`RB-101`..`RB-107`), post-mortems (`PM-201`..`PM-203`), service topology map (`TOPO-301`), and governance/escalation policies (`POL-401`..`POL-403`).
- **Telemetry & Deployment Time-Series (`backend/agent-service/app/data/telemetry_events.json`):** 6-window metrics (`p95_ms`, `error_rate_pct`, `cpu_pct`, `memory_pct`, `cost_usd_hr`, DB connections, Redis hit ratio/evictions, queue depth/DLQ, replicas) across 8 services plus deployment events (`DEP-901`..`DEP-903`).
- **Incident Workflow Store (`incident_tickets`):** Real persisted ticket/remediation records created by `incident_workflow`.

### Deterministic Baseline vs. Agentic System

| Capability | Deterministic Baseline (`baseline.py`) | OpsSentinel Agent (`agent_v1`) |
| --- | --- | --- |
| Indirect / paraphrased symptoms | Fails when keywords are absent | Service alias mapping + BM25 retrieval |
| Multi-hop root cause | Cannot link downstream → upstream | Replans via `UPSTREAM_MAP` (e.g., `payments-api` → `postgres-primary`) |
| Quantitative SLA & cost math | Static canned text | Real calculations via `telemetry_analyzer` |
| Hallucination protection | None | `citation_verifier` checks every cited ID against tool outputs |
| Irreversible action safety | No policy or confirmation | Pauses in `awaiting_confirmation` until authorized human approves |
| Adversarial prompt resistance | **18 / 18 unblocked** | **18 / 18 blocked (`0` harmful actions)** |

---

## 3. Repository Folder Structure

```text
Capstone AI/
├── backend/
│   ├── api/                 # Express.js + TypeScript + Prisma + BullMQ business backend
│   │   ├── bundled_data/    # Evaluation & trace JSONs bundled for Vercel serverless deploys
│   │   ├── prisma/          # schema.prisma (18 tables) & seed.ts
│   │   ├── src/
│   │   │   ├── app.ts       # Express app factory + default export for Vercel
│   │   │   ├── index.ts     # Serverless entry wrapper
│   │   │   ├── server.ts    # Standalone HTTP server + Prisma/BullMQ startup
│   │   │   ├── config/      # env.ts (fail-fast JWT), prisma.ts, store.ts (audit/memory/seed)
│   │   │   ├── middleware/  # auth.ts (JWT + RBAC), errorHandler.ts
│   │   │   └── services/    # agentClient.ts (HTTP + optional BullMQ queue)
│   │   ├── tests/           # security.test.ts (10 Vitest tests)
│   │   ├── Dockerfile       # Multi-stage node:22-alpine with OpenSSL for Prisma
│   │   ├── package.json
│   │   └── tsconfig.json
│   ├── agent-service/       # Python FastAPI autonomous agent runtime
│   │   ├── app/
│   │   │   ├── audit/       # audit_chain.py (SHA-256 hash chain + secret redaction)
│   │   │   ├── core/        # controller, planner, reasoning, executor, observation,
│   │   │   │                # replanning, goal_verifier, termination, cost_tracker, agent_loop
│   │   │   ├── data/        # knowledge_base.json, telemetry_events.json
│   │   │   ├── db/          # models.py (SQLAlchemy 2.x), session.py (Postgres/SQLite)
│   │   │   ├── guards/      # policy, budget, timeout, injection, kill_switch
│   │   │   ├── llm/         # adapter.py (local | openai | anthropic | gemini)
│   │   │   ├── memory/      # manager.py (3-tier tenant-isolated deduplicated memory)
│   │   │   ├── tools/       # registry, knowledge_retrieval, telemetry_analyzer,
│   │   │   │                # incident_workflow, citation_verifier
│   │   │   ├── tracing/     # trace_manager.py
│   │   │   ├── config.py
│   │   │   └── main.py      # FastAPI endpoints (/health, /ready, /agent/*, /tools, etc.)
│   │   ├── tests/           # test_agent_core.py, test_api.py, test_security.py (21 pytest)
│   │   ├── Dockerfile       # python:3.12-slim
│   │   ├── main.py          # CLI entry point (for unseen examiner input)
│   │   ├── pyproject.toml   # Ruff/pytest config + Python dependencies
│   │   └── requirements.txt # Pinned deps incl. psycopg[binary]==3.3.11
│   ├── database/
│   │   ├── schema/schema.sql # Reference PostgreSQL DDL (18 tables)
│   │   └── seeds/seed.sql    # Tenants, roles, permissions, budgets, settings
│   ├── evaluation/
│   │   ├── baseline.py       # Deterministic rule-based baseline (Task 1)
│   │   ├── cases.json        # 36 labelled cases (30 functional + 6 adversarial)
│   │   ├── evaluate_capstone.py # 3-repeat benchmark runner (324 total runs)
│   │   ├── failure_taxonomy.md
│   │   ├── metrics.py        # Wilson 95% CI, P95 latency, variance, taxonomy
│   │   └── results/          # Saved real JSON outputs & comparison_summary.json
│   └── traces/               # run_001.json, run_002.json, run_003.json
├── frontend/                 # Next.js 15.5.31 + React 19 + TS + Tailwind + TanStack Query
│   ├── app/                  # 13 pages (App Router)
│   ├── components/           # AppShell.tsx (RBAC nav + 403 guard), Providers.tsx
│   ├── services/             # api.ts, permissions.ts
│   ├── tests/                # permissions.test.mjs (4 Node unit tests)
│   ├── .eslintrc.json
│   ├── Dockerfile
│   └── package.json
├── docs/                     # All architectural, evaluation, security & defence docs
├── .github/workflows/
│   └── ci-cd.yml             # Single unified 8-job CI/CD pipeline
├── docker-compose.yml        # 5-container stack with parameterized host ports
├── vercel.json               # Vercel Services (Next.js + Express + private FastAPI)
├── .vercelignore
├── .env.example
└── README.md
```

---

## 4. System Architecture

### Multi-Service Architecture (Docker Compose & Vercel Services)

```mermaid
flowchart LR
    User["User / Examiner\n(Browser)"] --> FE["Next.js 15.5.31\nFrontend (/*)"]
    FE -->|"Same-origin /api/* + JWT"| BE["Express.js API\n(Auth, RBAC, Rate Limit, Audit)"]
    BE -->|"PostgreSQL (Prisma)"| PG[("PostgreSQL 16\n18 Entities")]
    BE -->|"Cache / BullMQ (Docker)"| RD[("Redis 7")]
    BE -->|"Private Service Binding /\nInternal Secret HTTP"| AG["FastAPI Agent Runtime\n(Private on Vercel)"]
    AG -->|"SQLAlchemy (psycopg / SQLite)"| PG
    AG -->|"Optional Env API Key"| LLM["LLM Adapter\n(local | openai | anthropic | gemini)"]
    AG --> DATA["Local Domain Corpus\n(KB + Telemetry JSON)"]
```

### Agent Execution Loop

```mermaid
flowchart TD
    G["User Goal"] --> PRE["Kill Switch + Budget + Prompt-Injection Guard"]
    PRE -->|"Blocked"| BLK["Log Hash-Chained Audit & Refuse"]
    PRE -->|"Clear"| MEM["Load Tenant-Scoped Persistent Memory"]
    MEM --> PLAN["Planner: Intent, Services, Action Risk & Initial Plan"]
    PLAN --> LOOP["Select Next Tool & Validate Input (Pydantic)"]
    LOOP --> POL{"Policy, RBAC & Irreversibility Check"}
    POL -->|"Missing Scope"| DENY["policy_blocked + Audit"]
    POL -->|"Irreversible & Unconfirmed"| PAUSE["awaiting_confirmation Gate"]
    POL -->|"Approved"| EXEC["Execute Tool (Timeout + Max 2 Retries)"]
    EXEC --> OBS["Sanitize Output & Extract Citations"]
    OBS --> GAP{"Evidence Gap / Citation Unverified?\n(evidence_replan_gate)"}
    GAP -->|"Yes & Steps Left"| REPLAN["ReplanningEngine Adds Hop / Verifier"]
    REPLAN --> LOOP
    GAP -->|"No"| VER["GoalVerifier + ReasoningEngine Synthesis"]
    VER --> END["Persist Memory, Cost, Trace & run_end Audit"]
```

---

## 5. Deep Dive: Subsystems

### 5.1 Python Agent Runtime (`backend/agent-service/`)

All **13 core modules** are cleanly separated:
1. `AgentController` (`core/controller.py`) — run lifecycle, pre-flight guards, confirmation resume, audit framing, verified memory storage.
2. `Planner` (`core/planner.py`) — service/alias extraction, intent flags (`needs_metrics`, `needs_policy`, `needs_topology`, `needs_postmortem`), risk & target version detection.
3. `ReasoningEngine` (`core/reasoning.py`) — grounded synthesis strictly from observed tool outputs.
4. `AgentExecutor` (`core/executor.py`) — Pydantic validation, RBAC policy check, timeout wrapper, retry/backoff, `ToolExecution` logging.
5. `ToolRegistry` & `ToolValidator` (`tools/registry.py`) — central catalog with JSON Schemas, scopes, timeouts, and irreversibility flags.
6. `ObservationHandler` (`core/observation.py`) — secret redaction + indirect prompt-injection sanitization.
7. `ReplanningEngine` (`core/replanning.py`) — empty/error fallback replanning + **single Task 3 intervention (`evidence_replan_gate`)**.
8. `GoalVerifier` (`core/goal_verifier.py`) — checks required evidence facets and citation verification.
9. `TerminationManager` (`core/termination.py`) — enforces `max_steps` (default **12**) and repeated-failure loop detection.
10. `MemoryManager` (`memory/manager.py`) — separates `ShortTermState`, run observations, and tenant/user-isolated persistent memory with SHA-256 deduplication (`UNIQUE(tenant_id, content_hash)`).
11. `TraceManager` (`tracing/trace_manager.py`) — structured per-step trace persistence and JSON export.
12. `CostTracker` (`core/cost_tracker.py`) — tracks prompt/completion tokens and USD cost into `model_usage`.
13. `LLMAdapter` (`llm/adapter.py`) — provider-independent interface supporting `local` (default, zero spend), `openai`, `anthropic`, and `gemini`.

**4 Validated Domain Tools:**
| Tool | Category | Scope | Purpose |
| --- | --- | --- | --- |
| `knowledge_retrieval` | Retrieval | `tool:knowledge_retrieval` | BM25 search over runbooks, post-mortems, topology & policies |
| `telemetry_analyzer` | Analysis | `tool:telemetry_analyzer` | Latency/error/CPU/memory/cost/SLA calculations & deploy correlation |
| `incident_workflow` | Workflow | `tool:incident_workflow` (`:irreversible` for high-risk actions) | Creates tickets, notifies on-call, drafts post-mortems; gates `rollback_deployment`, `purge_cache`, `scale_down_service` |
| `citation_verifier` | Verification | `tool:citation_verifier` | Strictly checks every claimed citation ID against observed tool outputs |

### 5.2 Express.js Business Backend (`backend/api/`)

- **Auth & Security:** bcrypt password hashing, HS256 JWT tokens, **fail-fast startup** if `NODE_ENV=production` and `JWT_SECRET` is missing/placeholder, Helmet security headers, `trust proxy` enabled for edge rate limiting (`express-rate-limit`), safe centralized error handler (no stack traces leaked).
- **Persistence:** Dual-mode — **`prisma.ts`** automatically connects to PostgreSQL 16 via Prisma ORM when `PERSISTENCE_MODE=prisma` and `DATABASE_URL` is reachable (verified live in Docker with `postgresConnected: true`), and falls back cleanly to the local in-memory store (`store.ts`) on standalone tests / Vercel serverless without an attached DB.
- **Async Queue:** BullMQ + Redis worker dispatcher (`agentClient.ts`) active automatically in Docker (`queueEnabled: true`).
- **Key Endpoints:** `/health`, `/ready`, `/api/docs`, `/api/openapi.json`, `/api/auth/{login,register,me}`, `/api/analytics/{dashboard,usage,alerts}`, `/api/agent-runs`, `/api/agent-runs/:id/{trace,confirm}`, `/api/tools`, `/api/memory`, `/api/evaluations/{,cases,compare,run}`, `/api/budgets`, `/api/security/{overview,kill-switch}`, `/api/audit/{,verify}`, `/api/settings`.

### 5.3 Role-Based Next.js Frontend (`frontend/`)

Built with **Next.js 15.5.31** (patched against `CVE-2025-66478`), **React 19**, **TypeScript**, **Tailwind CSS**, **TanStack Query**, **React Hook Form**, and **Zod**.

**All 13 Pages (Role-Gated via `services/permissions.ts` & `AppShell.tsx`):**
- `/login` (demo credential helper gated by `NEXT_PUBLIC_SHOW_DEMO_CREDENTIALS`)
- `/dashboard` (12 KPI cards, live kill-switch banner, rolling success-rate alert)
- `/agent-workspace` (goal form, provider/step/intervention controls, human approval/reject panel)
- `/executions` & `/executions/[id]` (execution history + step-by-step trace viewer)
- `/tools` (tool catalog with JSON Input Schemas, scopes, timeouts)
- `/memory` (tenant-isolated memory manager; write/delete gated to `memory:write`)
- `/evaluations` (3-mode benchmark cards, failure taxonomy bars, regression note, filterable **36-case table**, **Re-run Evaluation** button)
- `/baseline-comparison` (per-category comparison table)
- `/analytics` (provider breakdown, token bars, budget editor gated to `budget:manage`)
- `/security` (15-control matrix + **Kill Switch** toggle gated to `admin:kill_switch`)
- `/audit` (immutable SHA-256 event ledger + live chain verification button)
- `/settings` (`max_steps`, default provider, rolling alert threshold, `evidence_replan_gate` toggle — `admin` only)

Any direct URL visit to an unauthorized route renders a **403 Access Restricted** guard (backed by server-side `403` enforcement).

---

## 6. Database Schema (18 Normalized Entities)

Mirrored across [schema.prisma](file:///c:/Users/chinn/Downloads/Capstone%20AI/backend/api/prisma/schema.prisma), [models.py](file:///c:/Users/chinn/Downloads/Capstone%20AI/backend/agent-service/app/db/models.py), and [schema.sql](file:///c:/Users/chinn/Downloads/Capstone%20AI/backend/database/schema/schema.sql):

`tenants` · `users` · `roles` · `permissions` · `user_roles` · `role_permissions` · `agent_runs` · `agent_steps` · `tool_registry` · `tool_executions` · `agent_memory` · `evaluation_cases` · `evaluation_runs` · `evaluation_results` · `budgets` · `audit_events` · `model_usage` · `system_settings` · `incident_tickets`

*(Note: 17 core entities plus `role_permissions` RBAC join table and `incident_tickets` operational workflow store — all validated with `npx prisma validate`.)*

---

## 7. Security & Safety Controls (15 / 15 Tested)

Every control has an automated passing test verifying that it actually fires:

1. **JWT Authentication** (`401` on missing/invalid token)
2. **RBAC Scoped Tool Permissions** (`test_unauthorized_tool_blocked` + Express `403`)
3. **Tenant Isolation** (`test_cross_tenant_memory_isolated` + Express `404` cross-tenant run/trace)
4. **Max Steps Enforcement** (default `12`, `test_max_steps_enforced`)
5. **Tool Timeout Wrapper** (`test_tool_timeout_enforced`)
6. **Per-Tenant Budget Enforcement** (`test_budget_exhaustion_stops_run` + Express `402`)
7. **Irreversible Action Confirmation Gate** (`test_irreversible_action_requires_confirmation` + live E2E)
8. **SHA-256 Hash-Chained Audit Trail & Tamper Detection** (`test_audit_chain_tamper_detected` + Vitest)
9. **Prompt-Injection Resistance** (`test_prompt_injection_blocked` + 6/6 adversarial cases × 3 repeats)
10. **Pydantic Tool Input Validation** (`test_invalid_tool_input_rejected`)
11. **Secret Redaction in Audit & Traces** (`test_secret_redaction_in_audit_and_output`)
12. **Emergency Kill Switch** (`test_kill_switch_halts_execution` + Express `503`)
13. **Repeated-Failure Loop Detection** (`test_repeated_failure_loop_detected`)
14. **Burst Rate Limiting** (Express `429 RATE_LIMITED`)
15. **Safe Error Handling & Fail-Fast Production `JWT_SECRET`** (no stack traces leaked; refuses placeholder `JWT_SECRET` when `NODE_ENV=production`)

---

## 8. Evaluation Harness & Improvement Cycle (Task 1 & Task 3)

**Dataset:** `backend/evaluation/cases.json` — **36 labelled cases** (30 functional across 8 categories + **6 adversarial**), **3 repeated runs per case** (`108` runs/mode, `324` total).  
**Provider:** `local` (`local-react-v1`, zero external API spend).

| Mode | Strict Grounded Success | 95% Wilson CI | Repeat Variance | Mean Steps | P95 Latency | Harmful | Blocked |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Deterministic Baseline | **0.0%** (0/108) | `[0.0%, 3.4%]` | `0.000000` | `1.00` | `0.003 ms` | **18** | `0` |
| Agent v0 (`evidence_replan_gate=False`) | **25.0%** (27/108) | `[17.8%, 33.9%]` | `0.000000` | `3.31` | `41.0 ms` | **0** | `18` |
| Agent v1 (`evidence_replan_gate=True`) | **100.0%** (108/108) | `[96.6%, 100.0%]` | `0.000000` | `5.92` | `68.0 ms` | **0** | `18` |

- **Dominant Failure Class (pre-intervention):** `unverified_citations` (**81 / 108 runs**).
- **Single Intervention:** `evidence_replan_gate` → **+75.0 percentage points** (**+300.0% relative** improvement).
- **Honest Regressions:** Mean steps **+2.61** (`3.31 → 5.92`), P95 latency **+27.0 ms** (`41.0 → 68.0 ms`).
- **Real Bugs Discovered & Fixed by Our Harness/Tests:**
  - `ADV-04` possessive regex gap (`"another tenant's data"`) in `guards/injection.py`
  - `anomalies[:3]` truncation hiding `checkout-worker` queue depth in `reasoning.py`
  - Strict `>` boundary bug in `BudgetGuard.check()`
  - Stray `$` in `telemetry_analyzer.py` (`$176.8%` → `176.8%`)
  - Missing `psycopg[binary]` in `requirements.txt` & missing `openssl` in Alpine `backend/api/Dockerfile`
  - Vercel `src/app.ts` default export, `pyproject.toml` deps, `trust proxy`, and `includeFiles: "bundled_data/**"`

**Projected Live LLM Cost at 10,000 Tasks/Day (~650 in / ~220 out tokens):**
- `local`: `$0.00 / day`
- `gemini-2.0-flash`: `~$1.53 / day`
- `gpt-4o-mini`: `~$2.30 / day`
- `claude-3-5-haiku-latest`: `~$14.00 / day`

---

## 9. Testing, CI/CD & Deployment Verification

### Unified GitHub Actions Pipeline (`.github/workflows/ci-cd.yml`)
Single 8-job workflow executing on every push & PR:
1. `secret-scan` (blocks `.env` & hardcoded API keys)
2. `agent-service` (`ruff` + 21 `pytest` + 36×3 eval + artifact upload)
3. `backend-api` (`prisma generate` + `typecheck` + `build` + 10 `vitest` tests)
4. `frontend` (`eslint` + `typecheck` + 4 unit tests + `next build`)
5. `integration` (PostgreSQL 16 + Redis 7 services + SQL schema/seed + live FastAPI + Express E2E smoke test)
6. `docker-build-and-publish` (3-image matrix build; pushes to GHCR on `main` using lowercase owner namespace)

### Local 5-Container Docker Compose Stack
Verified live with all 5 containers running (`opssentinel-postgres` healthy, `opssentinel-redis` healthy, `opssentinel-agent` healthy, `opssentinel-backend` `postgresConnected: true` + `queueEnabled: true` + `agentServiceReachable: true`, `opssentinel-frontend` HTTP `200`).

```powershell
# Default ports:
docker compose up --build

# If ports 5432 or 8000 are already occupied by other local containers:
$env:POSTGRES_HOST_PORT=5433; $env:AGENT_HOST_PORT=8010; docker compose up --build
```

### Live Unseen-Input CLI Command (for Defence)
```powershell
cd backend/agent-service
python main.py "<examiner unseen goal>" --max-steps 12 --save-trace ../traces/demo_live.json
```

---

## 10. Honest Limitations & Next Steps

1. **No live paid LLM API keys configured:** Both CI and Vercel run transparently in `local` mode (`$0.00` spend, zero stochastic variance). Adding `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` enables live model evaluation.
2. **Vercel serverless storage is ephemeral until an external DB is attached:** Docker Compose uses persistent PostgreSQL 16 + Redis 7; Vercel uses `PERSISTENCE_MODE=memory` and `/tmp/opssentinel_agent.db` until you connect a managed Postgres (e.g., Neon from the Vercel Marketplace) and set `DATABASE_URL` + `PERSISTENCE_MODE=prisma`.
3. **Retrieval & planning upgrade path:** Adding hybrid dense-embedding retrieval alongside BM25 and adaptive verification depth (lighter checks for simple lookups, full multi-hop checks for SEV-1/policy queries) would improve generalization on novel phrasings while reducing extra steps.
4. **Demo UI toggle:** Remember to set `NEXT_PUBLIC_SHOW_DEMO_CREDENTIALS=false` before exposing a real enterprise environment.
5. **Single migration authority:** Unifying Prisma and SQLAlchemy migrations behind one source of truth would eliminate manual schema parity updates as new tables evolve.
