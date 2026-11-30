## Purpose

Lets an authorised verifier (Lead on Duty, temporary verifier or manager) run a verification session that displays a server-signed QR code, which rotates and is tied to the verifier, the session and the workplace.

## ADDED Requirements

### Requirement: Starting a verification session
A user SHALL start a verification session at a workplace only when they hold valid authority there at that moment: an active duty assignment within its window, an active temporary grant, or the manager role for a workplace in their scope. A user SHALL have at most one active session. The session SHALL record the authority type, the authority source, who authorised it, the original Lead on Duty (if any) and the authority start and end times.

#### Scenario: Lead starts session
- **WHEN** a lead with active duty authority starts a session
- **THEN** a session is created with authority type `duty` and authority end equal to the duty end

#### Scenario: Second session for same verifier
- **WHEN** a verifier with an active session tries to start another
- **THEN** the system refuses with code `ACTIVE_SESSION_EXISTS`

#### Scenario: Manager session limit
- **WHEN** a manager starts a session at a scoped workplace
- **THEN** the session authority ends after the configured maximum (12 hours by default)

### Requirement: Verifier location at start
The system SHALL ask for the verifier's location when a session starts and compare it with the workplace geofence. A location outside the geofence, or no location, SHALL NOT block the session. It SHALL raise a `verifier_outside_geofence` flag.

#### Scenario: Verifier outside geofence
- **WHEN** a lead starts a session 400 metres from a workplace with a 100-metre geofence
- **THEN** the session starts and a `verifier_outside_geofence` flag is raised

### Requirement: Rotating QR token
While a session is active and its authority is valid, the system SHALL issue a signed QR token for the current 30-second server time window, encoded as an HTTPS scan link. Tokens SHALL be signed with a server-only secret. The response SHALL include the number of seconds until the token expires. Issuing a token SHALL re-check the session's authority.

#### Scenario: Token request during active authority
- **WHEN** the verifier's screen requests a token
- **THEN** the system returns a scan URL and `expiresIn` in seconds

#### Scenario: Token request after authority ended
- **WHEN** the verifier's screen requests a token after the temporary grant expired
- **THEN** the system responds with code `AUTHORITY_EXPIRED` and no token

### Requirement: Ending a session
The verifier SHALL be able to end their session. A session SHALL stop accepting scans when it is ended, when its authority ends, or when its authority is revoked. Ending records the time and the reason.

#### Scenario: Manual end
- **WHEN** a verifier ends their session
- **THEN** further scans of that session's tokens are rejected with code `SESSION_INACTIVE`

### Requirement: Verifier screen behaviour
The QR screen SHALL show the QR code, a countdown to rotation, the server time, the authority type and its end time. It SHALL request a new token when the current one expires, and SHALL try to keep the device screen awake.

#### Scenario: Temporary verifier banner
- **WHEN** a temporary verifier displays their QR screen
- **THEN** the screen shows "Temporary verifier" with the authority end time and the approver's name
