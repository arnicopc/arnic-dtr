# Software Design Document — Lead-on-Duty QR Attendance Verification

| | |
|---|---|
| **System** | Arnic DTR (online Daily Time Record) |
| **Feature** | Lead-on-Duty (LOD) QR attendance verification |
| **Document status** | Approved for implementation (v2) |
| **Approved** | 2026-11-03 |
| **Owner** | act.ai.labs@gmail.com |

---

## Table of contents

1. [Introduction](#1-introduction)
2. [Requirements](#2-requirements)
3. [Decision log](#3-decision-log)
4. [Architecture](#4-architecture)
5. [Roles and permissions](#5-roles-and-permissions)
6. [Workflows](#6-workflows)
7. [Data design](#7-data-design)
8. [API contracts](#8-api-contracts)
9. [QR token design](#9-qr-token-design)
10. [Attendance validation rules](#10-attendance-validation-rules)
11. [Security threat model](#11-security-threat-model)
12. [Privacy and data protection](#12-privacy-and-data-protection)
13. [UI/UX design](#13-uiux-design)
14. [MVP scope](#14-mvp-scope)
15. [Implementation plan](#15-implementation-plan)
16. [Testing strategy](#16-testing-strategy)
17. [Open items](#17-open-items)
18. [Change history](#18-change-history)
19. [Payroll](#19-payroll)

---

## 1. Introduction

### 1.1 Purpose

This document describes the design of attendance verification for the DTR system. It is the reference for implementation, review and future changes. Any change to a business rule, data structure or security control should update this document in the same change.

### 1.2 Problem

The organisation has no fixed attendance kiosk. Attendance must still be trustworthy, auditable and hard to manipulate, while staying simple for employees.

### 1.3 Solution summary

An authorised verifier (normally the Lead on Duty) displays a QR code on their own phone. It changes every 30 seconds. Employees who are physically present scan it with their own phone camera while logged in to their own DTR account, then confirm clock-in or clock-out. The server validates everything and records the official time. Every record names the employee, the verifier, the source of the verifier's authority and the session.

Three ideas run through the design:

- **Verification authority** has exactly three sources: a duty assignment, a temporary grant, or the manager role. Every session and event records which one applied.
- **The attendance record is append-only.** Nothing is edited or deleted. Corrections add new events.
- **Signals flag; they don't block.** Location, device and timing anomalies create review flags for managers. They never silently reject legitimate attendance.

### 1.4 Definitions

| Term | Meaning |
|---|---|
| **Lead on Duty (LOD)** | An employee eligible to lead, who holds an active duty assignment at a workplace. |
| **Duty assignment** | A scheduled window during which a lead may verify attendance at a workplace. |
| **Exception duty assignment** | A duty assignment created by a manager outside the normal schedule, with a required reason. |
| **Temporary verifier** | An eligible employee holding an approved, unexpired, unrevoked temporary grant. |
| **Temporary grant** | Time-limited verification authority (30 minutes by default) approved by an LOD or a manager. |
| **Verifier** | Whoever displays the QR code: an LOD, a temporary verifier or a manager. |
| **Verification session** | A period during which a verifier displays QR codes. It belongs to one verifier, one workplace and one authority source. |
| **Token window** | A 30-second slot of server time. Each window has its own QR token. |
| **Confirmation nonce** | A single-use secret, valid for 90 seconds, issued to one employee after a valid scan. It is needed to confirm the action. |
| **Exception clock-out** | A clock-out recorded without a verifier when none is active. It is marked unverified and always reviewed. |
| **Effective event** | An attendance event that hasn't been voided by a later correction. |
| **Evidence** | GPS coordinates, IP address, user agent and device ID captured with an event. It is purged after the retention period. |
| **Flag** | A review item for managers, raised by the system, a verifier or a manager. |

---

## 2. Requirements

### 2.1 Confirmed requirements

- There is no fixed kiosk. The verifier's own phone displays a changing QR code.
- Employees scan using their own authenticated DTR accounts and confirm clock-in or clock-out.
- The backend validates the QR token, the verifier's authority and the active session.
- **Only server timestamps are official.** Client timestamps are never trusted.
- Each event records the employee, verifier, session, authority details and server time.
- The employee and the verifier both see confirmation.
- The QR code is tied to the authenticated verifier, the active session and the workplace.
- A QR scan alone is not treated as proof of presence. Additional signals are recorded and reviewed.
- Leads can't silently change records. Every change has an audit trail.
- Employees can request corrections. Verifiers can flag events for manager review.
- Single web application, PostgreSQL, TypeScript.
- QR refreshes every 30 seconds, with a 10-second overlap at rotation.
- Geofence: 100 m by default, configurable per workplace. Being outside or having no GPS is accepted and flagged, never rejected.
- Each employee has one registered phone, registered automatically on first use. Attendance from any other phone is recorded and flagged, never refused. Changing phones needs a manager's approval (D-40).
- Temporary verifier authority and an exception clock-out workflow (section 2.2).
- A lead's attendance must be verified by another LOD or a manager.
- A dedicated Manager role. Same-team approvals are allowed. Managers can't approve their own corrections.
- A 15-minute duty grace period, configurable by an admin. Out-of-window sessions only through an auditable exception.
- 2-minute cooldown for identical actions. 16-hour maximum open shift (configurable), flagged and never altered.
- 90-day retention for GPS, IP and device evidence, subject to privacy review. The Philippine Data Privacy Act applies.

### 2.2 Business rules

#### Roles

- **BR-01** An employee clocks in and out by scanning, views their own records, requests corrections and may request temporary authority if eligible.
- **BR-02** A Lead on Duty is an employee with `is_lead_eligible = true` who has an active duty assignment (including the grace period).
- **BR-03** A temporary verifier is an eligible employee holding an active temporary grant.
- **BR-04** What a person can do in the back office comes from **permissions** granted to them, each for all workplaces or for chosen workplaces: view oversight pages, decide flags, decide corrections, view evidence, manage duty, manage temporary authority, verify attendance, manage users, workplaces, settings and privacy notices. Presets (Manager, Executive, Administrator) tick common sets. The role field is a display title only.
- **BR-05** A **superuser** holds every permission everywhere and is the only person who can grant or revoke permissions or appoint other superusers. Nobody changes their own access, and the last active superuser can't be removed or deactivated. Superusers are still bound by every self-rule: no self-verification and no deciding their own flags or corrections. Anyone holding a permission must use two-factor sign-in.

#### Verification

- **BR-10** An event is **verified** only when another person with valid authority displays the QR code. Nobody can verify their own attendance. The database enforces this.
- **BR-11** A Lead on Duty's attendance must be verified by another LOD or a manager. A temporary verifier can't verify a Lead on Duty.
- **BR-12** Every verification session follows the same rules for tokens, expiry, geofence, cooldown and recording, whatever its authority source.

#### Duty window

- **BR-20** A lead may start a session from `duty_grace_min` (15 minutes) before duty starts until duty ends. Authority is re-checked on every token request, scan and confirmation, and stops when duty ends.
- **BR-21** A session outside that window needs a manager-created **exception duty assignment** with a required reason. A manager can't create an exception assignment for themselves. Events from exception sessions are labelled `duty_exception` and flagged.

#### Temporary verification authority

- **BR-30** An eligible employee (`temp_verifier_eligible = true`, active, with an **open shift at that workplace**) may request temporary authority at a workplace, with a reason.
- **BR-31** The request can be approved by the **Lead on Duty at that workplace** or a **manager assigned to that workplace**. A manager may also grant authority without a request.
- **BR-32** Nobody can grant authority to themselves. Temporary verifiers can't grant authority onward.
- **BR-33** The length is `temp_default_min` (30 minutes) when a lead approves. A manager may set any length up to `temp_max_min` (4 hours).
- **BR-34** Authority expires automatically at `valid_until`. It can be revoked at any time by the approver, any manager of the workplace or the original lead, and revocation takes effect on the next request.
- **BR-35** Temporary authority can verify both clock-in and clock-out. Every such event is labelled `temporary` and listed in the temporary-verifier report.
- **BR-36** Temporary authority never includes editing records, resolving flags or approving corrections.
- **BR-37** The regular LOD stays primarily accountable. Their dashboard shows active temporary verifiers in their workplace, with those verifiers' scans, and they can flag those events. Temporary verifiers are accountable for the events they verify.
- **BR-38** Each event verified under temporary authority records: the employee, the temporary verifier, the original LOD (if any), the authorising person, the authority start and end times, the session and the server timestamp.

#### Exception clock-out and clock-in

- **BR-40** An employee with an open shift may submit an **exception clock-out** only when **no verification session is active** at that shift's workplace. If one is active, the app tells them to scan.
- **BR-41** A reason is required and location is captured if available. The event is recorded at server time as `unverified` and is **always** flagged `exception_clock_out`.
- **BR-42** A manager reviews the flag. They **uphold** it (accept) or **dismiss** it and record a correction (void plus add). Both actions are audited.
- **BR-43** **Lead exception clock-in.** A Lead on Duty at the start of their own duty, when no other session is active at the workplace, may record an exception clock-in. It is unverified and always flagged `exception_clock_in`. No other exception clock-in exists. Ordinary employees use a correction request.

#### Duplicates, cooldown and long shifts

- **BR-50** Clock-in requires no open shift. Clock-out requires an open shift. This is enforced in a transaction that locks the employee's row.
- **BR-51** Repeating the **same action** within `cooldown_s` (120 seconds) is idempotent: the existing event is returned, nothing new is created, and the attempt is logged as `duplicate`.
- **BR-52** The **opposite** action within `cooldown_s` is allowed after an extra confirmation, and is flagged `quick_reversal` for information. It is never blocked.
- **BR-53** Confirmation nonces are single-use. One scan attempt produces at most one event.
- **BR-54** A shift open longer than `max_open_shift_h` (16 hours) shows in the manager's open-shifts queue, and a `long_shift` flag is raised. The system never closes or alters it. The employee is prompted to submit a correction.

#### Geofence and device

- **BR-60** Each workplace has a geofence radius (`geofence_radius_m`, default 100). A location outside it or no location never blocks an action. It sets `geo_status` and raises a flag.
- **BR-61** The verifier's location is checked when a session starts. A verifier outside the geofence raises a session-level `verifier_outside_geofence` flag.
- **BR-62** A device ID (a random, long-lived, httpOnly cookie) is recorded on every scan and exception. Employees can use any device. A device used by more than one account in a session or a day raises `shared_device`. A device that isn't the employee's registered phone raises `unregistered_device` (BR-63). `new_device` is no longer raised (amended by D-40).
- **BR-63** Each employee has at most one registered phone, and a phone is registered to at most one employee. The first phone an employee signs in or records attendance on is registered automatically, unless it is registered to someone else. Attendance from another phone is recorded and flagged `unregistered_device`, with a note saying whether the phone is unknown or registered to another employee. To change phones the employee requests it from the new phone and a person with `devices.approve` for their home workplace approves or rejects (reason required). That person can also remove a registration (reason required), after which the next phone used is registered automatically. Nobody decides or removes their own, superusers included. All of it is audited. The phone is identified by the device cookie, so another browser, a private window, cleared data or an iPhone home-screen app counts as another phone.
- **BR-64** **Store devices** (D-41) are for workplaces where one person works alone. A store device is a non-person verifier belonging to one workplace: it can only show that workplace's QR code, never records attendance, never holds permissions and never appears in people lists. A person with `store_devices.manage` for the workplace sets it up on the store's own computer while signed in there; that browser is paired by a long-lived httpOnly cookie (only its hash is stored) and the person is signed out in it. Pairing again elsewhere unpairs the old browser. The paired browser's Store QR page starts a `store_device` session automatically and restarts it after `store_device_session_max_h` (16), checking the computer's location at every start (outside or unavailable raises `verifier_outside_geofence`). Events are `verified` with verifier type `store_device`. Unpairing or disabling ends its session immediately. Everything else is unchanged: leads, temporary verifiers and managers can still verify there, the employee's registered-phone and geofence checks apply, and exception clock-out is available whenever no session is active.

#### Records, review and audit

- **BR-70** `attendance_events` and `audit_log` are append-only, enforced by a database trigger and by withholding UPDATE and DELETE from the app's database role.
- **BR-71** Corrections only add events: `add_missing`, `void`, or `change_time` (void plus add). The effective timesheet is the set of events that haven't been voided.
- **BR-72** Approving a correction checks that the effective clock-in/clock-out sequence still alternates after the change.
- **BR-73** A manager can't approve their own correction, resolve a flag on their own attendance, or resolve a flag they raised. Same-team approvals are allowed.
- **BR-74** Every decision (approve, reject, uphold, dismiss) records the person, time, decision and a required reason.
- **BR-75** Every grant, revocation, session start or end, flag action, correction decision, setting change, role change and duty-assignment change is written to `audit_log` with actor, time, before/after values and reason.

#### Privacy

- **BR-80** GPS coordinates, IP addresses, user agents and device evidence are purged after `evidence_retention_days` (90). The permanent record keeps only `geo_status`, a distance band and the verification status.
- **BR-81** Evidence linked to an **open** flag or **pending** correction is kept until 90 days after the review is resolved.
- **BR-82** Location is collected only at the moment of an action, never continuously.
- **BR-83** Employees must accept the current version of the privacy notice before using attendance features.
- **BR-84** Leads and temporary verifiers see only `geo_status`, never coordinates. Coordinates, IP and device data are visible to the employee themselves and to managers. Every manager view of evidence is audited.

### 2.3 Assumptions

- Every workplace has one fixed location that can be geofenced, and a timezone (for example `Asia/Manila`). Times are stored in UTC.
- Employees have smartphones with a camera and a current browser (iOS Safari, Android Chrome).
- Shifts can cross midnight. State is based on the open shift, not the calendar date.
- Managers are assigned to one or more workplaces (`manager_workplaces`). "Same team" means the same workplace.
- Notifications in the MVP are polling-based dashboard lists. There is no push or email.

---

## 3. Decision log

| # | Decision | Status | Choice |
|---|---|---|---|
| D-01 | Technology stack | Approved | Single Next.js app in TypeScript, PostgreSQL (section 4) |
| D-02 | QR refresh | Approved | 30-second windows with a 10-second overlap; validated on the server |
| D-03 | Geofence | Approved | 100 m default, set per workplace; accept and flag |
| D-04 | Device binding | Superseded by D-40 | Record and flag only; not enforced |
| D-05 | No lead available | Approved | Temporary verifier authority, plus exception clock-out with manager review |
| D-06 | Lead's own attendance | Approved | Another LOD or a manager verifies it |
| D-07 | Corrections and flags | Approved | Dedicated Manager role; same-team allowed; no self-approval |
| D-08 | Duty grace | Approved | 15 minutes, set by admin; out-of-window only through an exception duty assignment |
| D-09 | Cooldown and long shift | Approved | 2-minute idempotent cooldown; 16-hour maximum open shift, flagged |
| D-10 | Retention | Approved | 90-day evidence retention, subject to privacy review |
| D-11 | Lead clock-in with no other verifier present | Approved (recommended option) | Lead-only exception clock-in, always flagged (BR-43). For workplaces where one person always works alone, see D-41 |
| D-12 | Temporary verifiers on clock-in | Approved (recommended option) | Allowed for both clock-in and clock-out, labelled and reported (BR-35) |
| D-13 | Two-factor authentication | Approved (recommended option) | TOTP required for leads, managers and admins in the MVP |
| D-14 | Manager sessions | Approved (recommended option) | Allowed at any time at assigned workplaces; at most 12 hours per session; audited |
| D-15 | Temporary grant eligibility and limit | Approved (recommended option) | Grantee must have an open shift at the workplace; managers can grant up to 4 hours |
| D-16 | Evidence under review | Approved (recommended option) | Kept until 90 days after the review is resolved (BR-81); needs DPO sign-off |
| D-21 | Superuser and assignable permissions | Approved 2026-11-04 | Only superusers assign; superusers can't approve their own attendance; a second superuser is recommended; the privacy notice wording is updated for DPO review. See OpenSpec change `superuser-and-permissions`. |
| D-20 | UI stack and experience | Approved | Tailwind CSS + shadcn/ui (Radix), lucide icons, light/dark themes; mobile app shell plus back-office console shell; WCAG 2.1 AA. See the `user-interface` spec and design decisions D16–D20 in OpenSpec. |
| D-22 | Payroll scope | Approved 2026-11-06 | Full payroll in the app (not export only); daily-rate employees paid semi-monthly on the 15th and the last day of the month. See section 19 and OpenSpec change `payroll`. |
| D-29 | Pay schedule | Approved 2026-11-06 | Coverage period and pay day of each payroll are configurable and versioned; default 1st–15th and 16th–end; no gaps or overlaps |
| D-30 | Contribution timing | Approved 2026-11-06 | Half deducted in each payroll; the month's second payroll settles the balance on actual pay |
| D-31 | Overtime approval | Approved 2026-11-06 | Overtime and rest-day work are paid only when approved |
| D-32 | Mid-year go-live | Approved 2026-11-06 | Totals before go-live entered by hand per employee; year-to-date figures then add up automatically from released payslips |
| D-33 | Pay periods | Built 2026-11-06 | Worked out from versioned pay schedules when needed; a run copies its period's dates, which can't change; one period can move only its pay date |
| D-34 | Payslip freeze | Built 2026-11-06 | Payslips are frozen from submission (not only approval); the approver differs from both the preparer and the last person who computed |
| D-35 | Change detection | Built 2026-11-06 | Each computation is fingerprinted; approval returns the run automatically if inputs changed |
| D-36 | Contribution month | Built 2026-11-06 | The month of a payroll's scheduled pay day; the month's last payroll settles and needs the earlier ones released |
| D-37 | 13th month and tax | Built 2026-11-06 | 13th-month runs withhold nothing; the excess over ₱90,000 is taxed in December's annualisation, so release the 13th month first |
| D-38 | Parallel run | Built 2026-11-06 | Each run can be compared with the old system's payroll CSV; differences are listed per employee and nothing is saved |
| D-39 | Unworked regular holidays | Added 2026-11-06 at the owner's request | Setting *Pay unworked regular holidays* (default on, as Article 94 of the Labor Code requires). Off pays regular holidays only to those who work them; only appropriate if the business is exempt (for example a retail or service business regularly employing fewer than 10 workers). Accountant to confirm |
| D-40 | Registered phones | Approved 2026-11-30 by the owner | One registered phone per employee, registered automatically on first use; other phones are allowed but flagged `unregistered_device`; replacement needs approval by someone with the new `devices.approve` permission (in the Manager preset). Passkeys deferred. See OpenSpec change `registered-devices`. Supersedes D-04 |
| D-41 | Store devices for single-staff workplaces | Approved 2026-12-09 by the owner | A store's own computer, set up on site by a manager, shows the QR code as a non-person verifier (`store_device`), so a lone employee's attendance is verified without daily exception flags. Accepted trade-off: no person witnesses the scan; the proof is the paired store computer, the employee's registered phone and the geofence. Opt-in per workplace; all existing verification is unchanged. Permission `store_devices.manage` (Manager preset). See OpenSpec change `store-devices` |
| D-23 | Payroll placement | Approved 2026-11-06 | A section of this app and database, not a separate site |
| D-24 | Source of paid time | Approved 2026-11-06 | Only effective attendance, schedules and approved overtime or rest-day requests; nobody types hours |
| D-25 | Payroll controls | Approved 2026-11-06 | Preparer ≠ approver; released payslips locked by trigger; later changes become retroactive adjustments |
| D-26 | Statutory rates | Approved 2026-11-06 | Premium rules and SSS, PhilHealth, Pag-IBIG and tax tables stored as dated versions; accountant verifies seeds |
| D-27 | Government and bank numbers | Approved 2026-11-06 | Stored as text, encrypted with `PAYROLL_DATA_KEYS`, masked, reveal audited |
| D-28 | Payroll permissions | Approved 2026-11-06 | `schedules.manage`, `overtime.decide`, `leave.manage` (workplace); `payroll.employees`, `.prepare`, `.approve`, `.configure` (organisation); Payroll officer preset |
| D-17 | Retention of attendance records and audit log | **Open** | Interim: setting with no automatic purge |
| D-18 | Login identifier | **Open** | Interim: employee number and password |
| D-19 | Hosting | Approved 2026-11-18 | Render, Singapore region: Starter web service, Basic-256mb Postgres, cron job for daily maintenance (about $14 a month). Chosen for low cost, nothing to install, and no code changes. Free plans rejected (sleeping web service, expiring database); Vercel rejected for now (Hobby plan is non-commercial, Pro costs more and needs a maintenance route). Setup in `docs/DEPLOYMENT.md`. DPO to approve the region and sign Render's data processing agreement |

---

## 4. Architecture

### 4.1 Overview

```mermaid
flowchart LR
  subgraph Phones
    V[Verifier phone<br/>QR screen + roster]
    E[Employee phone<br/>native camera + browser]
  end
  subgraph App["Next.js app (single Node process)"]
    UI[React pages]
    API[Route handlers<br/>requireActor + policies]
    TOK[Token service<br/>HMAC-SHA256]
  end
  DB[(PostgreSQL<br/>append-only events + audit)]
  CRON[Daily maintenance script]

  V -- poll /qr, /roster --> API
  E -- opens /scan?t=… --> UI
  E -- confirm --> API
  API --> TOK
  API --> DB
  CRON --> DB
```

### 4.2 Technology choices

| Concern | Choice | Reason |
|---|---|---|
| Framework | **Next.js (App Router) + TypeScript** | One codebase and one deployment for UI and API; mobile-friendly React; large ecosystem. |
| Database | **PostgreSQL** | Check constraints, partial unique indexes, triggers and row locks enforce integrity in the database. |
| ORM | **Drizzle ORM** with SQL migrations | Close to SQL and typed; supports partial indexes; raw SQL migrations for triggers. |
| Authentication | **Better Auth** (Drizzle adapter, database sessions, username, two-factor and rate-limit plugins) | Self-hosted, so identity data stays in our database (relevant to the Data Privacy Act); built-in two-factor and lockout. |
| Validation | **Zod** at every API boundary | Shared schemas give both types and runtime checks. |
| QR rendering | **`qrcode`** npm package | Only QR dependency. |
| QR scanning | The phone's native camera opens an HTTPS URL | No scanner library and no camera-permission handling in the app. |
| Live updates | Polling (roster every 5 seconds; QR by `expiresIn`) | No WebSockets or Redis. |
| Rate limiting | Postgres table | No Redis. |
| Scheduled work | One daily script (`npm run maintenance`) run by host cron or platform scheduler | Authority and expiry are calculated when data is read, so correctness never depends on the job's timing. |
| Photos | Small JPEGs (under 200 KB) in Postgres `bytea`, served by an authenticated route | No object storage. |
| Tests | Vitest (unit and integration against real Postgres), Playwright (mobile end-to-end) | |

### 4.3 Architectural rules

- **Authorisation lives in route handlers.** Every handler calls `requireActor()` and a policy function. Next.js middleware is used only for redirects, never as a security boundary (see CVE-2025-29927).
- **Time comes from the database.** Official timestamps use `now()` inside the transaction. Client time is ignored.
- **Integrity is enforced in the database first.** Constraints and triggers back up every important application rule.
- **Each attendance write is one transaction.** It locks the employee row, computes state, inserts the event, evidence, flags and audit entry, then commits.
- **Authority details are copied onto events.** A later revocation or schedule change never changes history.
- **No new infrastructure** beyond the app process, PostgreSQL and a daily scheduled script.

### 4.4 Suggested project layout

```
src/
  app/                    # pages and route handlers (app/api/**)
  server/
    auth/                 # Better Auth config, requireActor()
    policies/             # who-can-do-what functions
    services/             # sessions, tokens, attendance, temp-authority, corrections, flags
    db/                   # Drizzle schema, client, transaction helpers
    audit.ts
    settings.ts
  components/
  lib/                    # zod schemas, geo utils, time utils
drizzle/                  # migrations (incl. raw SQL triggers)
scripts/maintenance.ts    # daily purge + long-shift reconciliation
tests/                    # unit, integration, e2e
docs/SDD.md
```

---

## 5. Roles and permissions

| Capability | Employee | Temp verifier | Lead on Duty | Manager | Admin |
|---|---|---|---|---|---|
| Clock in/out by scan | ✓ | ✓ (verified by another) | ✓ (by another LOD or a manager) | ✓ (by another verifier) | — |
| Exception clock-out | ✓ (BR-40) | ✓ | ✓ | ✓ | — |
| Exception clock-in | — | — | ✓ at start of own duty (BR-43) | — | — |
| Start verification session | — | ✓ during the grant | ✓ during duty plus grace | ✓ at assigned workplaces | — |
| View own sessions' roster | — | ✓ | ✓ plus temp verifiers in their workplace | ✓ within scope | — |
| Flag an event | — | ✓ own sessions | ✓ | ✓ | — |
| Request temporary authority | ✓ if eligible | — | — | — | — |
| Approve or grant temporary authority | — | ✗ | ✓ at own workplace, default length | ✓ up to the maximum | — |
| Revoke temporary authority | — | relinquish own | ✓ at own workplace | ✓ | — |
| Submit correction | ✓ own | ✓ own | ✓ own | ✓ own | — |
| Approve correction, resolve flag | — | ✗ | ✗ | ✓ not own (BR-73) | — |
| Manage duty assignments | — | — | — | ✓ within scope | — |
| View evidence (GPS, IP, device) | own | — | — | ✓ within scope, audited | — |
| Request a phone change | ✓ own | ✓ own | ✓ own | ✓ own | — |
| Approve phone changes, remove a registration (`devices.approve`) | — | — | — | ✓ within scope, not own | — |
| Create, set up, unpair or disable store devices (`store_devices.manage`) | — | — | — | ✓ within scope | — |
| Users, workplaces, settings, notices | — | — | — | — | ✓ |
| Update or delete attendance events | **nobody** | **nobody** | **nobody** | **nobody** | **nobody** |

---

## 6. Workflows

### 6.1 Regular lead session

1. The lead logs in with password and TOTP, and opens Lead Home.
2. They tap **Start session**. The server checks the role, the duty window including grace, the workplace and location (flagging if outside). It then creates a `verification_session`.
3. The QR screen shows a token that rotates every 30 seconds, plus a countdown and the server time.
4. The roster fills in as employees confirm. The attention tab lists rejected and flagged attempts.
5. The lead flags anything suspicious. The record itself is untouched.
6. The lead taps **End session**, or authority ends at duty end and further requests are refused.

### 6.2 Employee scan

```mermaid
sequenceDiagram
  participant E as Employee phone
  participant S as Server
  participant D as Database
  participant V as Verifier phone
  V->>S: GET /api/sessions/:id/qr
  S-->>V: {url, expiresIn}
  E->>S: GET /scan?t=token (native camera)
  S->>D: load session, check authority
  S->>D: insert scan_attempt (nonce hash)
  S-->>E: confirm page (action, verifier, nonce)
  E->>S: POST /api/attendance/confirm {nonce, action, location}
  S->>D: BEGIN; lock user row; check state + cooldown
  S->>D: insert event + evidence + flags + audit; COMMIT
  S-->>E: success (server time, verifier)
  V->>S: GET roster (poll)
  S-->>V: new event shown
```

### 6.3 Temporary authority

**Request route:** an employee with an open shift submits a request with a reason. It appears on the LOD's and the managers' dashboards. An approver approves, which starts the window at `now()` and sets `valid_until`, or rejects with a reason. The grantee taps **Start temporary verification session**. Others scan exactly as in 6.2. Events copy the verifier, original LOD, approver and authority window. The session stops at expiry, on revocation or when ended.

**Manager route:** the manager chooses the employee, workplace, duration and reason, which creates an approved grant directly. The rest is the same.

### 6.4 Lead's own attendance

The lead scans another LOD's or a manager's QR code. If no other verifier session is active when their duty starts, they may record an **exception clock-in** (BR-43). It is unverified and flagged for review.

### 6.5 Exception clock-out

The employee opens the app. If there is no active session at the workplace of their open shift, the app offers **Clock out without verifier**. They give a reason and location is captured. The event is recorded as unverified with an `exception_clock_out` flag, and a manager reviews it.

### 6.6 Correction

The employee submits a request (add missing, void, or change time) with a reason. A manager other than the employee reviews it. On approval, the server checks that the sequence still alternates, then inserts the void and/or add events linked to the request, resolves related flags if appropriate, and writes the audit entry. Rejection records the reason.

### 6.7 Out-of-window lead session

The lead is refused with `OUTSIDE_DUTY_WINDOW`. A manager creates an exception duty assignment with a reason. The lead can then start a session. Events are labelled `duty_exception` and flagged `exception_duty`.

---

## 7. Data design

### 7.1 Entity relationships

```mermaid
erDiagram
  users ||--o{ duty_assignments : "leads"
  users ||--o{ temp_verifier_grants : "granted"
  users ||--o{ verification_sessions : "verifies"
  workplaces ||--o{ duty_assignments : ""
  workplaces ||--o{ verification_sessions : ""
  duty_assignments ||--o{ verification_sessions : "authorises"
  temp_verifier_grants ||--o{ verification_sessions : "authorises"
  verification_sessions ||--o{ scan_attempts : ""
  verification_sessions ||--o{ attendance_events : ""
  scan_attempts ||--o| attendance_events : "produces"
  attendance_events ||--o| attendance_evidence : ""
  attendance_events ||--o| attendance_events : "voids"
  attendance_events ||--o{ attendance_flags : ""
  correction_requests ||--o{ attendance_events : "results in"
  users ||--o{ correction_requests : ""
  users ||--o{ devices : ""
```

### 7.2 Tables

```sql
-- people & places
users(id uuid pk, employee_no text unique, name, email unique null,
  role enum(employee, manager, admin), is_lead_eligible bool default false,
  temp_verifier_eligible bool default true, home_workplace_id fk null,
  photo bytea null, active bool default true, created_at)

workplaces(id, name, timezone, latitude, longitude,
  geofence_radius_m int default 100, active)

manager_workplaces(manager_id fk, workplace_id fk, primary key(manager_id, workplace_id))

settings(key text pk, value jsonb, updated_by fk, updated_at)

privacy_notices(version text pk, body_md text, published_at, published_by fk)
privacy_notice_acceptances(user_id fk, notice_version fk, accepted_at,
  primary key(user_id, notice_version))

-- authority
duty_assignments(id, lead_id fk, workplace_id fk, starts_at, ends_at,
  is_exception bool default false, exception_reason text null,
  created_by fk, created_at,
  cancelled_at null, cancelled_by fk null, cancel_reason null,
  CHECK (ends_at > starts_at),
  CHECK (NOT is_exception OR exception_reason IS NOT NULL),
  CHECK (NOT is_exception OR created_by <> lead_id))

temp_verifier_grants(id, grantee_id fk, workplace_id fk,
  original_lead_id fk null, original_duty_assignment_id fk null,
  requested_at null, request_reason null,            -- null = manager direct grant
  status enum(pending, approved, rejected, cancelled),
  decided_by fk null, decided_by_role enum(duty_lead, manager) null,
  decided_at null, decision_reason null,
  valid_from null, valid_until null,
  revoked_at null, revoked_by fk null, revoke_reason null,
  CHECK (decided_by IS NULL OR decided_by <> grantee_id),
  CHECK (status <> 'approved' OR (valid_from IS NOT NULL AND valid_until > valid_from)))
  -- active = status='approved' AND now() >= valid_from AND now() < valid_until AND revoked_at IS NULL

verification_sessions(id, verifier_id fk, workplace_id fk,
  authority_type enum(duty, temporary, manager),
  duty_assignment_id fk null, temp_grant_id fk null,
  authorised_by_id fk null, original_lead_id fk null,
  authority_starts_at, authority_ends_at,             -- snapshot at start
  started_at default now(), ended_at null,
  end_reason enum(manual, authority_expired, revoked, superseded) null,
  start_geo_status enum(inside, outside, unavailable),
  CHECK ((authority_type = 'duty')      = (duty_assignment_id IS NOT NULL)),
  CHECK ((authority_type = 'temporary') = (temp_grant_id IS NOT NULL)))
  UNIQUE (verifier_id) WHERE ended_at IS NULL         -- stale sessions closed lazily on next start

-- operational logs (sensitive columns purged)
devices(id, user_id fk, device_token_hash, user_agent null, first_seen, last_seen,
  UNIQUE (user_id, device_token_hash))

-- registered phones (D-40); user_agent purged after retention once ended or decided
device_registrations(id, user_id fk, device_token_hash, user_agent null,
  source enum(first_use, approved_request), request_id fk null, registered_at,
  ended_at null, ended_reason enum(replaced, removed) null, ended_by fk null, ended_note null,
  UNIQUE (user_id) WHERE ended_at IS NULL, UNIQUE (device_token_hash) WHERE ended_at IS NULL)
-- store devices (D-41): user.is_store_device marks the non-person verifier; its one paired browser:
store_device_pairings(id, store_device_id fk user, token_hash UNIQUE, paired_by fk, paired_at,
  latitude null, longitude null, accuracy_m null, geo_status, user_agent null,
  ended_at null, ended_reason enum(unpaired, replaced, disabled) null, ended_by fk null, ended_note null,
  UNIQUE (store_device_id) WHERE ended_at IS NULL)
-- verification_sessions.store_pairing_id fk null; authority_type and verifier_type gain store_device
device_change_requests(id, user_id fk, device_token_hash, user_agent null, reason null,
  status enum(pending, approved, rejected, cancelled), requested_at,
  decided_by fk null, decided_at null, decision_reason null,
  UNIQUE (user_id) WHERE status = 'pending')

scan_attempts(id, employee_id fk, session_id fk null, token_window bigint null,
  result enum(accepted, expired, invalid_signature, session_inactive, self_verify,
              policy_denied, duplicate, rate_limited),
  suggested_action enum(clock_in, clock_out) null,
  nonce_hash null, nonce_expires_at null, consumed_at null,
  ip inet null, user_agent null, device_id fk null, created_at, purged_at null)

-- official record (APPEND-ONLY)
attendance_events(id, employee_id fk, workplace_id fk,
  event_type enum(clock_in, clock_out, void),
  effective_at timestamptz,                           -- official attendance time
  recorded_at timestamptz default now(),              -- insertion time, always server
  source enum(qr, exception, correction),
  verification_status enum(verified, unverified, manager_corrected),
  session_id fk null, scan_attempt_id fk unique null,
  verifier_id fk null,
  verifier_type enum(duty_lead, duty_exception, temporary, manager) null,
  original_lead_id fk null, authorised_by_id fk null,
  authority_starts_at null, authority_ends_at null, temp_grant_id fk null,
  geo_status enum(inside, outside, unavailable) null, distance_band text null,
  exception_reason text null,
  voids_event_id fk null, correction_request_id fk null,
  created_by fk,
  CHECK (verifier_id IS NULL OR verifier_id <> employee_id),
  CHECK (source <> 'qr' OR (session_id IS NOT NULL AND scan_attempt_id IS NOT NULL
                            AND verifier_id IS NOT NULL)),
  CHECK (verifier_type IS DISTINCT FROM 'temporary' OR (temp_grant_id IS NOT NULL
         AND authorised_by_id IS NOT NULL AND authority_starts_at IS NOT NULL
         AND authority_ends_at IS NOT NULL)),
  CHECK (source <> 'exception' OR (exception_reason IS NOT NULL
         AND verification_status = 'unverified' AND event_type IN ('clock_in','clock_out'))),
  CHECK ((event_type = 'void') = (voids_event_id IS NOT NULL)),
  CHECK (event_type <> 'void' OR source = 'correction'),
  CHECK (source <> 'qr' OR effective_at = recorded_at))
  UNIQUE (voids_event_id) WHERE voids_event_id IS NOT NULL
  INDEX (employee_id, effective_at)

attendance_evidence(event_id pk fk, latitude null, longitude null, accuracy_m null,
  distance_m null, ip inet null, user_agent null, device_id fk null,
  captured_at, purged_at null)

-- review
attendance_flags(id, employee_id fk, event_id fk null, session_id fk null,
  type enum(outside_geofence, gps_unavailable, shared_device, new_device,
            exception_clock_out, exception_clock_in, long_shift, quick_reversal,
            lead_flag, verifier_outside_geofence, exception_duty, temp_verifier_event,
            unregistered_device),
  origin enum(system, verifier, manager), raised_by fk null, note null,
  status enum(open, upheld, dismissed) default 'open',
  resolved_by fk null, resolved_at null, resolution_reason null, created_at,
  CHECK (resolved_by IS NULL OR (resolved_by <> employee_id
         AND resolved_by IS DISTINCT FROM raised_by)),
  CHECK (status = 'open' OR (resolved_by IS NOT NULL AND resolution_reason IS NOT NULL)))

correction_requests(id, employee_id fk, kind enum(add_missing, void, change_time),
  target_event_id fk null, requested_event_type enum(clock_in, clock_out) null,
  requested_effective_at null, reason text not null,
  status enum(pending, approved, rejected, withdrawn) default 'pending',
  reviewed_by fk null, reviewed_at null, decision_reason null, created_at,
  CHECK (reviewed_by IS NULL OR reviewed_by <> employee_id),
  CHECK (status IN ('pending','withdrawn') OR (reviewed_by IS NOT NULL
         AND decision_reason IS NOT NULL)))

-- audit (APPEND-ONLY)
audit_log(id bigserial pk, occurred_at default now(), actor_id fk null, actor_role,
  action text, entity_type text, entity_id text, before jsonb null, after jsonb null,
  reason text null, request_id text, ip inet null)

rate_limits(key text, window_start timestamptz, count int, primary key(key, window_start))
```

### 7.3 Append-only enforcement

```sql
CREATE FUNCTION forbid_update_delete() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$ LANGUAGE plpgsql;

CREATE TRIGGER attendance_events_append_only
  BEFORE UPDATE OR DELETE ON attendance_events
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
-- The app's database role is also granted only SELECT, INSERT on these tables.
```

Only `attendance_evidence` and `scan_attempts` have sensitive columns set to null by the purge job, which stamps `purged_at`. Neither is part of the official record.

### 7.4 Settings

| Key | Default | Meaning |
|---|---|---|
| `qr_window_s` | 30 | Token rotation interval |
| `qr_overlap_s` | 10 | How long the previous window is still accepted |
| `nonce_ttl_s` | 90 | Confirmation nonce lifetime |
| `duty_grace_min` | 15 | How early a lead may start a session |
| `temp_default_min` | 30 | Default temporary authority length |
| `temp_max_min` | 240 | Maximum length a manager can grant |
| `manager_session_max_h` | 12 | Maximum manager session length |
| `cooldown_s` | 120 | Duplicate and quick-reversal window |
| `max_open_shift_h` | 16 | Long-shift threshold |
| `evidence_retention_days` | 90 | Evidence purge age |
| `roster_poll_s` | 5 | Roster polling interval |
| `record_retention_years` | null | Official record retention (D-17, no automatic purge) |

Every settings change is audited.

### 7.5 Effective state and concurrency

- **Effective events:** an employee's events whose ID doesn't appear in any `voids_event_id`.
- **State:** the latest effective event by `effective_at`. If it's `clock_in`, the shift is open.
- **Write path:** `BEGIN; SELECT id FROM users WHERE id = $1 FOR UPDATE;` then compute state, check the cooldown, insert the event, evidence, flags and audit entry, and `COMMIT`. Concurrent requests for the same employee run one after another.

---

## 8. API contracts

### 8.1 Conventions

- JSON route handlers under `/api`. All require an authenticated session except the authentication routes.
- Request bodies are validated with Zod. Times are ISO 8601 UTC.
- Error format: `{ "error": { "code": "QR_EXPIRED", "message": "…" } }`.

| Code | HTTP | Meaning |
|---|---|---|
| `VALIDATION` | 400 | Invalid input |
| `UNAUTHENTICATED` | 401 | Not logged in |
| `FORBIDDEN` / `POLICY_DENIED` | 403 | Role or policy forbids the action |
| `NOTICE_REQUIRED` | 403 | Privacy notice not accepted |
| `QR_EXPIRED` / `QR_INVALID` | 410 / 400 | Token too old, or bad signature |
| `SESSION_INACTIVE` / `AUTHORITY_EXPIRED` | 409 | Session ended, or authority no longer valid |
| `OUTSIDE_DUTY_WINDOW` | 409 | Lead outside duty window plus grace |
| `SELF_VERIFY` / `SELF_APPROVAL` | 403 | Acting on own attendance |
| `INVALID_STATE` | 409 | Clock-in while open, or clock-out while closed |
| `NONCE_INVALID` | 409 | Nonce missing, expired or already used |
| `ACTIVE_SESSION_EXISTS` | 409 | Exception not allowed, or a session is already running |
| `NOT_ELIGIBLE` | 403 | Temporary authority eligibility not met |
| `RATE_LIMITED` | 429 | Too many requests |

### 8.2 Verifier sessions (lead, temporary verifier or manager)

```
POST /api/sessions                 {workplaceId, location?:{lat,lng,accuracy}}
  → 201 {sessionId, authorityType, authorityEndsAt, flags[]}
GET  /api/sessions/current         → {session | null}
GET  /api/sessions/:id/qr          → {url, expiresIn, serverTime}
GET  /api/sessions/:id/roster?since=ISO
  → {events:[{eventId, employee:{id,name,photoUrl}, type, at, geoStatus, flags[]}],
     attention:[{employee?, result, at}]}
POST /api/sessions/:id/end         → {endedAt}
POST /api/flags                    {eventId? | sessionId?, note}     -- type lead_flag
```

### 8.3 Employee attendance

```
GET  /scan?t=<token>               (page) confirm screen or error screen
POST /api/attendance/confirm       {nonce, action:'clock_in'|'clock_out',
                                    location?:{lat,lng,accuracy}, acknowledgeQuickReversal?:boolean}
  → 201 {event:{id, type, at, verifier:{name, type}, geoStatus}}
  → 200 {duplicate:true, event:{…}}
  → 409 {error:{code:'QUICK_REVERSAL_ACK_REQUIRED'}}   -- client re-submits with acknowledgement
GET  /api/attendance/status
  → {state:'in'|'out', since, openHours, lastEvent, longShift, exceptionAvailable,
     exceptionClockInAvailable}
GET  /api/attendance/history?from&to
  → {days:[{date, events[], flags[], corrections[]}]}
POST /api/attendance/exception-clock-out {reason, location?}  → 201 {event, flagged:true}
POST /api/attendance/exception-clock-in  {reason, location?}  → 201 {event, flagged:true}  -- LOD only
```

### 8.4 Temporary authority

```
POST /api/temp-authority/requests              {workplaceId, reason}       -- employee
GET  /api/temp-authority/requests?status=pending                           -- LOD / manager
POST /api/temp-authority/requests/:id/approve  {durationMinutes?}          -- manager may set
POST /api/temp-authority/requests/:id/reject   {reason}
POST /api/temp-authority/grants                {granteeId, workplaceId, durationMinutes, reason}  -- manager
POST /api/temp-authority/grants/:id/revoke     {reason}
GET  /api/temp-authority/active?workplaceId=   -- LOD / manager view of active temp verifiers
GET  /api/temp-authority/mine                  → {request | grant | null, sessionId?}
```

### 8.5 Corrections, flags and manager actions

```
POST /api/corrections                          {kind, targetEventId?, eventType?, effectiveAt?, reason}
GET  /api/corrections/mine
POST /api/corrections/:id/withdraw
GET  /api/manager/corrections?status=pending
POST /api/manager/corrections/:id/decide       {decision:'approve'|'reject', reason}
GET  /api/manager/flags?status=open&type=
POST /api/manager/flags/:id/resolve            {decision:'upheld'|'dismissed', reason}
GET  /api/manager/open-shifts?overHours=16
GET  /api/manager/reports/temp-verifier-events?from&to
POST /api/manager/duty-assignments             {leadId, workplaceId, startsAt, endsAt,
                                                isException?, exceptionReason?}
POST /api/manager/duty-assignments/:id/cancel  {reason}
GET  /api/manager/events/:id/evidence          -- audited read
```

### 8.6 Admin and privacy

```
GET|POST|PATCH /api/admin/users[/:id]
GET|POST|PATCH /api/admin/workplaces[/:id]
GET  /api/admin/settings            PUT /api/admin/settings/:key {value, reason}
POST /api/admin/privacy-notices     {version, bodyMd}
GET  /api/privacy/notice            POST /api/privacy/notice/accept {version}
GET  /api/privacy/my-data           -- export of own records and unpurged evidence
```

---

## 9. QR token design

### 9.1 Format

```
window  = floor(db_now_epoch_seconds / qr_window_s)
mac     = HMAC-SHA256(SECRET[key_id], "qr|v1|" + session_id + "|" + window)  truncated to 16 bytes
token   = "v1." + key_id + "." + base64url(session_id) + "." + window + "." + base64url(mac)
QR text = https://<host>/scan?t=<token>
```

The HMAC secrets are environment variables, with `key_id` allowing rotation. Nothing is written to the database when a token is issued.

### 9.2 Validation

1. Parse the token. Look up `SECRET[key_id]`. Compare the MAC in constant time, or reject with `QR_INVALID`.
2. Accept `window == current`. Accept `window == current - 1` only if `now - start_of(current) <= qr_overlap_s`. Otherwise reject with `QR_EXPIRED`. Maximum usable lifetime is 40 seconds.
3. Load the session. It must not be ended, and its authority must hold **now**: duty window plus grace and not cancelled, or grant active, or manager within the session limit. Otherwise `SESSION_INACTIVE` or `AUTHORITY_EXPIRED`.
4. Check the actor: active, privacy notice accepted, not the verifier (`SELF_VERIFY`), policy satisfied (for example a temporary verifier can't verify a Lead on Duty), and not rate-limited.
5. Work out the suggested action from the effective state. Insert a `scan_attempt` with a hashed nonce that expires after `nonce_ttl_s`.
6. On confirm, check again: nonce valid and unused (set `consumed_at`), session authority, state, cooldown. Then write.

### 9.3 Replay protection

A QR token is shared by everyone present, so it can't be single-use. Replay is prevented by: the short token lifetime, single-use nonces bound to one employee, `UNIQUE(scan_attempt_id)` on events, the per-employee row lock and state machine, the idempotent cooldown, and rate limits (10 scans per minute per user, 60 per minute per IP, configurable).

### 9.4 Verifier client

The QR screen asks for `/qr` again when `expiresIn` runs out, so the verifier's phone clock is irrelevant. It shows a countdown ring and the server time, and uses the Wake Lock API to keep the screen on where supported.

---

## 10. Attendance validation rules

Applied in this order on confirm (and on the exception and correction paths where relevant):

1. Actor authenticated, active, privacy notice accepted.
2. Nonce valid, unexpired, unused and owned by the actor.
3. Session active and authority valid now.
4. Policy: not self; temporary verifier not verifying a Lead on Duty.
5. Lock the employee row.
6. Same action as the last effective event within `cooldown_s` → return the existing event (`duplicate`).
7. State: clock-in needs no open shift; clock-out needs an open shift → otherwise `INVALID_STATE`.
8. Opposite action within `cooldown_s` → needs `acknowledgeQuickReversal`; flag `quick_reversal`.
9. Compute the geofence: distance to the workplace, `geo_status`, distance band (≤100 m, 100–500 m, >500 m, unknown). Flag `outside_geofence` or `gps_unavailable`.
10. Device checks: register the phone if the employee has none (BR-63); otherwise flag `unregistered_device` if it isn't their registered phone; flag `shared_device`.
11. Insert the event with `effective_at = recorded_at = now()` and copied authority details; insert evidence, flags and audit entry.
12. If this clock-out closes a shift longer than `max_open_shift_h`, flag `long_shift`.
13. Events verified by a temporary verifier get a `temp_verifier_event` flag (informational, for the report). Events from exception duty get `exception_duty`.

---

## 11. Security threat model

| Threat | Controls | What's left |
|---|---|---|
| Sharing screenshots of the QR code | 40-second maximum token life; geofence flag; device flags; photo on the live roster; verifier can flag | Real-time forwarding to someone nearby. It is attributable and reviewable. |
| Reusing expired codes or replaying submissions | Window check; single-use nonce; unique scan attempt; idempotent cooldown | None |
| Clocking in with another employee's account | Personal credentials; device-sharing flags; photo check by verifier | Shared password plus shared phone. Optional employee two-factor later; HR policy. |
| Duplicate records | Row lock and state machine; unique constraints; cooldown | None |
| Unauthorised QR generation | Server-only HMAC key; authority re-checked on every token, scan and confirm; two-factor for leads, managers and admins | Compromised privileged account despite two-factor |
| Lead verifying outside duty schedule | Grace-window check; exception assignments need a manager, a reason and are labelled | Manager creating false exceptions. Audited and reportable. |
| Abuse of temporary authority | Approver must be the on-duty LOD or a scoped manager; no self-grant; no granting onward; grantee must be clocked in on site; 30-minute expiry; revocable; events labelled and reported; LOD can see and flag | A friendly lead approving a friend who verifies absent colleagues. Both names are on every event. |
| Two verifiers verifying each other | Both names recorded | Not blocked in the MVP. A reciprocal-verification flag is planned for later. |
| Exception path used to skip verification | Only allowed when no session is active; reason required; always flagged; lead-only exception clock-in | Repeated use. A frequency flag is planned for later. |
| Silent changes to history | Append-only trigger and database grants; corrections as new events; no self-approval; full audit log | A database superuser. Mitigated by restricted roles and backups; optional hash-chained audit later. |
| Spoofed GPS | Location is only a signal | Accepted by design |
| Credential brute force | Better Auth rate limiting and lockout; two-factor for privileged roles | — |
| Cross-site request forgery and session theft | SameSite cookies, Better Auth CSRF protection, HTTPS only, secure httpOnly cookies, security headers (CSP, HSTS) | — |
| Bypassing authorisation in middleware | Authorisation in every handler through `requireActor()` and policies, never only in middleware | — |

---

## 12. Privacy and data protection

This section is a design input, not legal advice. The Data Protection Officer or counsel should confirm it before go-live.

### 12.1 Applicable framework

Philippine Data Privacy Act of 2012 (RA 10173), its Implementing Rules and Regulations, and National Privacy Commission (NPC) circulars.

### 12.2 Principles applied

- **Transparency:** a versioned privacy notice, accepted before use.
- **Legitimate purpose:** attendance integrity and payroll accuracy.
- **Proportionality:**
  - location is captured only at the moment of an action
  - raw evidence is purged after 90 days
  - verifiers see only inside/outside, never coordinates
  - the permanent record keeps only status and distance band
- **Lawful basis:** likely the employment contract and the employer's legitimate interest. Counsel should confirm. Consent is a weak basis between employer and employee.

### 12.3 Privacy notice contents

- **What is collected:** identity, photo, attendance times, verifier, GPS at the moment of an action, IP address, device ID and browser information.
- **Why:** to keep attendance accurate and auditable, and for payroll.
- **How long it is kept:** 90 days for evidence (longer while under review, per BR-81); the organisational retention policy for attendance records and audit history.
- **Who can see it:** the employee; verifiers (name, time, inside/outside only); managers within their workplaces; admins; auditors.
- **Rights:** access (the self-export), correction (the correction-request flow), objection and complaints through the DPO.
- **DPO contact details.**

### 12.4 Organisational actions (client)

- Appoint a DPO.
- Run a privacy impact assessment before rollout.
- Check whether NPC registration is required.
- Prepare a breach response plan (NPC notification within 72 hours for notifiable breaches).
- Sign a data processing agreement with the hosting provider.
- Choose a hosting region acceptable under the Act. Chosen: Render, Singapore (D-19); the DPO confirms it and the data processing agreement is signed with Render.

### 12.5 Technical controls

- TLS everywhere; encryption at rest on the managed database; encrypted backups.
- Least-privilege database roles (the app role has no UPDATE or DELETE on append-only tables, no superuser).
- Role- and workplace-scoped API checks.
- Every manager view of evidence is written to the audit log.
- Employee self-export endpoint.
- The daily purge job sets evidence columns to null, stamps `purged_at` and honours the review hold.
- No coordinates, tokens, nonces or passwords in application logs.

---

## 13. UI/UX design

All pages are mobile-first, with large touch targets and server time shown wherever time matters.

There are two layout shells:
- the **mobile app**, for employees and verifiers, with bottom navigation
- the **back-office console**, for managers and admins, with sidebar navigation, data tables and detail sheets

Both share one design system (Tailwind CSS tokens and shadcn/ui components, light and dark themes) and one status badge language (icon plus text, never colour alone). They meet WCAG 2.1 AA, and every view has defined loading, empty, error and offline states.

The UI requirements are in `openspec/changes/lod-qr-attendance-verification/specs/user-interface/spec.md`. The stack, tokens and wireframes are in that change's `design.md` (D16–D20).

### 13.1 Employee

- **Home:** a status card (in or out, since when, verified by whom, with a badge if the verifier was temporary or the event was unverified); "Scan the verifier's QR code with your camera" instructions; an **Exception clock-out** button only when allowed; a long-shift warning; recent history.
- **Confirm (`/scan`):** one primary action button; the verifier's name, photo and badge (Lead / Temporary verifier / Manager); workplace; nonce countdown; location prompt; quick-reversal warning when it applies.
- **Success:** large checkmark, action, server time, verifier and a reference number.
- **Error:** a plain-language reason and the next step (for example "This code expired. Scan the current one.").
- **History:** grouped by day, with verified, unverified, corrected and flagged badges.
- **Correction form:** pick an event or "missing event", the type, the time and a required reason. The request's status is shown afterwards.
- **Request temporary authority:** workplace and reason; status; then a **Start temporary verification session** button.
- **Privacy notice** and **My data** pages.

### 13.2 Verifier (shared by LOD, temporary verifier and manager)

- **Session screen:** QR code at about 70% of the width; countdown ring; server time; a banner showing the authority type and its end time (for example "Temporary verifier until 17:42, approved by M. Reyes"); Verified and Attention tabs; a **Flag** action on each row; **End session**; Wake Lock. There is no edit action anywhere.

### 13.3 Lead home

A duty card with **Start session** (disabled with a reason outside the window); exception clock-in when available; pending temporary-authority requests (approve or reject); active temporary verifiers with **Revoke** and **View roster**.

### 13.4 Manager

Queues for flags, corrections, exceptions and long open shifts. Each has an evidence panel (an audited view) and a decision with a required reason. Also: forms to grant temporary authority and create duty and exception assignments; the temporary-verifier events report; and a button to start a manager session.

### 13.5 Admin

Users (roles, eligibility flags, photo); workplaces (map pin, radius, timezone); settings; privacy notice versions.

---

## 14. MVP scope

**Included:** everything in sections 2–13, except the items below.

**Deferred:**
- Hash-chained audit log
- Passkeys (Face ID or fingerprint) on registered phones (D-40 covers registration without them)
- Flags for reciprocal verification and frequent exception use
- Two-factor for ordinary employees
- In-app QR scanner
- Push and email notifications
- Payroll export (superseded by full payroll, section 19)
- Offline mode

---

## 15. Implementation plan

| Phase | Tasks |
|---|---|
| 1. Scaffold | Next.js, TypeScript, Drizzle and Better Auth with Postgres (username and TOTP plugins); Zod; lint, format and CI; Vitest and Playwright; environment and secret handling; `requireActor()` and the policy module |
| 2. Core data | Migrations for all tables, check constraints, partial indexes, append-only triggers, restricted app database role; seeded settings; audit helper |
| 3. Admin | Users, roles and eligibility; workplaces and geofences; settings; manager workplace scopes; privacy notice versions and acceptance gate |
| 4. Duty and sessions | Duty and exception assignments; starting duty and manager sessions with the grace window; lazy closing of stale sessions; token signing with overlap; QR endpoint and screen |
| 5. Scan and attendance | `/scan` page; nonce; confirm transaction with row lock, state machine, cooldown and quick reversal; evidence; geofence and device flags; status and history |
| 6. Verifier oversight | Roster polling, attention list, verifier flags |
| 7. Temporary authority | Request, approve or reject, direct grant, revoke; temporary sessions; copying authority details onto events; LOD's view of temporary verifiers; report |
| 8. Exceptions | Exception clock-out; lead exception clock-in; automatic flags |
| 9. Manager review | Flag and correction queues; sequence validation; void and add events; open-shift query; `long_shift` flags |
| 10. Privacy and maintenance | Daily script (evidence purge with review hold; long-shift reconciliation); audited evidence reads; self-export; draft notice text for DPO review |
| 11. Hardening and pilot | Rate limits; security headers; dependency and log review; device testing on iOS and Android; 1–2 week pilot at one workplace, tracking scan failure reasons |

---

## 16. Testing strategy

### 16.1 Unit tests
- Token signing and validation: current window; previous window at overlap seconds 9, 10 and 11; window two steps old; tampered MAC; wrong session; unknown `key_id`; key rotation.
- Effective state computation with voids and backdated corrections; sequence validation.
- Duty-window checks around grace, midnight and timezones; temporary grant active-window checks.
- Geofence distance and distance bands; cooldown and quick-reversal decisions.

### 16.2 Integration tests (real Postgres)
- 20 parallel confirms produce exactly one event.
- Replaying a nonce is idempotent or rejected; a nonce used by a different user is rejected.
- Confirming after the session ends, after the grant expires, or after revocation between scan and confirm is rejected.
- UPDATE or DELETE on `attendance_events` and `audit_log` fails, even when run directly as the app role.
- Check constraints reject self-verification, self-approval and incomplete temporary-authority snapshots.
- Correction approval writes linked events and an audit row; a correction that breaks the sequence is rejected.
- The purge clears evidence columns, honours the review hold and never touches events.

### 16.3 Authorisation tests
Every endpoint is called by every role and state: lead outside the window, ended session, another verifier's session, temporary verifier trying to grant, off-duty lead trying to approve, temporary verifier verifying a Lead on Duty, manager outside their scope, manager approving their own correction, lead or verifier reading evidence.

### 16.4 Temporary authority and exceptions
- Self-grant blocked; grantee without an open shift blocked; scan at expiry minus 1 second succeeds and at expiry plus 1 second fails; events carry all BR-38 fields.
- Exception clock-out blocked while a session is active and always flagged; exception clock-in only for a Lead on Duty with no other session active.

### 16.5 End-to-end tests (Playwright, mobile viewports, plus real devices)
- iOS Safari and Android Chrome: native camera opens the URL; login redirects back to the scan; location allowed and denied; Wake Lock.
- Full flows: lead session; employee scan; temporary authority request to scan to expiry; exception clock-out to manager review; correction to approval.

### 16.6 Abuse tests
- Screenshot older than 40 seconds is rejected; a live forwarded code gets flagged by geofence or device checks; nonce brute force is rate-limited; client clock skew has no effect.

### 16.7 Pilot
1–2 weeks at one workplace. Measure scan failure reasons, how often geofence flags appear, and exception usage. Tune the radius and overlap setting before wider rollout.

---

## 17. Open items

| Item | Needed from | Interim |
|---|---|---|
| D-17 Retention period for official attendance records and audit log | Organisation / HR / counsel | `record_retention_years = null`, no automatic purge |
| D-18 Login identifier | Product owner | Employee number and password (Better Auth username plugin) |
| DPO sign-off on the privacy notice, BR-81 review hold, and lawful basis | DPO / counsel | Draft notice prepared in phase 10 |
| NPC registration check and privacy impact assessment | DPO | Before production rollout |
| Payroll open questions (late grace, minimum wage earners, leave types, payment method, statutory tables, 13th-month timing, go-live date) | Owner / HR / accountant | Defaults in `openspec/changes/payroll/design.md` |
| Payroll privacy notice wording and payroll record retention | DPO / counsel | No automatic purge of payroll records |

---

## 18. Change history

| Version | Date | Change |
|---|---|---|
| v1 | 2026-11-03 | Initial plan: LOD QR verification, architecture, schema, threat model |
| v2 | 2026-11-03 | Added temporary verifier authority, exception clock-out and lead exception clock-in, Manager role, grace exceptions, cooldown and long-shift rules, privacy and retention; stack fixed (Next.js, Drizzle, Better Auth, PostgreSQL). Approved. |
| v2.1 | 2026-11-03 | Moved specs to OpenSpec (`openspec/changes/lod-qr-attendance-verification`). Added UI requirements and stack (D-20): design system, two layout shells, accessibility, UI states. |
| v2.2 | 2026-11-03 | MVP implemented. Schema additions: `correction_requests.workplace_id`, `attendance_flags.informational`, `user_photos`, `rate_limits`. See "Implementation notes" in the OpenSpec design for build-time decisions; deployment steps in `docs/DEPLOYMENT.md`. |
| v2.3 | 2026-11-04 | Administrators get view-only access to all oversight pages across every workplace (BR-05). Decisions and evidence remain manager-only. |
| v2.4 | 2026-11-04 | Superuser and assignable, workplace-scoped permissions replace fixed roles (BR-04, BR-05, D-21). Existing managers and admins migrated with identical access; the seeded admin is the first superuser. |
| v3.0 | 2026-11-06 | Payroll designed (section 19, D-22 to D-28, OpenSpec change `payroll`): schedules, holidays, timesheets, overtime and leave, pay profiles, statutory tables, payroll runs with two-person approval, payslips and reports. Updated the same day with the owner's answers: configurable coverage periods, pay on the 15th and last day, split contributions, overtime approval required, hand-entered totals before go-live (D-29 to D-32). Approved by the owner. |
| v3.1 | 2026-11-06 | Payroll phase 1 built: work schedules (immutable templates, assignments, one-day changes), holiday calendar, overtime requests, leave records and credits, timesheets for employees and the back office, seven new permissions and the Payroll officer preset. Build-time decisions are under "Implementation notes" in the OpenSpec design. |
| v3.2 | 2026-11-06 | Payroll phase 2 built: pay records with encrypted government and bank numbers and audited reveals, daily rate history, departments, CSV import from the old system, totals before go-live, versioned premium pay rules and SSS, PhilHealth, Pag-IBIG and tax tables (seeded, to verify), Payroll settings page. New secret `PAYROLL_DATA_KEYS` (see DEPLOYMENT.md). |
| v3.3 | 2026-11-06 | Payroll phase 3 built: configurable pay schedule with transition periods and pay-date changes, payroll runs (draft, computed, submitted, approved, released) with blocking issues, two-person approval, change detection and database locks, payslip calculation (premiums, contributions split or settled, withholding and year-end tax), retroactive differences, loans and adjustments, 13th-month runs, year-to-date totals, payslips for employees with print/PDF, payslips in the personal data export. |
| v3.4 | 2026-11-06 | Payroll phase 4 built: payroll register, monthly contributions and withholding-tax reports (full numbers audited on download), leave balances CSV, comparison with the old system for the parallel run, payslip screenshot tests, a full-period test from QR scans to the released payslip, payroll chapters in the user manual, and the payroll sections of the privacy notice draft for DPO review (D-33 to D-38, section 19.5). |
| v3.5 | 2026-11-18 | Hosting decided (D-19): Render, Singapore region, about $14 a month; step-by-step setup added to `docs/DEPLOYMENT.md`. Next.js updated from 16.4.4 to 16.4.6 for a published security advisory, with `experimental.agentUpgrade: "security"` in `next.config.ts`. |
| v3.6 | 2026-11-30 | Registered phones (D-40, BR-62 amended, BR-63, OpenSpec change `registered-devices`): one phone per employee registered on first use, `unregistered_device` flag instead of `new_device`, manager-approved replacement with the `devices.approve` permission, tables `device_registrations` and `device_change_requests`. |
| v3.7 | 2026-12-09 | Store devices for single-staff workplaces (D-41, BR-64, OpenSpec change `store-devices`): a paired store computer shows the QR code as a `store_device` verifier; permission `store_devices.manage`; setting `store_device_session_max_h`; table `store_device_pairings`. Additive: existing verification unchanged. Also fixed `npm run maintenance` (server-only import). |

---

## 19. Payroll

**Status: approved and built (2026-11-06). Before go-live: the accountant's sign-off on the seeded rules and tables, the DPO's review of the privacy notice, and a parallel run of at least two periods.** The detailed design, specs and tasks are in `openspec/changes/payroll/` (proposal, design D1–D17, seven capability specs, four-phase task list). This section records the rules that matter most.

### 19.1 Business rules

- **PR-01** Paid time comes only from effective attendance events, the employee's schedule and approved overtime or rest-day requests. Nobody types hours. Changes go through correction requests.
- **PR-02** A shift belongs to the business date of its scheduled start (or of its clock-in when unscheduled), in the workplace timezone.
- **PR-03** Overtime and rest-day work are paid only inside an approved request. Nobody decides their own request. Other extra time is shown as unpaid.
- **PR-04** Unworked regular holidays are paid at 100% if the employee worked or was on paid leave on their last scheduled work day before it, unless the setting *Pay unworked regular holidays* is off (then only those who work a regular holiday are paid for it, at 200%). Unworked special non-working days are unpaid unless the company setting says otherwise.
- **PR-05** Money is integer centavos, with one half-up rounding per payslip line. Premiums, contributions and tax come from dated rule and table versions; the version in force on the period end date applies.
- **PR-06** A payroll run goes draft → computed → submitted → approved → released. It can't be submitted while pending corrections, open shifts, unresolved exception flags, pending overtime requests or missing rates or schedules exist.
- **PR-07** The person who prepared a run can't approve it (database-enforced). Released payslips can't be changed by anyone (database trigger). Later changes to a released period become retroactive adjustments in the next run.
- **PR-08** Nobody sets their own rate, adjustments, recurring deductions, leave or pay profile.
- **PR-09** Government and bank numbers are encrypted, shown masked, and every full reveal or full-number export is audited. Pay is visible only to the employee and to holders of `payroll.*` permissions.
- **PR-10** Contributions are monthly and deducted half in each payroll. The contribution month is the month of the pay date. The second payroll settles the balance on the month's actual pay, with a refund line if the first payroll deducted too much. Tax is withheld per payroll on the semi-monthly table, with a year-end adjustment in December. Minimum wage earners are exempt from withholding on statutory pay.
- **PR-11** Each month has two payrolls, paid on the 15th and the last day of the month by default. Their coverage periods and pay days are set by `payroll.configure`, must cover every day exactly once, and changes are versioned with a one-time transition period. Pay dates on weekends or holidays move to the previous banking day.
- **PR-12** Totals paid by the previous system before go-live are entered by hand per employee, with history and audit. Year-to-date, 13th-month and annual tax figures are always those totals plus released payslips, computed when read and never typed.

### 19.2 Premium pay (seeded; accountant to verify)

| Day type | First 8 hours | Overtime |
|---|---|---|
| Ordinary day | 100% | 125% |
| Rest day / special non-working day | 130% | 169% |
| Special day on a rest day | 150% | 195% |
| Regular holiday | 200% | 260% |
| Regular holiday on a rest day | 260% | 338% |
| Double holiday | 300% | 390% |
| Double holiday on a rest day | 390% | 507% |

Night differential (22:00–06:00) adds 10% of the applicable rate.

### 19.3 Compared with the previous system

| Previous (Strapi) | Proposed |
|---|---|
| Time in/out, break and hours typed by hand; linked by email | Verified attendance, schedule and approved requests; linked by account |
| One daily rate field, overwritten | Rate history with effective dates; mid-period raises split correctly |
| SSS/PhilHealth/HDMF stored as numbers | Text, validated, encrypted, masked |
| Payslip period showed "Invalid Date NaN"; "Additional" and "Others" lumped | Period and pay date; every earning and deduction itemised with quantity |
| Late and undertime combined; no rest-day premium, loans, employer share or YTD | Separate late and undertime; full day-type premiums; loan balances; employer share; YTD; day-by-day breakdown |
| No approval or locking | Blocking checks, two-person approval, locked release, retroactive adjustments |
| Payslips viewed in the back office | Employees see their own payslips and timesheets on their phones |

### 19.4 Delivery

Four phases (see `tasks.md`):
1. Schedules, holidays, overtime, leave and timesheets
2. Pay profiles, rates, import, rules and statutory tables (accountant checkpoint)
3. Payroll runs and payslips
4. Reports, 13th month, year-end tax, docs and a parallel run of at least two periods against the old system before switching

Phase 1 is useful on its own.

### 19.5 As built

All four phases are built. Build-time decisions are in D-33 to D-38 and in the "Implementation notes" sections of `openspec/changes/payroll/design.md`. In brief:

- **Screens.**
  - Employees: My timesheet, My schedule and leave, Overtime requests, My payslips (print or save as PDF).
  - Back office: Timesheets, Work schedules, Holidays, Overtime, Leave, Pay records (with loans and adjustments), Totals before go-live, Payroll runs, Pay schedule, Payroll reports, Payroll settings.
- **Database guarantees.**
  - Append-only: schedule template days, daily rates, totals before go-live, rule sets, statutory tables, pay schedule versions, pay-date changes.
  - Runs only move forward, are never deleted, and keep their period.
  - Payslips and lines are frozen from submission.
  - The approver must differ from the preparer and the last person who computed.
  - Nobody decides or enters their own overtime, leave, pay record, rate, loan or adjustment.
- **Calculation.**
  - Timesheets and payslips are pure functions, covered by golden tests worked out by hand.
  - Money is integer centavos with one half-up rounding per line.
  - Seeded tables are marked "to verify" until the accountant confirms them.
- **Reports.**
  - Payroll register, monthly contributions and withholding tax, and leave balances, each as a CSV download.
  - Downloads with full government numbers are audited.
  - The old-system comparison supports the parallel run.
- **Not built (out of scope):** bank payment files, BIR 2316 and alphalist forms, government e-filing, final-pay computation, monthly-paid employees, employee self-service leave requests.
