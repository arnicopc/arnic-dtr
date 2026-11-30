## 1. Data model and migration

- [x] 1.1 Add `user.is_superuser` and the `permission_grants` table with check constraints and the partial unique index (Drizzle schema plus generated migration)
- [x] 1.2 Write the data migration: Manager preset from `manager_workplaces`, Administrator preset plus `oversight.view` for admins, first superuser
- [x] 1.3 Integration tests: constraints (organisation-wide scope, revocation completeness, no self-grant row), and migrated managers having identical effective access

## 2. Authorisation core

- [x] 2.1 Permission catalogue and presets in `src/lib/permissions-catalogue.ts`
- [x] 2.2 `loadAccess()`, `can()`, `scopeOf()` and `pageScope()` in `src/server/access.ts`; load access with the actor in `requireActor()` and `pageActor()`
- [x] 2.3 Replace role checks in `policies.ts` with `can()`, keeping all self-checks; replace `isManagerOf`, `managerWorkplaceIds` and `viewScopeWorkplaceIds` with `scopeOf()`/`pageScope()`
- [x] 2.4 Two-factor requirement covers superusers and anyone with a grant
- [x] 2.5 Unit tests for `can()` and `scopeOf()`, superuser, scoped and organisation-wide grants, and revoked grants

## 3. Services

- [x] 3.1 Update review, duty, temporary-authority, sessions, admin and evidence services to use permissions
- [x] 3.2 Access service: grant, revoke, apply preset, set or unset superuser, with escalation safeguards, row lock, required reason and audit
- [x] 3.3 API: `GET/POST /api/admin/access/:userId`, `POST /api/admin/access/:userId/revoke`, `POST /api/admin/access/:userId/superuser`, `GET /api/admin/access` (who has access)
- [x] 3.4 Integration tests: no escalation (user manager can't grant), no self-change, last superuser protected, superuser can decide anywhere but not their own, revocation takes effect immediately

## 4. UI

- [x] 4.1 Access panel on the user sheet: superuser switch, presets, permission groups with scope pickers, reason, history
- [x] 4.2 "Who has access" page with filters
- [x] 4.3 Sidebar, page guards and action buttons driven by permissions; "View only" notice when view without decide
- [x] 4.4 Update the profile and top-bar back-office links to use permissions instead of roles

## 5. Tests and docs

- [x] 5.1 Rewrite the authorisation matrix around permissions (superuser, executive view-only, scoped manager, user manager, employee)
- [x] 5.2 E2E: superuser grants an executive preset, executive signs in, enrols two-factor, sees view-only pages; superuser approves a correction
- [x] 5.3 Update SDD (BR-04, BR-05, roles table, decision log), manual (admin, manager, new access section) and the privacy notice draft
