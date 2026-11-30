## Context

The repository is empty, so this is a new build (see proposal.md for motivation). The full approved design, including the decision log, threat model and privacy analysis, is in `docs/SDD.md`. This document records the technical approach and points to the SDD for detailed reference material:
- full table definitions: SDD section 7
- API contracts and error codes: SDD section 8
- QR token format: SDD section 9

Constraints:
- One web application, PostgreSQL, TypeScript.
- No extra infrastructure (no Redis, queues or WebSockets).
- Verifiers and employees use their own phones (iOS Safari and Android Chrome).
- Philippine Data Privacy Act applies.

## Goals / Non-Goals

**Goals:**
- Integrity is enforced in PostgreSQL (constraints, partial unique indexes, append-only triggers), not only in application code.
- One authority model (duty, temporary or manager) shared by sessions, tokens, events and reviews.
- No reliance on background jobs for correctness. Expiry and authority are calculated when data is read. The single daily job only purges and reconciles.
- Every attendance write is one serialised transaction per employee.

**Non-Goals:**
- Native mobile apps, an in-app QR scanner, offline mode, push or email notifications, payroll export.
- Enforced device binding, hash-chained audit log, reciprocal-verification and exception-frequency detection (all deferred).
- Multi-tenant support.

## Decisions

### D1. Next.js App Router with route handlers as the API
One codebase serves React pages and JSON route handlers, deployed as one Node process.
- *Alternatives:* NestJS plus a separate SPA means two projects. SvelteKit and React Router 7 are viable but have smaller ecosystems. Laravel was excluded by the TypeScript requirement.
- Route handlers are used instead of Server Actions for attendance APIs, so the contracts are explicit and directly testable.

### D2. Drizzle ORM with SQL migrations
Drizzle supports typed schemas and partial unique indexes. Triggers and grants go in raw SQL migration files.
- *Alternative:* Prisma adds more abstraction and handles partial indexes and triggers less directly.

### D3. Better Auth
Self-hosted, with database sessions. Plugins: username (employee number sign-in), two-factor (TOTP for lead-eligible users, managers and admins) and rate-limit.
- *Alternatives:* Auth.js discourages its credentials provider. Lucia is deprecated. Hosted identity providers send personal data to a third party.

### D4. Authorisation in handlers, not middleware
A shared `requireActor()` loads the session and user and checks the privacy notice. Policy functions (`canStartSession`, `canApproveGrant`, `canResolveFlag`, …) are pure and unit-tested. Middleware only redirects signed-out users. (Next.js has had a middleware bypass vulnerability, CVE-2025-29927.)

### D5. Unified authority resolution
`resolveAuthority(session, now)` returns valid or invalid with a reason, for any session:
- **duty:** assignment not cancelled, and `now` within `[starts_at - grace, ends_at)`
- **temporary:** grant approved, not revoked, and `now` within `[valid_from, valid_until)`
- **manager:** within the manager's scope and the session-length limit

It is called when a token is issued, when a scan is validated and when a scan is confirmed. Authority details are copied onto sessions and events, so revocations and schedule edits never change history.

### D6. Stateless HMAC QR tokens
`window = floor(db_now / 30)`. The token is a version, a key ID, the session ID, the window and a truncated HMAC-SHA256 MAC. It is encoded as `https://<host>/scan?t=…`. Validation accepts the current window, or the previous window during the first 10 seconds. Nothing is written to the database per rotation.
- *Alternative:* random tokens stored in a database table. That means a write every 30 seconds per session for no security gain.
- *Alternative:* computing tokens on the verifier's phone. That would put the secret on a client device.

### D7. Native camera scanning
The QR code holds an HTTPS URL, so the phone's camera app opens the DTR in the logged-in browser. No scanner library and no in-app camera permissions are needed.

### D8. Scan, then confirm with a single-use nonce
The scan landing page creates a `scan_attempt` with a hashed nonce that expires after 90 seconds. Confirmation uses that nonce, and `attendance_events.scan_attempt_id` is UNIQUE. This gives one event per scan and safe retries.

