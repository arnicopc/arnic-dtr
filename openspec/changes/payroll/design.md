## Context

Attendance is append-only, server-timed and verified (SDD sections 2 and 7). The effective timesheet is the set of `attendance_events` that haven't been voided, and shifts are alternating clock-in/clock-out pairs that can cross midnight. Permissions are granted per person, either for all workplaces or for chosen ones (`superuser-and-permissions`).

The organisation pays every employee on a **daily rate**, **semi-monthly**, on the **15th and the last day of the month**. The days each payroll covers must be configurable. Its current Strapi system keeps employees (code, names, department, designation, daily rate, hire date, birthday, SSS/PhilHealth/HDMF), typed time records (time in/out, break, hours, status) and a payslip with:
- earnings: basic, overtime, night differential, regular holiday +100%, non-working holiday +30%, additional
- deductions: withholding tax, SSS, PhilHealth and HDMF employee shares, undertime, others

## Goals / Non-Goals

**Goals:**
- Pay is computed only from verified attendance, schedules and approved requests. Nobody types hours.
- Every payslip can be reproduced: it stores the inputs and rule versions it was computed with.
- Released pay never changes. Mistakes are fixed by adjustments in a later run.
- Statutory rates are data with effective dates, not code.
- No new infrastructure. Still one app, one database and the daily script.

**Non-Goals (deferred):**
- Monthly-rate employees (the data model allows a `pay_basis` later)
- Employee self-service leave requests and approvals
- Bank disbursement files
- BIR forms 2316 and 1604-C/alphalist, and government e-filing (the reports provide the figures)
- Final pay and clearance computation
- Multiple companies or employers
- Importing old time records as attendance

## Decisions

### D1. Where payroll lives
It's a section of the existing app and database, not a separate site. It needs the same people, workplaces, sign-in, permissions and attendance. A second system would mean syncing users and copying attendance.
*Alternative:* a separate `payroll.` app that reads the DTR database. Rejected: two deployments, two sign-ins, and the same database anyway.

### D2. Money and time arithmetic
- **Money** is `bigint` centavos everywhere. Rates are multipliers in basis points (125% = 12500). There is no floating point.
- **Minute rate** = daily rate ÷ 480. Each line amount is `round_half_up(daily_rate_centavos × minutes × multiplier_bp ÷ (480 × 10000))`, computed in `BigInt`. It's rounded once, per line.
- **Time:** all day and night boundaries use the employee's workplace timezone (`Asia/Manila`). A shift belongs to the **business date of its scheduled start**, or of its clock-in when nothing was scheduled. Night shifts crossing midnight are therefore one day.

### D3. Data model

