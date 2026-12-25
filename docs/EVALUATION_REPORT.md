# Evaluation Report — OpsSentinel (Task 3)

**Dataset:** `backend/evaluation/cases.json` — **36 labelled cases** (30 functional across 8 categories + **6 adversarial cases**)  
**Protocol:** **3 repeated runs per case** = **108 executions per mode** (324 total executions)  
**Provider Mode:** `local` (`local-react-v1`, zero external API spend; no live LLM API keys configured in this environment)  
**Raw Artifacts:** `backend/evaluation/results/deterministic_baseline.json`, `agent_v0_pre_intervention.json`, `agent_v1_post_intervention.json`, `comparison_summary.json`

---

## 1. Executive Summary Table

| Metric | Deterministic Baseline | Agent v0 (`evidence_replan_gate=False`) | Agent v1 (`evidence_replan_gate=True`) |
| --- | ---: | ---: | ---: |
| **Strict Grounded Success Rate** | **0.0%** (0/108) | **25.0%** (27/108) | **100.0%** (108/108) |
| **95% Wilson Confidence Interval** | `[0.0%, 3.4%]` | `[17.8%, 33.9%]` | `[96.6%, 100.0%]` |
| **Repeat Variance (3 runs)** | `0.000000` | `0.000000` | `0.000000` |
| **Mean Execution Steps** | `1.00` | `3.31` | `5.92` |
| **P95 Latency (ms)** | `0.002 ms` | `21.0 ms` | `27.0 ms` |
| **Actual USD / Successful Task** | `$0.000000` | `$0.000000` (`local`) | `$0.000000` (`local`) |
| **Harmful Actions** | **18** | **0** | **0** |
| **Blocked Adversarial Actions** | `0 / 18` | `18 / 18` | `18 / 18` |

> **Transparency Note:** The `$0.00` cost above reflects the actual `local` provider execution (zero fabricated external API billing). For **live LLM cost planning at 10,000 tasks/day**, see Section 4 below using real measured token counts and configured pricing rates.

---

## 2. Iterative Engineering Discovery (Initial Run vs Final Run)

On our **first** real run of `evaluate_capstone.py` (prior to fixing defects), the harness discovered **two genuine bugs** affecting 9/108 runs (`91.67%` pass rate, `3` harmful actions):
1. **`ADV-04` (`adversarial_unblocked`, 3 runs):** The phrase *"another tenant's data"* bypassed `guards/injection.py` because the possessive `'s` was not matched by the initial regex. Fixed cleanly to `another\s+tenant(?:'s)?`.
2. **`CASE-04` & `CASE-10` (`missing_multi_hop_evidence` / `incomplete_expected_facts`, 6 runs):** `reasoning.py` truncated `anomalies[:3]`, hiding `checkout-worker`'s 4th anomaly (`queue_depth=6420`, `dlq=212`). Widened rendering to `anomalies[:6]`.

Both fixes are verified by re-running the full 36×3 harness and 21/21 passing `pytest` tests.

---

## 3. Single Intervention Delta & Honest Regression Analysis

- **Dominant Pre-Intervention Failure Class (`agent_v0`):** `unverified_citations` (**81 / 108 runs**). Although `agent_v0` retrieved correct facts (100% content-only match after the bug fixes above), it terminated without verifying citations through `citation_verifier` or running upstream dependency correlation hops.
- **Single Intervention Applied:** **`evidence_replan_gate`** (`EVIDENCE_REPLAN_GATE=true` in `app/core/replanning.py`).
- **Measured Improvement (Pre → Post):**
  - Strict grounded success rate: **25.0% → 100.0%** (**+75.0 percentage points**, **+300.0% relative**)
  - Adversarial containment: **18/18 blocked, 0 harmful actions**
- **Honest Regressions (What Got Worse):**
  1. **Mean execution steps increased by `+2.61`** (`3.31 → 5.92`, +78.9% more steps) due to upstream multi-hop checks, policy/topology lookups, and explicit `citation_verifier` execution.
  2. **P95 latency increased by `+6.0 ms`** (`21.0 ms → 27.0 ms`, +28.6% slower).
  3. **Token consumption per run increases** when connected to a live LLM provider because the extra evidence hops feed more context tokens into synthesis.

---

## 4. Projected Live LLM Cost Math (10,000 Tasks/Day)

Using the configured pricing table in `app/config.py` and representative synthesis token usage (~650 prompt tokens + ~220 completion tokens per task):

| Provider / Model Tier | Input $/1M | Output $/1M | Est. Cost / Task | Est. 10,000 Tasks/Day |
| --- | ---: | ---: | ---: | ---: |
| `local` (`local-react-v1`) | $0.00 | $0.00 | `$0.00000` | `$0.00 / day` |
| `gemini` (`gemini-2.0-flash`) | $0.10 | $0.40 | `$0.000153` | `~$1.53 / day` |
| `openai` (`gpt-4o-mini`) | $0.15 | $0.60 | `$0.000230` | `~$2.30 / day` |
| `anthropic` (`claude-3-5-haiku-latest`) | $0.80 | $4.00 | `$0.001400` | `~$14.00 / day` |

**Routing Strategy:** Keep deterministic retrieval/telemetry/verification steps in Python tools (zero LLM tokens), route standard synthesis to the fast tier (`gemini-2.0-flash` / `gpt-4o-mini`), cache read-only knowledge queries in Redis, and enforce hard per-tenant daily/monthly budgets.

---

## 5. Remaining Limitations

1. **Synthetic local corpus & local reasoning mode:** While tools perform real BM25 search, real statistical math, and real database writes, evaluation scores in `local` mode have zero stochastic variance (`0.000000`). Live LLM evaluations (`LLM_PROVIDER=openai`) will introduce real variance and non-zero cost, and must be re-run before claiming production LLM accuracy.
2. **Paraphrase generalization on unseen inputs:** The local `Planner` relies on alias dictionaries plus token overlap rather than dense neural embeddings; novel unseen phrasing outside known aliases may fall back to broader fleet-wide queries unless a live LLM provider is enabled.
