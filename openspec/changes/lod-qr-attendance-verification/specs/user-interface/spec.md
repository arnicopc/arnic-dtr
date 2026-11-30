## Purpose

Defines the user experience every screen must meet. That covers the mobile app for employees and verifiers and the back-office console for managers and admins. The goal is that the DTR looks consistent, works on any phone or desktop, is accessible, and always tells users what happened and what to do next.

## ADDED Requirements

### Requirement: Two role-appropriate shells
The system SHALL present two layouts:
- **Mobile app**, for employees and verifiers: designed for phones first, with bottom navigation (Home, Scan help, History, Profile, and Verify for users who currently hold verifier authority).
- **Back-office console**, for managers and admins: a sidebar navigation on desktop that collapses to a menu on small screens, with sections for Review queues, Duty schedule, Temporary authority, Reports, and (for admins) Users, Workplaces, Settings and Privacy. Admins see the review, operations and report sections in view-only mode.

Users SHALL see only the navigation items their role and current authority permit.

#### Scenario: Employee navigation
- **WHEN** an employee without verifier authority signs in on a phone
- **THEN** they see the mobile app with Home, Scan help, History and Profile, and no back-office links

#### Scenario: Manager on desktop
- **WHEN** a manager signs in on a desktop browser
- **THEN** they land in the back-office console with a sidebar showing only manager sections and an open-items count on Review queues

#### Scenario: Temporary authority appears
- **WHEN** an employee's temporary grant becomes active
- **THEN** a Verify item appears in their navigation until the grant ends or is revoked

### Requirement: Consistent design system
All screens SHALL use one shared set of colours, typography, spacing, corner radius and components. Colours SHALL be defined once and SHALL support light and dark themes, following the device setting by default with a user override. Attendance statuses SHALL use one consistent visual language across all screens:
- Verified
- Unverified
- Temporary verifier
- Corrected
- Flagged
- Inside, outside or unknown geofence

#### Scenario: Same badge everywhere
- **WHEN** an event verified by a temporary verifier is shown on employee history, the lead roster and the manager report
- **THEN** it carries the same "Temporary verifier" badge style, icon and wording on all three

#### Scenario: Dark mode
- **WHEN** a user's device is set to dark mode
- **THEN** every screen renders in the dark theme with readable contrast, including the QR screen, which keeps a white background behind the code for reliable scanning

### Requirement: Responsive layouts
Every screen SHALL work from 360 px wide phones to desktop widths without horizontal scrolling of the page. Mobile app screens SHALL keep primary actions within thumb reach. Back-office tables SHALL switch to stacked cards on narrow screens.

#### Scenario: Small phone
- **WHEN** the confirm page is opened on a 360 px wide screen
- **THEN** the verifier details and the primary action button are fully visible without horizontal scrolling

#### Scenario: Manager on phone
- **WHEN** a manager opens the flags queue on a phone
- **THEN** each flag is shown as a card with the same information and actions as the desktop table row

### Requirement: Accessibility
The UI SHALL meet WCAG 2.1 level AA:
- text contrast of at least 4.5:1
- every interactive element works with keyboard alone, with a visible focus indicator
- every input and icon-only control has an accessible name
- touch targets are at least 44 × 44 px
- status is never conveyed by colour alone (always icon plus text)
- dynamic changes (scan result, new roster rows, toasts) are announced to screen readers
- reduced-motion preferences disable non-essential animation

#### Scenario: Status without colour
- **WHEN** a user who cannot distinguish red from green views the roster
- **THEN** each row's status is identifiable by its icon and text label

#### Scenario: Keyboard-only manager
- **WHEN** a manager uses only the keyboard
- **THEN** they can open a flag, read the evidence, choose a decision, enter a reason and submit

### Requirement: Loading, empty, error and offline states
Every data view SHALL have a defined loading state (skeleton placeholders rather than a blank screen), an empty state with guidance, and an error state with a plain-language reason and the next step. When the device is offline, the app SHALL say so and SHALL NOT pretend an attendance action succeeded.

#### Scenario: Empty roster
- **WHEN** a lead starts a session and nobody has scanned yet
- **THEN** the roster shows "No scans yet. Ask employees to scan the code above."

#### Scenario: Offline confirmation
- **WHEN** an employee taps Confirm while offline
- **THEN** the app shows "You're offline. Your attendance was not recorded." with a retry button, and no success screen appears

#### Scenario: Expired QR error
- **WHEN** a scan is rejected with `QR_EXPIRED`
- **THEN** the error page says the code expired and asks the employee to scan the code currently on the verifier's screen

### Requirement: Clear action feedback
Every attendance action SHALL end in an unmistakable result screen showing:
- an icon
- the action
- the official server time in the workplace timezone
- the verifier and authority type
- a reference number

Other successful changes SHALL show a short confirmation message. Actions that can't be undone or that affect others SHALL require confirmation that names the consequence (revoke authority, reject request, dismiss flag, end session). Buttons SHALL show progress and SHALL prevent double submission while a request is pending.

#### Scenario: Successful clock-in
- **WHEN** an employee confirms clock-in
- **THEN** a full-screen success state shows "Clocked in 8:02 AM", the verifier's name and badge, and a reference number

#### Scenario: Revoking authority
- **WHEN** a lead taps Revoke on a temporary verifier
- **THEN** a dialog states that the person will immediately stop verifying attendance and requires a reason before confirming

#### Scenario: Double tap
- **WHEN** an employee taps Confirm twice quickly
- **THEN** only one request is sent and the button shows a progress indicator

### Requirement: Forms
Forms SHALL validate as the user goes, with messages next to the field. They SHALL keep entered values after a server error and SHALL mark required fields. Times SHALL be entered and shown in the workplace's timezone, with the timezone visible.

#### Scenario: Missing reason
- **WHEN** a manager submits a rejection without a reason
- **THEN** the reason field shows "A reason is required" and the other entered values remain

### Requirement: Back-office data tables
Back-office lists (flags, corrections, open shifts, users, duty assignments, reports) SHALL support sorting, filtering by the relevant status and type, text search by employee, pagination, and a detail panel without leaving the list.

#### Scenario: Filter flags
- **WHEN** a manager filters the flags queue to type "Exception clock-out" and status "Open"
- **THEN** only matching flags are listed, and the count updates

### Requirement: Verifier QR screen usability
The QR screen SHALL:
- show the QR code as large as possible (at least 70% of the screen width) on a high-contrast background
- show a visible countdown and the server time
- show a banner naming the authority type and when it ends
- show the latest scans without hiding the code
- warn clearly when authority ends within 5 minutes

#### Scenario: Authority ending soon
- **WHEN** a temporary verifier's grant has 4 minutes left
- **THEN** the banner changes to a warning showing the remaining time

### Requirement: Perceived performance
On a mid-range phone over a 4G connection, the scan confirm page SHALL become usable within 2.5 seconds of opening the scan link, and confirmation feedback SHALL appear within 1 second of the server response.

#### Scenario: Scan on mobile data
- **WHEN** an employee opens a scan link on a mid-range Android phone over 4G
- **THEN** the confirm button is usable within 2.5 seconds
