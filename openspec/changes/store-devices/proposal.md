## Why

One store (NANANGS MINIMART ARC) is always staffed by a single employee, so nobody else is there to show a QR code. Today her only options are daily exception clock-ins and clock-outs that a manager must clear (D-11, BR-40, BR-43), or a shared "store laptop" user account that needs signing in again most days and mislabels records as manager-verified. The store has a laptop that can show the QR code instead.

## What Changes

- New **store device**: a non-person verifier that belongs to one workplace and can only show that workplace's QR code. It can't clock in, sign in with a password, see records or decide anything.
- **Set up in the store:** a person with the new `store_devices.manage` permission signs in on the store's computer and chooses **Set up this computer as the store device**. That browser is paired to the store device and their own session is signed out. Pairing again from another computer unpairs the old one.
- **Locked to that computer:** the store device works only in the paired browser, through its own long-lived, httpOnly pairing cookie, not a normal sign-in. It needs no daily sign-in.
- **QR whenever the store page is open:** the paired computer's **Store QR** page starts a store-device verification session automatically and restarts it when it reaches its time limit (`store_device_session_max_h`, default 16 hours). Store hours vary, so there is no timetable. Pay still depends on schedules and approved overtime.
- **Location at every start:** the computer's location is checked when each session starts. Outside the geofence, or unavailable, raises the existing `verifier_outside_geofence` flag. It never blocks.
- **Honest labels:** events get the new verifier type `store_device` ("Verified by store device"), and sessions get the authority type `store_device`. Employees' registered phone and geofence checks apply as usual. A normal day raises no flags.
- A store device can verify anyone at its workplace, including a Lead on Duty, because it is not a person. It can never be the employee.
- **Managing:** list, rename, unpair, disable and re-enable store devices on the workplace's page. Disabling or unpairing ends its session on the very next request. All of it is audited.
- People lists (users, leads, schedules, timesheets, payroll, temporary authority) never show store devices.
- Exception clock-out stays available whenever no session is active, for example when the laptop is off.
- SDD: new D-41 (store devices may verify at single-staff workplaces), amends D-11 and BR-43 context, and adds BR-64. Passkeys and selfies stay out of scope.

## Capabilities

### New Capabilities
- `store-devices`: Store device accounts, pairing and unpairing, the paired-browser QR page, automatic session start and restart with location checks, the `store_device` authority and verifier types, the `store_devices.manage` permission, management screens, exclusion from people lists, and auditing.

### Modified Capabilities
<!-- lod-qr-attendance-verification is not archived, so its specs are not in openspec/specs. Its verification-sessions
     and attendance-recording requirements gain a fourth authority type (`store_device`) as described in design.md. -->

## Impact

- **Database:** `user.is_store_device` and a new `store_device_pairings` table. `store_device` added to the `authority_type` and `verifier_type` enums. New permission in the check constraint. New setting `store_device_session_max_h`. One migration (`0011`).
- **Server:** `src/server/services/store-devices.ts` (create, pair, unpair, disable, start session); `authority.ts` (`store_device` case in `resolveAuthority`); `services/sessions.ts` (session start for store devices, QR issuing); a `storeRoute()` wrapper in `http.ts` that authenticates by pairing cookie; `src/proxy.ts` (let `/store` through); filters for `is_store_device` in every people query.
- **API:** `GET /api/store/session`, `GET /api/store/qr`, `GET /api/store/roster` (paired-browser only); `GET/POST /api/workplaces/[id]/store-devices`, `POST /api/store-devices/[id]/pair|unpair|disable|enable|rename`.
- **UI:** `/store` QR page for the paired computer; store devices section on the workplace screen; "Store device" verifier badge; manual sections.
- **Privacy:** the store computer's location at session start (as for any verifier); no new employee data.
- **Known limit:** the pairing lives in one browser's cookie. Clearing that browser's data unpairs it, and a manager re-pairs on site.
