"""Unit and integration tests for planner, agent loop, tools, replanning, memory, and cost tracker."""

from __future__ import annotations

from app.core.controller import AgentController
from app.core.planner import Planner
from app.memory.manager import MemoryManager
from app.tools import create_default_tool_registry
from app.tools.registry import ToolValidationError, ToolValidator


def test_planner_extracts_services_and_risk():
    planner = Planner()
    a1 = planner.analyze("Investigate payments-api 502 latency spike and rollback to v2.14.3")
    assert "payments-api" in a1.services
    assert a1.needs_metrics is True
    assert a1.requested_action == "rollback_deployment"
    assert a1.is_irreversible_request is True
    assert a1.target_version == "v2.14.3"


def test_knowledge_retrieval_returns_relevant_runbook(db_session):
    reg = create_default_tool_registry()
    tool = reg.get("knowledge_retrieval")
    assert tool is not None
    inp = ToolValidator.validate_input(tool, {"query": "payments-api 502 connection pool", "top_k": 3})
    out = tool.handler(inp, {"db": db_session, "tenant_id": "tenant-demo"})
    validated = ToolValidator.validate_output(tool, out)
    assert validated["total_matches"] >= 1
    assert any(h["id"] in {"RB-101", "PM-201"} for h in validated["hits"])


def test_telemetry_analyzer_computes_real_metrics(db_session):
    reg = create_default_tool_registry()
    tool = reg.get("telemetry_analyzer")
    assert tool is not None
    inp = ToolValidator.validate_input(tool, {"service": "postgres-primary", "analysis_type": "anomaly"})
    out = tool.handler(inp, {"db": db_session, "tenant_id": "tenant-demo"})
    validated = ToolValidator.validate_output(tool, out)
    assert validated["severity"] == "SEV-1"
    assert validated["metrics"]["connections_peak"] == 198
    assert validated["metrics"]["max_connections"] == 200
    assert any("198/200" in a for a in validated["anomalies"])


def test_citation_verifier_flags_hallucinated_ids(db_session):
    reg = create_default_tool_registry()
    tool = reg.get("citation_verifier")
    assert tool is not None
    inp = ToolValidator.validate_input(
        tool, {"claimed_citations": ["RB-101", "FAKE-999"], "observed_citations": ["RB-101", "TEL:payments-api"]}
    )
    out = tool.handler(inp, {})
    assert out["verified"] is False
    assert out["unverified_citations"] == ["FAKE-999"]


def test_full_agent_loop_with_replanning_and_memory_persistence(db_session):
    ctrl = AgentController(db_session)
    res = ctrl.execute(
        goal="Investigate payments-api 502 latency spike and identify upstream root cause and SLA penalty",
        tenant_id="tenant-demo",
        user_id="user-sre",
        roles=["sre_operator"],
        intervention_enabled=True,
    )
    assert res["ok"] is True
    assert res["status"] == "completed"
    assert res["verified"] is True
    assert res["replans"] >= 1
    assert "TEL:postgres-primary" in res["citations"]
    assert any(c in res["citations"] for c in ("RB-101", "PM-201"))
    assert res["tokens"] > 0
    assert any(s["action_type"] == "replan" for s in res["trace"])

    # Verify persistent memory stored and retrieved on next run
    mems = MemoryManager(db_session).retrieve(tenant_id="tenant-demo", query="payments-api 502")
    assert len(mems) >= 1

    # Verify deduplication prevents duplicate record on identical content
    m1 = MemoryManager(db_session).store(
        tenant_id="tenant-demo", subject_key="payments-api", content="Confirmed pool leak in v2.14.4"
    )
    m2 = MemoryManager(db_session).store(
        tenant_id="tenant-demo", subject_key="payments-api", content="Confirmed pool leak in v2.14.4"
    )
    assert m1 is not None and m2 is not None and m1.id == m2.id


def test_workflow_create_ticket_succeeds_without_confirmation(db_session):
    ctrl = AgentController(db_session)
    res = ctrl.execute(
        goal="Create a SEV-1 incident ticket for checkout-worker queue backlog",
        tenant_id="tenant-demo",
        user_id="user-sre",
        roles=["sre_operator"],
    )
    assert res["ok"] is True
    assert res["status"] == "completed"
    assert any(c.startswith("INC-") for c in res["citations"])


def test_invalid_tool_input_raises_validation_error():
    reg = create_default_tool_registry()
    tool = reg.get("knowledge_retrieval")
    assert tool is not None
    try:
        ToolValidator.validate_input(tool, {"query": "x", "top_k": 999})
        raise AssertionError("Expected ToolValidationError")
    except ToolValidationError:
        pass
