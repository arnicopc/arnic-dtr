## Purpose

Gives verifiers and managers the means to oversee attendance: live rosters, flags, correction requests and long-shift detection. History is never changed except by adding new, attributed events.

## ADDED Requirements

### Requirement: Live verifier roster
A verifier SHALL see, for their own session, the events verified (employee name and photo, action, server time, geofence status, flags) and an attention list of rejected or flagged attempts with reasons. The list SHALL refresh within the configured polling interval (5 seconds by default).

#### Scenario: New scan appears
- **WHEN** an employee confirms clock-in on a lead's session
- **THEN** the event appears on the lead's roster within 5 seconds

#### Scenario: Rejected attempt shown
- **WHEN** an employee's scan is rejected as expired
- **THEN** the attempt appears in the lead's attention list with reason "expired"

### Requirement: Flagging
Verifiers SHALL flag events from their sessions, and managers SHALL flag events in scope, with a note. Flagging SHALL NOT change the event. The system SHALL also raise flags automatically as defined by other capabilities.

#### Scenario: Lead flags absent person
- **WHEN** a lead flags an event with note "not physically present"
- **THEN** an open `lead_flag` is created and the event is unchanged

### Requirement: Flag resolution
Managers in scope SHALL resolve open flags as upheld or dismissed with a required reason. A manager SHALL NOT resolve a flag on their own attendance or a flag they raised. The resolution SHALL record the resolver, time, decision and reason.

#### Scenario: Resolve with reason
- **WHEN** a manager dismisses an `outside_geofence` flag with reason "GPS drift, confirmed on site"
- **THEN** the flag is closed with resolver, time, decision and reason

#### Scenario: Own attendance
- **WHEN** a manager tries to resolve a flag on their own event
- **THEN** the system refuses with code `SELF_APPROVAL`

### Requirement: Correction requests
Employees SHALL submit correction requests of kind add missing event, void event or change time, with a required reason. They SHALL be able to withdraw requests that are still pending. Employees SHALL see the status of their requests and any decision reason.

#### Scenario: Missing clock-out
- **WHEN** an employee requests to add a missing clock-out at 17:05 with a reason
- **THEN** a pending correction request is created

### Requirement: Correction decisions
Managers in scope SHALL approve or reject correction requests with a required reason. Same-team approvals are allowed. A manager SHALL NOT decide their own request. Approval SHALL add new events (a void, an added event, or both) linked to the request, marked `manager_corrected`, and SHALL never edit or delete existing events. Approval SHALL be refused if the resulting effective sequence would not alternate clock-in and clock-out.

#### Scenario: Approve change time
- **WHEN** a manager approves changing a clock-in from 08:20 to 08:02
- **THEN** a void event for the original and a new clock-in at 08:02 are added, both linked to the request, and the original remains stored

#### Scenario: Invalid sequence
- **WHEN** approving a request would create two consecutive clock-ins
- **THEN** the system refuses with code `INVALID_STATE` and the request stays pending

#### Scenario: Manager's own correction
- **WHEN** a manager tries to approve their own correction request
- **THEN** the system refuses with code `SELF_APPROVAL`

### Requirement: Exception review
Managers SHALL review `exception_clock_out` and `exception_clock_in` flags. Upholding accepts the unverified event. Dismissing requires recording a correction (void and, if needed, a replacement event) in the same decision.

#### Scenario: Reject an exception clock-out
- **WHEN** a manager dismisses an exception clock-out and supplies the correct time
- **THEN** the original is voided, a corrected clock-out is added, and the flag is closed with the reason

### Requirement: Long open shifts
The system SHALL list shifts open longer than the configured maximum (16 hours by default) in a manager queue. It SHALL raise a `long_shift` flag for them, including when a clock-out closes a shift longer than the maximum. The system SHALL NOT close or alter such shifts automatically. The employee SHALL see a prompt to submit a correction.

#### Scenario: Forgotten clock-out
- **WHEN** an employee's shift has been open for 17 hours
- **THEN** the shift appears in the managers' open-shifts queue with a `long_shift` flag, and the employee sees a correction prompt

### Requirement: Temporary verifier report
Managers SHALL be able to list events verified under temporary authority by date range and workplace, showing the verifier, approver, original Lead on Duty and authority window.

#### Scenario: Weekly report
- **WHEN** a manager requests the report for the last 7 days
- **THEN** all temporarily verified events in scope are listed with those fields
