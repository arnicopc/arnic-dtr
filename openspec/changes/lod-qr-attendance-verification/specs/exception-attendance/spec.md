## Purpose

Makes sure attendance can still be recorded when no authorised verifier is available. Such records are marked unverified and always routed to manager review.

## ADDED Requirements

### Requirement: Exception clock-out
An employee with an open shift SHALL be able to submit an exception clock-out only when no verification session is active at the workplace of that shift. A reason SHALL be required and location SHALL be captured if available. The event SHALL use server time, SHALL be marked `unverified`, and SHALL always raise an `exception_clock_out` flag.

#### Scenario: No verifier available
- **WHEN** an employee with an open shift submits an exception clock-out with a reason and no session is active at the workplace
- **THEN** a clock-out is recorded as unverified with an open `exception_clock_out` flag

#### Scenario: Verifier is available
- **WHEN** an employee attempts an exception clock-out while a verification session is active at the workplace
- **THEN** the system refuses with code `ACTIVE_SESSION_EXISTS` and tells them to scan

#### Scenario: Missing reason
- **WHEN** an exception clock-out is submitted without a reason
- **THEN** the system responds 400 with code `VALIDATION`

### Requirement: Lead exception clock-in
A Lead on Duty within their duty window SHALL be able to record an exception clock-in for themselves only when no other verification session is active at the workplace. A reason SHALL be required. The event SHALL be marked `unverified` and SHALL always raise an `exception_clock_in` flag. No other user SHALL have an exception clock-in.

#### Scenario: Lead alone at start of duty
- **WHEN** the Lead on Duty arrives and no other session is active at the workplace
- **THEN** they can record an exception clock-in, which is flagged for review

#### Scenario: Ordinary employee
- **WHEN** an employee who is not a Lead on Duty attempts an exception clock-in
- **THEN** the system responds 403 with code `FORBIDDEN`

### Requirement: Availability shown to the user
The employee's status SHALL show whether exception clock-out (and, for leads, exception clock-in) is currently available.

#### Scenario: Session becomes active
- **WHEN** a verifier starts a session at the employee's workplace
- **THEN** the employee's status no longer offers exception clock-out
