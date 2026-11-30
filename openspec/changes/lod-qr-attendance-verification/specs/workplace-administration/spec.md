## Purpose

Lets administrators maintain the reference data the attendance rules depend on: users, workplaces with location, geofence and timezone, manager scopes, and configurable system settings.

## ADDED Requirements

### Requirement: Workplace configuration
Admins SHALL create and update workplaces with a name, timezone, latitude, longitude and geofence radius. The geofence radius SHALL default to 100 metres. Times SHALL be stored in UTC and shown in the workplace's timezone.

#### Scenario: New workplace default radius
- **WHEN** an admin creates a workplace without specifying a radius
- **THEN** its geofence radius is 100 metres

#### Scenario: Display in workplace timezone
- **WHEN** an employee at a workplace with timezone Asia/Manila views an event recorded at 00:30 UTC
- **THEN** the time is shown as 08:30

### Requirement: User administration
Admins SHALL create, update and deactivate users and set their role, lead eligibility, temporary-verifier eligibility, home workplace and photo. Admins SHALL assign managers to workplaces. Users SHALL NOT be hard-deleted.

#### Scenario: Deactivating a user
- **WHEN** an admin deactivates a user
- **THEN** the user can no longer sign in and their attendance history remains intact

### Requirement: Configurable settings
The system SHALL provide admin-editable settings with these defaults:
- QR window: 30 seconds
- QR overlap: 10 seconds
- Confirmation nonce lifetime: 90 seconds
- Duty grace period: 15 minutes
- Default temporary authority: 30 minutes
- Maximum temporary authority: 240 minutes
- Maximum manager session: 12 hours
- Cooldown: 120 seconds
- Maximum open shift: 16 hours
- Evidence retention: 90 days
- Roster polling: 5 seconds

Each change SHALL require a reason and SHALL be audited.

#### Scenario: Changing the grace period
- **WHEN** an admin changes the duty grace period from 15 to 20 minutes with a reason
- **THEN** new session starts use 20 minutes and an audit entry records old value, new value, actor and reason

#### Scenario: Setting change without reason
- **WHEN** an admin submits a setting change without a reason
- **THEN** the system responds 400 with code `VALIDATION`