### D9. Per-employee serialisation
Every attendance write (QR, exception, correction approval) runs this sequence:
1. `BEGIN`
2. `SELECT … FROM users WHERE id = $1 FOR UPDATE`
3. compute effective state and cooldown
4. insert the event, evidence, flags and audit entry
5. `COMMIT`

- *Alternative:* a partial unique index for "one open shift". Open state is derived from the event sequence, including voids, so a row lock is simpler and correct.

### D10. Append-only events with voids
Corrections insert `void` events (`voids_event_id` UNIQUE) and replacement events with `effective_at` set to the approved time. `recorded_at` is always the insertion time. The effective state is the latest non-voided event ordered by `effective_at`. A `forbid_update_delete()` trigger and SELECT/INSERT-only grants protect `attendance_events` and `audit_log`.

### D11. Evidence split from the record
Raw coordinates, IP, user agent and device go into `attendance_evidence` and `scan_attempts`, which the purge job can clear by setting columns to null. The permanent event keeps only `geo_status` and `distance_band`. This lets privacy retention work without breaking the append-only rule.

### D12. Flags are signals, not gates
Geofence, device, quick-reversal, exception and temporary-verifier conditions insert `attendance_flags` rows inside the same transaction. Only hard integrity rules reject a request: token, authority, state, nonce, self-verification and policy.

### D13. Polling and a database-backed rate limiter
The roster polls `GET …/roster?since=` every 5 seconds. The QR screen refreshes using `expiresIn`. Rate limits use a `rate_limits` table with fixed windows, upserted with `ON CONFLICT`. This is acceptable for the expected load at one workplace.

### D14. One daily maintenance script
`scripts/maintenance.ts` runs on host cron. It does two things:
1. Purges evidence older than the retention period, except where linked to an open flag or pending correction.
2. Raises `long_shift` flags for open shifts over the maximum, without creating duplicates.

It is idempotent and safe to run more than once.

### D15. Testing against real PostgreSQL
Integration tests run against a disposable Postgres database (local or in CI), so triggers, constraints and locks are actually exercised. There are no database mocks for attendance paths.

### D16. UI stack: Tailwind CSS and shadcn/ui
- **Tailwind CSS** for styling, with design tokens defined as CSS variables.
- **shadcn/ui** components. These are copied into `src/components/ui`, so they're ours to restyle, with no runtime component library to upgrade. They're built on Radix primitives, which handle keyboard navigation, focus and ARIA.
- **lucide-react** for icons and **next-themes** for light/dark mode.
- **react-hook-form + Zod** for forms, sharing the API's Zod schemas so the browser and server use the same validation rules.
- **TanStack Table** for back-office data tables (sorting, filtering, paging).
- **sonner** (the shadcn toast) for confirmation messages.
- *Alternatives:* MUI and Ant Design ship their own heavier look and runtime, are harder to make distinctive, and carry more JavaScript for the mobile scan path. Plain CSS would mean building accessible dialogs, menus and tables by hand.

### D17. Design tokens and status language
All colours, spacing, radius and typography are tokens in `src/styles/tokens.css`, with light and dark values. Status colours are semantic tokens, each always paired with an icon and a label:

| Status | Token | Icon | Label |
|---|---|---|---|
| Verified | `--status-verified` (green) | `BadgeCheck` | Verified |
| Unverified / exception | `--status-unverified` (amber) | `CircleAlert` | Unverified |
| Temporary verifier | `--status-temporary` (violet) | `Hourglass` | Temporary verifier |
| Corrected | `--status-corrected` (blue) | `PencilLine` | Corrected |
| Flagged / rejected | `--status-flagged` (red) | `Flag` | Flagged |
| Geofence inside / outside / unknown | neutral / amber / grey | `MapPin` / `MapPinOff` / `MapPinned` | Inside / Outside / No GPS |

One `<StatusBadge status=…>` component renders all of them, so the same status looks identical on every screen. The font is the system UI stack, so nothing has to be downloaded on the scan path. Times use tabular numbers.

