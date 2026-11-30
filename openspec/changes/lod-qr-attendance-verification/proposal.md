## Why

The organisation has no fixed attendance kiosk, so attendance currently can't be tied to physical presence or an accountable person, and records are easy to dispute or manipulate. This change builds the DTR's attendance verification from scratch: an authorised verifier shows a rotating QR code on their own phone, employees scan it with their own accounts, and every record is server-timed, attributable and append-only. The approved design is in `docs/SDD.md`.

## What Changes

- New Next.js + TypeScript + PostgreSQL application (the project is currently empty).
- Authentication with roles (employee, manager, admin), a lead-eligibility flag, and two-factor login for leads, managers and admins.
- Duty assignments for Leads on Duty, a configurable 15-minute grace period, and manager-created exception assignments for out-of-window sessions.
- Verification sessions run by a Lead on Duty, a temporary verifier or a manager, showing an HMAC-signed QR token that rotates every 30 seconds with a 10-second overlap.
- Scan-and-confirm attendance: single-use confirmation nonce, server timestamp, clock-in/clock-out state machine, 2-minute idempotent cooldown, quick-reversal confirmation, geofence and device signals that flag without blocking.
- Temporary verifier authority: requested by an on-site employee or granted by a manager, approved by the on-duty lead or a manager, 30 minutes by default, auto-expiring and revocable.
- Exception clock-out when no verifier session is active, and a lead-only exception clock-in at the start of duty. Both are unverified and always flagged.
- Manager review: flags, correction requests (add, void, change time) applied as new events, long open-shift (16 hours) detection. No self-approval.
- Append-only attendance events and audit log enforced in the database, with a complete audit trail of every authority and review action.
- Privacy: versioned privacy notice acceptance, 90-day evidence purge with a hold for open reviews, audited evidence access, and employee data self-export.
- A polished, consistent UI: a mobile app for employees and verifiers and a back-office console for managers and admins, built on one design system with light and dark themes, WCAG 2.1 AA accessibility, and defined loading, empty, error and offline states.

## Capabilities

### New Capabilities
- `user-access`: Authentication, roles, lead and temporary-verifier eligibility, two-factor for privileged roles, manager workplace scope, and rate limiting of login.
- `workplace-administration`: Workplaces with geofence and timezone, configurable system settings, and user administration.
- `duty-scheduling`: Duty assignments for leads, the grace window, and manager-created exception duty assignments.
- `verification-sessions`: Starting, running and ending verifier sessions under duty, temporary or manager authority, and issuing rotating QR tokens.
- `attendance-recording`: Scanning, token validation, confirmation, the clock-in/out state machine, cooldown, geofence and device signals, and the employee's status and history.
- `temporary-verifier-authority`: Requesting, approving, granting, expiring and revoking temporary verification authority, and recording it on events.
- `exception-attendance`: Exception clock-out when no verifier is available and lead exception clock-in, both always routed to manager review.
- `attendance-review`: Flags, correction requests and decisions, long open-shift handling, and the live verifier roster.
- `audit-trail`: Append-only attendance records and audit log covering every authority, review and configuration action.
- `privacy-data-protection`: Privacy notice acceptance, evidence retention and purge, role-based visibility of evidence, and employee self-export.
- `user-interface`: The mobile app and back-office console layouts, the shared design system, responsiveness, accessibility, UI states, action feedback, forms, data tables and perceived performance.

### Modified Capabilities
<!-- None: no existing specs. -->

## Impact

- **Code:** new application scaffold (`src/`, `drizzle/`, `scripts/`, `tests/`).
- **Dependencies:** next, react, typescript, drizzle-orm, drizzle-kit, pg, better-auth, zod, qrcode, vitest, playwright. UI: tailwindcss, shadcn/ui components (copied into the repo, built on Radix primitives), lucide-react, react-hook-form, @tanstack/react-table, next-themes, @axe-core/playwright (dev).
- **Systems:** one PostgreSQL database, one daily scheduled maintenance script, and HMAC secrets in environment variables.
- **Organisation:** a DPO review of the privacy notice and retention, and pilot rollout at one workplace.
- **Open items** (interim defaults, don't block the build): retention of official records, login identifier (employee number for now), hosting provider and region.
