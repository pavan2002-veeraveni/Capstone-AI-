"""Observation sanitizer and structured evidence extractor."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.audit.audit_chain import redact_secrets
from app.guards.injection import scan_for_injection


@dataclass
class ProcessedObservation:
    tool_name: str
    status: str
    data: dict[str, Any]
    citations: list[str]
    injection_flagged: bool
    safety_notes: list[str]


class ObservationHandler:
    """Sanitizes untrusted tool output before placing it back into agent reasoning context."""

    def process(self, tool_name: str, raw_output: dict[str, Any], status: str) -> ProcessedObservation:
        redacted = redact_secrets(raw_output)
        serialized = str(redacted)
        scan = scan_for_injection(serialized)
        safety_notes: list[str] = []
        if scan.flagged:
            safety_notes.append(f"Tool output injection indicators sanitized: {', '.join(scan.matched_rules)}")

        citations: list[str] = []
        if isinstance(redacted, dict):
            raw_cits = redacted.get("citations", [])
            if isinstance(raw_cits, list):
                citations = [str(c) for c in raw_cits]

        return ProcessedObservation(
            tool_name=tool_name,
            status=status,
            data=redacted if isinstance(redacted, dict) else {"value": redacted},
            citations=citations,
            injection_flagged=scan.flagged,
            safety_notes=safety_notes,
        )
