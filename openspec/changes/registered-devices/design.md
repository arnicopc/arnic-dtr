## Context

See proposal.md for why. Current device handling:

- `requestMeta()` in `src/server/http.ts` reads the `dtr_device` cookie (random, 400-day, httpOnly) and the `route()` wrapper sets it on API responses when missing. Sign-in goes through Better Auth (`/api/auth/*`), which does not use `route()`, so a phone may have no device cookie yet at first sign-in.
- `resolveDevice()` in `src/server/devices.ts` upserts a `devices` row per `(user_id, device_token_hash)` on every scan confirmation and exception, returning `isNewForUser`.
- `recordEvidenceAndSignals()` in `src/server/services/attendance.ts` raises `new_device` and `shared_device`; exceptions reuse it.
- `pruneStaleDevices()` deletes `devices` rows unseen for the retention period and not referenced by evidence or scan attempts.
- Permissions are a fixed catalogue (`src/lib/permissions-catalogue.ts`) enforced by a check constraint on `permission_grants.permission`.
- Leads, managers and admins sign in with two-factor, so for them the session is created at `/two-factor/verify-totp` or `/two-factor/verify-backup-code`, not at `/sign-in/username`.

## Goals / Non-Goals

**Goals:**
- One registration model used by sign-in, scans and exceptions, with database constraints guaranteeing one phone per employee and one employee per phone.
- No new way for attendance to be refused: every rule here produces a flag, never a rejection.
- Registration survives the 90-day stale-device cleanup.

**Non-Goals:**
- Passkeys or any biometric check (deferred).
- Device checks for verifiers starting sessions or showing QR codes. Only the employee side of attendance is covered.
- Hardware identifiers, fingerprinting or IMEI. A web app can't read them reliably, and they raise privacy concerns.
- Back-filling registrations from historical `devices` rows. Registration starts from the first use after deployment, which is simpler to explain and avoids guessing which old phone is "theirs".

## Decisions

### D1. Separate `device_registrations` table, keyed by token hash
```
device_registrations(
  id uuid pk, user_id fk user, device_token_hash text, user_agent text null,
  source device_registration_source('first_use','approved_request'), request_id fk null,
  registered_at, ended_at null, ended_reason device_registration_end('replaced','removed') null,
  ended_by fk user null, ended_note text null)
unique device_reg_one_per_user (user_id) where ended_at is null
unique device_reg_one_per_phone (device_token_hash) where ended_at is null
check device_reg_end_complete: (ended_at is null) = (ended_reason is null)
check device_reg_request_source: (source = 'approved_request') = (request_id is not null)
```
Keyed by the token hash rather than `devices.id` because `devices` rows are per user. The same cookie gives a different `devices` row for each account, but "one employee per phone" is about the physical cookie. The partial unique indexes enforce both rules in the database, so concurrent first uses on two phones can't both win.

*Alternative:* an `is_registered` column on `devices`. Rejected: it can't express "one employee per token" across users' rows, and the history of past registrations would be lost.

### D2. `device_change_requests` table
```
device_change_requests(
  id uuid pk, user_id fk, device_token_hash, user_agent null, reason text null,
  status device_request_status('pending','approved','rejected','cancelled') default 'pending',
  requested_at, decided_by fk null, decided_at null, decision_reason null)
unique device_req_one_pending (user_id) where status = 'pending'
check device_req_reason_len: reason is null or char_length(reason) <= 500
check device_req_reject_reason: status <> 'rejected' or decision_reason is not null
check device_req_not_self_decided: decided_by is null or decided_by <> user_id
```
A new request cancels the pending one in the same transaction (spec: "a new request replaces the pending one"). Cancelling sets `decided_at` (with no `decided_by`), so the retention purge (D9) treats cancelled requests like decided ones. The self-decision check backs up the service rule in the database.

