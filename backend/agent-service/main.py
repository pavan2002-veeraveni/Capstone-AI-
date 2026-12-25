"""CLI entry point for OpsSentinel Capstone Agent (extends Topic 13 starter main.py)."""

from __future__ import annotations

import argparse
import json
import uuid
from pathlib import Path

from dotenv import load_dotenv

from app.config import get_settings
from app.core.controller import AgentController
from app.db.session import DatabaseManager
from app.tracing.trace_manager import TraceManager

ROLE = (
    "You are OpsSentinel, the capstone SRE agent. Plan before acting, use validated tools "
    "for every fact, cite your sources, enforce safety controls, and stop as soon as the goal is satisfied."
)


def main() -> None:
    load_dotenv()
    ap = argparse.ArgumentParser(description="Run OpsSentinel agent on a goal")
    ap.add_argument("goal", help="Natural-language SRE goal for the agent")
    ap.add_argument("--tenant", default="tenant-demo", help="Tenant ID")
    ap.add_argument("--user", default="user-cli", help="User ID")
    ap.add_argument("--role", default="sre_operator", help="RBAC role")
    ap.add_argument("--max-steps", type=int, default=12, help="Maximum execution steps (default: 12)")
    ap.add_argument("--no-intervention", action="store_true", help="Disable evidence_replan_gate (Agent v0)")
    ap.add_argument("--provider", default=None, help="LLM provider: local | openai | anthropic | gemini")
    ap.add_argument("--db-url", default=None, help="Override AGENT_DATABASE_URL")
    ap.add_argument("--save-trace", default=None, help="Optional path to save structured JSON trace")
    args = ap.parse_args()

    settings = get_settings()
    db_manager = DatabaseManager(args.db_url or settings.database_url)
    db_manager.init_db()
    run_id = f"run-{uuid.uuid4().hex[:8]}"

    with db_manager.session() as db:
        db_manager.ensure_tenant_and_user(db, args.tenant, args.user)
        controller = AgentController(db, settings=settings)
        result = controller.execute(
            goal=args.goal,
            tenant_id=args.tenant,
            user_id=args.user,
            roles=[args.role],
            max_steps=args.max_steps,
            intervention_enabled=not args.no_intervention,
            provider=args.provider,
            run_id=run_id,
        )

    if args.save_trace:
        TraceManager.save_trace_file(Path(args.save_trace), result)

    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
