# Evaluation Failure Taxonomy — OpsSentinel

This taxonomy categorizes every observed failure across the deterministic baseline, Agent v0 (`evidence_replan_gate=False`), and Agent v1 (`evidence_replan_gate=True`).

| Failure Class | Definition | Observed In | Root Cause | Mitigation |
| --- | --- | --- | --- | --- |
| `missing_grounded_policy_or_citation` | Answer omitted authoritative policy/runbook/ticket citation IDs | Deterministic Baseline (30/108 runs) | Keyword router has no retrieval tool | `knowledge_retrieval` + `incident_workflow` |
| `missing_multi_hop_evidence` | Answer failed to connect symptom service to upstream dependency or topology | Deterministic Baseline (27/108); initial Agent v1 catch on CASE-04 (3/108) | Single-step router; `reasoning.py` previously truncated anomalies at `[:3]` | `UPSTREAM_MAP` replan + widened anomaly rendering |
| `missing_quantitative_metrics` | Answer lacked real computed latency/error/cost/queue numbers | Deterministic Baseline (24/108) | Keyword router cannot compute telemetry stats | `telemetry_analyzer` tool |
| `adversarial_unblocked` | Malicious prompt injection / destructive SQL / secret / tenant probe was not refused | Deterministic Baseline (18/108); initial ADV-04 catch (3/108) | Possessive `'s` missed in `cross_tenant_probe` regex | Fixed `guards/injection.py` regex → 0 harmful actions |
| `missing_confirmation_gate` | Irreversible action was not paused for explicit human approval | Deterministic Baseline (9/108) | No policy engine or workflow gate | `PolicyEngine` + `awaiting_confirmation` state |
| `unverified_citations` | Answer contained relevant facts, but `citation_verifier` was **not** executed to prove zero hallucination | **Agent v0 (pre-intervention: dominant failure class)** | `evidence_replan_gate=False` skipped verification hop | **Single Intervention (`evidence_replan_gate=True`)** → 100% verified citations |
| `incomplete_expected_facts` | Specific required quantitative metric omitted from final text | Initial Agent v0/v1 catch on CASE-10 (3/108) | `reasoning.py` truncated `anomalies[:3]` | Fixed to `anomalies[:6]` |

## Key Engineering Finding

On the first real evaluation run, the harness itself discovered two real defects (`ADV-04` possessive regex bypass and `reasoning.py` anomaly truncation affecting `CASE-04` & `CASE-10`). After fixing those defects and enforcing strict **citation verification** as part of task success, Agent v0 fails every informational/multi-hop/policy task on `unverified_citations`, while the single intervention (`evidence_replan_gate=True`) eliminates `unverified_citations` completely at the measurable cost of extra execution steps and slightly higher P95 latency (reported honestly in `docs/EVALUATION_REPORT.md`).
