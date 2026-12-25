# API Documentation — OpsSentinel

Interactive OpenAPI specifications are also exposed directly by FastAPI at `http://localhost:8000/docs` (`/openapi.json`) and Express at `http://localhost:4000/api/docs` (`/api/openapi.json`).

## 1. Express Business Backend (`http://localhost:4000`)

All protected endpoints require `Authorization: Bearer <JWT>`. Tenant context is derived exclusively from the verified JWT payload (`tenantId`), never trusted from arbitrary request bodies.

### Authentication
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | Public | Register a user within a new or existing tenant |
| POST | `/api/auth/login` | Public | Authenticate and return signed JWT + user profile |
| GET | `/api/auth/me` | JWT | Get authenticated user, tenant, roles, and permission scopes |

### Health & Monitoring
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| GET | `/health` | Public | Liveness check (`{ status: "ok", service: "opssentinel-backend" }`) |
| GET | `/ready` | Public | Readiness check (database, redis, agent-service status) |

### Dashboard & Analytics
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/analytics/dashboard` | JWT | Aggregate KPIs from real DB rows (runs, success %, avg/P95 latency, tokens, cost, tool count, budget, safety violations) |
| GET | `/api/analytics/usage` | JWT | Time-series token/cost/provider breakdown |
| GET | `/api/analytics/alerts` | JWT | Rolling-window success-rate health alert status (Stretch Task) |

### Agent Runs & Traces
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/agent-runs` | JWT (`agent:run`) | Submit a goal for agent execution (sync or async BullMQ mode) |
| GET | `/api/agent-runs` | JWT (`agent:read`) | Paginated execution history scoped to tenant |
| GET | `/api/agent-runs/:id` | JWT (`agent:read`) | Run details, status, result, confirmation prompt |
| GET | `/api/agent-runs/:id/trace` | JWT (`agent:read`) | Complete ordered step trace, tool executions, and model usage |
| POST | `/api/agent-runs/:id/confirm` | JWT (`tool:incident_workflow:irreversible`) | Approve or reject a paused irreversible workflow action |

### Tool Registry
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/tools` | JWT | List registered tools, schemas, permission scopes, timeouts, irreversibility flags |

### Persistent Memory
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/memory` | JWT | List/search tenant-isolated memories |
| POST | `/api/memory` | JWT (`memory:write`) | Add verified memory (deduplicated via SHA-256 content hash) |
| PUT | `/api/memory/:id` | JWT (`memory:write`) | Update memory content/confidence |
| DELETE | `/api/memory/:id` | JWT (`memory:write`) | Delete tenant-owned memory record |

### Evaluation Centre
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/evaluations` | JWT | List evaluation runs & metrics (real saved JSON + DB records) |
| GET | `/api/evaluations/cases` | JWT | List the 36 labelled evaluation cases (incl. adversarial flag) |
| GET | `/api/evaluations/compare` | JWT | Baseline vs Agent v0 vs Agent v1 comparison + regression deltas |
| POST | `/api/evaluations/run` | JWT (`eval:run`) | Trigger a fresh evaluation run via the Python agent service |

### Budgets, Security, Audit & Settings
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/budgets` | JWT | Current tenant budget limits, daily/monthly spend |
| PUT | `/api/budgets` | JWT (`budget:manage`) | Update tenant budget limits and alert threshold |
| GET | `/api/security/overview` | JWT | Control-to-test matrix, RBAC permissions, kill switch status |
| POST | `/api/security/kill-switch` | JWT (`admin:kill_switch`) | Engage or disengage global/tenant kill switch |
| GET | `/api/audit` | JWT (`audit:read`) | Paginated hash-chained audit events for tenant |
| GET | `/api/audit/verify` | JWT (`audit:read`) | Recompute SHA-256 chain across all events and report integrity status |
| GET | `/api/settings` | JWT | Retrieve tenant & system settings (`max_steps`, default provider, intervention flag) |
| PUT | `/api/settings` | JWT (`settings:manage`) | Update allowed settings |

## 2. Python Agent Service (`http://localhost:8000`)

Internal calls from Express include `x-internal-service-key` when `INTERNAL_SERVICE_SECRET` is configured.

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/health` | Liveness check |
| GET | `/ready` | Readiness check (DB + tools + corpus loaded) |
| GET | `/metrics` | Lightweight Prometheus-compatible / JSON metrics |
| POST | `/agent/execute` | Execute a goal through the full ReAct loop with guards |
| POST | `/agent/confirm` | Resume a paused run after human confirmation/rejection |
| GET | `/tools` | Tool registry definitions with JSON Schemas |
| GET | `/memory/{tenant_id}` | List tenant-scoped memories |
| POST | `/memory` | Store memory with dedup hash |
| GET | `/audit/verify` | Verify SHA-256 audit chain integrity |
| POST | `/security/kill-switch` | Toggle kill switch state |
| GET | `/traces/{run_id}` | Export structured JSON trace for a run |
