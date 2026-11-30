## Purpose

Records employee clock-in and clock-out events from a scanned verifier QR code. Records are server-timed, single-use, protected against duplicates and attributable to the verifier and their authority. Presence signals are captured for review.

## ADDED Requirements

### Requirement: Token validation on scan
When an authenticated employee opens a scan link, the system SHALL verify the token signature. It SHALL accept a token from the current 30-second window, or from the previous window only within the first 10 seconds of the current window. It SHALL confirm that the session is active and its authority is valid now. Every attempt, accepted or rejected, SHALL be logged with its result.

#### Scenario: Valid current token
- **WHEN** an employee scans a token from the current window of an active session
- **THEN** the system shows a confirmation page with the suggested action, verifier name, photo and authority type

#### Scenario: Previous token within overlap
- **WHEN** an employee scans a token from the previous window 8 seconds into the current window
- **THEN** the token is accepted

#### Scenario: Previous token after overlap
- **WHEN** an employee scans a token from the previous window 12 seconds into the current window
- **THEN** the system rejects it with code `QR_EXPIRED` and logs the attempt

#### Scenario: Tampered token
- **WHEN** a token's signature does not match
- **THEN** the system rejects it with code `QR_INVALID` and logs the attempt

### Requirement: No self-verification
The system SHALL reject a scan in which the employee is the session's verifier. A temporary verifier's session SHALL NOT verify a user who is currently a Lead on Duty.

#### Scenario: Verifier scans own QR
- **WHEN** a verifier scans their own session's token
- **THEN** the system rejects it with code `SELF_VERIFY`

#### Scenario: Temporary verifier verifying a lead
- **WHEN** a Lead on Duty scans a temporary verifier's token
- **THEN** the system rejects it with code `POLICY_DENIED`

### Requirement: Confirmation with single-use nonce
A valid scan SHALL issue a confirmation nonce that is bound to the employee, single-use and valid for 90 seconds. Recording an event SHALL require that nonce. Session authority SHALL be re-checked at confirmation.

#### Scenario: Nonce reused
- **WHEN** a confirmation is submitted with a nonce that was already used
- **THEN** no new event is created and the system returns the existing event or `NONCE_INVALID`

#### Scenario: Authority revoked between scan and confirm
- **WHEN** a temporary grant is revoked after the scan but before confirmation
- **THEN** the confirmation is rejected with code `AUTHORITY_EXPIRED`

### Requirement: Server-timed attendance events
Each QR attendance event SHALL use the server's current time as its official time. Client-supplied times SHALL be ignored. Each event SHALL record:
- employee
- workplace
- event type
- session
- scan attempt
- verifier
- verifier type
- original Lead on Duty
- authorising person
- authority start and end times
- geofence status

#### Scenario: Client clock is wrong
- **WHEN** an employee's phone clock is 2 hours fast and they confirm a clock-in
- **THEN** the event's official time is the server time

### Requirement: Clock-in and clock-out state
A clock-in SHALL be allowed only when the employee has no open shift. A clock-out SHALL be allowed only when they have one. Concurrent submissions for the same employee SHALL produce at most one event.

#### Scenario: Clock-out with no open shift
- **WHEN** an employee who is clocked out submits a clock-out
- **THEN** the system rejects it with code `INVALID_STATE`

#### Scenario: Concurrent confirmations
- **WHEN** 20 confirmations for the same employee and action arrive at once
- **THEN** exactly one event is created

### Requirement: Duplicate cooldown and quick reversal
If the employee repeats the same action as their last effective event within the cooldown (120 seconds), the system SHALL return the existing event without creating a new one. An opposite action within the cooldown SHALL require explicit acknowledgement and SHALL then be recorded with a `quick_reversal` flag. Legitimate actions SHALL NOT be blocked.

#### Scenario: Double scan after clock-in
- **WHEN** an employee clocked in 40 seconds ago scans again and submits clock-in
- **THEN** the system returns the original clock-in with `duplicate: true` and creates nothing

#### Scenario: Clock-out one minute after clock-in
- **WHEN** an employee submits clock-out 60 seconds after clocking in without acknowledgement
- **THEN** the system asks for acknowledgement (`QUICK_REVERSAL_ACK_REQUIRED`), and with acknowledgement records the clock-out with a `quick_reversal` flag

### Requirement: Geofence signal
The system SHALL ask for the employee's location at confirmation. It SHALL compute the distance to the workplace and classify the result as inside, outside or unavailable. Outside or unavailable SHALL NOT block the event. It SHALL raise an `outside_geofence` or `gps_unavailable` flag.

#### Scenario: Location permission denied
- **WHEN** an employee denies location access and confirms clock-in
- **THEN** the event is recorded with geo status `unavailable` and a `gps_unavailable` flag

### Requirement: Device signal
The system SHALL record a device identifier with each scan and event. Employees SHALL be allowed to use any device. A device used by more than one account in the same session or day SHALL raise `shared_device`. An employee's first use of a device during a session SHALL raise `new_device`.

#### Scenario: Same phone, two accounts
- **WHEN** two employees confirm attendance from the same device on the same day
- **THEN** both events are recorded and each gets a `shared_device` flag

### Requirement: Scan rate limit
The system SHALL limit scan and confirmation attempts per user and per IP address.

#### Scenario: Excessive scans
- **WHEN** a user exceeds the scan rate limit
- **THEN** further attempts are rejected with code `RATE_LIMITED` and logged

### Requirement: Employee status and history
Employees SHALL see their current state (clocked in or out, since when, verified by whom and with what authority type), any long-shift warning, and their history grouped by day. History SHALL show verified, unverified, corrected and flagged badges.

#### Scenario: Status after temporary verification
- **WHEN** an employee's last clock-in was verified by a temporary verifier
- **THEN** the status card shows the verifier's name with a "Temporary verifier" badge
