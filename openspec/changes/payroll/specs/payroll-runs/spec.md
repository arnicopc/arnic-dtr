## Purpose

Produces each period's pay through a checked, two-person process, and locks it once released, so pay is accurate, attributable and never silently changed.

## ADDED Requirements

### Requirement: Configurable pay schedule
A person with `payroll.configure` SHALL set the pay schedule: two payrolls a month, each with a coverage start day, a coverage end day (or `end` of month), each in the same or the previous month relative to the pay date, and a pay day (or `end` of month). The default SHALL be 1st–15th paid on the 15th, and 16th–end of month paid on the last day of the month. Days beyond a month's length SHALL mean the month's last day.

The coverage periods SHALL cover every calendar day exactly once, and a schedule with a gap or overlap SHALL be rejected, naming the dates. Pay dates on a weekend or holiday SHALL move to the previous banking day unless `pay_date_shift = none`.

Schedule versions SHALL be append-only, each effective from a chosen future pay date and saved with a reason.

#### Scenario: Default schedule in February
- **WHEN** periods are generated for February 2027 with the default schedule
- **THEN** they are 1–15 February paid on 15 February, and 16–28 February paid on 26 February (28 February is a Sunday)

#### Scenario: Coverage with a processing lag
- **WHEN** the schedule is set to the 26th of the previous month–10th paid on the 15th, and 11th–25th paid on the last day
- **THEN** the December payrolls cover 26 November–10 December and 11–25 December

#### Scenario: Gap rejected
- **WHEN** a schedule sets 1st–14th and 16th–end
- **THEN** the save fails with `VALIDATION_ERROR`, naming the 15th as not covered

#### Scenario: Changing the schedule
- **WHEN** the schedule changes from 1st–15th / 16th–end to 26th–10th / 11th–25th, effective from the payroll paid on 15 January
- **THEN** the system proposes a one-time transition period of 16–25 December. The person confirms it with a reason before the new periods are generated.

### Requirement: Pay periods
The system SHALL generate pay periods from the schedule in force at least one year ahead, and SHALL never regenerate a period that already has a run. A single period's dates or pay date SHALL be adjustable before its run is created, with a reason, as long as it still meets its neighbours with no gap or overlap. The system SHALL also allow one `thirteenth_month` period per year.

#### Scenario: Pay date moved before a holiday
- **WHEN** a payroll officer with `payroll.configure` moves the 31 December pay date to 23 December, with a reason
- **THEN** the period's coverage is unchanged and its pay date is 23 December

### Requirement: Run lifecycle
A person with `payroll.prepare` SHALL create one run per period. The run moves **draft → computed → submitted → approved → released**:
- draft or computed runs can be cancelled with a reason
- a submitted run can be returned to computed with a reason
- status SHALL only move along these paths (database-enforced)
- every transition SHALL be audited
- a run SHALL record who prepared, approved and released it, and when

#### Scenario: Only one live run per period
- **WHEN** a second run is created for a period that already has a run not cancelled
- **THEN** it fails with `CONFLICT`

### Requirement: Computation
Computing a run SHALL produce one payslip per employee with a pay profile who was employed during the period. It SHALL use their timesheets, rate history, recurring deductions, adjustments, rules and tables. It SHALL store the inputs, versions and day-by-day breakdown on the payslip. Recomputing a draft or computed run SHALL replace its payslips. Two computations of the same inputs SHALL give identical results.

#### Scenario: Recompute after a correction
- **WHEN** a correction is approved after the run was computed but before submission
- **THEN** recomputing updates that employee's payslip, and the run shows when it was last computed

### Requirement: Blocking issues
A run SHALL NOT be submitted while any of these exist:
- pending correction requests in the period
- open shifts
- open exception clock-in or clock-out flags on events in the period
- pending overtime requests in the period
- employees without a rate, schedule or pay profile
- a missing rule set or statutory table

Each issue SHALL link to the page that resolves it. Warnings SHALL be shown but not block: other open flags, unpaid extra time, leave beyond balance, negative net pay, separations.

#### Scenario: Pending correction
- **WHEN** a correction request dated inside the period is pending
- **THEN** Submit is disabled and the issue reads "1 pending correction" with a link to the corrections queue

#### Scenario: Negative net pay
- **WHEN** an employee's deductions exceed their earnings
- **THEN** the run shows a warning, and the preparer must pause a recurring deduction or record a reason before submitting

### Requirement: Two-person approval
A person with `payroll.approve` SHALL approve or return a submitted run. The person who prepared or last computed a run SHALL NOT approve it; this is enforced in the database. If attendance, requests, rates or adjustments affecting the run change after submission, the run SHALL return to computed automatically and list what changed.

#### Scenario: Preparer tries to approve
- **WHEN** the payroll officer who computed the run clicks Approve
- **THEN** the request fails with `FORBIDDEN` and the reason "Someone else must approve this run"

### Requirement: Release and locking
Releasing an approved run SHALL make its payslips visible to employees, deduct recurring-deduction balances, and lock the run. Payslips and payslip lines of approved or released runs SHALL NOT be inserted, updated or deleted, which is enforced by a database trigger.

#### Scenario: Attempt to change a released payslip
- **WHEN** any role, including a superuser, tries to change a released payslip line through the app or directly as the app's database role
- **THEN** the change is rejected

### Requirement: Adjustments
A person with `payroll.prepare` SHALL add one-off earnings or deductions to an employee for a period, each with a description, amount, taxable flag and reason. Adjustments SHALL be cancellable with a reason until the run is submitted. Nobody SHALL add an adjustment for themselves.

#### Scenario: Allowance
- **WHEN** a non-taxable rice allowance of ₱500 is added
- **THEN** it appears as its own earning line and is excluded from taxable pay

### Requirement: Retroactive differences
When a run is computed, the system SHALL recompute each employee's released periods within `retro_lookback_periods`. Each non-zero difference from the released payslip SHALL be proposed as a retroactive adjustment ("Adjustment for <period>"), which the preparer accepts or dismisses with a reason.

#### Scenario: Late correction
- **WHEN** a missing day in a released period is added by an approved correction
- **THEN** the next run proposes an earning adjustment equal to that day's pay for that period

### Requirement: Recurring deductions
A person with `payroll.employees` SHALL set up loans and cash advances with a principal, an amount per period and a start period. Each regular run SHALL deduct the lesser of the per-period amount and the remaining balance. A deduction SHALL be pausable with a reason, and SHALL complete automatically at zero. Payslips SHALL show the remaining balance.

#### Scenario: Final instalment
- **WHEN** a cash advance has ₱300 left and the per-period amount is ₱500
- **THEN** ₱300 is deducted and the deduction is marked completed when the run is released

### Requirement: 13th-month run
A `thirteenth_month` run SHALL pay each employee employed during the year one-twelfth of the basic pay earned in the year, which is the hand-entered total before go-live plus released payslips since, excluding overtime, premiums and night differential. Separated employees SHALL get theirs pro rata. The run SHALL follow the same lifecycle, checks and approval.

#### Scenario: Hired in July
- **WHEN** an employee hired in July earned ₱75,000 basic pay by December
- **THEN** their 13th-month pay is ₱6,250.00
