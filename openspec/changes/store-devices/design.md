## Context

See proposal.md for why. Relevant current state:

- Verification sessions (`verification_sessions`) and attendance events reference the verifier as a `user` row (`verifier_id`), with `authority_type` (`duty | temporary | manager`) and, on events, `verifier_type` (`duty_lead | duty_exception | temporary | manager`). A check constraint on events requires `verifier_id` and `verifier_type` for QR events.
- `resolveAuthority()` in `src/server/authority.ts` re-checks a session's authority on every token, scan and confirmation. `canVerify()` in `policies.ts` refuses self-verification and temporary verifiers verifying a Lead on Duty.
- API routes use `route()` in `src/server/http.ts`, which requires a Better Auth session (12 hours, refreshed every 30 minutes of use). `src/proxy.ts` redirects page loads without a session cookie to sign-in.
- Manager sessions last `manager_session_max_h` (12). Verifier location at session start raises `verifier_outside_geofence` when outside (BR-61).
- Registered phones (D-40) already identify browsers by the `dtr_device` cookie; employee checks run in `recordEvidenceAndSignals()`.

## Goals / Non-Goals

**Goals:**
- **Additive only.** Nothing existing changes for workplaces without a store device, and people keep every existing way to verify at workplaces with one. Existing tables only gain nullable columns, a defaulted boolean and enum values. Existing routes, services and screens keep their signatures and behaviour. The existing test suite must pass unmodified, apart from the two known expectation updates for any new Manager-preset permission (the role-migration test and the back-office sidebar screenshots).
- A store computer that shows the QR code all day without anyone signing in, and that only works in the one browser a manager set up on site.
- No change to how employees scan, or to the attendance core: a store device is just another verifier.
- Every way to misuse it (moving the laptop, pairing elsewhere, disabled device) is either refused or flagged.

