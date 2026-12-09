## Purpose

Lets a single-staff workplace verify attendance with a computer kept in the store, which shows the rotating QR code in place of a person, so a lone employee's records are verified without daily exception flags.

## ADDED Requirements

### Requirement: Existing verification is unchanged
Store devices SHALL be an opt-in special case for single-staff workplaces. At a workplace with no store device, every existing behaviour SHALL be exactly as before: duty leads, temporary verifiers and managers start sessions and verify; leads' exception clock-ins and employees' exception clock-outs follow the same rules; registered phones, geofence, cooldown, corrections, flags, timesheets and payroll are unaffected. At a workplace that has a store device, all of those SHALL also keep working: people can still start their own sessions and verify alongside the store device, and the only difference is that an active store-device session counts as an active session for the exception rules. Existing API routes, their inputs and outputs, and existing screens SHALL keep working unchanged; store devices only add new routes, screens, enum values and columns.

#### Scenario: Workplace without a store device
- **WHEN** a workplace has no store device
- **THEN** sessions, scans, exceptions, flags, corrections and reports behave exactly as before this change

#### Scenario: Lead and store device at the same store
- **WHEN** a Lead on Duty starts a session at a workplace whose store device session is also active
- **THEN** the lead's session starts as usual, and an employee scanning the lead's code is verified by the lead with authority type `duty`

#### Scenario: Manager verifies at the solo store
- **WHEN** a manager visits the solo store and starts a manager session
- **THEN** it works as before, and the employee may scan either code

### Requirement: Store device accounts
A store device SHALL belong to exactly one workplace and have a name. It SHALL NOT be a person: it can't sign in with a password, record its own attendance, hold permissions, appear in any people list or picker, request temporary authority, be scheduled or paid, or be shown a privacy notice. A workplace MAY have more than one store device. A person holding `store_devices.manage` for the workplace SHALL be able to create and rename store devices there, and disable or re-enable them with a reason of at least 3 characters, all audited. Store devices SHALL be refused (`NOT_FOUND`) by the user-editing and superuser screens' services, and the database SHALL refuse any permission grant to a store device.

#### Scenario: Create
- **WHEN** a manager with `store_devices.manage` for the workplace creates a store device named "Counter laptop"
- **THEN** it is listed on that workplace's store devices with status "Not set up yet", and the creation is audited

#### Scenario: Not in people lists
- **WHEN** an administrator opens Users, or a manager opens the duty schedule, timesheets, pay records or temporary authority pickers
- **THEN** no store device appears

### Requirement: Pairing on site
A store device SHALL be usable only in one paired browser. A person holding `store_devices.manage` for its workplace, signed in on the store's computer, SHALL be able to choose **Set up this computer as the store device**. The system SHALL then capture the computer's location if available, set a long-lived, httpOnly pairing cookie in that browser, sign that person out in that browser, and open the store QR page. Pairing again SHALL unpair any previously paired browser. The pairing location and its geofence status SHALL be recorded and shown on the store devices screen. Pairing SHALL never be refused for location alone. (Flags always belong to a record or a session, so the flag comes from the session that starts straight after pairing.)

#### Scenario: Set up the store laptop
- **WHEN** a manager signs in on the store laptop and sets it up as the store device
- **THEN** the manager is signed out in that browser, the store QR page opens, and the pairing is audited with its location

#### Scenario: Pair a different computer
- **WHEN** the store device is paired on a second computer
- **THEN** the first computer's pairing stops working on its next request

#### Scenario: Pairing from outside the store
- **WHEN** the computer's location is outside the workplace geofence during pairing
- **THEN** pairing completes, the store devices screen shows it was set up outside, and the session that starts right after raises a `verifier_outside_geofence` flag

