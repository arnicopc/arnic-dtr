## Phase 1 — Schedules and timesheets (useful before payroll goes live)

### 1. Permissions
- [x] 1.1 Add `schedules.manage`, `overtime.decide`, `leave.manage` and the four `payroll.*` permissions to `src/lib/permissions-catalogue.ts`; Payroll officer preset; Manager preset gains the three workplace permissions
- [x] 1.2 Migration granting the three new workplace permissions to current managers for their workplaces; integration test that existing access is otherwise unchanged
- [x] 1.3 Unit tests: payroll permissions are organisation-wide only; `oversight.view` does not unlock pay pages or fields

### 2. Schedules and holidays
- [x] 2.1 Schema and migration: `work_schedules`, `work_schedule_days`, `schedule_assignments`, `schedule_overrides`, `holidays`, with check constraints
- [x] 2.2 Pure function `scheduleFor(userId, date)` covering assignment history, overrides and overnight shifts; unit tests including timezone and midnight cases
- [x] 2.3 Services and API for templates, assignments, overrides and holidays, with scope checks, reasons and audit; integration and permission tests
- [x] 2.4 Console pages: templates (weekly grid), assignments, override calendar, holiday calendar
- [x] 2.5 Mobile: My schedule

### 3. Overtime and leave
- [x] 3.1 Schema: `overtime_requests` (no self-decision check), `leave_types` (seeded), `leave_records`, `leave_credits`
- [x] 3.2 Overtime request service and API: file (employee or manager on their behalf), approve or reject, withdraw; integration tests including no self-decision at the database level
- [x] 3.3 Leave service and API: record, cancel, credits, service incentive leave entitlement after 1 year of service; integration tests (automatic SIL credit from the hire date was wired in with pay profiles in Phase 2)
- [x] 3.4 Console overtime queue and leave pages; mobile overtime request form

### 4. Timesheets
- [x] 4.1 Pure function `computeDay()` (design D5): day type, regular, late, undertime, approved overtime, unpaid extra, night minutes split, leave, absence, unworked-holiday eligibility with reason
- [x] 4.2 Golden unit tests: day shift, night shift across midnight, early arrival, late and undertime, approved and partly approved overtime, rest-day work with and without approval, half-day leave, leave on a holiday, eligible and ineligible unworked regular holiday, double holiday, open shift, schedule change mid-period, voided and corrected events
- [x] 4.3 `timesheetFor(userId, from, to)` service reading effective events; integration test against real attendance written through the existing attendance services
- [x] 4.4 Mobile: My timesheet (current and past periods, badges, "Provisional", correction and overtime shortcuts); home "This period" card
- [x] 4.5 Console: timesheet view per employee and per workplace for the period

## Phase 2 — Employees, rates and rules

### 5. Pay profiles
- [x] 5.1 `PAYROLL_DATA_KEYS` env validation; AES-256-GCM encrypt and decrypt with key rotation; unit tests (rotation, tamper detection)
- [x] 5.2 Schema: `departments`, `employee_pay_profiles`, `pay_rates` (append-only trigger and grants), `payroll_opening_balances`
- [x] 5.3 Government number validators and formatters (SSS, PhilHealth, Pag-IBIG, TIN); unit tests
- [x] 5.4 Pay profile and rate services and API: no self-edit, masked audit entries, audited 30-second reveal; integration and permission tests
- [x] 5.5 Console: employees table, detail sheet (profile, rate history, IDs with Reveal, leave balance) (leave balances stay on the Leave page rather than being repeated in this sheet)
- [x] 5.6 CSV import for employees: match by code then email, preview, "Needs fixing" list, apply with reason; tests using a sample Strapi export
- [x] 5.7 "Totals before go-live" form as an all-employees grid (one page, not repeated on the employee sheet): entries with history, reason and audit, no self-entry, locked after the first December run is submitted (the lock after the first December run is added with payroll runs in 7.5)
- [x] 5.8 `yearToDate(userId, year)` = hand-entered totals + released payslips, computed when read; tests that a release updates it and that superseded entries are ignored (built in Phase 3)

### 6. Rules and statutory tables
- [x] 6.1 Schema: `pay_rule_sets`, `statutory_tables` (append-only); seed versions marked "to verify" (design D6, D7)
- [x] 6.2 Pure functions: `premiumLines()`, `sssShares()`, `philhealthShares()`, `pagibigShares()`, `withholdingSemiMonthly()`, `annualTax()`; BigInt centavo arithmetic, half-up rounding; golden tests for every day-type row and every tax bracket boundary
- [x] 6.3 Console: payroll settings, rule set and table versions (view, add new version with source note)
- [ ] 6.4 **Checkpoint:** the accountant reviews the seeded tables and signs off the golden test cases

