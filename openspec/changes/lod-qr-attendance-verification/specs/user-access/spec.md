## Purpose

Controls who can sign in to the DTR and what each person may do. It covers roles, eligibility for leading and temporary verification, two-factor login for privileged roles, and manager workplace scope.

## ADDED Requirements

### Requirement: Authenticated access
The system SHALL require an authenticated session for every page and API except sign-in. Users SHALL sign in with an employee number and password. Inactive users SHALL NOT be able to sign in or act.

#### Scenario: Unauthenticated API call
- **WHEN** a request without a valid session calls any attendance API
- **THEN** the system responds 401 with code `UNAUTHENTICATED`

#### Scenario: Deactivated user
- **WHEN** a user marked inactive attempts to sign in
- **THEN** sign-in is refused and no session is created

#### Scenario: Scan link while signed out
- **WHEN** a signed-out employee opens a scan link
- **THEN** the system shows sign-in and, after success, returns them to the same scan link

### Requirement: Roles and eligibility
Each user SHALL have exactly one role: employee, manager or admin. A user SHALL act as a Lead on Duty only if they are lead-eligible and hold an active duty assignment. A user SHALL be granted temporary verifier authority only if they are temporary-verifier eligible. Admins SHALL NOT approve corrections, resolve flags, grant verification authority or open location and device evidence. Admins SHALL be able to view every oversight page (flags, corrections, long shifts, duty schedule, temporary authority and the temporary-verifier report) for all workplaces, without decision controls.

#### Scenario: Lead-eligible user without duty
- **WHEN** a lead-eligible user with no active duty assignment tries to start a duty session
- **THEN** the system refuses with code `OUTSIDE_DUTY_WINDOW`

#### Scenario: Admin views oversight pages
- **WHEN** an admin opens the flags queue
- **THEN** flags from every workplace are listed, a "View only" notice is shown, and no decision controls are offered

#### Scenario: Admin tries to approve a correction
- **WHEN** an admin calls the correction decision API
- **THEN** the system responds 403 with code `FORBIDDEN`

### Requirement: Two-factor authentication for privileged roles
Users who are lead-eligible, managers or admins SHALL complete time-based one-time password (TOTP) enrolment and SHALL provide a valid code at each sign-in.

#### Scenario: Manager without two-factor enrolment
- **WHEN** a manager signs in without having enrolled TOTP
- **THEN** the system requires enrolment before any other page is available

#### Scenario: Wrong one-time code
- **WHEN** a lead enters an incorrect TOTP code
- **THEN** sign-in fails and the attempt counts toward the rate limit

### Requirement: Manager workplace scope
Managers SHALL act only on workplaces assigned to them. This covers sessions, approvals, grants, flags, corrections, duty assignments and evidence.

#### Scenario: Manager outside scope
- **WHEN** a manager tries to resolve a flag for an employee at a workplace not assigned to them
- **THEN** the system responds 403 with code `FORBIDDEN`

### Requirement: Sign-in rate limiting
The system SHALL limit failed sign-in attempts per account and per IP address, and SHALL temporarily lock the account after repeated failures.

#### Scenario: Repeated failed passwords
- **WHEN** an account exceeds the allowed failed sign-in attempts
- **THEN** further attempts are refused with code `RATE_LIMITED` until the lock period ends
