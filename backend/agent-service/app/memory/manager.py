"""3-tier MemoryManager separating short-term state, run observations, and tenant-isolated persistent memory."""

from __future__ import annotations

import hashlib
import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.db.models import AgentMemory


def _hash_content(subject_key: str, content: str) -> str:
    norm = f"{subject_key.strip().lower()}::{' '.join(content.strip().lower().split())}"
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()


class ShortTermState:
    """Ephemeral in-run working state (cleared when run ends)."""

    def __init__(self) -> None:
        self.observations: list[dict[str, Any]] = []
        self.citations: list[str] = []
        self.services_seen: set[str] = set()
        self.replans: int = 0
        self.safety_flags: list[str] = []

    def add_observation(self, tool_name: str, summary: dict[str, Any], citations: list[str]) -> None:
        self.observations.append({"tool": tool_name, "data": summary})
        for c in citations:
            if c not in self.citations:
                self.citations.append(c)


class MemoryManager:
    """Persistent PostgreSQL/SQLite memory store with strict tenant isolation & deduplication."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def store(
        self,
        *,
        tenant_id: str,
        subject_key: str,
        content: str,
        memory_type: str = "task_summary",
        user_id: str | None = None,
        run_id: str | None = None,
        source_citation: str | None = None,
        confidence: float = 0.9,
        verified_only: bool = True,
    ) -> AgentMemory | None:
        if memory_type not in {"observation", "task_summary", "verified_fact"}:
            raise ValueError(f"Unsupported memory_type: {memory_type}")
        if verified_only and confidence < 0.6:
            return None

        c_hash = _hash_content(subject_key, content)
        existing = (
            self.db.query(AgentMemory)
            .filter(AgentMemory.tenant_id == tenant_id, AgentMemory.content_hash == c_hash)
            .first()
        )
        if existing:
            existing.access_count += 1
            existing.confidence = max(existing.confidence, confidence)
            existing.last_accessed_at = datetime.now(timezone.utc)
            self.db.flush()
            return existing

        mem = AgentMemory(
            id=f"mem-{uuid.uuid4().hex[:12]}",
            tenant_id=tenant_id,
            user_id=user_id,
            run_id=run_id,
            memory_type=memory_type,
            subject_key=subject_key.strip().lower(),
            content=content.strip(),
            content_hash=c_hash,
            source_citation=source_citation,
            confidence=confidence,
            access_count=0,
        )
        self.db.add(mem)
        self.db.flush()
        return mem

    def retrieve(self, *, tenant_id: str, query: str, limit: int = 3) -> list[dict[str, Any]]:
        """Retrieve relevant tenant-scoped memories; strictly prevents cross-tenant leakage."""
        rows = (
            self.db.query(AgentMemory)
            .filter(AgentMemory.tenant_id == tenant_id)
            .order_by(AgentMemory.updated_at.desc())
            .limit(100)
            .all()
        )
        q_tokens = {tok for tok in query.lower().replace("-", " ").split() if len(tok) > 2}
        scored: list[tuple[int, AgentMemory]] = []
        for r in rows:
            hay = f"{r.subject_key} {r.content} {r.source_citation or ''}".lower()
            overlap = sum(1 for tok in q_tokens if tok in hay)
            if overlap > 0:
                scored.append((overlap, r))
        scored.sort(key=lambda item: (item[0], item[1].confidence), reverse=True)

        now = datetime.now(timezone.utc)
        results: list[dict[str, Any]] = []
        for _score, r in scored[:limit]:
            r.access_count += 1
            r.last_accessed_at = now
            results.append(
                {
                    "id": r.id,
                    "subject_key": r.subject_key,
                    "memory_type": r.memory_type,
                    "content": r.content,
                    "source_citation": r.source_citation,
                    "confidence": r.confidence,
                }
            )
        self.db.flush()
        return results

    def list_memories(self, tenant_id: str, limit: int = 50) -> list[AgentMemory]:
        return (
            self.db.query(AgentMemory)
            .filter(AgentMemory.tenant_id == tenant_id)
            .order_by(AgentMemory.updated_at.desc())
            .limit(limit)
            .all()
        )
