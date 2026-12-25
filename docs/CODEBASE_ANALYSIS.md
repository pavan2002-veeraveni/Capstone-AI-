# Codebase Analysis

**Date:** 2026-12-25  
**Workspace:** `c:\Users\chinn\Downloads\Capstone AI`  
**Project:** OpsSentinel — Agentic Capstone Platform (Topic 13)

---

## 1. Existing Repository Inspection

### Folder Structure (Initial State)

```
c:\Users\chinn\Downloads\Capstone AI\
└── .vscode\
    └── settings.json   (261 bytes — standard files.exclude configuration)
```

No application source code, database schemas, migrations, package manifests, tests, Dockerfiles, or CI/CD workflows existed in the workspace at inspection time.

### Git Status

- The workspace directory itself did **not** contain a `.git` repository.
- A parent directory (`C:\Users\chinn\.git`) contained an unrelated git repository; therefore, an isolated git repository was initialized inside `Capstone AI/` (`git init`) to keep this capstone cleanly self-contained without touching parent files.

### Environment & Toolchain Detected

| Tool | Version / Status | Notes |
| --- | --- | --- |
| OS | Windows | PowerShell 5.1 shell |
| Node.js | `v24.13.0` | Suitable for Next.js frontend and Express/TypeScript backend |
| npm | `11.6.2` | Available globally |
| Python | `3.13.15` | Suitable for FastAPI agent service and evaluation harness |
| uv | `0.13.9` | Fast Python environment/package manager available |
| pip | `26.3` | Available |
| Docker | `29.10.2` | CLI installed (daemon status checked separately) |
| psql / redis-server | Not in PATH | Provided via Docker Compose; SQLite fallback supported for standalone local evaluation/testing when PostgreSQL is unavailable |

---

## 2. Reusable Assets & Constraints

- **Reusable code:** None — greenfield repository.
- **Architectural conflicts:** None (no legacy implementation to migrate).
- **Duplicate implementations:** None.
- **External API credentials:** No LLM API keys are hardcoded or assumed. A provider-independent LLM adapter (`openai`, `anthropic`, `gemini`, and transparent `local` reasoning engine fallback) is required so the entire system can run reproducibly on a clean machine without paid API keys while supporting live LLM providers via environment variables.
- **Local database portability:** PostgreSQL is the primary system of record (via Prisma ORM in Express and SQLAlchemy in FastAPI, deployed via Docker Compose). To ensure clean-machine automated tests (`pytest`, `evaluate_capstone.py`) also run without requiring an external PostgreSQL daemon, the Python agent runtime uses SQLAlchemy with `DATABASE_URL` supporting PostgreSQL (`postgresql+psycopg://...`) in production/Docker and SQLite (`sqlite:///...`) for local test/evaluation runs, sharing an identical schema contract with `backend/prisma/schema.prisma`.

---

## 3. Selected Domain & Agency Justification

### Domain: **OpsSentinel — Agentic Incident Response & SRE Operations Platform**

OpsSentinel assists Site Reliability Engineers (SREs) and platform teams in triaging production incidents, correlating telemetry anomalies with service topology and runbooks, verifying SLA/cost impacts, checking approval policies, and executing or proposing policy-gated remediations.

### Bundled Real Data Sources (100% Local, Verifiable, Zero Fabricated Data)

1. **Operational Knowledge Base (`backend/agent-service/app/data/knowledge_base.json`)** — Curated runbooks, post-mortems, SLA policies, service topology dependency maps, escalation procedures, and change-approval policies (RBAC/blast-radius matrix).
2. **Telemetry & Deployment Dataset (`backend/agent-service/app/data/telemetry_events.json`)** — Structured time-series operational metrics across services (`payments-api`, `auth-service`, `checkout-worker`, `postgres-primary`, `redis-cache`, `billing-scheduler`, `api-gateway`, `search-index`) covering latency (`p50`/`p95`/`p99`), error rate, CPU, memory, queue depth, DB pool saturation, cloud cost per hour, and deployment events.
3. **Incident & Remediation Store** — Persisted incidents, tickets, and pending human-confirmation actions managed via workflow tools.

### Why Agency Is Genuinely Justified Over a Deterministic Workflow

| Capability | Deterministic Baseline (`RULES` + keyword matching) | OpsSentinel Agentic System |
| --- | --- | --- |
| Indirect / paraphrased symptoms | Fails when keywords are absent | Plans retrieval with semantic/token expansion |
| Multi-hop root cause | Cannot join deploy → DB pool → downstream latency | Chains `knowledge_retrieval` → `telemetry_analyzer` → `knowledge_retrieval` |
| Quantitative SLA / cost impact | Cannot compute percentiles, deltas, or breach windows | Executes real statistical calculations on telemetry series |
| Policy-gated remediation | No awareness of irreversible action risk or blast radius | Checks policy & gates irreversible actions behind human confirmation |
| Empty / failing tool recovery | Returns default `"other"` or crashes | Replans with reformulated queries, retries transient errors, falls back cleanly |
| Prompt injection & tenant isolation | Vulnerable to embedded instructions | Input/output sanitization, scoped permissions, RBAC, audit chain |

---

## 4. Target Greenfield Architecture

Per the Topic 13 specification and supplied architecture/ER/flow diagrams, we establish:

- `frontend/` — Next.js + React + TypeScript + Tailwind CSS + TanStack Query + React Hook Form + Zod (13 enterprise dashboard pages)
- `backend/api/` — Node.js + Express.js + TypeScript + Prisma ORM + JWT + RBAC + Redis/BullMQ queue integration
- `backend/agent-service/` — Python + FastAPI + Pydantic + SQLAlchemy + Pytest (13 core agent modules, 4 validated domain tools, persistent memory, hash-chained audit, policy/safety guards, provider-independent LLM adapter)
- `backend/database/` — Reference SQL schema, migrations documentation, and seed scripts
- `backend/evaluation/` — `baseline.py`, `cases.json` (36 cases incl. 6 adversarial), `metrics.py`, `evaluate_capstone.py`, `failure_taxonomy.md`, real `results/`
- `backend/traces/` — Three full structured JSON execution traces (`run_001.json`, `run_002.json`, `run_003.json`)
- `infrastructure/` — Dockerfiles and monitoring alert configuration
- `.github/workflows/` — CI pipelines for frontend, backend, agent service, and integration
- `docs/` — Complete architectural, security, evaluation, defence, and reflection documentation
