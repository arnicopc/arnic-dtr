## Purpose

Shows employees exactly how their pay was worked out, and gives payroll staff the figures they need for remittance, tax and the accountant.

## ADDED Requirements

### Requirement: Payslip content
Each payslip SHALL show:
- the company name and logo, the period dates and the pay date
- the employee code and name, department, designation and workplace
- the daily rate(s), tax status, and masked TIN and SSS numbers
- an attendance summary: days worked, paid leave, absences, rest days, late count and minutes, undertime minutes, overtime hours, night hours
- itemised earnings with quantity and amount, in this order: basic pay, unworked holiday pay, holiday and rest-day premiums, overtime, night differential, allowances, adjustments
- itemised deductions: late, undertime, SSS, PhilHealth and Pag-IBIG employee shares, withholding tax, each recurring deduction with its remaining balance, other deductions
- gross earnings, total deductions and net pay
- employer contributions
- year-to-date totals
- a day-by-day breakdown

A missing value SHALL be shown as "—", never as "Invalid Date" or "NaN".

#### Scenario: First payslip of the month
- **WHEN** an employee opens the first payslip of the month with `contribution_timing = split`
- **THEN** each contribution line is labelled "½ month", with a note that the second payroll settles the balance on the month's actual pay

#### Scenario: Year-to-date after going live mid-year
- **WHEN** an employee's hand-entered totals before go-live show ₱150,000 gross, and two payslips of ₱9,000 each have been released since
- **THEN** the payslip's year-to-date gross is ₱168,000

### Requirement: Employee access to payslips
An employee SHALL see their own released payslips in the mobile app under My payslips, newest first. They SHALL NOT see draft, computed, submitted or approved payslips. Each payslip SHALL have a print layout so it can be printed or saved as PDF from the browser. Opening a payslip SHALL NOT require any permission beyond being its owner.

#### Scenario: Before release
- **WHEN** a run is approved but not yet released
- **THEN** the employee's My payslips does not show it

#### Scenario: Another employee's payslip
- **WHEN** an employee requests a payslip ID that belongs to someone else
- **THEN** the request fails with `NOT_FOUND`

### Requirement: Payroll register
A person with `payroll.prepare` or `payroll.approve` SHALL view and download (CSV) a register for any run, with one row per employee. Each row has days, hours by type, each earning and deduction column, gross, net and employer shares. A totals row is included, and government numbers are masked.

#### Scenario: Register totals match payslips
- **WHEN** the register is downloaded for a released run
- **THEN** its net total equals the sum of net pay on that run's payslips

### Requirement: Remittance and tax reports
A person with `payroll.prepare`, `payroll.approve` or `payroll.configure` SHALL produce for any month, from released payslips:
- an SSS, PhilHealth and Pag-IBIG remittance report (employee and employer shares per employee, with full government numbers, audited)
- a withholding-tax report (taxable pay and tax withheld per employee, and year to date)

Both SHALL be downloadable as CSV.

#### Scenario: Downloading the remittance report
- **WHEN** a payroll officer downloads November's SSS remittance report
- **THEN** the file contains full SSS numbers, and an audit entry records who downloaded it and when

### Requirement: Leave balance report
A person with `leave.manage` or `payroll.employees` SHALL see each employee's leave credits, days used and balance for the year, within their scope.

#### Scenario: Scoped manager
- **WHEN** a manager with `leave.manage` for Main Office opens the report
- **THEN** it lists only employees whose home workplace is Main Office
