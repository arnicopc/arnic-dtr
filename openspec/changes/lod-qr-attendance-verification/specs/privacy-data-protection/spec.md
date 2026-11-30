## Purpose

Applies Philippine Data Privacy Act principles (transparency, legitimate purpose, proportionality) to attendance data. It covers the privacy notice, minimal collection, retention limits, role-based visibility and employee access to their own data.

## ADDED Requirements

### Requirement: Privacy notice acceptance
Admins SHALL publish versioned privacy notices. The notice SHALL describe:
- what is collected
- why it is collected
- how long it is kept
- who can access it
- the employee's rights
- DPO contact details

Users SHALL accept the current version before using attendance features. Acceptance SHALL be recorded with time and version.

#### Scenario: New notice version
- **WHEN** an admin publishes a new notice version
- **THEN** each user must accept it before their next scan, and the scan API returns `NOTICE_REQUIRED` until they do

### Requirement: Minimal location collection
The system SHALL collect location only at the moment of a verification action (session start, scan confirmation, exception). It SHALL NOT collect location continuously or in the background.

#### Scenario: Idle app
- **WHEN** an employee has the DTR open but performs no action
- **THEN** no location is requested or stored

### Requirement: Evidence retention
Raw GPS coordinates, IP addresses, user agents and device evidence SHALL be removed after the configured retention period (90 days by default). The attendance event SHALL keep only the geofence status, the distance band and the verification status. Evidence linked to an open flag or pending correction SHALL be kept until the retention period has passed after the review is resolved.

#### Scenario: Purge after 90 days
- **WHEN** the daily maintenance runs and an event's evidence is 91 days old with no open review
- **THEN** the coordinates, IP, user agent and device link are removed and the purge time recorded, while the event itself is unchanged

#### Scenario: Evidence under review
- **WHEN** evidence is 120 days old but its flag is still open
- **THEN** it is retained

### Requirement: Role-based visibility of evidence
Verifiers SHALL see only the geofence status of the events they verify, never coordinates, IP or device data. Managers in scope and the employee themselves SHALL be able to view evidence. Every manager view SHALL be audited.

#### Scenario: Lead views roster
- **WHEN** a lead views their roster
- **THEN** each row shows inside, outside or unavailable, and no coordinates

#### Scenario: Manager views evidence
- **WHEN** a manager opens an event's evidence
- **THEN** the coordinates are shown and an audit entry records the access

### Requirement: Employee data access
Employees SHALL be able to export their own attendance records, flags, corrections and evidence that hasn't been purged.

#### Scenario: Self-export
- **WHEN** an employee requests their data export
- **THEN** the system returns their records and unpurged evidence, and nothing about other employees

### Requirement: Sensitive data handling
The system SHALL serve all traffic over HTTPS. It SHALL NOT write coordinates, tokens, nonces or passwords to application logs. It SHALL store only hashes of nonces and device tokens.

#### Scenario: Log inspection
- **WHEN** application logs from a scan confirmation are inspected
- **THEN** they contain no coordinates, token, nonce or password values
