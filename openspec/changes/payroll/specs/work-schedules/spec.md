## Purpose

Defines when each employee is expected to work, which days are rest days, and which dates are holidays, so attendance can be turned into pay.

## ADDED Requirements

### Requirement: Schedule templates
The system SHALL let a person with `schedules.manage` create named weekly schedule templates. Each weekday is either a rest day or a work day with a start time, an end time and an unpaid break length (default 60 minutes), with an optional fixed break start. An end time earlier than the start time SHALL mean the shift ends the next day.

#### Scenario: Night shift template
- **WHEN** a template sets Monday 22:00–07:00 with a 60-minute break
- **THEN** Monday's scheduled window runs from 22:00 Monday to 07:00 Tuesday, with 480 paid minutes, and belongs to Monday

#### Scenario: Work day without times is rejected
- **WHEN** a template marks Tuesday as a work day without a start or end time
- **THEN** the save fails with `VALIDATION_ERROR`

### Requirement: Schedule assignment
A person with `schedules.manage` for an employee's home workplace SHALL assign a template to that employee from an effective date, with a reason. The schedule for a date SHALL be the assignment with the latest effective date on or before it. Assignments SHALL never be deleted, and every assignment SHALL be audited.

#### Scenario: Schedule change mid-period
- **WHEN** an employee's schedule changes from day shift to night shift effective 10 November
- **THEN** 1–9 November are computed with the day shift and 10–15 November with the night shift

#### Scenario: Out of scope
- **WHEN** a manager with `schedules.manage` for Main Office tries to assign a schedule to an employee whose home workplace is Annex
- **THEN** the request fails with `FORBIDDEN`

### Requirement: One-day overrides
A person with `schedules.manage` SHALL be able to override one employee's schedule for one date (different times, or a rest day instead of a work day, or the reverse) with a required reason. An override SHALL be cancellable with a reason, never edited.

#### Scenario: Swap a rest day
- **WHEN** a manager overrides Sunday 9 November as a work day 08:00–17:00 and Monday 10 November as a rest day
- **THEN** work on Sunday is paid as an ordinary day and Monday is not counted as absent

### Requirement: Holiday calendar
A person with `payroll.configure` SHALL maintain national holidays, each with a date, name, kind (`regular`, `special_non_working`, `special_working`) and optional proclamation reference. A person with `schedules.manage` SHALL be able to add workplace-specific holidays for workplaces in their scope. A workplace holiday SHALL apply to employees whose home workplace is that workplace. Two regular holidays on the same date SHALL be treated as a double holiday.

#### Scenario: Local holiday
- **WHEN** a special non-working day is added for Annex only
- **THEN** employees whose home workplace is Annex get special-day treatment on that date, and Main Office employees don't

#### Scenario: Holiday added after the period is released
- **WHEN** a holiday is added for a date inside a period that has already been released
- **THEN** the next run proposes retroactive adjustments for affected employees

### Requirement: Missing schedule is a blocking issue
An active employee with a pay profile and no schedule assignment covering a date in the period SHALL be listed as a blocking issue on that period's run.

#### Scenario: New hire without schedule
- **WHEN** a payroll run is computed for a period in which a new hire has no schedule
- **THEN** the run shows "No schedule: <employee>" and cannot be submitted
