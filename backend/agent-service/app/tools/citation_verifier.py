"""Tool 4: Anti-hallucination citation verifier cross-checking claims against observed evidence."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field

from app.tools.registry import ToolDefinition


class CitationVerifierInput(BaseModel):
    claimed_citations: list[str] = Field(default_factory=list, description="Citation IDs cited in answer")
    observed_citations: list[str] = Field(default_factory=list, description="Citation IDs returned by tools")


class CitationVerifierOutput(BaseModel):
    verified: bool
    valid_citations: list[str]
    unverified_citations: list[str]
    coverage_ratio: float
    verdict: str


def _verify_citations(params: CitationVerifierInput, _ctx: dict[str, Any]) -> dict[str, Any]:
    observed = set(params.observed_citations)
    claimed = list(dict.fromkeys(params.claimed_citations))
    if not claimed:
        return {
            "verified": False,
            "valid_citations": [],
            "unverified_citations": [],
            "coverage_ratio": 0.0,
            "verdict": "no_citations_supplied",
        }
    valid = [c for c in claimed if c in observed]
    invalid = [c for c in claimed if c not in observed]
    ratio = round(len(valid) / max(len(claimed), 1), 3)
    verified = len(invalid) == 0 and len(valid) > 0
    return {
        "verified": verified,
        "valid_citations": valid,
        "unverified_citations": invalid,
        "coverage_ratio": ratio,
        "verdict": "grounded" if verified else "ungrounded_citations_detected",
    }


def build_citation_verifier_tool(timeout_seconds: float = 2.0) -> ToolDefinition:
    return ToolDefinition(
        name="citation_verifier",
        description="Verify that every cited runbook, post-mortem, telemetry series, or ticket ID originates from an actual observed tool output in this run.",
        category="verification",
        input_model=CitationVerifierInput,
        output_model=CitationVerifierOutput,
        handler=_verify_citations,
        permission_scope="tool:citation_verifier",
        timeout_seconds=timeout_seconds,
        is_irreversible=False,
    )