```sql
departments(id, name unique, active)

employee_pay_profiles(user_id pk fk, employee_code text unique,
  first_name, middle_name null, last_name, suffix null,
  department_id fk null, designation text null,
  date_hired date, date_separated date null, birth_date date null,
  pay_basis enum(daily) default 'daily',
  tax_status enum(regular, minimum_wage) default 'regular',
  payment_method enum(cash, bank) default 'cash', bank_name null,
  sss_no_enc bytea null, philhealth_no_enc bytea null, pagibig_no_enc bytea null,
  tin_enc bytea null, bank_account_enc bytea null,
  updated_by fk, updated_at)                      -- every change audited (before/after masked)

pay_rates(id, user_id fk, daily_rate_centavos bigint, effective_from date,
  reason text, created_by fk, created_at,
  CHECK (daily_rate_centavos > 0), CHECK (created_by <> user_id),
  UNIQUE (user_id, effective_from))                  -- append-only

work_schedules(id, name, active)                     -- template
work_schedule_days(schedule_id fk, weekday 0-6, is_rest_day bool,
  start_time time null, end_time time null, break_minutes int default 60,
  break_start time null,                             -- null = break anywhere in the shift
  primary key(schedule_id, weekday),
  CHECK (is_rest_day OR (start_time IS NOT NULL AND end_time IS NOT NULL)))
  -- end_time < start_time means the shift ends the next day

schedule_assignments(id, user_id fk, schedule_id fk, effective_from date,
  created_by fk, created_at, reason)                 -- latest effective_from <= date applies

schedule_overrides(id, user_id fk, work_date date, is_rest_day bool,
  start_time null, end_time null, break_minutes null, reason,
  created_by fk, created_at, cancelled_at null, cancelled_by null)
  UNIQUE (user_id, work_date) WHERE cancelled_at IS NULL

holidays(id, holiday_date date, name, kind enum(regular, special_non_working, special_working),
  workplace_id fk null,                              -- null = national
  proclamation text null, created_by fk, created_at, cancelled_at null)

overtime_requests(id, user_id fk, workplace_id fk, work_date date,
  starts_at timestamptz, ends_at timestamptz, reason,
  status enum(pending, approved, rejected, withdrawn),
  filed_by fk,                                       -- employee or a manager on their behalf
  decided_by fk null, decided_at null, decision_reason null,
  CHECK (ends_at > starts_at), CHECK (decided_by IS NULL OR decided_by <> user_id))

leave_types(code pk, label, paid bool, counts_against_balance bool)
  -- seeded: sil (service incentive, paid), vacation, sick, unpaid, other_paid
leave_records(id, user_id fk, leave_date date, leave_type fk, portion enum(full, half),
  reason, recorded_by fk, created_at, cancelled_at null, cancelled_by null, cancel_reason null,
  CHECK (recorded_by <> user_id))
leave_credits(user_id fk, year int, leave_type fk, days numeric(5,1),
  set_by fk, set_at, primary key(user_id, year, leave_type))

pay_rule_sets(id, effective_from date, rules jsonb, source_note, created_by, created_at)
statutory_tables(id, kind enum(sss, philhealth, pagibig, withholding_semi_monthly, withholding_annual),
  effective_from date, table jsonb, source_note text, created_by fk, created_at)
  -- both append-only; the version in force on the period end date applies

recurring_deductions(id, user_id fk, kind enum(sss_loan, pagibig_loan, cash_advance, other),
  description, principal_centavos, per_period_centavos, start_period_id fk,
  status enum(active, paused, completed, cancelled), created_by fk, created_at, reason)
  -- remaining balance = principal − sum of released payslip lines that reference it

pay_adjustments(id, user_id fk, target_period_id fk, direction enum(earning, deduction),
  taxable bool, description, amount_centavos, reason,
  source enum(manual, retro), retro_of_payslip_id fk null,
  created_by fk, created_at, cancelled_at null, cancelled_by null,
  CHECK (created_by <> user_id))

pay_periods(id, kind enum(regular, thirteenth_month), starts_on date, ends_on date,
  pay_date date, UNIQUE (kind, starts_on))

payroll_runs(id, period_id fk,
  status enum(draft, computed, submitted, approved, released, cancelled),
  prepared_by fk, computed_at null, submitted_at null,
  approved_by fk null, approved_at null, released_at null, released_by fk null,
  cancelled_at null, cancel_reason null, rule_set_id fk null, statutory_table_ids jsonb null,
  CHECK (approved_by IS NULL OR approved_by <> prepared_by))
  UNIQUE (period_id) WHERE status <> 'cancelled'

payslips(id, run_id fk, user_id fk, gross_centavos, deductions_centavos, net_centavos,
  employer_contrib_centavos, inputs jsonb,           -- profile, rate, schedule, days, rule versions
  daily jsonb,                                       -- per-day breakdown shown on the payslip
  UNIQUE (run_id, user_id))
payslip_lines(id, payslip_id fk, section enum(earning, deduction, employer, info),
  code text, label text, quantity numeric null, unit enum(days, hours, minutes) null,
  amount_centavos bigint, taxable bool, recurring_deduction_id fk null, adjustment_id fk null)

payroll_opening_balances(id, user_id fk, year int, through_date date,
  gross, taxable, tax_withheld, sss_ee, philhealth_ee, pagibig_ee,
  basic_for_13th, nontaxable_13th_and_benefits,
  golive_month_sss_ee, golive_month_philhealth_ee, golive_month_pagibig_ee,  -- only if going live mid-month
  entered_by fk, entered_at, reason, superseded_by fk null)
  UNIQUE (user_id, year) WHERE superseded_by IS NULL    -- edits add a new row; history kept

pay_schedule_versions(id, effective_from_pay_date date, schedule jsonb,
  created_by fk, created_at, reason)                    -- append-only (D12)
```

**Locking:** a trigger on `payslips` and `payslip_lines` rejects INSERT, UPDATE and DELETE when the run's status is `approved` or `released`. A trigger on `payroll_runs` allows only forward status moves, and nothing after `released` or `cancelled`. `pay_rates`, `pay_rule_sets` and `statutory_tables` use the existing `forbid_update_delete()` trigger, and the app's database role gets no UPDATE or DELETE on them. A draft or computed run replaces its own payslips when recomputed.

### D4. Encrypting government and bank numbers
They're encrypted with AES-256-GCM at the application level, using `PAYROLL_DATA_KEYS` (`keyId:base64key[,…]`; the first key encrypts, all keys decrypt). The same rotation pattern as `QR_SECRETS`.
- **Lists and payslips** show only the last 4 characters.
- **Revealing a full number** needs `payroll.employees`, is audited, and is shown for 30 seconds.
- **Format** is checked on input (SSS `NN-NNNNNNN-N`, PhilHealth `NN-NNNNNNNNN-N`, Pag-IBIG `NNNN-NNNN-NNNN`, TIN `NNN-NNN-NNN-NNN`) and stored as digits.

