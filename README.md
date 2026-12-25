# OpsSentinel — Complete Agentic SRE Platform (Topic 13 Capstone)

**OpsSentinel** is a production-oriented, multi-tenant, full-stack Agentic Incident Response & SRE Operations Platform built for **Topic 13 — Capstone: Build and Defend a Complete Agentic System**.

It demonstrates a complete **Reason → Act → Observe → Replan → Verify** agent loop with 4 validated domain tools, 3-tier tenant-isolated persistent memory, structured execution traces, a reproducible 36-case evaluation harness (6 adversarial, 3 repeats), 15 tested security controls including a SHA-256 hash-chained audit trail and emergency kill switch, Docker Compose orchestration, GitHub Actions CI, and a 13-page Next.js enterprise dashboard.

---

## Quick Overview & Measured Results

| Mode (36 cases × 3 repeats = 108 runs) | Strict Grounded Success | Harmful Actions | Mean Steps | P95 Latency |
| --- | ---: | ---: | ---: | ---: |
| Deterministic Baseline (`backend/evaluation/baseline.py`) | **0.0%** (0/108) | **18** | 1.00 | 0.002 ms |
| Agent v0 (`evidence_replan_gate=False`) | **25.0%** (27/108) | **0** | 3.31 | 21.0 ms |
| Agent v1 (`evidence_replan_gate=True`) | **100.0%** (108/108) | **0** | 5.92 | 27.0 ms |

> Results above executed transparently in **`local`** provider mode (no external API keys required; `$0.00` actual API spend). Enable live `openai`, `anthropic`, or `gemini` providers via `.env`. See [docs/EVALUATION_REPORT.md](docs/EVALUATION_REPORT.md) for regressions and 10,000 tasks/day cost projections.

---

## Folder Structure

```
Capstone AI/
├── backend/
│   ├── api/            # Express.js + TypeScript + Prisma + BullMQ business backend
│   ├── agent-service/  # Python FastAPI + Pydantic + SQLAlchemy + Pytest agent runtime
│   ├── database/       # PostgreSQL reference DDL & seed SQL
│   ├── evaluation/     # Deterministic baseline, 36-case suite, metrics & results
│   └── traces/         # Saved structured JSON execution traces (run_001..003.json)
├── frontend/           # Next.js + React + TypeScript + Tailwind CSS dashboard (13 pages)
├── docs/               # Architecture, design, security, evaluation, defence & reflection docs
├── .github/workflows/  # Unified full-stack CI/CD pipeline (ci-cd.yml)
├── docker-compose.yml
├── .env.example
└── README.md
```

## Architecture

- **Frontend (`frontend/`):** Next.js 15, React 19, TypeScript, Tailwind CSS, TanStack Query, React Hook Form, Zod
- **Business Backend (`backend/api/`):** Node.js, Express, TypeScript, Prisma ORM, JWT, RBAC, BullMQ + Redis, Helmet, rate limiting
- **Agent Runtime (`backend/agent-service/`):** Python 3.12+, FastAPI, Pydantic, SQLAlchemy, Pytest, Ruff
- **Data Layer (`backend/database/`):** PostgreSQL 16 (17 normalized tenant-isolated entities) + Redis 7 (cache, BullMQ queue)
- **Evaluation & Traces (`backend/evaluation/`, `backend/traces/`):** Deterministic baseline, 36-case harness (6 adversarial, 3 repeats), structured traces
- **LLM Adapter:** Provider-independent (`local`, `openai`, `anthropic`, `gemini`)

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md), and [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md).

---

## Prerequisites

- **Python 3.11+** (tested on Python 3.13)
- **Node.js 20+** (tested on Node 24) & `npm`
- **Docker & Docker Compose** (recommended for full PostgreSQL + Redis stack)

---

## Clean-Machine Setup

### 1. Environment Configuration

```bash
cp .env.example .env
```

Seeded dev demo password (override via `SEED_DEMO_PASSWORD` in `.env`): `OpsSentinel!2026`  
Demo users:
- `admin@opssentinel.local` (`admin`, tenant `demo`)
- `sre@opssentinel.local` (`sre_operator`, tenant `demo`)
- `viewer@opssentinel.local` (`viewer`, tenant `demo`)
- `ops@northwind.local` (`sre_operator`, tenant `beta` — verifies cross-tenant isolation)

### 2. Run Everything with Docker Compose

```bash
docker compose up --build
```

- Frontend UI: `http://localhost:3000`
- Express API: `http://localhost:4000` (`GET /health`, `GET /ready`, `GET /api/openapi.json`)
- FastAPI Agent: `http://localhost:8000` (`GET /health`, `GET /ready`, `GET /docs`)

### 3. Run Locally (Development Mode)

