"""FastAPI endpoint smoke tests using TestClient."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app


def test_health_and_ready_endpoints():
    with TestClient(app) as client:
        r_health = client.get("/health")
        assert r_health.status_code == 200
        assert r_health.json()["status"] == "ok"

        r_ready = client.get("/ready")
        assert r_ready.status_code == 200
        assert r_ready.json()["tools_registered"] == 4

        r_tools = client.get("/tools")
        assert r_tools.status_code == 200
        names = {t["name"] for t in r_tools.json()["tools"]}
        assert names == {"knowledge_retrieval", "telemetry_analyzer", "incident_workflow", "citation_verifier"}


def test_execute_and_verify_audit_via_api():
    with TestClient(app) as client:
        r_exec = client.post(
            "/agent/execute",
            json={
                "goal": "Diagnose auth-service login latency spikes and redis-cache eviction",
                "tenant_id": "tenant-api-test",
                "user_id": "user-api-test",
                "roles": ["sre_operator"],
            },
        )
        assert r_exec.status_code == 200
        data = r_exec.json()
        assert data["ok"] is True
        assert data["verified"] is True

        r_trace = client.get(f"/traces/{data['run_id']}", params={"tenant_id": "tenant-api-test"})
        assert r_trace.status_code == 200
        assert len(r_trace.json()["trace"]) >= 3

        r_audit = client.get("/audit/verify", params={"tenant_id": "tenant-api-test"})
        assert r_audit.status_code == 200
        assert r_audit.json()["valid"] is True
