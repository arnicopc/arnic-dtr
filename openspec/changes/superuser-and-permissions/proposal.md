## Why

Access is currently fixed by role. Managers decide attendance only for the workplaces they are assigned. Administrators manage accounts and can only *view* oversight pages. The organisation's president, who is the system administrator, needs to act as a **superuser** who can also make decisions. They also need to give specific responsibilities to executives and managers, rather than relying on three fixed roles.

## What Changes

- **Superuser.** A flag on the account that grants every permission at every workplace, including deciding flags and corrections, managing duty and temporary authority, opening evidence, and managing access. The existing `admin` account becomes a superuser. There must always be at least one active superuser.
- **Assignable permissions.** A fixed catalogue of permissions (for example "Decide flags", "Decide corrections", "View evidence", "Manage duty schedule", "Manage users"). Each permission is granted to a person either for **all workplaces** or for **specific workplaces**, with a reason. Grants can be revoked, and both actions are audited.
- **Presets** to make assignment quick:
  - **Manager:** decisions and operations at chosen workplaces.
  - **Executive:** view everything, all workplaces, with optional decision rights.
  - **Administrator:** accounts, workplaces, settings, privacy.
  Presets only tick boxes; the individual permissions are what count.
- **Access management screen** under Users:
  - each person's permissions and scope
  - presets
  - a superuser switch (superusers only)
  - change history
  - an "Who has access" overview of everyone with any permission
- **No privilege escalation:** only superusers can grant permissions. Nobody can change their own permissions, and the last superuser can't be removed.
- **Rules that still apply to everyone, including superusers:**
  - no self-verification
  - no deciding your own flags or corrections
  - append-only records
  - full audit
  - two-factor sign-in for anyone holding any permission
- **BREAKING (internal):** permission checks move from roles (`manager`/`admin`) to granted permissions. Existing managers and admins are migrated automatically, so nobody loses or gains access on migration day, except the superuser.
- **Privacy notice:** the wording must say that executives and administrators with "View evidence" can see location evidence. This needs your DPO's review before you publish.

## Capabilities

### New Capabilities
- `access-management`: Superuser status, the permission catalogue, scoped grants and revocations, presets, the access management screen, escalation safeguards, and how permissions drive what each person can see and do.

### Modified Capabilities
<!-- The first change (lod-qr-attendance-verification) is not archived yet, so its specs are not in openspec/specs.
     Its role-based statements in user-access, workplace-administration and attendance-review are superseded as listed in design.md. -->

## Impact

- **Database:** new `permission_grants` table and `user.is_superuser` column, plus a data migration that maps current roles to grants.
- **Server:** policies change from role checks to `can(actor, permission, workplaceId)`, and view scope comes from grants. The admin "view only" mode becomes "has view permission but not decide permission".
- **UI:** a permissions panel on each user, a "Who has access" page, and sidebar and buttons driven by permissions.
- **Docs:** SDD BR-04/BR-05 and the roles table, the manual's admin and manager sections, and the privacy notice draft.
- **Tests:** the permission matrix is rewritten around permissions, plus escalation tests and migration tests.