## Phase 3 — Payroll runs and payslips

### 7. Runs
- [x] 7.1 Schema: `pay_periods`, `payroll_runs` (preparer ≠ approver check, status transition trigger, one live run per period), `payslips`, `payslip_lines` (locking trigger), `recurring_deductions`, `pay_adjustments`
- [x] 7.2 Integration tests: locked payslips cannot be changed even as the app's database role; status cannot go backwards; preparer cannot approve
- [x] 7.3 Pay schedule versions (`pay_schedule_versions`, append-only): validation that the coverage periods cover every day exactly once, end-of-month clamping, transition period proposal on change; console editor showing a preview of the next 12 periods; unit tests for the default and lag schedules, February, leap years and a schedule change (periods are worked out from schedule versions when needed rather than stored ahead; see the Phase 3 notes)
- [x] 7.3a Period generation one year ahead, never regenerating periods with a run; single-period date or pay-date adjustment with a reason; pay date shifting for weekends and holidays; tests (a single period can move its pay date; its coverage only changes through a new schedule version)
- [x] 7.4 Pure function `computePayslip()`: timesheet, rates (split mid-period), premiums, leave, allowances, adjustments, recurring deductions, contributions (split by default: half on projected pay, settled in the second payroll, refund line when over-deducted; contribution month = pay-date month), tax, minimum wage exemption; golden tests including a short second half and a lag schedule crossing months
- [x] 7.5 Run service: create, compute (deterministic, replaces drafts), blocking issues and warnings, submit, auto-return on change after submission, approve, return, release (deducts loan balances), cancel; lock "Totals before go-live" for the year once its first December run is submitted; audit on every transition
- [x] 7.6 Retroactive differences: recompute released periods within the lookback, propose adjustments, accept or dismiss with reason; tests for late correction, backdated raise, added holiday
- [x] 7.7 Console run page: stepper, blocking issues with links, employee table, drill-down with payslip preview and day-by-day breakdown, retroactive proposals, actions
- [x] 7.8 Console: adjustments and recurring deductions on the employee sheet

### 8. Payslips
- [x] 8.1 Payslip component (design D15) with print stylesheet; never renders "Invalid Date" or "NaN"; accessibility and screenshot tests in light and dark themes (accessibility checks done; light and dark screenshot comparisons are left for Phase 4 with the reports)
- [x] 8.2 Mobile: My payslips list and detail (released only, owner only); `NOT_FOUND` for others' payslips
- [x] 8.3 "My data" self-export includes payslips and pay profile

## Phase 4 — Reports, year-end and go-live

### 9. Reports
- [x] 9.1 Payroll register (view and CSV) with totals; test that totals equal payslip sums
- [x] 9.2 Monthly remittance report (SSS, PhilHealth, Pag-IBIG, employee and employer) and withholding tax report; full numbers audited on download
- [x] 9.3 Leave balance report, scoped
- [x] 9.4 Light and dark screenshot comparisons of the payslip, on screen and in the print layout

### 10. Year-end
- [x] 10.1 13th-month period and run (basic pay only, opening balances, pro rata for separated employees); golden tests
- [x] 10.2 Year-end tax adjustment in the last December run and in final payslips of separated employees; golden tests for refund and shortfall

### 11. Docs and go-live
- [x] 11.1 SDD section 19 and decision log updated with build-time decisions; DEPLOYMENT.md: `PAYROLL_DATA_KEYS`, import step, key backup
- [x] 11.2 User manual: payroll officer, approver, manager (schedules, overtime, leave) and employee (timesheet, payslips) sections
- [x] 11.3 Privacy notice draft updated for DPO review (salary, government IDs, bank details, who sees them, retention)
- [x] 11.4 End-to-end test: a full period from scans through overtime approval, correction, compute, submit, approve, release, to the employee's payslip (tests/integration/full-period.test.ts drives the real services: a browser can't scan into a period that has already ended; the browser suite covers each screen of the same chain)
- [ ] 11.5 **Parallel run:** at least two periods computed in both systems; every difference explained before switching (needs real data from both systems; the run page's "Compare with the old system" check is built for it)
