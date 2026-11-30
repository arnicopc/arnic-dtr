## Purpose

Extends the permission catalogue from `superuser-and-permissions` with scheduling, leave and payroll permissions, so pay data is visible only to the people responsible for it.

## MODIFIED Requirements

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
| `schedules.manage` | Work schedule templates, assignments, overrides and workplace holidays |
| `overtime.decide` | Approving or rejecting overtime and rest-day work requests, and filing them for employees |
| `leave.manage` | Recording and cancelling leave, setting leave credits, viewing leave balances |
| `users.manage` | Creating, editing and deactivating users and uploading photos |
| `workplaces.manage` | Creating and editing workplaces |
| `settings.manage` | Changing system settings |
| `privacy.manage` | Publishing privacy notices |
| `payroll.employees` | Pay profiles, rates, departments, recurring deductions, revealing government and bank numbers, importing |
| `payroll.prepare` | Creating, computing, submitting and cancelling payroll runs; adjustments; retroactive differences; registers and reports |
| `payroll.approve` | Approving, returning and releasing payroll runs; registers and reports |
| `payroll.configure` | National holidays, pay rule sets, statutory tables and payroll settings |

Every decision and management permission SHALL also allow viewing the pages needed to use it. `users.manage`, `workplaces.manage`, `settings.manage`, `privacy.manage` and all `payroll.*` permissions are organisation-wide. `oversight.view` SHALL NOT reveal pay amounts, rates, government numbers or bank details.

#### Scenario: Decide permission implies view
- **WHEN** a person holds `corrections.decide` for a workplace
- **THEN** they can open the corrections queue for that workplace and approve or reject requests there

#### Scenario: Executive without payroll permission
- **WHEN** a person with only `oversight.view` for all workplaces opens an employee's details
- **THEN** they see attendance information but no rate, payslip, government number or bank detail

#### Scenario: Payroll permission is organisation-wide
- **WHEN** a superuser tries to grant `payroll.prepare` for one workplace only
- **THEN** the grant fails with `VALIDATION_ERROR`

## ADDED Requirements

### Requirement: Payroll presets
The presets SHALL be:
- **Payroll officer** (new): `payroll.employees` and `payroll.prepare`, for all workplaces
- **Manager**: gains `schedules.manage`, `overtime.decide` and `leave.manage` for the chosen workplaces

Existing managers SHALL receive the three new workplace permissions for their current workplaces in the migration, so they can keep running their teams.

#### Scenario: Applying the Payroll officer preset
- **WHEN** a superuser applies the Payroll officer preset to a person, with a reason
- **THEN** the person receives `payroll.employees` and `payroll.prepare` for all workplaces, and must set up two-factor sign-in at their next request
