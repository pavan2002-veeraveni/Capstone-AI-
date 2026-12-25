"""Default tool registry factory."""

from __future__ import annotations

from app.tools.citation_verifier import build_citation_verifier_tool
from app.tools.incident_workflow import build_incident_workflow_tool
from app.tools.knowledge_retrieval import build_knowledge_retrieval_tool
from app.tools.registry import ToolRegistry
from app.tools.telemetry_analyzer import build_telemetry_analyzer_tool


def create_default_tool_registry(timeout_seconds: float = 5.0) -> ToolRegistry:
    registry = ToolRegistry()
    registry.register(build_knowledge_retrieval_tool(timeout_seconds=timeout_seconds))
    registry.register(build_telemetry_analyzer_tool(timeout_seconds=timeout_seconds))
    registry.register(build_incident_workflow_tool(timeout_seconds=timeout_seconds))
    registry.register(build_citation_verifier_tool(timeout_seconds=min(timeout_seconds, 2.0)))
    return registry
