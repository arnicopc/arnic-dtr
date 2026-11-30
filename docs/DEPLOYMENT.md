# Deploying Arnic DTR

This guide is for whoever sets up and runs the production system. The design is in [SDD.md](SDD.md) and the behaviour specs are in `openspec/`.

## What you need

- **One Node.js 20+ process** running the Next.js app (`npm run build && npm start`).
- **One PostgreSQL 15+ database** (17 is what development and CI use), with encryption at rest and automated daily backups. Choose a hosting region your Data Protection Officer has approved.
- **HTTPS** in front of the app. Cameras open the QR link, and secure cookies and HSTS are only switched on when `APP_URL` starts with `https://`.
- **A daily scheduled job** (host cron or the platform scheduler) for `npm run maintenance`.

There is no Redis, queue, object storage or WebSocket server.

## Chosen host: Render, Singapore region

Decision D-19 (2026-11-18): start on [Render](https://render.com) with everything in the **Singapore** region, the closest to the Philippines. Nothing is installed or maintained on a server, and the app runs exactly as the rest of this guide describes, with no code changes.

| Part | Render service | Plan | Approx. cost |
|---|---|---|---|
| App | Web service | Starter (always on) | $7 / month |
| Database | Render Postgres | Basic-256mb | $6 / month |
| Daily maintenance | Cron job | Starter, billed per minute | $1 / month minimum |
| **Total** | | | **about $14 / month** |

Prices are from November 2026 and change; check [render.com/pricing](https://render.com/pricing) before signing up. Upgrade the database plan in place as the number of employees grows.

Don't use Render's free plans for this app: a free web service sleeps after 15 minutes idle (the first QR scan of the morning would take about a minute), and free Postgres databases expire.

### Setting up Render

Do the steps in order. Sections 1 to 3 below explain what each step is for.

1. **Repository.** Commit the code and push it to GitHub (or GitLab or Bitbucket). Render deploys from the repository.
2. **Account.** Create a Render workspace and accept Render's data processing agreement (see the go-live checklist).
3. **Database.** *New → Postgres*: name `arnic-dtr-db`, region **Singapore**, PostgreSQL 17, plan **Basic-256mb**. Render creates the database and a login that owns it; that login is the **owner** in section 1.
4. **Check the owner can create roles.** Connect with the database's *External Database URL* (`psql "<url>"`) and run:
   ```sql
   SELECT rolcreaterole FROM pg_roles WHERE rolname = current_user;
   ```
   It must return `t`. The first migration creates the `arnic_app` group role and fails without this. If it returns `f`, stop and contact Render support before continuing.
5. **Environment group.** *Env Groups → New*: name `arnic-dtr`. Add the variables from section 2, generated fresh for production (never copied from a development `.env`):
   - `DATABASE_URL_MIGRATOR`: the database's *Internal Database URL* (the owner login).
   - `DATABASE_URL`: the same internal URL with the `arnic_runtime` user and password from step 8. Leave it set to the owner URL until then.
   - `APP_URL` and `BETTER_AUTH_URL`: `https://<service-name>.onrender.com`, or your own domain once it is added.
   - `BETTER_AUTH_SECRET`, `QR_SECRETS`, `PAYROLL_DATA_KEYS`: generated with `openssl` as in section 2. Store the offline copy of `PAYROLL_DATA_KEYS` now.
   - `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD`: for the first admin; remove the password after step 9.
   - `NODE_VERSION`: `20`.

   Don't set `NODE_ENV`: the migration and maintenance scripts run with `tsx`, a development dependency that `npm ci` skips when `NODE_ENV=production`.
6. **Web service.** *New → Web Service* from the repository: region **Singapore**, plan **Starter**, link the `arnic-dtr` environment group.
   - Build command: `npm ci && npm run build`
   - Pre-deploy command: `npm run db:migrate`
   - Start command: `npm start` (Next.js listens on the `PORT` Render provides)
   - Health check path: `/sign-in`
   - Auto-deploy: on, from the main branch.
7. **First deploy.** Render builds the app, applies the migrations as the owner, and starts it.
8. **Runtime login.** In `psql` with the external URL, create the runtime login (section 1), then change `DATABASE_URL` in the environment group to use it and redeploy:
   ```sql
   CREATE ROLE arnic_runtime LOGIN PASSWORD '<long random password>' IN ROLE arnic_app;
   ```
9. **Seed.** Open the web service's *Shell* tab and run `npm run db:seed` once. Then delete `SEED_ADMIN_PASSWORD` from the environment group.
10. **Cron job.** *New → Cron Job* from the same repository: region **Singapore**, plan **Starter**, link the `arnic-dtr` environment group.
    - Build command: `npm ci`
    - Command: `npm run maintenance`
    - Schedule: `0 18 * * *`. Render schedules are in UTC; 18:00 UTC is 02:00 in the Philippines.
11. **Custom domain (optional).** Add it under the web service's *Settings → Custom Domains*; Render issues the HTTPS certificate. Then change `APP_URL` and `BETTER_AUTH_URL` to the new address and redeploy. QR codes always use `APP_URL`.
12. **Admin setup.** Continue with the sign-in steps in section 3.

**Backups on Render.** Paid Render Postgres databases include point-in-time recovery; how many days you can go back depends on the workspace plan, so confirm it in the database's *Recovery* tab. Restores create a new database, which you then point `DATABASE_URL` and `DATABASE_URL_MIGRATOR` at. In addition, take a monthly export (`pg_dump` with the external URL), encrypt it, and keep it outside Render.

**Upgrades on Render.** Pushing to the main branch deploys: Render runs the build, then `npm run db:migrate`, then starts the new version. If the migration fails, the old version keeps running. To roll back, choose an earlier deploy under *Events → Rollback*.

**If the app runs out of memory** (restarts in the *Events* tab), move the web service from Starter (512 MB) to the next plan up.

## 1. Database roles

Create two login roles. The **owner** runs migrations. The **runtime** login is what the app uses; it inherits `arnic_app`, which cannot update or delete attendance events or the audit log.

```sql
CREATE ROLE arnic_owner LOGIN PASSWORD '…';
CREATE DATABASE arnic_dtr OWNER arnic_owner;
-- after the first migration has created the arnic_app group role:
CREATE ROLE arnic_runtime LOGIN PASSWORD '…' IN ROLE arnic_app;
```

The migration `drizzle/0001_append_only_and_roles.sql` creates `arnic_app`, grants it table access, revokes `UPDATE`, `DELETE` and `TRUNCATE` on `attendance_events` and `audit_log`, and adds triggers that reject those statements for every role.

## 2. Environment

Copy `.env.example` and fill it in. Keep secrets in your platform's secret store, not in the repository.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Runtime connection as `arnic_runtime` |
| `DATABASE_URL_MIGRATOR` | Owner connection, used only by `npm run db:migrate` |
| `APP_URL` | Public HTTPS address. QR codes encode `APP_URL/scan?t=…` |
| `BETTER_AUTH_URL` | Same as `APP_URL` |
| `BETTER_AUTH_SECRET` | 32+ random characters (`openssl rand -base64 48`) |
| `QR_SECRETS` | `keyId:secret[,keyId:secret]`. The first key signs; all keys verify |
| `SEED_ADMIN_USERNAME`, `SEED_ADMIN_PASSWORD` | First administrator, used once by `npm run db:seed` |
| `PAYROLL_DATA_KEYS` | `keyId:base64key[,keyId:base64key]`, each key 32 bytes (`openssl rand -base64 32`). Encrypts government ID and bank numbers in pay records. The first key encrypts; all keys decrypt. Optional until pay records are used |

**Rotating the QR key:** put a new key first (`k2:new,k1:old`), deploy, and remove the old key a day later. Codes are only valid for 40 seconds, so nobody is affected.

**The payroll data key needs a backup.** Store a copy of `PAYROLL_DATA_KEYS` offline (for example in a sealed envelope or a password manager the owner controls), separately from database backups. If every key is lost, stored government and bank numbers can't be read and must be re-entered; pay calculations are not affected. To rotate, put a new key first (`p2:new,p1:old`) and deploy. Keep the old key configured: values encrypted with it are still read with it, and are re-encrypted with the new key the next time each record is saved.

## 3. First deployment

```bash
npm ci
npm run db:migrate          # uses DATABASE_URL_MIGRATOR
npm run db:seed             # default settings + first admin
npm run build
npm start                   # behind your HTTPS proxy
```

Then, signed in as the admin:

1. Set up two-factor sign-in (required for admins, managers and leads).
2. Create workplaces. Stand on site and use **This device's location** for the geofence point.
3. Create users. Assign managers to their workplaces, and mark who can be a Lead on Duty.
4. Have the DPO review the privacy notice draft under **Privacy notices**, then publish it. Every user must accept it before they next record attendance.

For payroll, signed in as someone with the payroll permissions (not the person whose records are being entered):

5. **Payroll settings:** have the accountant check the seeded premium pay rules and the SSS, PhilHealth, Pag-IBIG and tax tables. Add a new version for anything that differs.
6. **Pay records → Import from old system:** upload the employee CSV export. Check the preview, fix any numbers listed under "Needs fixing" afterwards on each pay record, then import with the go-live date (ideally the first day of a pay period).
7. **Totals before go-live:** enter each employee's totals for the year up to go-live.
8. **Work schedules:** make sure everyone has a schedule. The Pay records list shows anyone still missing a profile, rate or schedule.

## 4. Daily maintenance

Run once a day, for example at 02:00 workplace time:

```bash
npm run maintenance
```

It:
- deletes raw GPS, IP, browser and device details older than the retention period (90 days by default), except where linked to an open review
- flags shifts open longer than the maximum (16 hours by default)
- prunes old rate-limit counters and stale device records

It only writes a JSON summary to stdout and is safe to run more than once. Nothing about correctness depends on it running on time: authority and expiry are checked live on every request.

## 4a. Payroll operations

There is no scheduled job for payroll; people run it from the back office. Each pay period:

1. Before the cutoff, managers clear **Timesheets → Needs attention**: open shifts, waiting overtime and corrections, unreviewed exception clock-ins or clock-outs.
2. After the period ends, the payroll officer starts the run, computes it, resolves every blocking issue, and submits it.
3. A different person approves it and releases it on or before the pay date.
4. Download the **Contributions** and **Withholding tax** reports each month for the SSS, PhilHealth, Pag-IBIG and BIR filings. These downloads carry full government numbers: store them as securely as the database.

**Year-end:** release the 13th-month run (by 24 December) before the year's last regular payroll, which annualises the tax.

**Backups:** payroll data is in the same database, so the backups in section 5 cover it. Backups contain salaries and encrypted government numbers; `PAYROLL_DATA_KEYS` must be kept separately (see section 2).

**Retention:** payslips, pay records and runs are never purged automatically. Set the retention period with counsel (labour and tax laws require several years).

## 5. Backups and recovery

- Daily encrypted database backups, with point-in-time recovery if your host offers it.
- Test a restore before go-live and then quarterly.
- Backups contain personal data. Apply the same access controls and retention rules as the live database.

## 6. Upgrades

```bash
npm ci && npm run db:migrate && npm run build && npm start
```

Migrations are additive. Attendance data is never destructively migrated. To roll back, redeploy the previous build.

## 7. Before go-live checklist

- [ ] HTTPS working; `APP_URL` starts with `https://`
- [ ] App connects as `arnic_runtime`, not as the owner
- [ ] Daily maintenance job scheduled and producing output
- [ ] Backups running and a restore tested
- [ ] Privacy notice reviewed by the DPO and published
- [ ] Data processing agreement in place with the hosting provider (Render), and the DPO has approved the Singapore region
- [ ] Render: web service, database and cron job all in Singapore, on paid plans; the cron job's last run succeeded
- [ ] Real-device check on iOS Safari and Android Chrome: camera opens the link, sign-in returns to the scan, location allowed and denied, screen stays on while the QR code is shown
- [ ] Pilot at one workplace for 1–2 weeks; tune the geofence radius from the flags it raises
- [ ] `PAYROLL_DATA_KEYS` set, with an offline copy kept separately from backups
- [ ] Accountant has confirmed the premium pay rules and the SSS, PhilHealth, Pag-IBIG and tax tables under **Payroll settings**
- [ ] DPO has reviewed the payroll sections of the privacy notice, and the updated notice is published
- [ ] Every employee has a pay record, a daily rate and a work schedule (the **Pay records** list shows anyone missing one)
- [ ] Totals before go-live entered for the current year
- [ ] Parallel run: at least two periods computed in both systems, compared with **Compare with the old system** on each run, and every difference explained