### Requirement: Store QR page
The paired browser SHALL show a full-screen **Store QR** page with the workplace name, the rotating QR code (same window and overlap as other sessions), the server time and a live list of today's scans at that workplace. Opening the page with no active session SHALL start one automatically. When the session reaches `store_device_session_max_h` (default 16, allowed 1–24) the page SHALL start a new one automatically. A browser that isn't paired, or whose store device is disabled or unpaired, SHALL see "This computer isn't set up as a store device." with no QR code.

#### Scenario: Open in the morning
- **WHEN** the store laptop opens the Store QR page and no session is active
- **THEN** a store-device session starts, its location is checked, and the QR code appears

#### Scenario: Session time limit
- **WHEN** a store-device session reaches its time limit while the page is open
- **THEN** a new session starts automatically, with a new location check, and the QR code keeps working

#### Scenario: Not paired
- **WHEN** someone opens the Store QR page in a browser that isn't paired
- **THEN** they see "This computer isn't set up as a store device." and no QR code

### Requirement: Verifying with a store device
Employees SHALL scan the store device's QR code exactly as any other. The resulting events SHALL be `verified`, with authority type `store_device`, verifier type `store_device` and the store device as verifier, labelled "Verified by store device". A store device SHALL be able to verify any employee at its workplace, including a Lead on Duty. The employee's registered-phone, geofence, shared-device, cooldown and quick-reversal rules SHALL apply unchanged, and no other flag SHALL be raised because the verifier is a store device. Each scan and confirmation SHALL re-check that the session is still open and within its time limit, that its pairing is still the device's active pairing, and that the workplace is active. Unpairing or disabling ends the device's session immediately, so a later scan is refused with `SESSION_INACTIVE`; a session whose pairing ended by any other route is refused with `AUTHORITY_EXPIRED`.

#### Scenario: Lone employee clocks in
- **WHEN** the only employee in the store scans the laptop's QR code on her registered phone, inside the geofence
- **THEN** her clock-in is recorded as verified by the store device, with no flags

#### Scenario: Device disabled mid-session
- **WHEN** a manager disables the store device and an employee then scans its QR code
- **THEN** the scan is refused with `SESSION_INACTIVE`

### Requirement: Exceptions still available
A store-device session SHALL count as an active verification session for the exception rules: while one is active, exception clock-out SHALL be unavailable and the employee SHALL be told to scan. When the store page is closed or the computer is off and no session is active, exception clock-out SHALL remain available as before.

#### Scenario: Laptop off
- **WHEN** the store laptop is off, its session has ended, and the employee needs to clock out
- **THEN** she can record an exception clock-out, flagged as usual

### Requirement: Unpair and disable
A person holding `store_devices.manage` for the workplace SHALL be able to unpair a store device (its paired browser stops working) or disable it (it can't be paired or used until re-enabled, and then needs setting up again), each with a reason of at least 3 characters, audited. Either action SHALL end the device's active session. Unpairing a device that isn't paired SHALL be refused with `INVALID_STATE`.

#### Scenario: Lost laptop
- **WHEN** a manager disables the store device of a stolen laptop
- **THEN** its session ends, its QR code stops working on the next request, and the action is audited

### Requirement: Store device permission
The permission catalogue SHALL include `store_devices.manage` ("Manage store devices"), scoped to workplaces. The Manager preset SHALL include it. Existing grants SHALL NOT change automatically. Superusers hold it everywhere.

#### Scenario: Manager preset
- **WHEN** a superuser applies the Manager preset for a workplace
- **THEN** the person can create, pair, unpair and disable store devices for that workplace

### Requirement: Reporting
Records verified by a store device SHALL show the "Store device" verifier badge wherever verifier badges appear (home status, history, the scan confirmation and result screens, and the flags screen), and the store device's name as the verifier. The temporary-verifier report SHALL keep listing only temporary-verifier records.

#### Scenario: History badge
- **WHEN** an employee opens their history after clocking in at the store laptop
- **THEN** the record shows "Verified by Store device" with the "Store device" badge