### D18. Two layout shells
- `src/app/(app)/` is the mobile app shell: a top bar with workplace and server time, bottom navigation, and a maximum content width of 480 px centred on larger screens.
- `src/app/(console)/` is the back-office shell: a collapsible sidebar, a top bar with search and the user menu, content up to 1280 px wide, and a detail sheet that slides over lists.

Route groups keep layouts separate without affecting URLs. Navigation items come from the same policy functions as the APIs, so the UI never shows an action the server would refuse.

### D19. Keeping the scan path fast
`/scan` and the confirm, success and error pages are server-rendered with minimal client JavaScript: only the confirm button, location request and countdown are interactive. The scan path imports no table or chart libraries. The success page is rendered from the confirm response with no second request.

### D20. Verifying the UI
- **Playwright** tests at 360 × 740 (phone) and 1280 × 800 (desktop) for the key flows.
- **@axe-core/playwright** accessibility checks on every page, which fail CI on serious violations.
- Screenshot tests in light and dark themes of the layout-stable parts of the QR screen, the scan confirmation, the success card and the console navigation. Whole pages aren't compared because real times change length and reflow text.
- A performance check on `/scan` against the 2.5-second target, using Lighthouse's mobile profile (slow 4G, 4× CPU slowdown, cold cache) applied through Chrome DevTools in Playwright. This avoids adding Lighthouse as a dependency.

### Implementation notes

These were found during the build and are recorded here so the design matches the code:
- Next.js 16 renames middleware to `proxy.ts`. It does only the optimistic sign-in redirect (D4).
- Next.js 16 enables Cache Components. Every signed-in page reads the session inside a `<Suspense>` boundary, which also gives each page its loading skeleton.
- `correction_requests.workplace_id` was added so manager queues can be scoped and "add missing" requests have a workplace.
- `attendance_flags.informational` separates flags kept for reports (temporary-verifier events, quick reversals, new devices) from ones needing a decision. Informational flags never hold evidence back from the purge.
- Device records are upserted atomically, and stale ones are pruned only by the daily maintenance job, so a prune can never remove a device in the middle of a scan.
- Error logs never include error messages, because database errors embed query parameters (coordinates, nonce hashes). Only the error name, SQL error code and constraint are logged.
- Accepting the privacy notice, completing two-factor setup and signing out do a full page load, so the client router can't replay a cached redirect from before the change.

### UI wireframes (key screens)

```
Mobile app: Employee home           Mobile app: Confirm (/scan)
┌──────────────────────────┐        ┌──────────────────────────┐
│ Arnic DTR   Main Office  │        │ ← Main Office    08:01:47│
│              08:01 AM    │        ├──────────────────────────┤
├──────────────────────────┤        │   ┌────┐                 │
│ ┌──────────────────────┐ │        │   │ 📷 │ Juan Cruz       │
│ │ ● Not clocked in     │ │        │   └────┘ [✓ Lead on Duty]│
│ │ Scan the verifier's  │ │        │                          │
│ │ QR with your camera  │ │        │  You are about to        │
│ └──────────────────────┘ │        │  CLOCK IN                │
│                          │        │                          │
│ Today                    │        │  📍 Location: requesting…│
│  —                       │        │                          │
│ Recent                   │        │  Expires in 1:12         │
│  Mon  8:00 – 17:04 [✓]   │        │ ┌──────────────────────┐ │
│  Sun  8:03 – 17:00 [⏱T]  │        │ │     Confirm clock-in │ │
│                          │        │ └──────────────────────┘ │
├──────────────────────────┤        │        Cancel            │
│ 🏠 Home  ❓ Scan  📅  👤 │        └──────────────────────────┘
└──────────────────────────┘

Mobile app: Verifier QR screen      Back office: Flags queue (desktop)
┌──────────────────────────┐        ┌────────┬──────────────────────────────────────┐
│ [⏱ Temporary verifier]   │        │ Review │ Flags  [Open ▾][Type ▾][Search…]  12 │
│ until 17:42 · by M. Reyes│        │  Flags │──────────────────────────────────────│
├──────────────────────────┤        │  Corr. │ Employee   Type          When   Status│
│  ┌────────────────────┐  │        │  Shifts│ A. Santos  Outside geo.  08:02  Open  │
│  │                    │  │        │ Duty   │ B. Reyes   Exception out 17:40  Open ▸│
│  │      QR CODE       │  │        │ Temp   │ C. Lim     Shared device 08:05  Open  │
│  │                    │  │        │ Reports│                                      │
│  └────────────────────┘  │        │ Admin  │        ┌───────── Detail sheet ─────┐│
│   ◔ 0:18   Server 08:02  │        │        │        │ B. Reyes · Exception out   ││
├──────────────────────────┤        │        │        │ Reason: lead left early    ││
│ Verified (14) │ Attention│        │        │        │ 📍 Outside (≈320 m)        ││
│ A. Santos IN 08:02 [✓📍] │        │        │        │ Decision: (•)Uphold ( )Dis.││
│ C. Lim    IN 08:01 [⚑]   │        │        │        │ Reason: [______________]   ││
│ [ End session ]          │        │        │        │ [ Submit decision ]        ││
└──────────────────────────┘        └────────┴────────┴────────────────────────────┘
```

