## Purpose

Guarantees that official attendance records and the history of every authority, review and configuration action cannot be silently changed. Everything is append-only and attributable.

## ADDED Requirements

### Requirement: Append-only attendance records
Attendance events SHALL be immutable once stored. Updates and deletes SHALL be rejected by the database itself, including when issued directly by the application's database role. The effective timesheet SHALL be the employee's events that haven't been voided. An event SHALL be voided at most once.

#### Scenario: Direct update attempt
- **WHEN** an UPDATE or DELETE is executed on an attendance event using the application's database credentials
- **THEN** the database rejects the statement

#### Scenario: Double void
- **WHEN** a second void is attempted for an already voided event
- **THEN** it is rejected

### Requirement: Audit log
The system SHALL write an append-only audit entry recording the actor, role, time, action, entity, before and after values, reason and request identifier for:
- duty assignment create and cancel
- exception duty
- temporary authority request, approval, rejection, grant and revocation
- session start and end
- flag creation and resolution
- correction submission and decision
- settings, user, role and workplace changes
- privacy notice publication and acceptance
- manager views of evidence

#### Scenario: Grant revocation audited
- **WHEN** a manager revokes a temporary grant with a reason
- **THEN** an audit entry records the manager, time, grant, before and after status, and reason

#### Scenario: Audit log immutability
- **WHEN** an UPDATE or DELETE is executed on the audit log with the application's credentials
- **THEN** the database rejects the statement

### Requirement: Integrity constraints in the database
The database SHALL enforce that:
- a verifier is never the verified employee
- reviewers never decide their own corrections or flags
- QR events always reference a session, a scan attempt and a verifier
- temporarily verified events always include the grant, the authoriser and the authority window
- exception events always include a reason

#### Scenario: Bypassing application checks
- **WHEN** a row is inserted directly with the verifier equal to the employee
- **THEN** the database rejects it
