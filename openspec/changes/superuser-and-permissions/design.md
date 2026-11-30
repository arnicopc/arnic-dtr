## Context

Today `src/server/policies.ts` checks roles (`manager`, `admin`), and manager scope comes from `manager_workplaces`. Admin oversight is view-only through `isViewOnlyOversight()` and `viewScopeWorkplaceIds()`. See proposal.md for why this changes.

## Goals / Non-Goals

**Goals:**
- One authorisation function, `can(actor, permission, workplaceId?)`, used by every service and by the UI.
- Grants are append-only in spirit: revoked, never deleted, always attributable.
- No access changes on migration day except the new superuser.

**Non-Goals:**
- Custom permissions defined by users (the catalogue is fixed in code).
- Time-limited grants (temporary verifier authority already covers short-term needs).
- Approval workflows for access requests.

## Decisions

### D1. Data model
- `user.is_superuser boolean not null default false`
- `permission_grants(id, user_id, permission text, workplace_id uuid null /* null = all */, granted_by, granted_at, reason, revoked_at null, revoked_by null, revoke_reason null)`
- Check constraints: organisation-wide permissions need `workplace_id IS NULL`; revocation fields are all present or all absent; `granted_by <> user_id`.
- Partial unique index on `(user_id, permission, coalesce(workplace_id, '00000000-…'))` where `revoked_at IS NULL`, so active grants never duplicate.
- `manager_workplaces` is kept for the migration and then no longer read. A later change can drop it.
- *Alternative:* roles plus a role-to-permission table. Rejected because the president wants per-person assignment, and per-person grants are simpler to audit.

### D2. One authorisation function
`loadAccess(userId)` returns `{ superuser, grants: Map<permission, Set<workplaceId> | "all"> }`. It's loaded once per request alongside the actor. Two helpers:
- `can(access, perm, workplaceId)`
- `scopeFor(access, perm)`, which returns `"all"` or a list of workplace IDs

Policies keep their existing self-checks (no self-verify, no self-approval) and replace role checks with `can()`. Admins' view-only mode becomes simply "has `oversight.view` but not `flags.decide`".

### D3. Superuser semantics
`can()` returns true for every permission and workplace when `is_superuser`. The database constraints that stop self-verification and self-approval are unchanged, so even a bug can't let a superuser decide their own attendance.

### D4. Escalation safeguards
These are enforced in the access service inside a transaction that locks the target user's row:
- only superusers may grant or revoke
- no changes to your own account
- the last active superuser can't be demoted or deactivated (counted under the same lock)
- organisation-wide permissions must use all-workplace scope

Every change writes an audit entry with before and after values and the reason.

### D5. Two-factor gate
`requiresTwoFactor` becomes: superuser, or any active grant, or lead-eligible. It's computed in `loadActor()`, so a newly granted executive is gated at their next request.

### D6. Migration
A SQL migration runs in one transaction:
1. Insert Manager-preset grants for every `(manager, workplace)` in `manager_workplaces`.
2. Insert the Administrator preset plus `oversight.view` (all workplaces) for every `admin`.
3. Set `is_superuser = true` on the seeded administrator (`SEED_ADMIN_USERNAME`, default `admin`). If that account doesn't exist, use the oldest active admin.

`granted_by` is that superuser, with reason "Migrated from role". An integration test proves the effective access before and after is identical for managers.

### D7. UI
- **Users → person → Access panel:**
  - superuser switch (superusers only)
  - preset buttons
  - permissions grouped as Oversight, Decisions, Operations and Administration, each with a scope picker ("All workplaces" or chosen workplaces)
  - a required reason
  - a history list
- **Users → Who has access:** a table of permission holders with filters.
- **Navigation and buttons:** built from `scopeFor()`. The "View only" notice appears when the person has view but not decide permission for the page's workplaces.

### D8. Privacy
The privacy notice draft's "Who can see it" section is updated: "managers, executives and administrators who have been given evidence access". Publishing it is the DPO's call.

### Superseded statements in the first change
- user-access, "Roles and eligibility": admin restrictions and manager scope now come from grants (`access-management`).
- workplace-administration, "User administration": manager workplace assignment is replaced by scoped grants.
- attendance-review, the "managers in scope" phrasing: now "people holding the relevant permission for that workplace".

These will be written as MODIFIED deltas once the first change is archived.

## Risks / Trade-offs

- [A superuser account is a single high-value target] → Two-factor is mandatory, every action is audited, and a second superuser is recommended for business continuity.
- [Migration grants the wrong access] → One transaction, tested equivalence for managers, and an audit entry per grant.
- [Grants accumulate over time] → The "Who has access" page supports periodic review; a scheduled reminder is out of scope.
- [Privacy expectations change] → Notice update and DPO review before go-live (D8).

## Migration Plan

1. Deploy the schema and data migration.
2. Sign in as the superuser and check "Who has access".
3. Optionally create a second superuser.
4. Roll back by redeploying the previous build. The new table is ignored by old code, and `manager_workplaces` is still intact.
