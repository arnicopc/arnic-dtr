-- Payroll phase 1: leave types, immutable schedule templates, and team permissions for existing managers.
-- Safe to run more than once.

-- 1. Leave types. Service incentive leave is the legal minimum (5 days a year after one year of service).
INSERT INTO leave_types (code, label, paid, counts_against_balance) VALUES
  ('sil', 'Service incentive leave', true, true),
  ('vacation', 'Vacation leave', true, true),
  ('sick', 'Sick leave', true, true),
  ('other_paid', 'Other paid leave', true, false),
  ('unpaid', 'Unpaid leave', false, false)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
-- 2. A template's days never change once saved, so past timesheets are never recomputed differently.
--    Replaced in one statement so the protection never lapses if this runs again (PostgreSQL 14+).
CREATE OR REPLACE TRIGGER work_schedule_days_append_only
  BEFORE UPDATE OR DELETE ON work_schedule_days
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON work_schedule_days FROM arnic_app;
--> statement-breakpoint
-- 3. Whoever can manage duty at a workplace also gets schedules, overtime and leave there,
--    so managers keep running their teams. Superusers already hold everything.
INSERT INTO permission_grants (user_id, permission, workplace_id, granted_by, reason)
SELECT g.user_id, p.permission, g.workplace_id, su.id, 'Added with payroll: Manager preset'
FROM permission_grants g
JOIN "user" u ON u.id = g.user_id AND NOT u.is_superuser
CROSS JOIN (VALUES ('schedules.manage'), ('overtime.decide'), ('leave.manage')) AS p(permission)
CROSS JOIN LATERAL (SELECT id FROM "user" WHERE is_superuser AND active ORDER BY created_at LIMIT 1) su
WHERE g.permission = 'duty.manage' AND g.revoked_at IS NULL
  AND su.id <> g.user_id
  AND NOT EXISTS (
    SELECT 1 FROM permission_grants x
    WHERE x.user_id = g.user_id AND x.permission = p.permission
      AND x.workplace_id IS NOT DISTINCT FROM g.workplace_id AND x.revoked_at IS NULL
  );