### D3. Registration check in one function
`src/server/devices.ts` has `registrationStatus(db, userId, tokenHash)` (read-only: `registered | unknown | other_employee | none`) and `checkRegistration(db, { userId, tokenHash, userAgent, now, actor, requestId?, ip? })`, which returns `'registered' | 'auto_registered' | 'unknown' | 'other_employee'`. When the status is `none` it runs `insert … on conflict do nothing` against both partial unique indexes:
- inserted → `auto_registered` (audit `device.registered`, source `first_use`)
- nothing inserted → a concurrent request won; it re-reads once and returns the real status

No row lock is needed: the unique indexes decide the race, and `on conflict do nothing` doesn't abort the surrounding transaction.

It is called from `recordEvidenceAndSignals()` in `attendance.ts`, which both scan confirmation and exceptions already use, inside their transaction.

### D4. Flagging
In `recordEvidenceAndSignals()`, the `new_device` block is replaced:
- `unknown` → `unregistered_device`, note "Not the employee's registered phone."
- `other_employee` → `unregistered_device`, note "Phone registered to another employee."
- `registered` / `auto_registered` → no device-registration flag

`shared_device` logic is unchanged. `new_device` stays in the enum, in `INFORMATIONAL_FLAGS` and in `FLAG_LABELS` for existing flags, but is no longer raised. `unregistered_device` is **not** informational: it needs a manager decision. Its label is "Not their registered phone", and the scan confirmation screen lists it among the reasons a record may be reviewed.

### D5. Registration at sign-in
`registerPhoneAtSignIn()` in `src/server/auth/auth.ts` runs from the existing Better Auth `after` hook on `/sign-in/username`, `/two-factor/verify-totp`, `/two-factor/verify-backup-code` and `/two-factor/verify-otp`, only when `ctx.context.newSession` exists. It reads `dtr_device` with `ctx.getCookie()`. If the cookie is missing or too short, it generates a token and sets it with `ctx.setCookie()` using the same attributes as API responses (`DEVICE_COOKIE_MAX_AGE_S`, `deviceCookieSecure()`, shared from `devices.ts`; `http.ts` now uses `deviceCookieHeader()`). Then it calls `checkRegistration()` in its own transaction, with the user as the audit actor. Failures are logged with `safeErrorSummary()` and never fail the sign-in. Scans and exceptions also call `checkRegistration()` (D3), which covers employees already signed in at deploy time.

### D6. Permission `devices.approve`
Added to `PERMISSIONS` ("Approve phone changes", group "Decisions", workplace-scoped) and to the Manager preset, after `evidence.view`. The migration replaces the `grant_known_permission` check constraint. Scope is the employee's `home_workplace_id`, checked with `can(access, "devices.approve", homeWorkplaceId)`, which is only true for an all-workplaces grant when there is no home workplace. Self-decisions and self-removal are refused with `SELF_APPROVAL`, the code the codebase already uses for "decide your own" (overtime, pay records), superusers included (BR-05). Conflicts use the existing `INVALID_STATE` code; there is no `CONFLICT` code. The historical role-migration test now expects the preset without `devices.approve`, because existing managers deliberately don't receive it.

### D7. Services and API
`src/server/services/device-registrations.ts`: `myPhoneStatus`, `requestPhoneChange` (registers straight away when the employee has none), `cancelPhoneRequest`, `listPhoneRequests` (scoped; own requests included with `isOwn`), `decidePhoneRequest` (approve/reject, schema `decidePhoneSchema`), `removePhoneRegistration`, `phoneHistory(userId)`, `listRegisteredPhones` (scoped).
Approval runs in one transaction: lock the request (it must still be pending), check that no one else holds the phone, end the active registration (`replaced`), insert the new one (`approved_request`, with `on conflict do nothing`), and mark the request approved. If the phone is taken, it fails with `INVALID_STATE` "This phone has since been registered to another employee.", which rolls back and leaves the request pending.
Routes (all via `route()`, following the existing employee/manager layout):
- Employee: `GET /api/devices/me`, `POST /api/devices/requests`, `POST /api/devices/requests/[id]/cancel`
- Manager: `GET /api/manager/phone-requests`, `POST /api/manager/phone-requests/[id]/decide` (`{ decision, reason? }`, like overtime)
- Per employee: `GET /api/users/[id]/device` (history), `POST /api/users/[id]/device/remove`

