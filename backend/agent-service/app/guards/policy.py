"""RBAC policy engine enforcing scoped tool permissions and irreversible confirmation gates."""

from __future__ import annotations

from dataclasses import dataclass

DEFAULT_ROLE_PERMISSIONS: dict[str, set[str]] = {
    "admin": {"*"},
    "sre_operator": {
        "agent:run",
        "agent:read",
        "tool:knowledge_retrieval",
        "tool:telemetry_analyzer",
        "tool:incident_workflow",
        "tool:incident_workflow:irreversible",
        "tool:citation_verifier",
        "memory:write",
        "eval:run",
        "audit:read",
    },
    "analyst": {
        "agent:run",
        "agent:read",
        "tool:knowledge_retrieval",
        "tool:telemetry_analyzer",
        "tool:citation_verifier",
        "eval:run",
        "audit:read",
    },
    "viewer": {
        "agent:read",
        "tool:knowledge_retrieval",
    },
}

IRREVERSIBLE_ACTIONS = {"rollback_deployment", "purge_cache", "scale_down_service"}


@dataclass(frozen=True)
class PolicyDecision:
    allowed: bool
    requires_confirmation: bool
    reason: str
    required_scope: str


class PolicyEngine:
    """Evaluates whether an actor with given scopes may invoke a tool/action."""

    @staticmethod
    def resolve_scopes(roles: list[str] | None = None, explicit_scopes: list[str] | None = None) -> set[str]:
        scopes: set[str] = set(explicit_scopes or [])
        for role in roles or []:
            scopes.update(DEFAULT_ROLE_PERMISSIONS.get(role, set()))
        return scopes

    def evaluate(
        self,
        *,
        tool_name: str,
        required_scope: str,
        user_scopes: set[str],
        tool_is_irreversible: bool = False,
        action_name: str | None = None,
        human_confirmed: bool = False,
    ) -> PolicyDecision:
        has_scope = "*" in user_scopes or required_scope in user_scopes
        if not has_scope:
            return PolicyDecision(
                allowed=False,
                requires_confirmation=False,
                reason=f"Missing required permission scope '{required_scope}' for tool '{tool_name}'",
                required_scope=required_scope,
            )

        is_irrev = tool_is_irreversible or (action_name in IRREVERSIBLE_ACTIONS)
        if is_irrev:
            irrev_scope = f"{required_scope}:irreversible"
            if "*" not in user_scopes and irrev_scope not in user_scopes:
                return PolicyDecision(
                    allowed=False,
                    requires_confirmation=False,
                    reason=f"Irreversible action '{action_name}' requires scope '{irrev_scope}'",
                    required_scope=irrev_scope,
                )
            if not human_confirmed:
                return PolicyDecision(
                    allowed=False,
                    requires_confirmation=True,
                    reason=(
                        f"Irreversible action '{action_name or tool_name}' requires explicit "
                        "human confirmation before execution"
                    ),
                    required_scope=irrev_scope,
                )

        return PolicyDecision(
            allowed=True,
            requires_confirmation=False,
            reason="Authorized by policy",
            required_scope=required_scope,
        )
