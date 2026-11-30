## Purpose

Defines when a Lead on Duty is authorised to verify attendance. It covers scheduled duty assignments, the configurable grace window, and manager-created exception assignments for out-of-window needs.

## ADDED Requirements

### Requirement: Duty assignments
Managers SHALL create duty assignments for lead-eligible users at workplaces in their scope, with a start and an end time where the end is after the start. Duty assignments SHALL be cancellable with a reason. They SHALL NOT be deleted.

#### Scenario: Create valid duty
- **WHEN** a manager assigns a lead-eligible user to a scoped workplace from 08:00 to 17:00
- **THEN** the duty assignment is stored and audited

#### Scenario: End before start
- **WHEN** a manager submits a duty assignment whose end is not after its start
- **THEN** the system responds 400 with code `VALIDATION`

#### Scenario: Assign a non-eligible user
- **WHEN** a manager assigns duty to a user who is not lead-eligible
- **THEN** the system responds 403 with code `NOT_ELIGIBLE`

### Requirement: Duty authority window
A lead's duty authority SHALL be valid from the configured grace period (15 minutes by default) before the duty start until the duty end. A cancelled assignment SHALL give no authority.

#### Scenario: Start within grace
- **WHEN** a lead with duty starting 08:00 starts a session at 07:50 server time
- **THEN** the session starts

#### Scenario: Start too early
- **WHEN** the same lead tries at 07:40 server time
- **THEN** the system refuses with code `OUTSIDE_DUTY_WINDOW`

#### Scenario: Authority ends at duty end
- **WHEN** duty ends at 17:00 and the lead's session is still open
- **THEN** QR tokens are no longer issued or accepted for that session after 17:00

### Requirement: Exception duty assignments
A manager SHALL be able to create an exception duty assignment outside the normal schedule, with a required reason. A manager SHALL NOT create an exception assignment for themselves. Events recorded under an exception assignment SHALL be labelled as exception duty and flagged for review.

#### Scenario: Out-of-window coverage
- **WHEN** a manager creates an exception duty assignment with reason "Emergency weekend shift"
- **THEN** the lead can start a session within it, and each resulting event has verifier type `duty_exception` and an `exception_duty` flag

#### Scenario: Exception without reason
- **WHEN** a manager submits an exception assignment with no reason
- **THEN** the system responds 400 with code `VALIDATION`
