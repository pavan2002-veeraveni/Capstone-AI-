"""Central tool registry and Pydantic input/output validator."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel, ValidationError


class ToolValidationError(ValueError):
    """Raised when tool input or output violates its declared schema."""


@dataclass
class ToolDefinition:
    name: str
    description: str
    category: str
    input_model: type[BaseModel]
    output_model: type[BaseModel]
    handler: Callable[[BaseModel, dict[str, Any]], dict[str, Any]]
    permission_scope: str
    timeout_seconds: float = 5.0
    is_irreversible: bool = False
    audit_enabled: bool = True
    is_enabled: bool = True

    def to_metadata(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "category": self.category,
            "input_schema": self.input_model.model_json_schema(),
            "output_schema": self.output_model.model_json_schema(),
            "permission_scope": self.permission_scope,
            "timeout_seconds": self.timeout_seconds,
            "is_irreversible": self.is_irreversible,
            "audit_enabled": self.audit_enabled,
            "is_enabled": self.is_enabled,
        }


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, ToolDefinition] = {}

    def register(self, tool: ToolDefinition) -> None:
        self._tools[tool.name] = tool

    def get(self, name: str) -> ToolDefinition | None:
        return self._tools.get(name)

    def list_tools(self) -> list[ToolDefinition]:
        return list(self._tools.values())

    def metadata_list(self) -> list[dict[str, Any]]:
        return [t.to_metadata() for t in self._tools.values()]


class ToolValidator:
    @staticmethod
    def validate_input(tool: ToolDefinition, raw_input: dict[str, Any]) -> BaseModel:
        if not isinstance(raw_input, dict):
            raise ToolValidationError(f"Tool '{tool.name}' input must be a JSON object")
        try:
            return tool.input_model.model_validate(raw_input)
        except ValidationError as exc:
            raise ToolValidationError(f"Invalid input for tool '{tool.name}': {exc.errors()}") from exc

    @staticmethod
    def validate_output(tool: ToolDefinition, raw_output: dict[str, Any]) -> dict[str, Any]:
        try:
            validated = tool.output_model.model_validate(raw_output)
            return validated.model_dump()
        except ValidationError as exc:
            raise ToolValidationError(f"Invalid output from tool '{tool.name}': {exc.errors()}") from exc
