## Purpose

Keeps premium pay rules, government contribution tables and withholding tax tables as dated data, and applies them correctly to each payslip.

## ADDED Requirements

### Requirement: Versioned rules and tables
Premium pay rules and the SSS, PhilHealth, Pag-IBIG and withholding-tax tables SHALL be stored as versions with an effective date and a source note (for example the circular number). A person with `payroll.configure` SHALL add new versions, and versions SHALL never be edited or deleted. A run SHALL use the versions in force on the period's end date and SHALL record which ones it used.

#### Scenario: New SSS table mid-year
- **WHEN** a new SSS version effective 1 January is added in December
- **THEN** December runs use the old version and January runs use the new one

#### Scenario: Missing version
- **WHEN** no withholding table is in force for a period
- **THEN** the run lists "No withholding tax table" as a blocking issue

### Requirement: Premium pay
Paid minutes SHALL be paid at the multiplier for the day type in the rule set in force:
- ordinary day 100%, overtime 125%
- rest day or special non-working day 130%, overtime 169%
- special day on a rest day 150%, overtime 195%
- regular holiday 200%, overtime 260%
- regular holiday on a rest day 260%, overtime 338%
- double holiday 300%, overtime 390%
- double holiday on a rest day 390%, overtime 507%

Night minutes SHALL get a further 10% of the applicable rate. Amounts SHALL be computed in integer centavos with one half-up rounding per line.

#### Scenario: Night overtime on a regular holiday
- **WHEN** an employee with a ₱600 daily rate works 60 approved overtime minutes between 22:00 and 23:00 on a regular holiday
- **THEN** overtime pays ₱195.00 (60 × ₱1.25 × 260%) and night differential pays ₱19.50 (10% of that)

#### Scenario: Worked special non-working day
- **WHEN** a ₱695 daily-rate employee works a full 8-hour special non-working day
- **THEN** the payslip shows 1 day in basic pay (₱695.00) and a special-day premium of ₱208.50

### Requirement: Contributions
For each month, the system SHALL compute SSS, PhilHealth and Pag-IBIG employee and employer shares from the table versions in force and the month's compensation:
- SSS from the monthly salary credit for total monthly compensation
- PhilHealth from basic monthly pay, within the floor and ceiling
- Pag-IBIG from monthly compensation up to the cap

A payroll's contribution month SHALL be the month of its pay date. With `contribution_timing = split` (the default):
- the first payroll of the month SHALL deduct half of each monthly share, computed on that payroll's compensation × 2
- the second payroll SHALL deduct the monthly share on the month's actual compensation, minus what the first payroll deducted
- a negative result SHALL be shown as a contribution refund line

With `second_cutoff`, the whole month SHALL be deducted in the second payroll. Employer shares SHALL follow the same timing, and the SSS employer share SHALL include the EC contribution.

#### Scenario: Split deduction
- **WHEN** an employee earns ₱9,000 in the first payroll of November and ₱9,500 in the second, with `split`
- **THEN** the first payslip deducts half of the contributions computed on ₱18,000, and the second deducts the contributions on ₱18,500 minus the first payslip's amounts

#### Scenario: Short second half
- **WHEN** an employee earns ₱9,000 in the first payroll and ₱1,000 in the second, and the first payroll deducted more than the month's contribution on ₱10,000
- **THEN** the second payslip shows a contribution refund line for the difference

#### Scenario: Employee with no pay in the month
- **WHEN** an employee has no compensation in a month
- **THEN** no contributions are computed for that month

### Requirement: Withholding tax
Each regular run SHALL withhold tax using the semi-monthly table on taxable pay, which is taxable earnings minus the employee contributions deducted in that run. Minimum wage earners SHALL have no tax withheld on basic, holiday, overtime, night-differential and hazard pay. 13th-month pay and other benefits SHALL be non-taxable up to ₱90,000 for the year, counting opening balances, and the excess SHALL be taxable.

#### Scenario: Below the threshold
- **WHEN** a regular employee's taxable pay for the period is ₱9,462.86
- **THEN** withholding tax is ₱0.00

#### Scenario: Above the threshold
- **WHEN** taxable pay for the period is ₱20,000.00
- **THEN** withholding tax is ₱937.50 + 20% × (₱20,000.00 − ₱16,667.00) = ₱1,604.10

### Requirement: Year-end tax adjustment
The last regular run of December SHALL compute annual tax due on the year's taxable pay (the hand-entered total before go-live plus released payslips since) using the annual table. It SHALL compare that with tax withheld so far in the year, and withhold the shortfall or refund the excess as a separate payslip line. Employees separated during the year SHALL get the adjustment in their last payslip.

#### Scenario: Over-withheld
- **WHEN** an employee's annual tax due is ₱8,000 and ₱8,450 was withheld
- **THEN** the December payslip shows "Year-end tax refund ₱450.00" as an earning that is not taxable
