## Purpose

Turns effective attendance events, schedules, approved requests, leave and holidays into a day-by-day timesheet that payroll pays from, and that employees can check before cutoff.

## ADDED Requirements

### Requirement: Timesheets come only from effective attendance
Worked time SHALL be computed only from effective attendance events (not voided) paired into clock-in/clock-out shifts. Nobody SHALL be able to type hours, time in or time out into payroll. Changes to worked time SHALL go through the existing correction-request flow.

#### Scenario: Correction changes the timesheet
- **WHEN** a correction adding a missing clock-out at 17:02 is approved
- **THEN** that day's timesheet shows the shift ending at 17:02, with the correction badge

### Requirement: Business date of a shift
A shift SHALL belong to the business date of its scheduled start in the workplace timezone, or of its clock-in when the employee was not scheduled.

#### Scenario: Shift crossing midnight
- **WHEN** an employee scheduled 22:00–07:00 on Friday clocks in at 21:55 Friday and out at 07:03 Saturday
- **THEN** the whole shift counts on Friday's timesheet

### Requirement: Daily figures
For each employee and date, the system SHALL compute:
- the day type (from the schedule and holidays)
- regular minutes (capped at 480)
- late minutes (after the scheduled start plus `late_grace_min`)
- undertime minutes
- approved overtime minutes
- unpaid extra minutes
- night minutes between 22:00 and 06:00, split into regular and overtime portions
- paid leave, absence, and eligibility for unworked regular holiday pay with the reason

The unpaid break SHALL be deducted once per scheduled shift.

#### Scenario: Late and undertime
- **WHEN** an employee scheduled 08:00–17:00 with a 60-minute break clocks in at 08:12 and out at 16:45, with `late_grace_min` = 0
- **THEN** late is 12 minutes, undertime is 15 minutes and regular minutes are 453

#### Scenario: Early arrival is not paid
- **WHEN** the same employee clocks in at 07:30 without an overtime request
- **THEN** regular minutes start at 08:00, and 30 minutes are shown as unpaid extra time

#### Scenario: Open shift
- **WHEN** an employee has a clock-in with no clock-out
- **THEN** the day shows "Open shift", and the period's run lists it as a blocking issue

### Requirement: Overtime and rest-day work requests
An employee SHALL be able to request overtime or rest-day/unscheduled-day work for a date and time range, with a reason, before or after the work. A person with `overtime.decide` for the workplace SHALL also be able to file one on the employee's behalf. Requests SHALL be approved or rejected by a person with `overtime.decide` for the workplace, with a reason. Nobody SHALL decide their own request; this is enforced in the database. Only worked time inside an approved request SHALL be paid as overtime or rest-day work.

#### Scenario: Approved overtime
- **WHEN** an employee works 17:00–19:30 after an 08:00–17:00 schedule and a manager approves overtime 17:00–19:00
- **THEN** 120 minutes are paid as overtime and 30 minutes are shown as unpaid extra time

#### Scenario: Work on a rest day without approval
- **WHEN** an employee works 6 hours on their rest day with no approved request
- **THEN** the time appears on the timesheet as unpaid extra time with a "Needs approval" badge, and the run lists it as a warning

#### Scenario: Pending request blocks submission
- **WHEN** an overtime request in the period is still pending
- **THEN** the run cannot be submitted until it is decided

### Requirement: Leave records
A person with `leave.manage` for the employee's workplace SHALL record leave for a date (full or half day) with a type and reason, and cancel it with a reason. Paid leave SHALL pay 480 minutes (240 for a half day) at the ordinary rate. Each employee SHALL have yearly credits per leave type that counts against a balance. Employees with at least one year of service SHALL get `sil_days_per_year` service incentive leave days. Recording leave beyond the balance SHALL need an explicit confirmation and SHALL be shown as a warning on the run. Nobody SHALL record leave for themselves.

#### Scenario: Leave on a holiday
- **WHEN** leave is recorded on a regular holiday
- **THEN** the day is paid as an unworked regular holiday and the leave balance is not reduced

### Requirement: Unworked regular holiday eligibility
An unworked regular holiday SHALL be paid at 100% of the daily rate when the employee worked or was on paid leave on their last scheduled work day before the holiday. Otherwise it SHALL be unpaid, and the timesheet SHALL show why.

#### Scenario: Absent before the holiday
- **WHEN** an employee was absent without leave on the work day before a regular holiday and did not work the holiday
- **THEN** the holiday is unpaid, with the reason "Absent on the last work day before the holiday"

### Requirement: Employee's own timesheet
An employee SHALL see their own timesheet for the current and past periods, day by day, with:
- scheduled times, actual times and who verified them
- late, undertime, overtime, night, absence, holiday and leave badges
- a shortcut to request a correction or overtime

Figures for the open period SHALL be marked "Provisional until payroll is released".

#### Scenario: Employee spots a missing clock-out
- **WHEN** an employee opens My timesheet and sees "Open shift" on Tuesday
- **THEN** they can tap "Request correction" with that shift preselected
