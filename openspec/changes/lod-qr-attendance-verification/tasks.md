## 1. Project scaffold

- [x] 1.1 Initialise git repo, Next.js App Router project with TypeScript (strict), ESLint and Prettier
- [x] 1.2 Add dependencies: drizzle-orm, drizzle-kit, pg, better-auth, zod, qrcode; dev: vitest, @playwright/test
- [x] 1.3 Add environment config with Zod validation (DATABASE_URL, DATABASE_URL_MIGRATOR, APP_URL, QR_SECRETS with key IDs, AUTH_SECRET); `.env.example`
- [x] 1.4 Set up Vitest with a disposable Postgres test database helper (create, migrate, truncate) and Playwright with mobile viewports
- [x] 1.5 Add CI workflow: lint, typecheck, unit tests, integration tests against Postgres service
- [x] 1.6 Create error envelope helper `{ error: { code, message } }` with typed error codes

## 1A. Design system and layout shells

- [x] 1A.1 Install Tailwind CSS, initialise shadcn/ui, add lucide-react, next-themes, sonner, react-hook-form, @tanstack/react-table
- [x] 1A.2 Define design tokens in `src/styles/tokens.css` (colour, status colours, spacing, radius, typography) with light and dark values; check text contrast meets 4.5:1
- [x] 1A.3 Add base shadcn components (button, input, textarea, select, dialog, alert-dialog, sheet, tabs, card, badge, table, skeleton, toast, form, dropdown-menu, avatar) and restyle them to the tokens
- [x] 1A.4 Build shared components: `StatusBadge`, `ServerClock`, `TimeDisplay` (workplace timezone), `EmptyState`, `ErrorState`, `OfflineBanner`, `ConfirmDialog` (names the consequence, reason field), `SubmitButton` (pending state, double-submit guard)
- [x] 1A.5 Mobile app shell `(app)` route group: top bar, bottom navigation driven by policies, 480 px content width
- [x] 1A.6 Back-office shell `(console)` route group: collapsible sidebar, top bar, user menu, detail sheet pattern, 1280 px content width
- [x] 1A.7 `DataTable` wrapper (sort, filter, search, paginate; stacked cards below md breakpoint)
- [x] 1A.8 Theme toggle (system, light, dark) and reduced-motion handling
- [x] 1A.9 Playwright plus @axe-core/playwright setup with phone (360 × 740) and desktop (1280 × 800) projects; the accessibility check fails CI on serious violations
- [x] 1A.10 Component gallery page (development only) showing every shared component and status badge in both themes, for visual review

## 2. Database schema and integrity

- [x] 2.1 Drizzle schema: users, workplaces, manager_workplaces, settings, privacy_notices, privacy_notice_acceptances
- [x] 2.2 Drizzle schema: duty_assignments, temp_verifier_grants, verification_sessions (with check constraints and partial unique active-session index)
- [x] 2.3 Drizzle schema: devices, scan_attempts, attendance_events (all check constraints, unique scan_attempt_id, unique voids_event_id), attendance_evidence
- [x] 2.4 Drizzle schema: attendance_flags, correction_requests, audit_log, rate_limits
- [x] 2.5 SQL migration: `forbid_update_delete()` trigger on attendance_events and audit_log
- [x] 2.6 SQL migration: restricted app role (SELECT/INSERT only on append-only tables) separate from migrator role
- [x] 2.7 Seed script: default settings, first admin, first privacy notice draft
- [x] 2.8 Integration tests: UPDATE/DELETE rejected on events and audit log as app role; self-verify, self-approval and incomplete temporary-snapshot inserts rejected by constraints

## 3. Core server services

- [x] 3.1 Settings service (typed getters with defaults) and audited settings update
- [x] 3.2 Audit helper `audit(tx, {actor, action, entity, before, after, reason})` used by all mutations
- [x] 3.3 Transaction helper with per-employee row lock (`lockEmployee(tx, id)`)
- [x] 3.4 Geo utilities: haversine distance, geo_status, distance band; unit tests
- [x] 3.5 Database-backed rate limiter (fixed window upsert); unit and integration tests
- [x] 3.6 Device cookie: issue random httpOnly device token, store hash in devices, resolve device_id per request