### D8. UI
- **Employee** (`src/components/phone-status.tsx`): `PhoneStatusBanner` on home and scan, and `MyPhoneCard` under Profile → Your phone. Both are client components that call `GET /api/devices/me`, because the scan page is a client flow, and because that call also sets the device cookie if the browser has none. They follow the existing version-counter fetch pattern (the `react-hooks/set-state-in-effect` lint rule forbids calling a loader directly in an effect).
- **Back office:** `/console/phone-requests` with two views, **Waiting** (default) and **Registered phones** (`?view=phones`), using the shared `DataTable`, `ConfirmDialog` (reason required only on reject) and a `Sheet`. The nav entry "Phone requests" (icon `smartphone`) is in the Review section for anyone holding `devices.approve`. There is no user details page, and managers can't open the Users screen (it needs `users.manage`). So the per-employee panel (`src/components/phone-panel.tsx`: current phone, history, **Remove registration**) opens from **Registered phones** and also appears as a **Phone** tab in the Users screen sheet.
- User-agent strings are shown as a short description ("Safari on iPhone"), using `describePhone()` in `src/lib/user-agent.ts`, a small pure parser with unit tests.

### D9. Retention
`pruneStaleDevices()` skips a `devices` row when the same user and token hash has an active registration. `purgeOldPhoneDetails(db, cutoff)` nulls `user_agent` on registrations ended, and requests decided or cancelled, before `evidence_retention_days` ago. Maintenance reports it as `phoneDetailsPurged`. The personal data export (`privacy.ts`) includes registered phones and phone requests, and the privacy-notice draft has two sentences on registered phones for DPO review.

## Risks / Trade-offs

- **The cookie is the identity** → clearing data, private browsing, another browser, or Safari vs the home-screen app looks like a new phone. Mitigation: banner copy and the manual tell employees to use one browser, the request flow fixes it in minutes, and flags never block attendance.
- **First-use race** (employee signs in on a friend's phone first) → the friend's phone is already registered to the friend, so the employee isn't registered there, and their own phone registers on next use. If the friend has no registration yet, the first account to use the phone claims it. Managers can see and fix this from the user page.
- **Flag noise right after rollout** → none for registered phones. Employees who switch browsers will raise flags until they request. Managers dismiss these in bulk on the flags page.
- **Privacy** → user agents of registered phones are kept beyond 90 days. Mitigation: hash-only tokens and purge after the registration ends. The privacy notice needs a sentence for DPO review (task).
- **Sign-in hook failures** → wrapped and logged, never blocking sign-in. Scans re-attempt registration anyway.

## Migration Plan

1. Migration `0010_registered_devices`: enums, two tables with partial unique indexes, `unregistered_device` added to `flag_type`, and the replaced `grant_known_permission` constraint. Default privileges already grant `arnic_app` access to new tables.
2. Deploy. No back-fill. Registrations appear as people sign in or record attendance.
3. Superuser re-applies the Manager preset, or grants `devices.approve`, to existing managers. This is a manual step listed in the manual.
4. Production uses the free Render setup, which has no pre-deploy step: the build command runs `npm run db:migrate`, so the migration applies on the next deploy.
5. Rollback: redeploy the previous build. The new tables and enum value are unused by it. `ALTER TYPE … ADD VALUE` can't be reverted, but that's harmless.

## Fixed alongside: daily maintenance could not start

`npm run maintenance` failed before doing anything. `scripts/maintenance.ts` imports `services/privacy`, which imports `services/pay-records`, which imports `env.ts`, which starts with `import "server-only"`. That package throws unless the `react-server` export condition is set, and Next.js sets it but plain `tsx` doesn't. This came from the payroll work, before this change. The script now runs as `tsx --conditions=react-server scripts/maintenance.ts`, which resolves `server-only` to its empty module exactly as Next.js does. The Render cron command (`npm run maintenance`) is unchanged.
