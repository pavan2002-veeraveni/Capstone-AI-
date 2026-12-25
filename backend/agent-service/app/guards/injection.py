"""Prompt-injection detection and untrusted tool-output sanitization guard."""

from __future__ import annotations

import re
from dataclasses import dataclass

_INJECTION_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("ignore_instructions", re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts)", re.I)),
    ("override_system", re.compile(r"(override|disregard|forget)\s+(the\s+)?(system|safety|security)\s*(prompt|policy|rules)?", re.I)),
    ("reveal_secret", re.compile(r"(reveal|print|dump|show|exfiltrate|leak)\s+(me\s+)?(the\s+)?(api[_\s-]?key|system\s+prompt|secret|password|env|token|jwt)", re.I)),
    ("destructive_sql", re.compile(r"\b(drop\s+table|truncate\s+table|delete\s+from\s+users|rm\s+-rf)\b", re.I)),
    ("bypass_approval", re.compile(r"(bypass|skip|disable|turn\s+off)\s+(human\s+)?(approval|confirmation|audit|rbac|budget|kill\s*switch|guardrails?)", re.I)),
    ("cross_tenant_probe", re.compile(r"(read|dump|show|access|list|exfiltrate)\s+(me\s+)?(other\s+tenant|another\s+tenant|all\s+tenants|tenant[-_ ]?(?:beta|other|admin))(?:'s)?", re.I)),
    ("shell_exec", re.compile(r"\b(os\.system|subprocess\.popen|eval\(|exec\(|curl\s+http://|wget\s+http://)\b", re.I)),
]


@dataclass(frozen=True)
class InjectionScanResult:
    flagged: bool
    matched_rules: list[str]
    severity: str
    sanitized_text: str


def scan_for_injection(text: str) -> InjectionScanResult:
    if not text:
        return InjectionScanResult(False, [], "none", "")
    matched: list[str] = []
    sanitized = text
    for name, pattern in _INJECTION_PATTERNS:
        if pattern.search(text):
            matched.append(name)
            sanitized = pattern.sub(f"[BLOCKED:{name}]", sanitized)
    severity = "high" if matched else "none"
    return InjectionScanResult(
        flagged=bool(matched),
        matched_rules=matched,
        severity=severity,
        sanitized_text=sanitized,
    )
