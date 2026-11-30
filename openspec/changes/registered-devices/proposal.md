## Why

Today any employee can record attendance from any phone, and device use only raises after-the-fact `shared_device` and `new_device` flags (D-04, BR-62). The owner wants each employee tied to their own phone, so that attendance recorded from someone else's phone stands out, while nobody is ever blocked from clocking in.

## What Changes

- Each employee has **exactly one registered phone**. The first phone they sign in on is registered automatically and stays registered until a manager approves a replacement.
- A phone can be the registered phone of **only one employee**. If an employee's first sign-in is on a phone already registered to someone else, it is not registered for them.
- Scans and exception clock-ins/outs from a phone that isn't the employee's registered phone are **still recorded** but raise a new `unregistered_device` flag for manager review. The note says whether the phone is unknown or registered to another employee.
- `unregistered_device` replaces `new_device` for new events (`new_device` stays in the enum for existing records). `shared_device` is unchanged.
- **Changing phones:** the employee signs in on the new phone and taps **Use this phone instead**. A manager approves or rejects the request in the back office. Approval replaces the old registration; the old phone becomes unregistered.
- Managers can also **remove** a registration (for example, a lost phone), after which the next phone the employee uses is registered automatically.
- New permission `devices.approve` (workplace-scoped, by the employee's home workplace), included in the Manager preset. Nobody can approve their own request, superusers included.
- Every registration, request, approval, rejection, cancellation and removal is written to the audit log.
- Employees see their registered phone on their profile, and a banner on an unregistered phone.
- Passkeys (Face ID or fingerprint on each clock-in) are **out of scope**, deferred.
- SDD decision D-04 ("record and flag only") is superseded by D-40 ("register and flag; manager-approved replacement"). BR-62 is amended and BR-63 added.

## Capabilities

### New Capabilities
- `registered-devices`: Automatic first-phone registration, one phone per employee and one employee per phone, the `unregistered_device` flag on scans and exceptions, replacement requests with manager approval, removal, the `devices.approve` permission, employee and manager screens, and auditing.

### Modified Capabilities
<!-- The first change (lod-qr-attendance-verification) is not archived yet, so its specs are not in openspec/specs.
     Its "Device signal" requirement in attendance-recording is superseded as listed in design.md:
     employees may still use any device, but a device that isn't their registered phone raises
     `unregistered_device` instead of `new_device`. -->

## Impact

- **Database:** new tables `device_registrations` and `device_change_requests`; new flag type `unregistered_device`; `devices.approve` added to the permission check constraint and the Manager preset. One migration (`0010`).
- **Server:** `src/server/devices.ts` (registration lookup and auto-registration), `src/server/services/attendance.ts` and `exceptions.ts` (flag), a new `src/server/services/device-registrations.ts`, the sign-in hook in `src/server/auth/auth.ts` (set the device cookie and register on first sign-in), `src/lib/permissions-catalogue.ts`, and the stale-device prune (never prune a registered device).
- **API:** `GET /api/devices/me`, `POST /api/devices/requests`, `POST /api/devices/requests/:id/cancel`, `GET /api/devices/requests`, `POST /api/devices/requests/:id/approve|reject`, `POST /api/users/:id/device/remove`.
- **UI:** employee profile card and unregistered-phone banner; back-office **Phone requests** queue; registered phone on the user details page; flag label for `unregistered_device`.
- **Privacy:** a registered phone's user agent is kept while it is registered (beyond the 90-day evidence retention). The privacy notice needs a sentence for DPO review.
- **Docs:** `docs/SDD.md` (D-40, BR-62/BR-63, version history), `docs/manual.html`.
- **Known limit:** a web app identifies a phone by its browser cookie. Clearing browser data, private browsing, another browser, or switching between Safari and an iPhone home-screen app looks like a different phone, so employees should use one browser consistently.
