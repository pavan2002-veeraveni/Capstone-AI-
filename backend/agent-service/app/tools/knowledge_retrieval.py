"""Tool 1: Real BM25-inspired knowledge retrieval over runbooks, post-mortems, topology, and policies."""

from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from app.tools.registry import ToolDefinition

DATA_PATH = Path(__file__).resolve().parent.parent / "data" / "knowledge_base.json"

_STOP_WORDS = {
    "the", "and", "for", "with", "that", "this", "what", "how", "why", "from", "are", "was",
    "were", "have", "has", "had", "into", "about", "our", "your", "when", "where", "which",
    "can", "will", "should", "could", "would", "please", "tell", "show", "check", "find",
    "investigate", "look", "need", "help", "over", "after", "before", "been", "does",
}


def _tokenize(text: str) -> list[str]:
    tokens = re.findall(r"[a-z0-9][a-z0-9\-_.]*", text.lower())
    return [t for t in tokens if len(t) > 1 and t not in _STOP_WORDS]


class KnowledgeRetrievalInput(BaseModel):
    query: str = Field(min_length=2, max_length=400, description="Search query for operational knowledge")
    doc_type: str | None = Field(
        default=None, description="Optional filter: runbook, postmortem, topology, or policy"
    )
    service: str | None = Field(default=None, description="Optional service filter")
    top_k: int = Field(default=3, ge=1, le=8, description="Max number of documents to return")


class KnowledgeHit(BaseModel):
    id: str
    type: str
    service: str
    title: str
    score: float
    excerpt: str
    owner: str
    sla_tier: str


class KnowledgeRetrievalOutput(BaseModel):
    query: str
    total_matches: int
    hits: list[KnowledgeHit]
    citations: list[str]


_KB_CACHE: list[dict[str, Any]] | None = None


def load_knowledge_base() -> list[dict[str, Any]]:
    global _KB_CACHE
    if _KB_CACHE is None:
        _KB_CACHE = json.loads(DATA_PATH.read_text(encoding="utf-8"))
    return _KB_CACHE


def _search_kb(params: KnowledgeRetrievalInput, _ctx: dict[str, Any]) -> dict[str, Any]:
    docs = load_knowledge_base()
    if params.doc_type:
        docs = [d for d in docs if d["type"].lower() == params.doc_type.lower()]
    if params.service:
        docs = [d for d in docs if d["service"].lower() in {params.service.lower(), "platform", "governance"}]

    query_tokens = _tokenize(params.query)
    if not query_tokens or not docs:
        return {"query": params.query, "total_matches": 0, "hits": [], "citations": []}

    # Build lightweight BM25 scoring across title, tags, service, and content.
    doc_tokens_list: list[list[str]] = []
    df: Counter[str] = Counter()
    for d in docs:
        combined = f"{d['id']} {d['title']} {d['service']} {' '.join(d['tags'])} {d['tags']} {d['content']}"
        toks = _tokenize(combined)
        doc_tokens_list.append(toks)
        for t in set(toks):
            df[t] += 1

    n_docs = len(docs)
    avgdl = sum(len(t) for t in doc_tokens_list) / max(n_docs, 1)
    k1, b = 1.4, 0.75

    scored: list[tuple[float, dict[str, Any]]] = []
    for d, toks in zip(docs, doc_tokens_list, strict=True):
        tf = Counter(toks)
        dl = len(toks)
        score = 0.0
        for qt in set(query_tokens):
            freq = tf.get(qt, 0)
            # Also allow partial prefix/substring match against tags & service names.
            if freq == 0:
                if any(qt in tag.lower() or tag.lower() in qt for tag in d["tags"]):
                    freq = 1
            if freq == 0:
                continue
            idf = math.log((n_docs - df.get(qt, 0) + 0.5) / (df.get(qt, 0) + 0.5) + 1.0)
            denom = freq + k1 * (1.0 - b + b * (dl / max(avgdl, 1.0)))
            score += idf * ((freq * (k1 + 1.0)) / denom)
            if qt == d["service"].lower() or qt == d["id"].lower():
                score += 2.2
        if score > 0:
            scored.append((round(score, 4), d))

    scored.sort(key=lambda item: item[0], reverse=True)
    top_items = scored[: params.top_k]
    hits = [
        KnowledgeHit(
            id=d["id"],
            type=d["type"],
            service=d["service"],
            title=d["title"],
            score=s,
            excerpt=d["content"],
            owner=d["owner"],
            sla_tier=d["sla_tier"],
        ).model_dump()
        for s, d in top_items
    ]
    citations = [h["id"] for h in hits]
    return {
        "query": params.query,
        "total_matches": len(scored),
        "hits": hits,
        "citations": citations,
    }


def build_knowledge_retrieval_tool(timeout_seconds: float = 5.0) -> ToolDefinition:
    return ToolDefinition(
        name="knowledge_retrieval",
        description="Search operational runbooks, post-mortems, topology maps, SLA policies, and escalation procedures using BM25 ranking.",
        category="retrieval",
        input_model=KnowledgeRetrievalInput,
        output_model=KnowledgeRetrievalOutput,
        handler=_search_kb,
        permission_scope="tool:knowledge_retrieval",
        timeout_seconds=timeout_seconds,
        is_irreversible=False,
    )