**Non-Goals:**
- A timetable for store hours (they vary). The QR runs whenever the page is open; pay already follows schedules and approved overtime.
- Selfies, passkeys or camera checks.
- Store devices at multi-staff workplaces are allowed but not promoted; nothing restricts them to solo stores.
- Kiosk-mode operating-system setup (that's a manual note: keep the browser open, disable sleep).

## Decisions

### D1. A store device is a `user` row with `is_store_device = true`
It gets `role = 'employee'`, `home_workplace_id` = its workplace, a generated username `store-<6 hex>`, a placeholder email (`@store.arnic-dtr.invalid`), `is_lead_eligible = false`, `temp_verifier_eligible = false` and **no credential row in `account`**, so password sign-in is impossible. The trigger `permission_grants_no_store_device` (function `refuse_store_device_grant()`) refuses grants to store devices. `updateUser()` and `setSuperuser()` treat a store device id as `NOT_FOUND`.

*Why:* sessions, events, rosters and reports already key on `verifier_id → user`, and the append-only events table has a constraint requiring it. A separate verifier entity would mean altering that constraint and every verifier join.

*Cost:* every people query must exclude store devices. `peopleOnly()` in `src/server/people.ts` (`eq(user.isStoreDevice, false)`) is applied in `listUsers`, `leadCandidates`, `grantCandidates`, `scheduleBoard`, `teamTimesheets`, `leaveOverview`, `listPayRecords`, the pay import's user match, `listRegisteredPhones` and the overtime page's team picker. An integration test asserts the device is missing from each.

### D2. Pairing cookie instead of a sign-in
`store_device_pairings(id, store_device_id fk user, token_hash, paired_by fk user, paired_at, latitude null, longitude null, accuracy_m null, geo_status, user_agent null, ended_at null, ended_reason enum(unpaired, replaced, disabled) null, ended_by null, ended_note null)`, with `unique (store_device_id) where ended_at is null` and `unique (token_hash)`.
The browser holds `dtr_store` = 32 random bytes (httpOnly, Secure on HTTPS, SameSite=Lax, 400 days); only its SHA-256 is stored. `authenticateStore()` in `src/server/store-auth.ts` resolves the cookie: active pairing, device `active` and `is_store_device`, workplace active. `storeRoute()` in `http.ts` uses it and builds a store-device actor with `NO_ACCESS`, never setting the employee `dtr_device` cookie. Failure returns `UNAUTHENTICATED`, so the existing 401 sweep covers the new routes unchanged. `api()` in `api-client.ts` skips its sign-in redirect for `/api/store/*`. Better Auth is not involved, so there is no 12-hour expiry.

*Alternative:* a long Better Auth session for a shared account. Rejected: it needs two-factor, can be used from any browser that learns the password, and labels records as manager-verified.

### D3. Pairing is done by a signed-in manager on the store computer
`POST /api/store-devices/[id]/pair` (normal `route()`, needs `store_devices.manage` for the device's workplace) takes the browser's location. In one transaction it ends any active pairing (`replaced`) and its session, creates the new pairing with its location and `geo_status`, and audits `store_device.pair`. It raises **no** flag itself, because `attendance_flags.flag_target` requires an event or a session and the existing flag rules are kept unchanged. The pairing's geo status is shown on the store devices screen, and the session that `/store` starts straight afterwards raises `verifier_outside_geofence` when outside. The response sets `dtr_store` and revokes the manager's Better Auth session in that browser (`auth.api.signOut` with the request headers, plus clearing the session cookie). The client then navigates to `/store`. Requiring the manager's own sign-in, two-factor included, in the store's browser is what keeps pairing on site.

### D4. Sessions: new authority type `store_device`
Enums: `authority_type` gains `store_device`, and `verifier_type` gains `store_device`. `verification_sessions` gains `store_pairing_id uuid null fk`, with check `session_store_ref`: `(authority_type::text = 'store_device') = (store_pairing_id is not null)`. The `::text` is needed because Postgres refuses to use an enum value in the same transaction that adds it, and Drizzle runs migrations in one transaction.
`startStoreSession(storeCtx, { pairingId, workplaceId }, { location })` in `sessions.ts`: reuses `closeStaleSessions()` and the session insert path with `authorityType: 'store_device'`, `authorityStartsAt: now`, `authorityEndsAt: now + store_device_session_max_h`, and the existing verifier-geofence flag. An existing active session for the device is returned rather than duplicated, because the unique "one open session per verifier" index already exists.
`resolveAuthority()` case `store_device`: `now < authorityEndsAt`; the session's `store_pairing_id` pairing has not ended; the device is still a store device; the workplace is active. Otherwise `AUTHORITY_EXPIRED`. (The existing first check, an inactive verifier, still returns `SESSION_INACTIVE`, and unpair/disable end the session, so those scans get `SESSION_INACTIVE`.)
`verifierTypeFor()` maps `store_device → store_device`. `canVerify()` needs no change: the device is never the employee, and the Lead rule only concerns `temporary`.

### D5. Store page and routes
`/store` (`src/app/store/`) is a page outside the `(app)` and `(console)` shells. The proxy matcher excludes exactly `store(?:/|$)`. Its client component calls:
- `POST /api/store/session` (`{ location }`): starts or returns the active session
- `GET /api/store/qr`: the current token URL plus `sessionId`, same shape as `/api/sessions/[id]/qr`
- `GET /api/store/roster`: the running session's scans, via the existing `sessionRoster()` (the device is the session's own verifier)

The page restarts the session when the QR call returns `SESSION_INACTIVE` or `AUTHORITY_EXPIRED`, and shows "This computer isn't set up as a store device." on `UNAUTHENTICATED`. It reuses `useWakeLock`, `CountdownRing` (now exported from `session-panels.tsx`) and `Roster` (new optional `endpoint` prop; its default is unchanged).

### D6. Setting
`store_device_session_max_h` (default 16, 1–24) in `settings.ts`, shown on the Settings screen.

### D7. Permission
`store_devices.manage` ("Manage store devices", group "Operations", workplace-scoped) is added to `PERMISSIONS`, the Manager preset and the check constraint. Existing managers don't receive it automatically (same pattern as D-40); the historical role-migration test excludes it.

### D8. Management UI
`/console/store-devices` (nav entry "Store devices", icon `monitor`, Operations section, for anyone holding the permission) lists devices in scope with workplace, status (Not set up / Paired since … on "Chrome on Windows computer" / Disabled), last session start and its geo status. Actions: Create, Rename, **Set up this computer**, Unpair, Disable, Enable. Unpair, Disable and Enable need a reason; Create, Rename and Set up don't. Each is confirmed with `ConfirmDialog`. API: `GET`/`POST /api/store-devices`, and `POST /api/store-devices/[id]/pair|unpair|disable|enable|rename`. The pair route appends the `dtr_store` cookie and the sign-out cookies from `auth.api.signOut`, then the client navigates to `/store`.

### D9. Labels
`StatusBadge` gets `storeDevice` ("Store device", monitor icon), and `verifierStatus()` maps `store_device` to it, so home, history, scan and flags screens show it with no other changes. The verifier page's `AUTHORITY_LABEL` gains `store_device` for type completeness. `FLAG_LABELS` is unchanged. No report groups by verifier type; the temporary-verifier report still filters `temporary` only.

## Risks / Trade-offs

- **No human witness** → the store device proves the employee was at the laptop and on her registered phone, not who was holding it. Mitigation: registered phones (D-40), the geofence, labelled records, and managers can still verify in person. The SDD records it as an accepted trade-off for single-staff workplaces (D-41).
- **Laptop taken home** → the next session start (at most 16 hours later) raises `verifier_outside_geofence`, and her clock-ins there raise `outside_geofence`. It's flagged, not blocked, consistent with D-04/BR-60.
- **QR photographed and forwarded** → same 40-second token life and geofence flags as any session.
- **Browser data cleared** → the pairing is lost and the page says it isn't set up. A manager re-pairs on site. Exception clock-out covers the gap.
- **People-list leaks** → handled by `peopleOnly()` and a test that checks every listing.
- **Laptop location accuracy** → Wi-Fi positioning can be off by tens of metres. The geofence radius may need widening for that workplace, which can be tuned per workplace.

## Migration Plan

1. Migration `0011_store_devices`: `user.is_store_device boolean not null default false`; `store_device_pairings`; enum values; `verification_sessions.store_pairing_id` and its check; trigger refusing permission grants to store devices; updated `grant_known_permission`.
2. Deploy (Render's build runs migrations).
3. A superuser grants `store_devices.manage` to the manager (or re-applies the Manager preset).
4. The manager creates "NANANGS MINIMART ARC – Counter laptop", signs in on the store laptop, and chooses **Set up this computer**. They leave the Store QR page open, with sleep disabled.
5. Rollback: redeploy the previous build. Store-device sessions then fail authority checks (unknown type), so employees fall back to exception clock-out. Enum values stay.

## As built: tests

- `tests/integration/store-devices.test.ts`: existing verification unchanged (lead and manager sessions next to a running store device), database rules, lone-employee verification with no flags, Lead verified by a store device, outside setup and start, session resume and restart, re-pairing, disabling (scan refused, exception clock-out available again), unpairing, permissions, and absence from every people list.
- Permission matrix: "create store device" and "list store devices". The 401 sweep covers the new routes unchanged.
- Existing tests changed only where expected: the role-migration test excludes permissions added to the Manager preset later, the unit-test manager fixture mirrors the preset, and the back-office sidebar screenshots were re-recorded for the new nav item.
- End-to-end: the manager sets up a desktop browser, the Store QR page shows a code, an employee scans it and sees "Store device", a superuser disables it and the page shows it isn't set up. Accessibility is checked on both new pages, in both themes.