*Alternative:* PostgreSQL `pgcrypto`. Rejected, because the key would travel in SQL and could show up in database logs.

### D5. Daily timesheet computation
Pure function: `computeDay(schedule, shifts, approvedOT, holiday, leave, settings) → DayResult`. For each employee and date in the period:

1. **Day type** comes from the schedule (work day or rest day) combined with the holiday calendar (none, regular, special non-working, special working, double regular). A workplace holiday applies to employees whose home workplace matches.
2. **Shifts** are effective clock-in/clock-out pairs assigned to the date (D2). An unmatched clock-in is an **open shift** and blocks the run.
3. **Scheduled window** = start to end on that date, minus the unpaid break. If `break_start` is set, the break is that fixed slot; otherwise it's the first `break_minutes` after 4 hours of work.
4. **Regular minutes** = worked time inside the scheduled window minus the break, capped at 480.
5. **Late** = clock-in after the scheduled start + `late_grace_min`. **Undertime** = scheduled end − clock-out, when positive. Both are in minutes.
6. **Overtime minutes** = worked time outside the window that an **approved** overtime request covers. This is a fixed rule, not a setting. Unapproved extra time is reported as "unpaid extra time" and not paid. Overtime is counted in blocks of `ot_block_min` (default 1, so exact minutes).
7. **Rest-day and unscheduled-day work** is paid only when an approved request covers it. The first 480 minutes are rest-day regular time, and anything beyond is rest-day overtime.
8. **Night minutes** = paid minutes (regular and approved overtime) falling between 22:00 and 06:00 local time. They're tracked separately for the regular and overtime portions.
9. **Leave:** a paid leave day pays 480 minutes of basic time. A half day pays 240 and the schedule's other half still applies. Leave on a holiday isn't charged to the balance.
10. **Absent** = a scheduled work day with no paid time and no leave.
11. **Unworked regular holiday** is paid one day (100%) if the employee worked or was on paid leave on their **last scheduled work day before** the holiday. If not, it's unpaid and the reason is shown. An unworked special non-working day is unpaid (no work, no pay), unless the `pay_unworked_special_days` setting is on. A special working day is an ordinary day.

Results are shown live in the console and to the employee for the open period. They're frozen into `payslips.daily` when the run is computed.

### D6. Premium pay rules (seeded rule set, verified by the accountant before go-live)

Multipliers apply to the minute rate of the daily rate. **Overtime** is the rate for the day's first 8 hours plus 25% (ordinary days) or 30% (all other days). **Night differential** is +10% of the rate that applies to those minutes.

| Day type | First 8 hours | Overtime hour | Night premium on top |
|---|---|---|---|
| Ordinary work day | 100% | 125% | +10% of the applicable rate |
| Rest day | 130% | 169% | 〃 |
| Special non-working day | 130% | 169% | 〃 |
| Special non-working day on a rest day | 150% | 195% | 〃 |
| Regular holiday | 200% | 260% | 〃 |
| Regular holiday on a rest day | 260% | 338% | 〃 |
| Double regular holiday | 300% | 390% | 〃 |
| Double regular holiday on a rest day | 390% | 507% | 〃 |
| Unworked regular holiday (eligible) | 100% of the daily rate | — | — |

**Payslip presentation** keeps the old layout's idea of basic plus premiums, with every item separated:
- **Basic pay** = days paid at 100% (worked days, eligible unworked regular holidays, paid leave)
- **Premium lines** carry only the portion above 100% (holiday premium, rest-day premium)
- **Overtime and night differential** are their own lines, each with hours
- **Late and undertime** are separate deduction lines in minutes (in the old system they were combined as "Undertime")

The rules are stored as JSON in `pay_rule_sets`. The code applies whatever version was in force on the period's end date.

