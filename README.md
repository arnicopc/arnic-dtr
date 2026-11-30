# Arnic DTR

An online Daily Time Record with verified attendance. A Lead on Duty (or an approved temporary verifier, or a manager) shows a QR code that changes every 30 seconds. Employees scan it with their phone camera and confirm. Every record uses server time, names the verifier and their authority, and is append-only.

It also runs payroll from that attendance: work schedules, holidays, overtime and leave become timesheets, and timesheets become semi-monthly payslips with Philippine premiums, SSS, PhilHealth, Pag-IBIG and withholding tax. Each payroll is prepared by one person and approved by another, and released payslips are locked.

- **Design and decisions:** [docs/SDD.md](docs/SDD.md)
- **Behaviour specs:** [openspec/changes/lod-qr-attendance-verification](openspec/changes/lod-qr-attendance-verification), [superuser-and-permissions](openspec/changes/superuser-and-permissions), [payroll](openspec/changes/payroll)
- **User manual:** [docs/manual.html](docs/manual.html)
- **Deploying:** [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Production runs on Render in the Singapore region (web service, Postgres and a daily cron job, about $14 a month); the guide has the step-by-step setup.

## Stack

Next.js 16 (App Router, TypeScript) · PostgreSQL · Drizzle ORM · Better Auth (username + TOTP two-factor) · Tailwind CSS + shadcn/ui · Vitest · Playwright.

## Run it locally

Needs Node 20+ and PostgreSQL running locally.

```bash
npm install
createdb arnic_dtr
cp .env.example .env        # set DATABASE_URL, secrets, PAYROLL_DATA_KEYS and SEED_ADMIN_PASSWORD
npm run db:migrate
npm run db:seed:demo        # admin + a demo workplace, manager, lead and two employees
npm run dev                 # http://localhost:3000
```

Demo accounts (password = `SEED_ADMIN_PASSWORD`): `admin`, `mgr-reyes` (manager), `lead-cruz` (Lead on Duty), `emp-santos`, `emp-lim`. Leads, managers and admins set up two-factor sign-in at first login.

`/dev/gallery` shows every shared component and status badge in light and dark themes (development only).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` / `npm run typecheck` | ESLint / route types + TypeScript |
| `npm test` | Unit and integration tests against a real PostgreSQL (`arnic_dtr_test`, created automatically) |
| `npm run test:e2e` | Browser tests on a production build (`arnic_dtr_e2e`): full flows, accessibility, screenshots, scan-page performance |
| `npm run db:generate` | New migration from schema changes |
| `npm run db:migrate` | Apply migrations |
| `npm run maintenance` | Daily job: evidence purge, long-shift flags, pruning |

## Where things are

```
src/
  app/(app)/          Mobile app: home, scan, history, corrections, verify, timesheet, schedule, overtime, payslips, profile
  app/(console)/      Back office: review, operations, scheduling, payroll, administration
  app/(auth)/         Sign-in, two-factor, privacy notice
  app/api/            JSON route handlers (thin wrappers over services)
  server/
    auth/             Better Auth config, requireActor(), pageActor()
    services/         Attendance, sessions, temporary authority, review, admin, privacy,
                      schedules, overtime, leave, timesheets, pay records, payroll runs, reports
    timesheets/       Pure timesheet calculation: schedules, day results, totals
    payroll/          Pure pay calculation: periods, payslips, statutory tables, encryption, year to date
    policies.ts       Who may do what (pure, unit-tested)
    authority.ts      Duty / temporary / manager authority, re-checked on every request
    tokens.ts         HMAC QR tokens (30 s windows, 10 s overlap)
    db/schema.ts      Tables, constraints and indexes
  components/         Shared UI (StatusBadge, DataTable, ConfirmDialog, shells)
  styles/tokens.css   Design tokens, light and dark
drizzle/              Migrations, including append-only triggers and the arnic_app role
tests/                unit/, integration/, e2e/
```
