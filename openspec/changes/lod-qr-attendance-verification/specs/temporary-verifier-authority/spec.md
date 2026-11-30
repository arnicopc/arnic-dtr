## Purpose

Lets an eligible employee act as a time-limited QR attendance verifier when the Lead on Duty is unavailable. Authority must be explicitly approved, expires automatically, can be revoked and is fully attributable.

## ADDED Requirements

### Requirement: Requesting temporary authority
An active employee who is temporary-verifier eligible and has an open shift at a workplace SHALL be able to request temporary verification authority for that workplace, with a reason. An employee SHALL NOT have more than one pending or active grant at a time.

#### Scenario: Eligible request
- **WHEN** an eligible employee with an open shift requests authority with a reason
- **THEN** a pending request is created and appears for the workplace's Lead on Duty and managers

#### Scenario: Not clocked in
- **WHEN** an employee with no open shift at the workplace requests authority
- **THEN** the system refuses with code `NOT_ELIGIBLE`

### Requirement: Approving and granting
A pending request SHALL be approvable or rejectable only by the Lead on Duty currently holding duty authority at that workplace, or by a manager in scope. A rejection SHALL require a reason. A manager SHALL also be able to grant authority directly without a request. Nobody SHALL approve or grant authority to themselves. A temporary verifier SHALL NOT approve or grant authority.

#### Scenario: Lead approves
- **WHEN** the on-duty lead approves a pending request
- **THEN** the grant becomes active from now for the default length (30 minutes), recording the lead as approver and original Lead on Duty

#### Scenario: Self-approval
- **WHEN** a lead-eligible user tries to approve their own request
- **THEN** the system refuses with code `SELF_APPROVAL`

#### Scenario: Temporary verifier tries to grant
- **WHEN** an active temporary verifier tries to approve another employee's request
- **THEN** the system refuses with code `FORBIDDEN`

#### Scenario: Off-duty lead approves
- **WHEN** a lead-eligible user with no current duty at that workplace tries to approve
- **THEN** the system refuses with code `FORBIDDEN`

### Requirement: Duration, expiry and revocation
A lead's approval SHALL use the default length. A manager SHALL be able to set any length up to the configured maximum (240 minutes by default). Authority SHALL end automatically at its end time without any background job. The approver, any manager in scope or the original Lead on Duty SHALL be able to revoke it with a reason, and revocation SHALL take effect on the next request.

#### Scenario: Scan one second before expiry
- **WHEN** an employee confirms against a temporary session one second before the grant ends
- **THEN** the event is recorded

#### Scenario: Scan after expiry
- **WHEN** an employee scans one second after the grant ends
- **THEN** the system rejects it with code `AUTHORITY_EXPIRED`

#### Scenario: Manager exceeds maximum
- **WHEN** a manager grants 300 minutes with a 240-minute maximum
- **THEN** the system responds 400 with code `VALIDATION`

#### Scenario: Revocation
- **WHEN** a manager revokes an active grant
- **THEN** the grantee's session stops issuing and accepting tokens immediately

### Requirement: Scope of temporary authority
Temporary authority SHALL permit only starting a verification session and verifying clock-in and clock-out for others at the granted workplace. It SHALL NOT permit editing records, resolving flags or approving corrections. The grantee's own attendance SHALL still need a different verifier.

#### Scenario: Temporary verifier resolves a flag
- **WHEN** a temporary verifier calls the flag resolution API
- **THEN** the system responds 403 with code `FORBIDDEN`

### Requirement: Attribution of temporarily verified events
Each event verified under temporary authority SHALL record:
- the employee being verified
- the temporary verifier
- the original Lead on Duty (if any)
- the authorising person
- the authority start and end times
- the session
- the server timestamp

Each such event SHALL carry an informational `temp_verifier_event` flag and appear in the temporary-verifier report.

#### Scenario: Recorded fields
- **WHEN** an employee clocks out via a temporary verifier's QR code
- **THEN** the event contains all the listed fields, and a later revocation does not change them

### Requirement: Lead oversight of temporary verifiers
The Lead on Duty SHALL see the active temporary verifiers at their workplace, view their session rosters, flag their events and revoke their authority.

#### Scenario: Lead views temporary roster
- **WHEN** the on-duty lead opens an active temporary verifier's roster
- **THEN** they see each verified employee, action and server time, and a flag action