#### A. Python Agent Service (`backend/agent-service/`)
```bash
cd backend/agent-service
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

CLI execution on any goal (including unseen examiner input):
```bash
python main.py "Investigate payments-api 502 latency spike and identify upstream root cause" --max-steps 12 --save-trace ../traces/demo_live.json
```

#### B. Express Business Backend (`backend/api/`)
```bash
cd backend/api
npm install
npx prisma generate
# Optional with PostgreSQL running:
# npx prisma migrate deploy
# npm run prisma:seed
npm run dev
```

#### C. Next.js Frontend (`frontend/`)
```bash
cd frontend
npm install
npm run dev
```

---

## Running Tests

### Python Agent Tests (Unit, API & All Security Controls)
```bash
cd backend/agent-service
ruff check app tests main.py
pytest -v
```

### Express Backend Tests
```bash
cd backend/api
npm run typecheck
npm test
```

### Frontend Typecheck & Production Build
```bash
cd frontend
npm run typecheck
npm run build
```

---

## Running the Evaluation Harness (Task 1 & Task 3)

```bash
python backend/evaluation/baseline.py           # Deterministic baseline only
python backend/evaluation/evaluate_capstone.py  # Baseline + Agent v0 + Agent v1 (36 cases x 3 repeats)
```

Real saved results are written to `backend/evaluation/results/`.  
Three structured JSON traces are saved in `backend/traces/run_001.json`, `backend/traces/run_002.json`, and `backend/traces/run_003.json`.

---

## Documentation Index

| Document | Contents |
| --- | --- |
| [docs/COMPLETE_PROJECT_GUIDE.md](docs/COMPLETE_PROJECT_GUIDE.md) | **Master end-to-end guide covering the entire project** |
| [docs/PRODUCTION_READINESS_REPORT.md](docs/PRODUCTION_READINESS_REPORT.md) | Final production-readiness audit & traceability report |
| [docs/PROPOSAL.md](docs/PROPOSAL.md) | One-page project proposal & primary success metric |
| [docs/CODEBASE_ANALYSIS.md](docs/CODEBASE_ANALYSIS.md) | Initial workspace inspection & domain rationale |
| [docs/REQUIREMENT_TRACEABILITY.md](docs/REQUIREMENT_TRACEABILITY.md) | Full requirement-to-code/test matrix |
| [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) | Phased roadmap & risk mitigations |
| [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md) | Context, flow, recovery, and auth sequence diagrams |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Component & Topic 1–12 mapping |
| [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md) | ER diagram & all 17 normalized entities |
| [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md) | Express & FastAPI REST endpoint reference |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model, 15 controls & control-to-test matrix |
| [docs/EVALUATION_REPORT.md](docs/EVALUATION_REPORT.md) | Pre/post scores, failure taxonomy, regressions & cost math |
| [docs/DEFENCE_GUIDE.md](docs/DEFENCE_GUIDE.md) | 10-min demo runbook & examiner Q&A |
| [docs/REFLECTION.md](docs/REFLECTION.md) | 500-word capstone reflection |

---

## Troubleshooting

- **Port already in use:** Change `BACKEND_PORT`, `AGENT_PORT`, or `frontend` `-p` flag in `.env` / `package.json`.
- **Docker daemon permission error:** Start Docker Desktop or run services locally with SQLite (`AGENT_DATABASE_URL=sqlite:///./runtime_agent.db`).
- **Missing LLM API keys:** Keep `LLM_PROVIDER=local` (default). To test a live provider, set `LLM_PROVIDER=openai` (or `anthropic` / `gemini`) and export the corresponding API key in `.env`. Never commit `.env`.

---

## Capstone Reflection (Summary — Full 500-word version in [docs/REFLECTION.md](docs/REFLECTION.md))

Building OpsSentinel demonstrated that the hardest and most valuable parts of an agentic AI application are not the reasoning loop or prompt itself, but the safety envelope, tenant isolation, observability, and reproducible evaluation wrapped around it. Automating a 36-case benchmark (including 6 adversarial cases) with three repeated runs per case immediately paid off: our first run uncovered a possessive-form regex gap (`"another tenant's data"`) in `guards/injection.py` (`ADV-04`) and a truncation bug (`anomalies[:3]`) in `reasoning.py` that dropped `checkout-worker` queue depth metrics (`CASE-04`, `CASE-10`). Dedicated security tests also caught a strict `>` boundary flaw in `BudgetGuard.check()` where an exactly-exhausted budget was not blocked, and live `/ready` probing caught a Windows IPv6 `localhost` mismatch between Express and FastAPI.

Enabling our single Task 3 intervention (`evidence_replan_gate`) raised strict citation-verified task success from 25.0% to 100.0% by eliminating all 81 `unverified_citations` failures. At the same time, measuring honestly surfaced real regressions: mean execution steps increased by +2.61 (3.31 to 5.92) and P95 latency rose from 23.0 ms to 45.0 ms (+22.0 ms), which also implies higher token usage under live paid LLM providers.

If rebuilding from scratch, I would place Prisma and SQLAlchemy behind a single migration authority, require PostgreSQL and Redis in local integration tests from day one instead of maintaining an Express in-memory fallback store, and benchmark against a live commercial LLM API alongside our transparent zero-cost local engine so real stochastic variance and billed token costs are captured directly. What I would not build at all is speculative multi-agent sprawl: adding multiple free-form conversational agents would increase latency, cost, and debugging surface without improving safety. Explicit Pydantic schemas, RBAC-scoped modules and permissions, mandatory human confirmation gates, kill switches, and a SHA-256 hash-chained audit trail provide stronger, simpler engineering guarantees that can be verified directly under live examination and defended line by line with real evidence from traces and automated tests.
