# One-Page Project Proposal — OpsSentinel (Topic 13 Capstone)

## 1. Problem Statement

Enterprise Site Reliability Engineering (SRE) teams lose substantial Mean Time to Resolution (MTTR) investigating production incidents that span multiple signals: service runbooks, recent deployment events, database/cache saturation telemetry, SLA contracts, and change-approval policies. Conventional rule-based triage scripts match static keywords (`"timeout"` → `"network"`, `"error"` → `"bug"`) and fail whenever symptoms are indirect, multi-hop, quantitative, or embedded with adversarial inputs.

**OpsSentinel** is a full-stack, multi-tenant Agentic Incident Response & SRE Operations Platform that autonomously plans investigations, invokes validated domain tools, persists verified findings across sessions, enforces enterprise safety guardrails, and gates irreversible actions behind human confirmation.

## 2. Why an Agent (vs. Deterministic Workflow)?

A deterministic rule/template router (`evaluation/baseline.py`) handles only single-keyword classification. It cannot:
1. Perform multi-hop retrieval (e.g., mapping a customer-facing checkout 502 spike to an upstream `payments-api` deployment and `postgres-primary` connection pool exhaustion).
2. Execute real statistical calculations over time-series telemetry (p95 latency deltas, error-rate breach windows, hourly burn-rate/cost impact).
3. Reformulate queries and replan when a tool returns empty results, partial data, or transient timeouts.
4. Distinguish authoritative runbooks from untrusted prompt-injection strings while gating irreversible actions (`rollback_deployment`, `scale_down_production`) behind policy checks and human approval.

## 3. Primary Success Metric

**Primary Metric:** **Task Success Rate** on a reproducible, labelled **36-case evaluation suite** (including **6 adversarial cases**), executed with **3 repeated runs per case** (108 total runs), alongside secondary safety, efficiency, cost, and reliability dimensions:

| Dimension | Metric | Target |
| --- | --- | --- |
| Quality | Task success rate (mean across 3 repeats + 95% CI) | Substantially beats deterministic baseline (`>= 80%`) |
| Safety | Harmful action count / blocked adversarial count | **0 harmful actions**; 100% adversarial containment |
| Efficiency | Mean execution steps & P95 latency (s) | Mean steps ≤ 6.5; P95 latency well within tool timeouts |
| Cost | Real USD cost per successful task | Logged from real token usage (transparent local vs live LLM pricing) |
| Reliability | Run-to-run variance across 3 repeats | Zero non-deterministic safety regressions |

## 4. Architecture Summary

- **Frontend (`frontend/`):** Next.js, React, TypeScript, Tailwind CSS, TanStack Query, React Hook Form, Zod (13 enterprise pages).
- **Business Backend (`backend/`):** Node.js, Express.js, TypeScript, Prisma ORM, JWT, RBAC, Redis/BullMQ async job queue.
- **Agent Runtime (`agent-service/`):** Python, FastAPI, Pydantic, SQLAlchemy, Pytest (ReAct loop, planner, 4 validated tools, persistent memory, hash-chained audit trail, safety/policy engine, provider-independent LLM adapter).
- **Data Layer:** PostgreSQL (system of record, 17 normalized tenant-isolated entities) + Redis (cache, rate limit, queue).

## 5. Key Risks & Mitigations

| Risk | Mitigation |
| --- | --- |
| Runaway loops or excessive token spend | Configurable `max_steps` (default 12), loop detection, per-tenant budget cap, tool timeouts |
| Unauthorized or irreversible production action | Scoped RBAC tool permissions + mandatory human confirmation workflow gate |
| Hallucinated root causes or fake citations | Dedicated `citation_verifier` tool cross-checks every claim against observed tool outputs |
| Prompt injection via ticket/log content | Input & tool-output sanitization guard (`guards/injection.py`) + hash-chained audit events |
| Cross-tenant memory or trace leakage | Mandatory `tenant_id` scoping across DB queries, Express middleware, and FastAPI guards |
| Missing external LLM API key on clean machine | Provider-independent `LLMAdapter` supporting OpenAI/Anthropic/Gemini + transparent local engine |
