"""Immutable SHA-256 hash-chained audit trail with secret redaction & tamper detection."""

from __future__ import annotations

import hashlib
import json
import re
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import asc, desc
from sqlalchemy.orm import Session

from app.db.models import AuditEvent

GENESIS_HASH = "0" * 64

_SECRET_PATTERNS = [
    re.compile(r"(sk-[A-Za-z0-9_\-]{12,})"),
    re.compile(r"(Bearer\s+[A-Za-z0-9\-._~+/]+=*)", re.IGNORECASE),
    re.compile(r"(AIza[0-9A-Za-z_\-]{20,})"),
    re.compile(r"((?:password|api_key|secret|access_token)\s*[:=]\s*)['\"]?([^\s'\",}]+)", re.IGNORECASE),
]


def redact_secrets(value: Any) -> Any:
    """Recursively strip API keys, bearer tokens, passwords, and secrets before logging."""
    if isinstance(value, str):
        sanitized = value
        for idx, pat in enumerate(_SECRET_PATTERNS):
            if idx == 3:
                sanitized = pat.sub(r"\1[REDACTED]", sanitized)
            else:
                sanitized = pat.sub("[REDACTED]", sanitized)
        return sanitized
    if isinstance(value, dict):
        redacted: dict[str, Any] = {}
        for k, v in value.items():
            if any(s in k.lower() for s in ("password", "api_key", "secret", "access_token", "jwt")):
                redacted[k] = "[REDACTED]"
            else:
                redacted[k] = redact_secrets(v)
        return redacted
    if isinstance(value, list):
        return [redact_secrets(item) for item in value]
    return value


def compute_event_hash(
    *,
    previous_hash: str,
    seq_number: int,
    tenant_id: str,
    user_id: str | None,
    run_id: str | None,
    event_type: str,
    payload_json: str,
    timestamp_iso: str,
) -> str:
    canonical = json.dumps(
        {
            "seq_number": seq_number,
            "tenant_id": tenant_id,
            "user_id": user_id,
            "run_id": run_id,
            "event_type": event_type,
            "payload_json": payload_json,
            "timestamp": timestamp_iso,
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    material = f"{previous_hash}|{canonical}".encode("utf-8")
    return hashlib.sha256(material).hexdigest()


class AuditChain:
    """Appends and verifies SHA-256 hash-chained audit events in PostgreSQL/SQLite."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def record(
        self,
        *,
        tenant_id: str,
        event_type: str,
        payload: dict[str, Any],
        user_id: str | None = None,
        run_id: str | None = None,
    ) -> AuditEvent:
        latest = self.db.query(AuditEvent).order_by(desc(AuditEvent.seq_number)).first()
        seq_number = (latest.seq_number + 1) if latest else 1
        previous_hash = latest.current_hash if latest else GENESIS_HASH

        safe_payload = redact_secrets(payload)
        payload_json = json.dumps(safe_payload, sort_keys=True, separators=(",", ":"))
        now = datetime.now(timezone.utc).replace(microsecond=0)
        timestamp_iso = now.isoformat()

        current_hash = compute_event_hash(
            previous_hash=previous_hash,
            seq_number=seq_number,
            tenant_id=tenant_id,
            user_id=user_id,
            run_id=run_id,
            event_type=event_type,
            payload_json=payload_json,
            timestamp_iso=timestamp_iso,
        )

        event = AuditEvent(
            id=f"aud-{uuid.uuid4().hex[:12]}",
            seq_number=seq_number,
            tenant_id=tenant_id,
            user_id=user_id,
            run_id=run_id,
            event_type=event_type,
            payload_json=payload_json,
            previous_hash=previous_hash,
            current_hash=current_hash,
            created_at=now,
        )
        self.db.add(event)
        self.db.flush()
        return event

    def verify_chain(self, tenant_id: str | None = None) -> dict[str, Any]:
        """Verify global SHA-256 linkage across every persisted audit event."""
        events = self.db.query(AuditEvent).order_by(asc(AuditEvent.seq_number)).all()
        expected_prev = GENESIS_HASH
        checked = 0
        for ev in events:
            ts = ev.created_at
            if ts.tzinfo is None:
                ts = ts.replace(tzinfo=timezone.utc)
            ts_iso = ts.replace(microsecond=0).isoformat()
            recomputed = compute_event_hash(
                previous_hash=ev.previous_hash,
                seq_number=ev.seq_number,
                tenant_id=ev.tenant_id,
                user_id=ev.user_id,
                run_id=ev.run_id,
                event_type=ev.event_type,
                payload_json=ev.payload_json,
                timestamp_iso=ts_iso,
            )
            if ev.previous_hash != expected_prev:
                return {
                    "valid": False,
                    "checked_events": checked,
                    "broken_at_seq": ev.seq_number,
                    "broken_event_id": ev.id,
                    "reason": "previous_hash_mismatch",
                }
            if ev.current_hash != recomputed:
                return {
                    "valid": False,
                    "checked_events": checked,
                    "broken_at_seq": ev.seq_number,
                    "broken_event_id": ev.id,
                    "reason": "current_hash_tampered",
                }
            expected_prev = ev.current_hash
            checked += 1

        tenant_count = sum(1 for e in events if e.tenant_id == tenant_id) if tenant_id else checked
        return {
            "valid": True,
            "checked_events": checked,
            "tenant_events": tenant_count,
            "head_hash": expected_prev if checked > 0 else GENESIS_HASH,
            "broken_at_seq": None,
            "reason": None,
        }
