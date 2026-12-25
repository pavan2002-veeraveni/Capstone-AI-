# Implementation Plan — OpsSentinel (Topic 13 Capstone)

## Guiding Principles

1. **Working, verifiable product over mockups.** Every metric, trace, evaluation result, and audit hash is computed by real code executing on real data.
2. **Honest reporting.** Local reasoning mode vs live LLM API mode is explicitly labeled; pre- and post-intervention deltas include regressions; no fabricated numbers.
3. **Zero secrets in source.** Environment-based configuration via `.env.example`.
4. **Incremental verification.** Test each layer before integrating the next.

## Phased Roadmap

| Phase | Milestone | Key Deliverables | Verification Gate |
| --- | --- | --- | --- |
| 1–2 | Analysis & Planning | `docs/CODEBASE_ANALYSIS.md`, `docs/REQUIREMENT_TRACEABILITY.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/PROPOSAL.md`, git init | Initial analysis complete |
| 3 | Architecture & Design | `docs/SYSTEM_DESIGN.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE_DESIGN.md`, `docs/API_DOCUMENTATION.md`, `docs/SECURITY.md` (with Mermaid diagrams) | All required diagrams & contracts documented |
| 4 | Database Schema & Seeds | `backend/api/prisma/schema.prisma`, SQLAlchemy models in `backend/agent-service/app/db/models.py`, reference SQL in `backend/database/schema/schema.sql`, seed scripts covering all 17 entities | Schema validation & seed execution |
| 5–7 | Python Agent Service & Tools | `backend/agent-service/app/`: 13 core modules, 4 validated domain tools, persistent memory, LLM adapter, safety/policy guards, hash-chained audit, FastAPI endpoints, CLI `main.py` | `pytest` passes all unit, tool, memory, and security control tests |
| 8 | Express Business Backend | `backend/api/src/`: Auth (JWT), RBAC, Tenants, Agent Runs, Evaluations, Budgets, Memory, Tools, Audit, Analytics, Security (kill switch), Settings, Redis/BullMQ queue worker | Type-check, build, and unit/integration tests pass |
| 9 | Next.js Enterprise Frontend | `frontend/`: 13 responsive enterprise pages using Next.js, React, TypeScript, Tailwind CSS, shadcn/ui components, TanStack Query, React Hook Form + Zod | Type-check, lint, and production build pass |
| 10 | Evaluation Harness & Single Intervention | `backend/evaluation/`: `baseline.py`, `cases.json` (36 cases incl. 6 adversarial), `metrics.py`, `evaluate_capstone.py`, `failure_taxonomy.md`, real runs (3 repeats/case) pre- and post-intervention | Saved real results in `evaluation/results/` & `backend/traces/run_001..003.json` |
| 11 | Docker, CI/CD & Documentation | `docker-compose.yml`, service Dockerfiles, `.github/workflows/*.yml`, `docs/EVALUATION_REPORT.md`, `docs/DEFENCE_GUIDE.md`, `docs/REFLECTION.md`, `README.md` | Full test suite green, clean README instructions verified |

## Risk Mitigations

- **No external LLM API key in test/defence environment:** Solved by a provider-independent `LLMAdapter` supporting `openai`, `anthropic`, `gemini`, and transparent `local` reasoning mode (default).
- **No local PostgreSQL/Redis binary installed outside Docker:** Solved by Docker Compose for full-stack PostgreSQL + Redis + BullMQ execution, plus SQLAlchemy dual-driver support (`DATABASE_URL` accepts PostgreSQL in Docker and SQLite for standalone Python pytest/evaluation).
- **Evaluation reproducibility:** Deterministic seeds and fixed local corpus ensure repeatable 3-run variance reporting; any live LLM runs also log model name, temperature, and exact token usage.

## Single Intervention Design (Task 3)

- **Baseline Agent (`v0`, `EVIDENCE_REPLAN_GATE=false`):** Standard ReAct agent that selects one primary tool per step from the initial plan and stops after the first answer synthesis.
- **Dominant Expected Failure Class:** Incomplete multi-hop evidence & ungrounded/missed indirect queries (to be verified empirically against the real `v0` run before applying the intervention!).
- **Single Intervention (`v1`, `EVIDENCE_REPLAN_GATE=true`):** Evidence-grounded replanning gate — before returning a final answer, the verifier checks whether the goal's required evidence facets (authoritative source, quantitative check when applicable, policy check for actions) are covered with verified citations; if incomplete or low-relevance, it triggers query-reformulated replanning to fill the gap.
- **Honest Regression Tracking:** We measure and report any increase in mean steps, p95 latency, or cost introduced by the intervention alongside task-success improvements.