Page inventory, by shell:
- **Mobile app:** Sign-in, TOTP, Privacy notice, Home, Confirm, Success, Error, History, Correction form, Request temporary authority, Verify (QR plus roster), Lead home, Profile (theme, devices).
- **Back office:** Review queues (Flags, Corrections, Exceptions, Long shifts), Duty schedule, Temporary authority (requests, grants), Reports (temporary-verifier events), Admin (Users, Workplaces, Settings, Privacy notices).

## Risks / Trade-offs

- [Real-time forwarding of the QR code to someone off-site within 40 seconds] → Geofence and device flags, photo on the verifier roster, verifier flagging. Accepted residual risk, but attributable.
- [GPS inaccuracy indoors produces many `outside_geofence` flags] → Flag only, per-workplace radius, store `accuracy_m`, tune during the pilot.
- [Collusion between a lead and a temporary verifier] → Both names on every event, temporary-verifier report, grantee must be clocked in, 30-minute default. Reciprocal-verification detection is deferred.
- [Exception clock-out used routinely] → Only available when no session is active, always flagged. Frequency detection is deferred.
- [Polling load with many verifiers] → `since` cursor and indexed queries. Can move to server-sent events later without changing the API's meaning.
- [Next.js framework vulnerabilities] → Keep dependencies patched; authorisation never relies on middleware.
- [Copied shadcn/ui components drift from upstream fixes] → Components are owned code; review upstream changes when upgrading Radix, and the accessibility checks in CI catch regressions.
- [Dark theme lowers QR scan reliability] → The QR code is always drawn black on white with a quiet-zone margin, whatever the theme.
- [Wake Lock not supported on some iOS versions] → Show a "keep screen on" hint. The QR code still works.
- [HMAC secret leak would allow forged tokens] → Secrets only in environment variables; `key_id` rotation; authority is still re-checked against the database, so forged tokens only work for sessions that are actually active.
- [A database superuser could bypass triggers] → Restricted app role, backups, audit. A hash-chained audit log is a later option.

## Migration Plan

This is a greenfield deployment:
1. Provision PostgreSQL with an owner role for migrations and a restricted app role for runtime.
2. Run migrations, including triggers and grants.
3. Seed settings, the first admin and the first privacy notice.
4. Configure HMAC secrets, the app URL and the daily cron.
5. Pilot at one workplace for 1–2 weeks, then roll out.

Rollback is redeploying the previous app version. Migrations are additive, and attendance data is never destructively migrated.

## Open Questions

These can be decided later without changing specs, approach or tasks:
- How long official attendance records and the audit log are kept. Interim: `record_retention_years = null`, no purge.
- Final login identifier. Interim: employee number. Switching to email is configuration plus a column.
- Hosting provider and region. Must satisfy a data processing agreement and Data Privacy Act requirements.
- DPO sign-off on notice wording, the review hold and the lawful basis.