### D7. Contributions and tax
**Contribution timing (`contribution_timing = split`, chosen 2026-11-06).** Contributions are monthly by law, and they're deducted half in each payroll. A payroll's **contribution month** is the month of its pay date, so this still works when the coverage period crosses months.
1. **First payroll of the month:** compute the monthly shares on a projected monthly compensation (this payroll's compensation × 2) and deduct half of each share, rounded half-up.
2. **Second payroll of the month:** compute the monthly shares on the month's actual compensation (both payrolls), then deduct the monthly share minus what the first payroll deducted.
3. **If the first deduction was too high** (for example, the employee was absent for most of the second half), the second payroll shows the difference as a contribution refund line. Employer shares follow the same steps.

Both payslips show "half of monthly contribution", and the second one also shows the month's total.

The `second_cutoff` option (whole month deducted in the second payroll) stays available as a setting.

**Seeded tables.** These are my reference values and **must be confirmed by Arnic's accountant**; any 2026 change is entered as a new version.
- **SSS:** 15% of the monthly salary credit (employee 5%, employer 10%). The credit ranges from ₱5,000 to ₱35,000 in ₱500 steps. The employer also pays the EC contribution (₱10 below a ₱15,000 credit, ₱30 from ₱15,000).
- **PhilHealth:** 5% of basic monthly pay, split equally, with a floor of ₱10,000 and a ceiling of ₱100,000.
- **Pag-IBIG:** 2% employee and 2% employer, on monthly compensation capped at ₱10,000 (₱200 maximum each). The employee rate is 1% at ₱1,500 or less.
- **Withholding tax (semi-monthly, TRAIN 2023 onward):**
  - 0 up to ₱10,417
  - 15% of the excess over ₱10,417
  - ₱937.50 + 20% over ₱16,667
  - ₱4,270.70 + 25% over ₱33,333
  - ₱16,770.70 + 30% over ₱83,333
  - ₱91,770.70 + 35% over ₱333,333

**Taxable pay** = taxable earnings − employee contributions deducted in this run − non-taxable items. **Minimum wage earners** pay no tax on basic, holiday, overtime, night-differential and hazard pay. **13th-month pay and other benefits** are non-taxable up to ₱90,000 a year, and the excess is taxable.

**Year-end adjustment.** The last regular run of December annualises the tax: annual taxable pay (the manually entered opening totals plus every released payslip since go-live) on the annual table, minus tax withheld so far. A difference is withheld or refunded in that run.

### D8. Payroll run lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: create for period
  draft --> computed: compute (any number of times)
  computed --> computed: recompute
  computed --> submitted: submit (no blocking issues)
  submitted --> computed: return with reason
  submitted --> approved: approve (approver ≠ preparer)
  approved --> released: release (pay date reached or released early)
  draft --> cancelled
  computed --> cancelled
```

**Blocking issues** (submission is refused while any exist):
- pending correction requests in the period
- open shifts
- open exception clock-in or clock-out flags on events in the period
- pending overtime requests in the period
- active employees with no rate, schedule or pay profile
- a missing rule set or statutory table version

**Warnings** don't block: other open flags, negative net pay (the run shows it, and the preparer must defer a deduction or add a reason), and employees separated during the period.

Every transition writes `audit_log`. A **submitted** run takes a snapshot. If attendance or requests change after submission, the run returns to `computed`, and the approver sees what changed.

### D9. Retroactive changes
Attendance stays correctable after pay is released, because accuracy comes first. When a run is computed, the system recomputes every **released** period from the last `retro_lookback_periods` (default 6) for each employee and compares it with the released payslip. Any non-zero difference becomes a proposed `pay_adjustments` row (`source = retro`) in the current run, labelled "Adjustment for <period>". The preparer accepts or dismisses each one with a reason.

### D10. Recurring deductions and adjustments
- **Recurring deductions** (SSS and Pag-IBIG salary loans, cash advances) deduct `min(per_period, balance)` in each regular run from their start period, and are skipped in 13th-month runs.
- **Pausing** a deduction needs a reason. **Completion** is automatic at a zero balance.
- **Adjustments** are one-off earnings or deductions for a period, each with a reason and a taxable flag.
- **Nobody** can create adjustments, rates or recurring deductions for themselves (database check).

### D11. 13th-month run
A `thirteenth_month` period is created for the year with a pay date on or before 24 December. Each person's pay is the total **basic pay** earned that year (basic lines, paid leave and unworked holiday pay; not overtime, premiums or night differential) ÷ 12, including the opening balances. People separated during the year get theirs pro rata. The run follows the same lifecycle and approval.

### D12. Pay schedule and periods (coverage is configurable)
A person with `payroll.configure` sets the **pay schedule**: two payrolls a month, each with a **coverage period** and a **pay day**.

| Field | Meaning |
|---|---|
| `coverage_start` | Day of month (1–31) and month offset (`same` or `previous` month, relative to the pay date) |
| `coverage_end` | Day of month (1–31, or `end`) and month offset |
| `pay_day` | Day of month (1–31, or `end`) |

**Examples:**

| Schedule | 1st payroll | 2nd payroll |
|---|---|---|
| Default (no lag) | 1st–15th, paid on the 15th | 16th–end of month, paid on the last day |
| With processing lag | 26th of previous month–10th, paid on the 15th | 11th–25th, paid on the last day |

**Rules:**
- **Days past the end of a month** (29–31) clamp to the month's last day, so `end` is always correct in February.
- **Validation:** the two coverage periods must cover every calendar day exactly once, with no gaps or overlaps. The save is rejected otherwise, with the gap or overlap named.
- **Weekend or holiday pay dates:** a pay date that falls on one moves to the previous banking day (`pay_date_shift`, which can be set to `none`).
- **Changing the schedule** takes effect from a chosen future payroll. The system proposes the **transition period** that bridges the old and new coverage (for example, 16th–25th once, when moving to a 10-day lag). The person making the change confirms it, with a reason.
- **One period's dates** can also be adjusted before its run is created (for example, to move a pay date before a long holiday), with a reason, as long as it still meets its neighbours with no gap or overlap.

`pay_schedule_versions(id, effective_from_pay_date, schedule jsonb, created_by, created_at, reason)` is append-only. Periods are generated one year ahead and whenever the schedule changes. Periods that already have a run are never regenerated.

### D13. Permissions

| Permission | Scope | Allows |
|---|---|---|
| `schedules.manage` | workplace | Schedule templates, assignments and overrides for employees whose home workplace is in scope; workplace holidays |
| `overtime.decide` | workplace | Approve or reject overtime and rest-day work requests; file them for employees |
| `leave.manage` | workplace | Record and cancel leave; set leave credits |
| `payroll.employees` | organisation | Pay profiles, rates, departments, recurring deductions, reveal full ID and bank numbers, import |
| `payroll.prepare` | organisation | Create, compute, submit and cancel runs; adjustments; accept or dismiss retroactive differences |
| `payroll.approve` | organisation | Approve, return and release runs (not runs they prepared) |
| `payroll.configure` | organisation | National holidays, pay rule sets, statutory tables and payroll settings |

**New preset, "Payroll officer":** `payroll.employees` and `payroll.prepare`, for all workplaces. The approver is usually a superuser or someone holding `payroll.approve`. The existing Manager preset gains `schedules.manage`, `overtime.decide` and `leave.manage`.

**Seeing pay** needs a `payroll.*` permission. `oversight.view` does **not** include pay amounts. Employees always see their own timesheets and payslips.

Anyone holding a payroll permission needs two-factor sign-in, under the existing rule.

### D14. Settings (new keys)

| Key | Default | Meaning |
|---|---|---|
| `late_grace_min` | 0 | Minutes after scheduled start before lateness counts |
| `ot_block_min` | 1 | Overtime counted in blocks of this many minutes |
| `pay_unworked_special_days` | false | Company policy to pay unworked special non-working days |
| `contribution_timing` | `split` | Half per payroll, settled in the second payroll of the month; or `second_cutoff` |
| `pay_date_shift` | `previous_banking_day` | When the pay date falls on a weekend or holiday; or `none` |

The pay schedule itself is versioned in `pay_schedule_versions` (D12), not stored as a single setting.
| `retro_lookback_periods` | 6 | How far back attendance changes are checked |
| `sil_days_per_year` | 5 | Service incentive leave for employees with 1+ year of service |

### D15. Screens

**Console, Payroll section:**
- **Runs:** a period list showing status. The run page has:
  - a status stepper
  - blocking issues, each linked to the queue that fixes it
  - an employee table (days, overtime hours, gross, deductions, net) with filters
  - a per-employee drill-down showing the payslip preview, day-by-day breakdown and the reason for each figure
  - retroactive adjustment proposals
  - submit, approve, return and release actions, each needing a reason when it rejects or returns
- **Employees:** a pay-profile table (code, name, department, designation, rate, tax status). The detail sheet has profile, rate history (add a rate with an effective date and reason), government IDs (masked, with an audited Reveal), recurring deductions, leave balance and payslip history.
- **Schedules:** templates (a weekly grid), assignments, a calendar of overrides by workplace, and the holiday calendar.
- **Overtime:** a request queue, just like the corrections queue.
- **Leave:** record leave and view balances.
- **Reports:** register, remittance, tax and leave.
- **Payroll settings:** settings, rule sets and statutory table versions (view, add a new version with an effective date and source).

**Mobile app:**
- **Home:** gains a "This period" card (days, late and overtime so far).
- **My timesheet:** the current and past periods, day by day, with badges (late, undertime, absent, holiday, unpaid extra time) and a "Request correction" shortcut.
- **My schedule.**
- **Request overtime / rest-day work.**
- **My payslips:** a list, then the payslip with Print / Save as PDF.

**Payslip (replaces the old layout):**

```
┌──────────────────────────────────────────────────────────────────────────┐
│ [ARNIC]  ARNIC CORPORATION                     PAYSLIP                   │
│                                Period: 1 – 15 Nov 2026 · Pay date 13 Nov │
├──────────────────────────────────────────────────────────────────────────┤
│ Employee  80002 · Pagnas, Minda R.     Department  Operations            │
│ Workplace Main Office                  Designation Sales Associate       │
│ Daily rate ₱695.00 · Tax status Regular · TIN ••••-123 · SSS ••••-4567-8 │
├──────────────────────────────────────────────────────────────────────────┤
│ ATTENDANCE  Days worked 11 · Paid leave 1 · Absent 0 · Rest days 3       │
│             Late 3× / 22 min · Undertime 0 · OT 6.5 h · Night 4.0 h      │
├────────────────────────────────────┬─────────────────────────────────────┤
│ EARNINGS             Qty    Amount │ DEDUCTIONS                   Amount │
│ Basic pay         12 days 8,340.00 │ Late (22 min)                 31.85 │
│ Overtime (125%)     6.5 h   705.86 │ SSS employee (½ month)¹      475.00 │
│ Night diff (10%)    4.0 h    34.75 │ PhilHealth employee (½)¹     207.71 │
│ Special day prem.   1 day   208.50 │ Pag-IBIG employee (½)¹       100.00 │
│ Rice allowance (NT)         500.00 │ Withholding tax                0.00 │
│ Adj. Oct 16–31 (retro)      173.75 │ Cash advance (bal. ₱1,500)   500.00 │
├────────────────────────────────────┼─────────────────────────────────────┤
│ GROSS EARNINGS           9,962.86  │ TOTAL DEDUCTIONS           1,314.56 │
├────────────────────────────────────┴─────────────────────────────────────┤
│                                              NET PAY        ₱8,648.30    │
├──────────────────────────────────────────────────────────────────────────┤
│ Employer share  SSS 965.00 · PhilHealth 207.71 · Pag-IBIG 100.00         │
│ Year to date    Gross 186,420.10 · Tax 0.00 · SSS 4,975.00 · …           │
│ ¹ Half of the estimated monthly contribution. The 2nd payroll of the     │
│   month settles the balance based on the month's actual pay.             │
│ Day-by-day breakdown ▸ (date, schedule, in/out, verified by, late, OT…)  │
└──────────────────────────────────────────────────────────────────────────┘
```

### D16. Migration from the old system
A console import (`payroll.employees`) reads CSV exported from Strapi:
1. **Employees.** Matched to DTR accounts by employee code first, then email. Unmatched rows are listed and never auto-created.
2. **Rates.** Each current daily rate becomes the first `pay_rates` row, effective from the go-live date.
3. **Government numbers.** Validated and encrypted. Numbers that lost leading zeros are listed for HR to fix.
4. **Previous-system totals, entered by hand.** A **"Totals before go-live"** form on each employee's sheet (and a grid for entering everyone at once) takes the current year's totals up to go-live:
   - gross pay, taxable pay and tax withheld
   - SSS, PhilHealth and Pag-IBIG employee shares
   - basic pay counted for the 13th month
   - non-taxable 13th-month and other benefits already paid

   Each saved entry records who entered it and a reason, and is audited. Corrections are new entries that replace the previous one (the history is kept). The form is locked once the first December run is submitted.

**From go-live onwards, nothing is entered by hand.** Year-to-date totals, 13th-month basic pay and the annual tax figures are always **opening totals + every released payslip in the year**, computed when read. A released payslip therefore updates every total automatically, and nothing can drift.

**Go-live on the first day of a coverage period** (ideally the first payroll of a month), so the month's contributions aren't split between the two systems. If that isn't possible, the opening totals form also takes the contributions already deducted in the go-live month, and the second payroll settles the remainder.

Old time records stay in the old system as the record for past periods.

### D17. Privacy
- **New personal data:** salary, government ID numbers, bank details, birthday and leave. The notice wording is updated for DPO review.
- **Who sees it:** the employee themselves and holders of `payroll.*` permissions. Managers with only attendance permissions don't see pay.
- **Retention:** payroll records follow the open D-17 retention item. Labour and tax rules require several years of payroll records, so there's no automatic purge. Counsel to confirm.
- **Self-export:** "My data" adds payslips and the pay profile, masked except for the employee's own numbers.

## Implementation notes (Phase 1, built 2026-11-06)

Decisions made while building schedules, overtime, leave and timesheets:

- **Schedule templates can't be edited.** Their days are protected by the append-only trigger, so a past timesheet never changes because someone edited a template. To change hours, copy the template, assign the copy from a date, and retire the old one.
- **Nobody changes their own schedule, overtime or leave.** This is enforced in the services, and also in the database for overtime decisions, leave records and leave credits. Holders of the permission ask someone else.
- **Breaks.**
  - With a fixed break time, the unpaid break is whatever part of that slot was worked.
  - Without one, the unpaid break is taken after 4 hours of work, reduced by any gap the employee already took (for example, scanning out for lunch), so it's never deducted twice.
  - Rest-day and unscheduled work deducts a 60-minute break after 4 hours.
- **Lateness** past the grace period counts in full (12 minutes late with a 10-minute grace counts 12).
- **Half-day leave:** lateness isn't counted. Any shortfall from the remaining half day shows as undertime.
- **Shifts.**
  - A shift that's still running counts up to now, so employees see their hours so far.
  - An open shift older than `max_open_shift_h` counts nothing and is marked "Open shift".
  - A shift belongs to the work day whose window it overlaps most (the day before, the same day or the next day), otherwise to the date of its clock-in.
- **Overtime requests** are approved or rejected whole. To pay a different range, the manager rejects with a reason and the request is filed again.
- **Unworked regular holidays** can be switched off with the payroll setting `pay_unworked_regular_holidays` (default 1, as the Labor Code requires); off pays them only to those who work, with the reason shown on the timesheet.
- **Unworked regular holiday on a rest day** is paid at 100% when the employee was present on the last work day before. **The accountant should confirm this** with the other premium rules (Q10).
- **Visibility:** `oversight.view` sees work schedules, overtime requests and timesheets, but not leave (sick leave is health-adjacent). Leave is visible to `leave.manage` and `payroll.employees`.
- **Interim choices until later phases:**
  - Timesheet periods use the default coverage (1st–15th, 16th–end). They switch to the configurable pay schedule with task 7.3.
  - The four timesheet settings (`late_grace_min`, `ot_block_min`, `pay_unworked_special_days` as 0/1, `sil_days_per_year`) live in the general settings page for now. They move to payroll settings with task 6.3.
  - Service incentive leave credits are set by hand. `silEntitlement()` fills them automatically once hire dates exist (task 5.2).

## Implementation notes (Phase 2, built 2026-11-06)

- **Encryption.** Each government or bank number is sealed with AES-256-GCM, with the field name and the employee's id bound as associated data. A value copied into another person's row or another field fails to decrypt. `PAYROLL_DATA_KEYS` is optional at start-up, so the app runs without it; saving a number without it is refused with a clear message.
- **Reveals.** Employees can reveal their own numbers; anyone else needs `payroll.employees`. Every reveal is audited with the field name. Audit entries for profile changes contain only masked numbers.
- **Clearing a number.** On the form, an empty field keeps what's on record; "Remove" clears it.
- **Append-only data.** Daily rates, totals before go-live, rule sets and statutory tables are append-only (trigger plus revoked grants). The totals in force are the latest entry for the person and year, and earlier entries stay as history; no "superseded" column was needed.
- **Seeds.** Seeded versions are effective from 2025-01-01, are stored with no creator ("Seeded"), and carry a "to verify" note. `src/server/payroll/seed-tables.ts` holds the same values, and a test checks that migration 0007 matches it.
- **Money.** Arithmetic uses `BigInt(…)` calls rather than `123n` literals, because the project compiles to an older JavaScript target.
- **Payroll settings move.** The four timesheet settings moved from the general Settings page to Payroll settings, and the general settings route refuses them. Changing them needs `payroll.configure`.
- **Import.** The preview never writes. Applying analyses the file again on the server. Rows for the person importing are skipped (nobody edits their own pay record), and departments named in the file are created as needed. Re-running the same file adds no duplicate rates.
- **Service incentive leave** credits now default from the hire date when none is set by hand.
- **Moved to Phase 3:** year-to-date totals that include released payslips (task 5.8), and locking go-live totals after the first December run (part of 7.5). Both need payroll runs.

## Implementation notes (Phase 3, built 2026-11-06)

- **Pay periods are worked out, not stored ahead.** They come from the pay schedule versions and the national holidays whenever they're needed. A run copies its period's dates and pay date when it's created, and the database stops them changing afterwards, so a period with a run never changes.
- **Schedule changes.** A new version starts on the first day of one of its own periods, after the last period with a run. The old period that runs into it is shortened into a one-time transition period.
- **Moving a pay date.** One period's pay date can move, as long as it has no run yet. Coverage only changes through a new schedule version, which keeps periods meeting with no gaps.
- **Weekend and holiday pay dates.** Whether they move is part of the schedule version (`moveOffNonBankingDays`) instead of a separate setting.
- **Contributions.**
  - Two new payroll settings: `contribution_split` (1 = half in each payroll, 0 = all in the second) and `retro_lookback_periods` (default 6).
  - A payroll's contribution month is the month of its scheduled pay day, before any move.
  - In a month with three payrolls (a transition), every payroll but the last deducts half of its projected month, and the last settles.
  - The settling payroll is blocked until the month's earlier payrolls are released.
  - Contributions already deducted by the old system in the go-live month come off the settlement.
- **Payslip layout.** Basic pay counts scheduled days. Lateness and undertime (including time away during the shift) are separate deductions. Holiday premiums on work days show only the part above 100%. Rest-day work shows at its full multiplier. An unworked double holiday pays 200%.
- **Frozen from submission.** Payslips are locked from submission, not just from approval as first designed; returning a run unlocks them.
- **Two people.** The approver must differ from both whoever prepared the run and whoever last computed it, enforced in the service and in the database.
- **Change detection.** Each computation stores a digest of every payslip and issue. Submission and approval rebuild it, and approval returns the run automatically if anything changed. The run page warns when a computed or submitted run is out of date.
- **Not-yet-ended periods** can be computed as a preview, but can't be submitted.
- **Retroactive differences** compare earnings only. A difference becomes a taxable earning or deduction in the current run, proposed when the run is computed and paid once accepted. A dismissed difference isn't proposed again unless the amount changes.
- **Year-end tax** is annualised on the last regular payroll paid in December, and on a separated employee's last payslip.
- **13th-month pay** has no withholding. Any part above the ₱90,000 exemption is taxed in the December annualisation, so the 13th-month run should be released before the year's last regular payroll.
- **Loans.** Balances always come from released payslips, and a loan is marked paid in full on the release that clears it.
- **Year-to-date totals** (task 5.8) are worked out when read: the totals before go-live plus released payslips paid in the year.

## Implementation notes (Phase 4, built 2026-11-06)

- **Reports.** They live on one Payroll reports page with three tabs: the register for each run, plus contributions and withholding tax by month. The leave balances CSV is on the Leave page, limited to the person's own workplaces.
- **Report contents.**
  - Contributions use the payroll's contribution month (the scheduled pay day's month). Tax uses the month of the actual pay date.
  - On screen, numbers are masked. CSV downloads carry full numbers and are audited (`report.download_remittance`, `report.download_tax`).
  - CSVs start with a byte order mark so spreadsheet programs read ₱ and accented names correctly.
- **Comparing with the old system** (for the parallel run) reads a CSV with `EmployeeCode` and any of Gross, Net, Tax, SSS, Philhealth and HDMF. It lists differences per employee and saves nothing.
- **Full-period test.** It's an integration test through the real services (QR session and scans, overtime approval, correction approval, then compute, submit, approve, release and the employee's payslip). A browser can't record scans in a period that has already ended; the browser suite covers each screen of the chain.
- **Scrolling tables.** Every table that scrolls sideways is a labelled region that keyboard users can focus (WCAG "scrollable region focusable").
- **Out of scope:** BIR 2316 and alphalist forms, bank payment files and final-pay computation. The tax and contributions reports give the figures they need.

## Risks / Trade-offs

- **Legal correctness of computation** → golden test cases worked out with the accountant for every day type, plus a **parallel run** of at least two periods against the old system before switching.
- **Statutory changes** → tables are data with effective dates; a new circular means adding a version, not a release.
- **Attendance gaps at cutoff** (missed scans) → blocking issues and the employee timesheet surface them before cutoff, and retroactive adjustments catch late fixes.
- **Pay on the 15th for work up to the 15th leaves little processing time** → the coverage period can be set with a lag (D12), and approval can happen on the pay date itself.
- **Split contributions can over-deduct in the first payroll** if the second half of the month is short → the second payroll settles the difference, including a refund line.
- **Encryption key loss** makes government numbers unreadable → the key is held in the platform secret store and in an offline copy. Losing it doesn't affect pay calculation.
- **Scope size** → four phases. Phase 1 (schedules, timesheets, overtime) is useful on its own, even before payroll.

## Open Questions

**Answered 2026-11-06:**

| # | Question | Answer |
|---|---|---|
| Q1 | Which days does each payroll cover? | Configurable coverage period, set by HR (D12). Default 1st–15th and 16th–end |
| Q2 | Are any employees monthly-paid? | No. Everyone has a daily rate and is paid on the 15th and the last day of the month |
| Q3 | Contributions in the second payroll or split? | Split: half per payroll, settled in the second (D7) |
| Q4 | Must overtime be approved before it is paid? | Yes, always (D5 step 6) |
| Q8 | Going live mid-year? | Yes. Totals before go-live are entered by hand, and everything after accumulates automatically (D16) |

**Still open:**

| # | Question | Interim default |
|---|---|---|
| Q5 | Grace period for lateness? | 0 minutes |
| Q6 | Which employees are minimum wage earners (tax-exempt)? | Set per employee in the pay profile |
| Q7 | Leave types and yearly credits beyond the legal 5-day service incentive leave? | SIL 5 days; vacation and sick set per employee |
| Q9 | Cash or bank payment? Bank file format? | Cash or bank recorded; no bank file in this change |
| Q10 | Accountant confirms seeded rule and statutory tables | Seeded values marked "to verify" |
| Q11 | Is the 13th month paid once (December) or split? | Once, by 24 December |
| Q12 | Go-live date (ideally the first day of a month's first coverage period) | To be set |