## 4. Authentication and access

- [x] 4.1 Configure Better Auth with Drizzle adapter, database sessions, username (employee number) and two-factor plugins, and sign-in rate limiting
- [x] 4.2 Enforce TOTP enrolment and verification for lead-eligible, manager and admin users
- [x] 4.3 Implement `requireActor()` (session, active user, notice acceptance) and redirect-only middleware
- [x] 4.4 Policy module (`canStartSession`, `canApproveGrant`, `canGrant`, `canRevokeGrant`, `canResolveFlag`, `canDecideCorrection`, `canViewEvidence`, manager scope) with unit tests for every role
- [x] 4.5 Sign-in, TOTP enrolment and sign-out pages; return-to scan link after sign-in

## 5. Administration

- [x] 5.1 Admin users API and pages (role, eligibility flags, home workplace, photo upload ≤200 KB, deactivate)
- [x] 5.2 Admin workplaces API and pages (timezone, coordinates, geofence radius default 100 m) and manager workplace assignment
- [x] 5.3 Admin settings page with required reason
- [x] 5.4 Privacy notice publishing (versioned) and acceptance gate page; `NOTICE_REQUIRED` handling
- [x] 5.5 Authenticated photo route
- [x] 5.6 Authorisation tests for all admin endpoints across roles

## 6. Duty scheduling

- [x] 6.1 Duty assignment create and cancel API with validation, eligibility, scope and audit
- [x] 6.2 Exception duty assignment (required reason, not for self)
- [x] 6.3 Manager duty schedule page
- [x] 6.4 Unit tests for duty window with grace, midnight crossing and timezone edges

## 7. Verification sessions and QR tokens

- [x] 7.1 `resolveAuthority(session, now)` for duty, temporary and manager; unit tests
- [x] 7.2 Token service: sign and verify with key IDs, window and 10-second overlap, constant-time compare; unit tests at overlap seconds 9, 10 and 11, two windows old, tampered and unknown key
- [x] 7.3 `POST /api/sessions` (authority check, one active session, lazy close of stale sessions, verifier geofence flag, audit)
- [x] 7.4 `GET /api/sessions/current`, `GET /api/sessions/:id/qr`, `POST /api/sessions/:id/end`
- [x] 7.5 Verifier QR screen: `qrcode` render, countdown driven by expiresIn, server clock, authority banner, Wake Lock with fallback hint
- [x] 7.6 Lead home page: duty card, start session (disabled with reason outside window)

## 8. Scan and attendance recording

- [x] 8.1 `/scan?t=` page: validate token, authority, self-verify and temporary-verifying-lead policy, rate limit; log scan_attempt with result; issue hashed nonce; render confirm or error page
- [x] 8.2 State service: effective events (exclude voided), current state, last effective event; unit tests incl. voids and backdated corrections
- [x] 8.3 `POST /api/attendance/confirm`: nonce check and consume, authority re-check, lock, cooldown duplicate (200), quick-reversal acknowledgement, state check, insert event with copied authority snapshot, evidence, flags (geofence, device, quick reversal, temporary verifier, exception duty), audit
- [x] 8.4 Long-shift flag when a clock-out closes a shift over the maximum
- [x] 8.5 Confirm page UI (action button, verifier photo and badge, nonce countdown, location prompt, quick-reversal dialog), success and error pages
- [x] 8.6 `GET /api/attendance/status` and `GET /api/attendance/history`; employee home and history pages with badges
- [x] 8.7 Integration tests: 20 concurrent confirms create one event; nonce replay; nonce of another user; authority revoked between scan and confirm; client clock ignored; cooldown at 119 and 121 seconds; GPS denied creates flag not rejection; shared device flag

## 9. Verifier roster and flagging

