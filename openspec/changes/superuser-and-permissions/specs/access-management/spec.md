## Purpose

Lets the organisation decide exactly who may view and act on attendance oversight and administration, and where. A superuser holds every permission, and other people receive specific permissions scoped to all workplaces or to chosen ones.

## ADDED Requirements

### Requirement: Permission catalogue
The system SHALL define this fixed set of permissions:

| Permission | Allows |
|---|---|
| `oversight.view` | Viewing flags, corrections, long shifts, duty schedule, temporary authority and the temporary-verifier report |
| `flags.decide` | Raising and deciding flags |
| `corrections.decide` | Approving or rejecting correction requests |
| `evidence.view` | Opening location, IP and device evidence |
| `duty.manage` | Creating, cancelling and creating exception duty assignments |
| `temp.manage` | Approving, rejecting, granting and revoking temporary authority |
| `sessions.verify` | Starting a manager-type verification session |
| `users.manage` | Creating, editing and deactivating users and uploading photos |
| `workplaces.manage` | Creating and editing workplaces |
| `settings.manage` | Changing system settings |
| `privacy.manage` | Publishing privacy notices |

Every decision and management permission SHALL also allow viewing the pages needed to use it.

#### Scenario: Decide permission implies view
- **WHEN** a person holds `corrections.decide` for a workplace
- **THEN** they can open the corrections queue for that workplace and approve or reject requests there

### Requirement: Scoped grants
A permission SHALL be granted to a person either for all workplaces or for one or more specific workplaces. Each grant SHALL record who granted it, when, and a required reason. A revocation SHALL record who revoked it, when, and a required reason. Grants SHALL never be deleted. A person's effective access is the union of their active grants.

`users.manage`, `workplaces.manage`, `settings.manage` and `privacy.manage` are organisation-wide and SHALL only be granted for all workplaces.

#### Scenario: Manager for two workplaces
- **WHEN** a superuser grants `flags.decide` for Main Office and Annex
- **THEN** the person can decide flags at those two workplaces only, and receives `FORBIDDEN` elsewhere

#### Scenario: Revocation takes effect immediately
- **WHEN** a grant is revoked with a reason
- **THEN** the person's next request is checked without it, and the grant remains in the history marked revoked

### Requirement: Superuser
An account flagged as superuser SHALL hold every permission at every workplace. At least one active superuser SHALL exist at all times. The system SHALL refuse to remove superuser status from, or deactivate, the last active superuser. Only a superuser SHALL be able to make or remove another superuser, and a reason SHALL be required.

#### Scenario: President acts on any workplace
- **WHEN** the superuser opens a correction request at any workplace
- **THEN** they can approve or reject it

#### Scenario: Last superuser protected
- **WHEN** the only active superuser tries to remove their own superuser status or deactivate their account
- **THEN** the system refuses with code `FORBIDDEN` and explains that another superuser is needed first

### Requirement: No privilege escalation
Only superusers SHALL grant or revoke permissions. Nobody SHALL change their own permissions or superuser status. Holding `users.manage` SHALL allow editing accounts but not granting permissions.

#### Scenario: User manager tries to grant access
- **WHEN** a person with `users.manage` but not superuser status tries to grant `flags.decide` to someone
- **THEN** the system refuses with code `FORBIDDEN`

#### Scenario: Self-change refused
- **WHEN** a superuser tries to add or revoke a permission on their own account
- **THEN** the system refuses with code `SELF_APPROVAL`

### Requirement: Rules that bind everyone
Holding permissions, including superuser status, SHALL NOT override these rules:
- nobody verifies their own attendance
- nobody decides a flag about their own attendance or one they raised
- nobody decides their own correction request
- attendance records and the audit log are append-only
- every evidence view by someone other than the employee is audited

#### Scenario: Superuser's own correction
- **WHEN** the superuser submits a correction for their own attendance
- **THEN** they cannot decide it, and another person with `corrections.decide` for that workplace must

### Requirement: Two-factor for permission holders
Any person who is a superuser or holds at least one permission SHALL complete two-factor enrolment before using the system. Being granted a first permission SHALL trigger enrolment at their next sign-in.

#### Scenario: Newly granted executive
- **WHEN** an employee without two-factor is granted `oversight.view` and signs in
- **THEN** they are asked to set up two-factor sign-in before anything else

### Requirement: Presets
The access screen SHALL offer presets that tick a set of permissions. A preset is a shortcut only; the resulting individual grants are what count.

| Preset | Permissions |
|---|---|
| Manager | `oversight.view`, `flags.decide`, `corrections.decide`, `evidence.view`, `duty.manage`, `temp.manage`, `sessions.verify` |
| Executive | `oversight.view` for all workplaces |
| Administrator | `users.manage`, `workplaces.manage`, `settings.manage`, `privacy.manage` |

#### Scenario: Apply Manager preset
- **WHEN** a superuser applies the Manager preset for Main Office with a reason
- **THEN** seven grants scoped to Main Office are created and audited

### Requirement: Access management screen
Superusers SHALL be able to see and change each person's access:
- superuser status
- each permission and its scope
- presets
- a required reason
- the history of grants and revocations

A "Who has access" page SHALL list every person with superuser status or any active grant, with their permissions and scopes. Others with `users.manage` SHALL see access read-only.

#### Scenario: Reviewing access
- **WHEN** a superuser opens "Who has access"
- **THEN** every permission holder is listed with their permissions, scopes, who granted them and when

### Requirement: Permission-driven interface
The back-office navigation, page access and action buttons SHALL be derived from the person's effective permissions. Pages SHALL show only data from workplaces within the relevant permission's scope. Actions the person lacks permission for SHALL not be offered, and the server SHALL refuse them regardless.

#### Scenario: Executive with view only
- **WHEN** an executive with only `oversight.view` opens a flag
- **THEN** the details are shown without decision controls, and a direct call to the decision API is refused with `FORBIDDEN`

### Requirement: Migration from roles
On upgrade, existing access SHALL be preserved:
- each manager receives the Manager preset for each workplace they managed
- each administrator receives the Administrator preset and `oversight.view` for all workplaces
- the seeded administrator account becomes the first superuser

The role field remains as a display label.

#### Scenario: Existing manager after upgrade
- **WHEN** the migration runs for a manager of Main Office
- **THEN** they hold the Manager preset for Main Office and can do exactly what they could before
