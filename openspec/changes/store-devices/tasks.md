## 1. Design record

- [x] 1.1 Update `docs/SDD.md`: D-41 (store devices verify at single-staff workplaces; accepted trade-off of no human witness), note on D-11, BR-64 (store device rules), roles table rows, data design for `store_device_pairings` and new enum values, v3.7 change history

## 2. Database

- [x] 2.1 Schema: `user.isStoreDevice`, `store_device_pairings` (+ enum `store_pairing_end`), `authority_type` and `verifier_type` gain `store_device`, `verification_sessions.store_pairing_id` with its check
- [x] 2.2 `store_devices.manage` in `PERMISSIONS` and the Manager preset; `store_device_session_max_h` setting
- [x] 2.3 Generate migration `0011`; add by hand a trigger refusing `permission_grants` rows for store devices; apply locally
- [x] 2.4 Integration tests: one active pairing per device, unique token hash, session check constraint, grant refused for a store device

## 3. Store device core

- [x] 3.1 `src/server/services/store-devices.ts`: create, rename, disable, enable, unpair, list (scoped), pair (ends previous, location flag, audit)
- [x] 3.2 `storeRoute()` wrapper and `dtr_store` cookie helpers in `http.ts`/`devices.ts`; store-device actor with no access
- [x] 3.3 `startStoreSession()`, store QR and store roster; `resolveAuthority()` `store_device` case; `verifierTypeFor()` mapping
- [x] 3.4 Pairing endpoint signs the manager out in that browser and sets the pairing cookie
- [x] 3.5 `peopleOnly()` filter applied to every people query (users, lead candidates, team pickers, schedules, timesheets, pay records, temporary authority, privacy gates, reports)
- [x] 3.6 Regression tests for "Existing verification is unchanged": a lead session and a manager session at a workplace that also has an active store-device session both verify as before; existing test suite passes without changes other than the documented expectation updates
- [x] 3.7 Integration tests for every other spec scenario: create, pair, re-pair unpairs the old browser, pairing outside flags, lone employee verified with no flags, Lead verified by store device, disabled or unpaired mid-session refuses with `AUTHORITY_EXPIRED`, session restart at the limit, exception clock-out unavailable while active and available after, store device never in people lists, permission matrix and 401 sweep

## 4. API

- [x] 4.1 `src/app/api/store/` (session, qr, roster) via `storeRoute()`
- [x] 4.2 `src/app/api/workplaces/[id]/store-devices` (list, create) and `src/app/api/store-devices/[id]/` (pair, unpair, disable, enable, rename) via `route()`
- [x] 4.3 Exclude `/store` from the proxy redirect

## 5. Interface

- [x] 5.1 `/store` full-screen QR page: QR, countdown, server time, workplace, today's scans, wake lock, automatic start and restart, "isn't set up" state
- [x] 5.2 `/console/store-devices` management page and nav entry (Operations, gated by `store_devices.manage`), "Set up this computer" flow with location prompt
- [x] 5.3 "Store device" verifier badge and label everywhere verifier types are shown; setting on the Settings screen; permission on the access screen
- [x] 5.4 End-to-end test: manager pairs a desktop context, the Store QR page shows a code, an employee scans and is verified by the store device, the manager disables it and the next scan is refused; axe checks on both new pages in both themes

## 6. Documentation and checks

- [x] 6.1 `docs/manual.html`: single-staff stores (setup on site, keeping the page open, what to do if it says not set up), manager section, flag and badge tables
- [x] 6.2 Privacy notice draft: store computer location at session start
- [x] 6.3 Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e`; all pass (462 unit/integration, 25 browser)