- [x] 9.1 `GET /api/sessions/:id/roster?since=` returning verified events (geo status only) and attention attempts
- [x] 9.2 Roster UI with Verified and Attention tabs, 5-second polling, flag action
- [x] 9.3 `POST /api/flags` for verifiers (own sessions, including the LOD for temporary sessions in their workplace) and managers
- [x] 9.4 Tests: verifier can't see coordinates; can't flag other verifiers' sessions outside scope

## 10. Temporary verifier authority

- [x] 10.1 Request API (eligibility, open shift at workplace, one pending or active grant) and employee request page
- [x] 10.2 Approve and reject API (on-duty lead or scoped manager, not self, not temporary verifier; lead uses default length; record original LOD), audit
- [x] 10.3 Manager direct grant API with duration ≤ maximum, and grant form
- [x] 10.4 Revoke API (approver, scoped manager, original LOD) and relinquish by ending the session
- [x] 10.5 Temporary session start via `POST /api/sessions` using an active grant; `GET /api/temp-authority/mine`
- [x] 10.6 Lead home: pending requests list, active temporary verifiers with revoke and view roster
- [x] 10.7 Integration tests: self-grant blocked; temporary verifier granting blocked; off-duty lead blocked; scan at expiry −1 s and +1 s; revocation takes effect immediately; event carries all required temporary fields and remains unchanged after revocation

## 11. Exception attendance

- [x] 11.1 Exception clock-out API (open shift, no active session at shift workplace, reason, location, unverified, `exception_clock_out` flag)
- [x] 11.2 Lead exception clock-in API (Lead on Duty in window, no other session active, reason, `exception_clock_in` flag)
- [x] 11.3 Status flags `exceptionAvailable` and `exceptionClockInAvailable`; employee and lead UI entry points
- [x] 11.4 Integration tests: blocked while a session is active; non-lead exception clock-in forbidden; always flagged

## 12. Manager review

- [x] 12.1 Flags queue API and page (filter by type and status) with evidence panel
- [x] 12.2 Flag resolution API (upheld or dismissed, reason, not own, not raised by self); exception dismissal records void plus replacement in the same transaction
- [x] 12.3 Correction request API for employees (create, list mine, withdraw) and correction form page
- [x] 12.4 Correction decision API: sequence validation, void and add events marked `manager_corrected`, linked to request, not own, audit
- [x] 12.5 Open long-shift queue API and page; employee long-shift correction prompt
- [x] 12.6 Temporary-verifier events report API and page
- [x] 12.7 Audited evidence view `GET /api/manager/events/:id/evidence`
- [x] 12.8 Integration tests: manager can't decide own correction; invalid sequence refused; original events retained after change-time approval; same-team approval allowed

## 13. Privacy and maintenance

- [x] 13.1 `scripts/maintenance.ts`: evidence purge (null columns, set purged_at) with review hold; long-shift flag reconciliation without duplicates; idempotent
- [x] 13.2 `GET /api/privacy/my-data` employee self-export
- [x] 13.3 Logging policy: redact coordinates, tokens, nonces and passwords; verify with test
- [x] 13.4 Draft privacy notice text for DPO review (collected data, purpose, retention, access, rights, DPO contact)
- [x] 13.5 Integration tests: purge at 91 days; hold while flag open; events untouched by purge

## 14. Hardening and pilot readiness

- [x] 14.1 Security headers (CSP, HSTS, frame-ancestors), secure cookies, HTTPS-only
- [x] 14.2 Full authorisation matrix test: every endpoint × every role and state
- [x] 14.3 Playwright end-to-end flows: lead session and scan, temporary authority lifecycle, exception clock-out to review, correction to approval
- [ ] 14.4 Real-device check on iOS Safari and Android Chrome (native camera link, login return, location denied, Wake Lock)
- [x] 14.5 UI quality pass: loading, empty, error and offline states on every page; accessibility checks clean on all pages; keyboard-only walkthrough of manager review; screen-reader announcement of scan results and roster updates
- [x] 14.6 Screenshot tests (light and dark) for QR screen, confirm, success and flags queue; Lighthouse check that `/scan` is usable within 2.5 s on a mobile 4G profile
- [x] 14.7 Deployment notes: database roles, migrations, secrets, daily cron, backups; update docs/SDD.md change history
