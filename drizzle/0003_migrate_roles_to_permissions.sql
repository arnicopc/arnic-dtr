-- Converts role-based access into permission grants. Safe to run more than once.
-- 1. The first superuser: the seeded "admin" account, otherwise the oldest active administrator.
UPDATE "user" SET is_superuser = true
WHERE NOT EXISTS (SELECT 1 FROM "user" WHERE is_superuser AND active)
  AND id = (
    SELECT id FROM "user"
    WHERE role = 'admin' AND active
    ORDER BY (username = 'admin') DESC, created_at ASC
    LIMIT 1
  );
--> statement-breakpoint
-- 2. Managers keep exactly what they had: the Manager preset at each workplace they managed.
INSERT INTO permission_grants (user_id, permission, workplace_id, granted_by, reason)
SELECT mw.manager_id, p.permission, mw.workplace_id, su.id, 'Migrated from role'
FROM manager_workplaces mw
JOIN "user" u ON u.id = mw.manager_id AND u.role = 'manager'
CROSS JOIN (VALUES ('oversight.view'), ('flags.decide'), ('corrections.decide'), ('evidence.view'),
                   ('duty.manage'), ('temp.manage'), ('sessions.verify')) AS p(permission)
CROSS JOIN LATERAL (SELECT id FROM "user" WHERE is_superuser AND active ORDER BY created_at LIMIT 1) su
WHERE su.id <> mw.manager_id
  AND NOT EXISTS (
    SELECT 1 FROM permission_grants g
    WHERE g.user_id = mw.manager_id AND g.permission = p.permission
      AND g.workplace_id = mw.workplace_id AND g.revoked_at IS NULL
  );
--> statement-breakpoint
-- 3. Other administrators keep account administration and the all-workplace view they had.
INSERT INTO permission_grants (user_id, permission, workplace_id, granted_by, reason)
SELECT u.id, p.permission, NULL, su.id, 'Migrated from role'
FROM "user" u
CROSS JOIN (VALUES ('users.manage'), ('workplaces.manage'), ('settings.manage'), ('privacy.manage'),
                   ('oversight.view')) AS p(permission)
CROSS JOIN LATERAL (SELECT id FROM "user" WHERE is_superuser AND active ORDER BY created_at LIMIT 1) su
WHERE u.role = 'admin' AND NOT u.is_superuser AND su.id <> u.id
  AND NOT EXISTS (
    SELECT 1 FROM permission_grants g
    WHERE g.user_id = u.id AND g.permission = p.permission
      AND g.workplace_id IS NULL AND g.revoked_at IS NULL
  );
