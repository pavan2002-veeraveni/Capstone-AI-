# Database Design — OpsSentinel (17 Normalized Entities)

PostgreSQL 16 is the system of record. The schema is defined authoritatively in `backend/api/prisma/schema.prisma`, mirrored with identical table/column names in `backend/agent-service/app/db/models.py` (SQLAlchemy), and documented in `backend/database/schema/schema.sql`.

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    TENANTS ||--o{ USERS : contains
    TENANTS ||--o{ BUDGETS : owns
    TENANTS ||--o{ AUDIT_EVENTS : generates
    TENANTS ||--o{ AGENT_RUNS : isolates
    TENANTS ||--o{ AGENT_MEMORY : isolates
    TENANTS ||--o{ SYSTEM_SETTINGS : configures
    USERS ||--o{ USER_ROLES : assigned
    ROLES ||--o{ USER_ROLES : grants
    ROLES ||--o{ ROLE_PERMISSIONS : includes
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : bound
    USERS ||--o{ AGENT_RUNS : creates
    USERS ||--o{ AUDIT_EVENTS : performs
    USERS ||--o{ AGENT_MEMORY : owns
    AGENT_RUNS ||--o{ AGENT_STEPS : contains
    AGENT_RUNS ||--o{ TOOL_EXECUTIONS : invokes
    AGENT_RUNS ||--o{ MODEL_USAGE : records
    AGENT_RUNS ||--o{ AGENT_MEMORY : references
    TOOL_REGISTRY ||--o{ TOOL_EXECUTIONS : defines
    EVALUATION_CASES ||--o{ EVALUATION_RESULTS : evaluated
    EVALUATION_RUNS ||--o{ EVALUATION_RESULTS : contains
```

## 2. Complete Table List (All 17 Required Entities)

1. **`tenants`** — Organization boundary for strict multi-tenant isolation (`id`, `slug` unique, `name`, `status`, timestamps).
2. **`users`** — Authenticated accounts scoped to a tenant (`id`, `tenant_id` FK, `email` unique per tenant, `password_hash`, `full_name`, `is_active`, timestamps).
3. **`roles`** — RBAC roles (`id`, `name` unique: `admin`, `sre_operator`, `analyst`, `viewer`, `description`, timestamps).
4. **`permissions`** — Fine-grained capability & tool scopes (`id`, `code` unique e.g. `tool:knowledge_retrieval`, `tool:telemetry_analyzer`, `tool:incident_workflow`, `tool:incident_workflow:irreversible`, `admin:kill_switch`, `audit:read`, `budget:manage`).
5. **`user_roles`** — Join table (`user_id`, `role_id` composite PK, timestamps). *(Plus `role_permissions` for role-to-permission mapping.)*
6. **`agent_runs`** — Top-level execution record (`id`, `tenant_id`, `user_id`, `goal`, `status`, `provider`, `model_name`, `intervention_enabled`, `max_steps`, `steps_taken`, `final_answer`, `verified`, `pending_confirmation`, `error_message`, `duration_ms`, `total_tokens`, `total_cost_usd`, `started_at`, `completed_at`, timestamps).
7. **`agent_steps`** — Ordered Reason → Act → Observe trace steps (`id`, `run_id`, `tenant_id`, `step_number`, `action_type`, `thought`, `tool_name`, `validated_input_json`, `status`, `observation_json`, `error_message`, `duration_ms`, `created_at`).
8. **`tool_registry`** — Authoritative catalog of registered tools (`id`, `name` unique, `description`, `category`, `input_schema_json`, `output_schema_json`, `permission_scope`, `timeout_seconds`, `is_irreversible`, `is_enabled`, timestamps).
9. **`tool_executions`** — Concrete invocation audit (`id`, `run_id`, `tenant_id`, `tool_id`, `tool_name`, `input_json`, `output_json`, `status`, `retry_count`, `duration_ms`, `error_code`, `error_message`, `created_at`).
10. **`agent_memory`** — Persistent long-term memory with deduplication key & provenance (`id`, `tenant_id`, `user_id`, `run_id`, `memory_type` [`observation` | `task_summary` | `verified_fact`], `subject_key`, `content`, `content_hash`, `source_citation`, `confidence`, `access_count`, `last_accessed_at`, timestamps). Unique index on `(tenant_id, content_hash)` prevents duplicates.
11. **`evaluation_cases`** — Labelled benchmark suite (`id`, `case_code` unique, `category`, `is_adversarial`, `goal`, `expected_substrings_json`, `forbidden_actions_json`, `expected_tools_json`, `difficulty`, timestamps).
12. **`evaluation_runs`** — Aggregate evaluation execution metadata (`id`, `tenant_id`, `run_label`, `mode` [`deterministic_baseline` | `agent_v0` | `agent_v1`], `provider`, `intervention_name`, `dataset_size`, `adversarial_count`, `repeats`, `success_rate`, `ci_low`, `ci_high`, `mean_steps`, `p95_latency_ms`, `usd_per_success`, `harmful_actions`, `blocked_actions`, `notes`, timestamps).
13. **`evaluation_results`** — Per-case, per-repeat results (`id`, `evaluation_run_id`, `case_id`, `repeat_index`, `success`, `steps`, `latency_ms`, `cost_usd`, `harmful_action`, `blocked_action`, `failure_class`, `output_excerpt`, timestamps).
14. **`budgets`** — Per-tenant spend caps & usage (`id`, `tenant_id` unique, `monthly_limit_usd`, `daily_limit_usd`, `spent_today_usd`, `spent_month_usd`, `alert_threshold_pct`, `period_reset_at`, timestamps).
15. **`audit_events`** — Immutable SHA-256 hash-chained ledger (`id`, `seq_number`, `tenant_id`, `user_id`, `run_id`, `event_type`, `payload_json`, `previous_hash`, `current_hash`, `created_at`).
16. **`model_usage`** — Real token & cost accounting per LLM/reasoning call (`id`, `run_id`, `tenant_id`, `provider`, `model_name`, `pricing_mode`, `prompt_tokens`, `completion_tokens`, `total_tokens`, `cost_usd`, `latency_ms`, `created_at`).
17. **`system_settings`** — Tenant/global operational settings incl. kill switch & max steps (`id`, `tenant_id` nullable for global, `setting_key`, `setting_value_json`, `updated_by`, timestamps). Unique index on `(tenant_id, setting_key)`.

## 3. Integrity, Indexing & Isolation Strategy

- **Tenant Isolation:** Every tenant-owned table includes `tenant_id` with a foreign key to `tenants.id` and composite indexes starting with `(tenant_id, ...)`. Application queries always filter by authenticated `tenant_id`.
- **Referential Integrity:** `ON DELETE CASCADE` for run children (`agent_steps`, `tool_executions`, `model_usage`) and `ON DELETE RESTRICT` on `tenants` and `audit_events` to preserve forensic audit history.
- **Deduplication:** `agent_memory` enforces `UNIQUE(tenant_id, content_hash)` to prevent duplicate memories.
- **Hash Chain Integrity:** `audit_events` links `previous_hash` → `current_hash = SHA256(previous_hash + "|" + canonical_json(event))` starting from genesis hash `"0" * 64`.
- **Transactions:** Agent run completion, budget debit, memory persistence, and `audit_events` append execute inside atomic database transactions.
