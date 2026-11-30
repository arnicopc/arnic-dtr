## Purpose

Holds the employment and pay details payroll needs for each employee, protecting government and bank numbers, and keeping a history of pay rates.

## ADDED Requirements

### Requirement: Pay profile
A person with `payroll.employees` SHALL maintain a pay profile for each employee account, holding:
- a unique employee code
- first, middle and last names and suffix
- department and designation
- date hired, date separated and birthday
- tax status (`regular` or `minimum_wage`)
- payment method (cash or bank) and bank name
- SSS, PhilHealth, Pag-IBIG, TIN and bank account numbers

Every change SHALL be audited, with government and bank numbers masked in the audit entry. Nobody SHALL edit their own pay profile.

#### Scenario: Payroll officer edits own profile
- **WHEN** a payroll officer tries to change their own designation or bank account
- **THEN** the request fails with `FORBIDDEN`

### Requirement: Government and bank numbers are protected
SSS, PhilHealth, Pag-IBIG, TIN and bank account numbers SHALL be stored as text digits, validated against their formats, and encrypted with `PAYROLL_DATA_KEYS`. Lists, payslips, exports and audit entries SHALL show only the last four characters. Revealing a full number SHALL need `payroll.employees`, SHALL be audited, and SHALL hide again after 30 seconds. Employees SHALL see their own numbers in full.

#### Scenario: Leading zero preserved
- **WHEN** a PhilHealth number `01-234567890-1` is saved
- **THEN** it is stored and displayed with the leading zero

#### Scenario: Invalid SSS number
- **WHEN** an SSS number with 9 digits is entered
- **THEN** the save fails with `VALIDATION_ERROR` naming the expected format `NN-NNNNNNN-N`

### Requirement: Rate history
A daily rate SHALL be added as a new rate with an effective date and a reason, never by editing an existing rate. The rate for a date SHALL be the one with the latest effective date on or before it. Rates SHALL be append-only in the database. Nobody SHALL set their own rate.

#### Scenario: Raise in the middle of a period
- **WHEN** a new rate of ₱720 is added effective 8 November and the old rate was ₱695
- **THEN** 1–7 November are paid at ₱695 and 8–15 November at ₱720, and the payslip shows both rates

#### Scenario: Backdated raise after release
- **WHEN** a raise is added effective 1 October after October's periods were released
- **THEN** the next run proposes retroactive adjustments for those periods

### Requirement: Departments
A person with `payroll.employees` SHALL manage a list of departments. Deactivated departments SHALL stay on historical payslips.

#### Scenario: Department renamed
- **WHEN** a department is renamed
- **THEN** payslips released before the rename keep the old name

### Requirement: Import from the previous system
A person with `payroll.employees` SHALL be able to import a CSV of employees from the previous system. The import SHALL:
- match rows to existing accounts by employee code, then email
- list unmatched rows and never create accounts automatically
- validate and list government numbers that need fixing
- create each current daily rate effective from a chosen go-live date
- show a preview, and apply only after confirmation with a reason

#### Scenario: Numbers that lost leading zeros
- **WHEN** the import contains a Pag-IBIG number with 11 digits
- **THEN** the row is imported without that number and listed under "Needs fixing"

### Requirement: Totals before go-live are entered by hand
A person with `payroll.employees` SHALL enter, per employee and year, the totals paid by the previous system up to a "through" date:
- gross pay, taxable pay and tax withheld
- SSS, PhilHealth and Pag-IBIG employee shares
- basic pay counted for the 13th month
- non-taxable 13th-month and other benefits
- if going live mid-month, the contributions already deducted in that month

This SHALL be possible on the employee's sheet and in a grid for all employees. Each save SHALL record who entered it, when and why, SHALL keep earlier entries as history, and SHALL be audited. Nobody SHALL enter their own totals. Entry SHALL be locked once the year's first December run is submitted.

#### Scenario: Correcting an entry
- **WHEN** a payroll officer changes an employee's tax withheld before go-live from ₱4,200 to ₱4,250, with a reason
- **THEN** the new figure is used from then on and the earlier entry remains visible in the history

### Requirement: Year-to-date totals add up automatically
From go-live, year-to-date totals, 13th-month basic pay and annual tax figures SHALL be computed as the hand-entered totals plus every released payslip of that year. They SHALL never be typed or stored separately. Releasing a payroll SHALL update them with no further action.

#### Scenario: Release updates totals
- **WHEN** a payroll is released
- **THEN** every employee's year-to-date figures include it the next time they are shown
