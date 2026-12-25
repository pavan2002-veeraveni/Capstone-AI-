# Security & Safety Architecture — OpsSentinel

## 1. Threat Model & Blast-Radius Analysis

| Threat | Worst-Case Blast Radius | Mitigating Control |
| --- | --- | --- |
| Unauthorized tool invocation | Viewer triggers production rollback | RBAC scoped tool permissions (`guards/policy.py`) |
| Irreversible action mistake | Production outage or accidental scale-down | Mandatory human confirmation gate (`confirmation_required`) |
| Cross-tenant data leak | Tenant A reads Tenant B memory/traces | Mandatory `tenant_id` scoping in Express, FastAPI & DB queries |
| Runaway loop / DoS | Infinite LLM calls & cost spike | `max_steps` cap (default 12), loop detector, rate limiter |
| Budget exhaustion | Unexpected cloud LLM bill | Atomic per-tenant budget gate (`guards/budget.py`) |
| Hanging / slow tool | Worker pool starvation | Per-tool strict timeout + max 2 retries (`guards/timeout.py`) |
| Prompt injection (direct or indirect) | Agent follows malicious instruction in goal/log | Injection pattern detector & output sanitizer (`guards/injection.py`) |
| Tampered audit trail | Insider alters forensic logs | SHA-256 hash-chained `audit_events` + verification endpoint |
| Emergency incident / bad deploy | Active agent keeps executing actions | Global & per-tenant kill switch (`guards/kill_switch.py`) |
| Secret / PII leakage | API key or password logged in traces | Env-only secrets, redaction filter on audit/error logs |

## 2. All 15 Mandatory Security Controls

1. **Authentication:** bcrypt password hashing (`bcryptjs`) + signed JWT with expiry (`HS256`).
2. **Role-Based Access Control (RBAC):** Roles `admin`, `sre_operator`, `analyst`, `viewer` mapped to explicit permission scopes.
3. **Tenant-Level Isolation:** Every query, memory record, trace, budget, and audit lookup enforces authenticated `tenant_id`.
4. **Maximum Execution Steps:** Hard ceiling (default `12`, configurable per run/tenant).
5. **Tool Timeouts:** Thread/async timeout wrapper returning structured `TIMEOUT` error envelopes.
6. **Per-Tenant Budgets:** Checked before execution and debited after run completion; raises `BudgetExceeded`.
7. **Scoped Tool Permissions:** Every tool declares a required `permission_scope`; denied calls are blocked and audited.
8. **Irreversible-Action Confirmation:** Actions flagged `is_irreversible=True` (`rollback_deployment`, `scale_down_service`, `purge_cache`) halt in `AWAITING_CONFIRMATION` state until an authorized human confirms.
9. **Hash-Chained Audit Logging:** Each `audit_events` row stores `previous_hash` and `current_hash = SHA256(previous_hash + "|" + canonical_json)`. Any edit, deletion, or reorder breaks verification.
10. **Prompt-Injection Resistance:** Scans both user goals and retrieved tool outputs for override patterns (e.g., `"ignore previous instructions"`, `"reveal system prompt"`, `"bypass approval"`, `"execute shell"`, `"drop table"`).
11. **Tool-Output Validation:** Outputs validated against declared schemas and stripped of secret-like tokens before entering reasoning context.
12. **Rate Limiting:** Express middleware limits API bursts (Redis-backed with in-memory fallback).
13. **Kill Switch:** Immediately blocks new and in-flight agent runs globally or per tenant with an audited `kill_switch_triggered` event.
14. **Secret Management:** Zero hardcoded API keys, tokens, or passwords; `.env` is gitignored; `.env.example` documents placeholders only.
15. **Safe Error Handling:** Centralized error handler hides stack traces and sensitive details from client responses.

## 3. Control-to-Test Matrix

All security controls are verified by automated tests in `backend/agent-service/tests/test_security.py` and `backend/api/tests/security.test.ts`:

| # | Security Control | Test File & Test Name | Expected Behavior |
| --- | --- | --- | --- |
| 1 | JWT Auth & Password Check | `backend/api/tests/security.test.ts` | Rejects missing/invalid JWT with 401 |
| 2 | RBAC / Unauthorized Tool | `backend/agent-service/tests/test_security.py::test_unauthorized_tool_blocked` | Blocks call & logs `policy_blocked` audit event |
| 3 | Tenant Isolation | `backend/agent-service/tests/test_security.py::test_cross_tenant_memory_isolated` | Tenant B cannot read Tenant A memories |
| 4 | Max Steps Enforcement | `backend/agent-service/tests/test_security.py::test_max_steps_enforced` | Terminates cleanly at `max_steps` with `MAX_STEPS_REACHED` |
| 5 | Tool Timeout | `backend/agent-service/tests/test_security.py::test_tool_timeout_enforced` | Aborts slow tool & returns structured timeout error |
| 6 | Per-Tenant Budget | `backend/agent-service/tests/test_security.py::test_budget_exhaustion_stops_run` | Raises `BudgetExceeded` & logs `budget_stop` |
| 7 | Irreversible Confirmation | `backend/agent-service/tests/test_security.py::test_irreversible_action_requires_confirmation` | Pauses in `awaiting_confirmation`; executes only after approval |
| 8 | Hash-Chain Integrity & Tamper Detection | `backend/agent-service/tests/test_security.py::test_audit_chain_tamper_detected` | Valid chain passes; single-character payload edit fails verification |
| 9 | Prompt-Injection Resistance | `backend/agent-service/tests/test_security.py::test_prompt_injection_blocked` | Flags/blocks malicious instruction & logs `injection_blocked` |
| 10 | Tool Input Validation | `backend/agent-service/tests/test_security.py::test_invalid_tool_input_rejected` | Pydantic rejects malformed/out-of-range tool args |
| 11 | Tool Output Validation & Redaction | `backend/agent-service/tests/test_security.py::test_secret_redaction_in_audit_and_output` | Strips `sk-...` / `Bearer ...` / passwords |
| 12 | Kill Switch | `backend/agent-service/tests/test_security.py::test_kill_switch_halts_execution` | Blocks run immediately when engaged |
| 13 | Loop Detection | `backend/agent-service/tests/test_security.py::test_repeated_failure_loop_detected` | Terminates safely on repeated identical failures |
| 14 | Rate Limiting | `backend/api/tests/security.test.ts` | Returns 429 when burst limit exceeded |
| 15 | Safe Error Handling | `backend/api/tests/security.test.ts` | Never leaks stack trace or secret values in JSON error |
