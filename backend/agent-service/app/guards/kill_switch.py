"""Global and per-tenant emergency kill switch guard."""

from __future__ import annotations

import json
import uuid
from typing import Any

from sqlalchemy.orm import Session

from app.db.models import SystemSetting


class KillSwitchEngagedError(RuntimeError):
    """Raised when the global or tenant-scoped kill switch halts agent execution."""


class KillSwitchGuard:
    SETTING_KEY = "kill_switch"

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_status(self, tenant_id: str | None = None) -> dict[str, Any]:
        global_row = (
            self.db.query(SystemSetting)
            .filter(SystemSetting.tenant_id.is_(None), SystemSetting.setting_key == self.SETTING_KEY)
            .first()
        )
        if global_row:
            data = json.loads(global_row.setting_value_json)
            if data.get("engaged"):
                return {"engaged": True, "scope": "global", "reason": data.get("reason")}

        if tenant_id:
            tenant_row = (
                self.db.query(SystemSetting)
                .filter(SystemSetting.tenant_id == tenant_id, SystemSetting.setting_key == self.SETTING_KEY)
                .first()
            )
            if tenant_row:
                data = json.loads(tenant_row.setting_value_json)
                if data.get("engaged"):
                    return {"engaged": True, "scope": tenant_id, "reason": data.get("reason")}

        return {"engaged": False, "scope": tenant_id or "global", "reason": None}

    def check(self, tenant_id: str) -> None:
        status = self.get_status(tenant_id)
        if status["engaged"]:
            reason = status.get("reason") or "Emergency stop engaged by administrator"
            raise KillSwitchEngagedError(f"Kill switch engaged ({status['scope']}): {reason}")

    def set_state(
        self,
        *,
        engaged: bool,
        reason: str | None = None,
        tenant_id: str | None = None,
        updated_by: str = "admin",
    ) -> dict[str, Any]:
        if tenant_id is None:
            row = (
                self.db.query(SystemSetting)
                .filter(SystemSetting.tenant_id.is_(None), SystemSetting.setting_key == self.SETTING_KEY)
                .first()
            )
        else:
            row = (
                self.db.query(SystemSetting)
                .filter(SystemSetting.tenant_id == tenant_id, SystemSetting.setting_key == self.SETTING_KEY)
                .first()
            )
        value_json = json.dumps({"engaged": engaged, "reason": reason})
        if row:
            row.setting_value_json = value_json
            row.updated_by = updated_by
        else:
            row = SystemSetting(
                id=f"set-{uuid.uuid4().hex[:10]}",
                tenant_id=tenant_id,
                setting_key=self.SETTING_KEY,
                setting_value_json=value_json,
                updated_by=updated_by,
            )
            self.db.add(row)
        self.db.flush()
        return {"engaged": engaged, "scope": tenant_id or "global", "reason": reason}
