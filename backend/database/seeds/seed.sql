-- OpsSentinel Reference Seed Data (PostgreSQL)
-- Passwords should be provisioned via backend/prisma/seed.ts (bcrypt hashed).
-- This SQL file seeds structural roles, permissions, tenants, budgets, and global settings.

INSERT INTO tenants (id, slug, name, status) VALUES
  ('tenant-demo', 'demo', 'Acme Cloud SRE (Demo)', 'active'),
  ('tenant-beta', 'beta', 'Northwind FinTech Ops', 'active')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO roles (id, name, description) VALUES
  ('role-admin', 'admin', 'Full platform administration, kill switch, budgets, audit verification'),
  ('role-sre', 'sre_operator', 'Execute agent runs, inspect telemetry, propose and confirm remediations'),
  ('role-analyst', 'analyst', 'Read-only investigations, telemetry analysis, evaluations'),
  ('role-viewer', 'viewer', 'Read-only access to dashboards and historical traces')
ON CONFLICT (name) DO NOTHING;

INSERT INTO permissions (id, code, description) VALUES
  ('perm-agent-run', 'agent:run', 'Submit goals for autonomous agent execution'),
  ('perm-agent-read', 'agent:read', 'View agent runs and execution traces'),
  ('perm-t-kb', 'tool:knowledge_retrieval', 'Query runbooks, post-mortems, topology, and policies'),
  ('perm-t-tel', 'tool:telemetry_analyzer', 'Execute quantitative analysis on telemetry metrics'),
  ('perm-t-wf', 'tool:incident_workflow', 'Create incident tickets and propose safe remediations'),
  ('perm-t-wf-irr', 'tool:incident_workflow:irreversible', 'Approve or execute irreversible production actions'),
  ('perm-t-cit', 'tool:citation_verifier', 'Verify generated citations against observed tool outputs'),
  ('perm-mem-write', 'memory:write', 'Create, update, or delete persistent tenant memories'),
  ('perm-eval-run', 'eval:run', 'Execute benchmark evaluation suites'),
  ('perm-budget-mgr', 'budget:manage', 'Configure per-tenant spend caps and alert thresholds'),
  ('perm-audit-read', 'audit:read', 'Read and verify hash-chained audit logs'),
  ('perm-kill-switch', 'admin:kill_switch', 'Engage or disengage global or tenant kill switch'),
  ('perm-settings-mgr', 'settings:manage', 'Update system and tenant configuration settings')
ON CONFLICT (code) DO NOTHING;

INSERT INTO budgets (id, tenant_id, daily_limit_usd, monthly_limit_usd, spent_today_usd, spent_month_usd, alert_threshold_pct) VALUES
  ('budget-demo', 'tenant-demo', 5.00, 50.00, 0.00, 0.00, 80.0),
  ('budget-beta', 'tenant-beta', 2.00, 20.00, 0.00, 0.00, 80.0)
ON CONFLICT (tenant_id) DO NOTHING;

INSERT INTO system_settings (id, tenant_id, setting_key, setting_value_json, updated_by) VALUES
  ('setting-global-ks', NULL, 'kill_switch', '{"engaged": false, "reason": null}', 'system'),
  ('setting-global-maxsteps', NULL, 'max_steps', '{"value": 12}', 'system'),
  ('setting-global-intervention', NULL, 'evidence_replan_gate', '{"enabled": true}', 'system')
ON CONFLICT (tenant_id, setting_key) DO NOTHING;
