## Why

Arnic pays employees semi-monthly from a separate system (a Strapi back office with typed time records, an employee form and a payslip page). In that system:
- time in and time out are typed by hand, and the record is linked to the employee only by email
- hours and breaks are entered manually
- the daily rate is a single field that gets overwritten, so there is no history
- government numbers are stored as numbers, which loses leading zeros and formatting
- the payslip has no working period ("Invalid Date NaN"), lumps items into "Additional" and "Others", and has no rest-day, loan, employer-share or year-to-date figures

The DTR app now records server-timed, verified, append-only attendance. Payroll should run on that record directly instead of on retyped times. The organisation chose **full payroll in the app**. Employees have daily rates and are paid **semi-monthly, on the 15th and the last day of the month**, and HR sets which days each payroll covers.

## What Changes

- **Work schedules and rest days.** Reusable weekly schedules (start, end, unpaid break, rest days), assigned to employees with effective dates, plus one-day overrides. Payroll needs to know when someone was *supposed* to work.
- **Holiday calendar.** Regular holidays, special non-working days and special working days, national or for specific workplaces, maintained each year.
- **Timesheets.** Computed from effective attendance events and the schedule for each day:
  - regular hours, late and undertime minutes
  - approved overtime
  - night hours (22:00–06:00)
  - rest-day and holiday work
  - absences and paid leave
  Employees see their own timesheet for the current period, so they can file corrections *before* the cutoff.
- **Overtime and rest-day work requests.** These are approved by a manager before they're paid. Unapproved extra time is shown but not paid.
- **Leave records.** Paid leave (including the 5-day service incentive leave) and unpaid leave are recorded by HR, with yearly balances. Employee self-service leave requests are deferred.
- **Employee pay profiles** replace the old employee form:
  - employee code, names, department and designation
  - hire and separation dates and birthday
  - tax status (regular or minimum wage earner)
  - payment method
  - SSS, PhilHealth, Pag-IBIG and TIN numbers stored as **text and encrypted**, shown masked
  - daily rate with **effective-dated history**
- **Statutory tables.** SSS, PhilHealth, Pag-IBIG and BIR withholding tax tables, and the premium pay rules (overtime, rest day, holiday, night differential). These are stored as dated versions, not hard-coded, so a rate change is a data update, not a code release.
- **Configurable pay schedule.** HR sets the coverage period and pay day of each of the month's two payrolls. The default is 1st–15th paid on the 15th, and 16th–end paid on the last day; a processing lag such as 26th–10th and 11th–25th is also possible. The app checks that there are no gaps or overlaps, bridges any change with a one-time transition period, and moves weekend or holiday pay dates to the previous banking day.
- **Payroll runs.** One run per pay period:
  - **draft → computed → submitted → approved → released**
  - it can be recomputed freely until submitted
  - blocking checks must be resolved before approval: pending corrections, open shifts, unresolved exception flags, pending overtime requests, and employees without a rate or schedule
  - **two people are required:** whoever prepares a run cannot approve it
  - released payslips are **locked** (enforced in the database)
- **Retroactive adjustments.** If attendance in a released period is corrected later, the next run proposes the difference as an adjustment line. Released payslips are never edited.
- **Earnings and deductions.**
  - allowances, taxable or not
  - loans and cash advances as recurring deductions with a running balance
  - one-off adjustments, each with a reason
- **Statutory contributions and tax.** Employee and employer shares are **deducted half in each payroll**. The month's second payroll settles the balance based on the month's actual pay. Semi-monthly withholding tax uses the BIR table, and minimum wage earners are exempt.
- **13th-month pay run** in December, plus a **year-end tax adjustment** in the last December run.
- **Payslips.** A redesigned payslip with:
  - the period and pay date
  - an attendance summary
  - itemised earnings and deductions, and loan balances
  - the employer's share
  - year-to-date totals
  - a day-by-day breakdown
  Employees see payslips on their phones and can print or save them as PDF.
- **Reports.**
  - payroll register (CSV)
  - monthly contribution remittance (SSS, PhilHealth, Pag-IBIG; employee and employer shares)
  - tax withheld per employee
  - leave balances
- **Moving from the old system mid-year:**
  - employee master data is imported from CSV
  - this year's totals before go-live (gross, taxable pay, tax, contributions, 13th-month basic) are **entered by hand** per employee
  - from go-live, year-to-date, 13th-month and annual tax totals **add up automatically** from released payslips
  - old time records are not imported as attendance
- **New permissions:**
  - workplace-scoped: `schedules.manage`, `overtime.decide`, `leave.manage`
  - organisation-wide: `payroll.employees`, `payroll.prepare`, `payroll.approve`, `payroll.configure`
  - a new **Payroll** preset
- **Privacy.** Payroll data is more sensitive than attendance. The privacy notice gains salary, government ID and bank details, and every reveal of a full government ID or bank number is audited. The DPO must review this.

## Capabilities

### New Capabilities
- `work-schedules`: Schedule templates, assignment with effective dates, one-day overrides, rest days, and the holiday calendar.
- `timesheets`: Turning effective attendance into daily worked, late, undertime, overtime, night and holiday time; overtime and rest-day requests; leave records and balances; the employee's own timesheet.
- `employee-pay-profiles`: Pay profile, encrypted government and bank numbers, rate history, departments, and import from the old system.
- `statutory-deductions`: Dated SSS, PhilHealth, Pag-IBIG and withholding-tax tables, premium pay rules, contribution timing, and the year-end tax adjustment.
- `payroll-runs`: Pay periods, the run lifecycle, blocking checks, two-person approval, locking, recurring deductions, adjustments, retroactive differences, and 13th-month runs.
- `payslips-and-reports`: The payslip, the employee payslip pages, the payroll register, the remittance and tax reports.

### Modified Capabilities
- `access-management` (from `superuser-and-permissions`, not yet archived): adds seven permissions and the Payroll preset.

## Impact

- **Database:** about 18 new tables (listed in design.md, D3). Money is stored as integer centavos. Payslips are locked once released, enforced by a trigger, the same pattern as attendance events. No change to existing attendance tables.
- **Server:** new services for schedules, timesheets, pay computation (pure functions, heavily unit-tested), payroll runs, statutory tables and reports. Pay computation reads attendance through the existing effective-events logic.
- **Environment:** one new secret, `PAYROLL_DATA_KEYS`, which encrypts government and bank numbers. It rotates the same way as `QR_SECRETS`.
- **UI:**
  - console: a Payroll section (employees, schedules, holidays, overtime, leave, runs, reports, payroll settings)
  - mobile app: My schedule, My timesheet, Overtime request, My payslips
- **Docs:** SDD section 19 and decision log D-22 to D-30, DEPLOYMENT.md (new secret, import step), the user manual, and the privacy notice draft.
- **Tests:** pay computation golden tests worked out by hand with the accountant, database tests for locking and two-person approval, permission tests, and end-to-end tests of a full period.
- **Scope:** larger than the attendance MVP. It's delivered in four phases (tasks.md) so timesheets are useful before payroll goes live.
