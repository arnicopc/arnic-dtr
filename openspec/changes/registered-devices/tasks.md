## 1. Design record

- [x] 1.1 Update `docs/SDD.md`: add D-40 (register and flag; manager-approved replacement) superseding D-04, amend BR-62, add BR-63 (registration rules), add `devices.approve` to the permission table, remove "Enforced device binding" from out-of-scope (note passkeys still deferred), add v3.6 to the change history

## 2. Database

- [x] 2.1 Add `device_registrations` and `device_change_requests` tables, their enums and partial unique indexes to `src/server/db/schema.ts`; add `unregistered_device` to `flag_type`
- [x] 2.2 Add `devices.approve` to `PERMISSIONS` and the Manager preset in `src/lib/permissions-catalogue.ts`
- [x] 2.3 Generate migration `0010` with `npm run db:generate`, check it replaces the `grant_known_permission` constraint, and apply it locally
- [x] 2.4 Integration tests: both partial unique indexes reject a second active registration (per user and per token) and a second pending request

## 3. Registration core

- [x] 3.1 Extract the device-cookie header builder from `src/server/http.ts` into a shared helper
- [x] 3.2 Implement `checkRegistration()` in `src/server/devices.ts` (lock, auto-register, `unknown` / `other_employee`), with audit on auto-registration
- [x] 3.3 Call it from scan confirmation and exceptions inside their transactions; in `recordEvidenceAndSignals()` raise `unregistered_device` with the two notes and stop raising `new_device`
- [x] 3.4 Better Auth `after` hook on `/sign-in/username`, `/two-factor/verify-totp` and `/two-factor/verify-backup-code`: set the cookie if missing and register on new session; never fail sign-in
- [x] 3.5 Integration tests: first sign-in registers; first use on a colleague's phone doesn't; existing signed-in employee registers on first scan; unknown and other-employee phones flag with the right notes; registered phone raises no device flag; exception on another phone gets both flags; concurrent first uses on two phones register exactly one

## 4. Requests, approval and removal

- [x] 4.1 `src/server/services/device-registrations.ts`: status, request (replaces pending, refuses own/other's phone), cancel, scoped pending list, approve (single transaction, `CONFLICT` if taken), reject (reason required), remove (reason required), history; all audited
- [x] 4.2 Self-decision and self-removal refused with `FORBIDDEN` for everyone including superusers; scope by home workplace, all-workplaces grant needed for employees without one
- [x] 4.3 API routes: `src/app/api/devices/` (me, requests, cancel), `src/app/api/manager/phone-requests/` (list, `[id]/decide`), `src/app/api/users/[id]/device/` (history, remove)
- [x] 4.4 Integration tests for every scenario in the spec's request, approval, removal and permission requirements, and add the new operations to the permission-matrix and 401-sweep tests

## 5. Interface

- [x] 5.1 User-agent to short description helper ("Safari on iPhone") with unit tests
- [x] 5.2 Employee: phone-status banner on home and scan; **Your phone** card on the profile with request, cancel and latest decision
- [x] 5.3 Back office: `/console/phone-requests` with **Waiting** and **Registered phones** views (nav entry in Review, gated by `devices.approve`); shared phone panel with history and **Remove registration**, also as a **Phone** tab in the Users screen
- [x] 5.4 Add the `unregistered_device` label to `status-badge.tsx` and the scan result messages; add the permission to the access screen
- [x] 5.5 End-to-end test: an employee on a second browser context sees the banner, requests, a manager approves, and the banner disappears; axe check on the new pages in both themes

## 6. Retention and maintenance

- [x] 6.1 `pruneStaleDevices()` keeps devices with an active registration
- [x] 6.2 Maintenance clears `user_agent` on ended registrations and decided requests past `evidence_retention_days`; include counts in the JSON summary
- [x] 6.3 Integration tests for both

## 7. Documentation and checks

- [x] 7.1 `docs/manual.html`: employee section (registered phone, banner, using one browser, changing phones), manager section (Phone requests, removing a lost phone), admin note (grant `devices.approve` to existing managers), new flag in the badges table
- [x] 7.2 Draft privacy-notice wording on keeping the registered phone's description, for DPO review; include registered phones and requests in **Download my data**
- [x] 7.3 Run `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:e2e`; all pass (439 unit/integration, 24 browser; sidebar screenshots re-recorded for the new nav item)
