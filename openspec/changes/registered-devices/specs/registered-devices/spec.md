## Purpose

Ties each employee to one registered phone, so attendance recorded from any other phone stands out for manager review, without ever blocking anyone from clocking in. Phone changes go through a manager.

## ADDED Requirements

### Requirement: One registered phone per employee
Each employee SHALL have at most one registered phone at a time. A phone SHALL be the registered phone of at most one employee at a time. A phone is identified by the app's long-lived device cookie, so a different browser, a private window, cleared browser data, or an iPhone home-screen app versus Safari SHALL count as a different phone.

#### Scenario: Second registration for the same employee is impossible
- **WHEN** an employee already has a registered phone
- **THEN** no other phone becomes their registered phone except through an approved replacement

#### Scenario: Phone already registered to someone else
- **WHEN** a phone is registered to employee A
- **THEN** it cannot become employee B's registered phone until A's registration is replaced or removed

### Requirement: Automatic first registration
When an employee with no registered phone signs in (including completing two-factor sign-in), records attendance or an exception, or requests the phone they are using, that phone SHALL become their registered phone automatically, provided it isn't registered to another employee. If the phone has no device cookie at sign-in, the system SHALL set one first. A failure to register SHALL never fail the sign-in. This also applies to employees who existed before this feature, on the first phone they use afterwards, and after a manager removes their registration.

#### Scenario: First sign-in
- **WHEN** a new employee signs in for the first time on their phone
- **THEN** that phone becomes their registered phone and the registration is audited with the source "first use"

#### Scenario: First use is someone else's phone
- **WHEN** an employee with no registered phone signs in on a phone registered to another employee
- **THEN** the phone is not registered to them, and they remain without a registered phone

#### Scenario: No device cookie yet
- **WHEN** an employee signs in on a browser that has never received the device cookie
- **THEN** the sign-in response sets the long-lived, httpOnly device cookie and the phone is registered with it

#### Scenario: Existing employee after rollout
- **WHEN** an employee who was already signed in before the feature was deployed records attendance
- **THEN** the phone they record it on becomes their registered phone

### Requirement: Unregistered phone flag
Attendance scans and exception clock-ins or clock-outs from a phone that isn't the employee's registered phone SHALL be recorded normally and SHALL raise an `unregistered_device` flag for manager review. The flag SHALL need a manager decision (it is not informational). Its note SHALL be "Not the employee's registered phone." or "Phone registered to another employee." and SHALL never name the other employee. An action that registers the phone automatically SHALL NOT raise the flag. The system SHALL no longer raise `new_device` for new events; `shared_device` SHALL be unchanged.

#### Scenario: Clock-in on an unknown phone
- **WHEN** an employee with a registered phone clocks in on a different phone that isn't registered to anyone
- **THEN** the clock-in is recorded and gets an `unregistered_device` flag with the note "Not the employee's registered phone."

#### Scenario: Clock-in on a colleague's phone
- **WHEN** an employee clocks in on a phone registered to another employee
- **THEN** the clock-in is recorded and gets an `unregistered_device` flag with the note "Phone registered to another employee."

#### Scenario: Exception clock-out on an unregistered phone
- **WHEN** an employee records an exception clock-out on a phone that isn't their registered phone
- **THEN** the exception is recorded with both its existing exception flag and an `unregistered_device` flag

#### Scenario: Registered phone
- **WHEN** an employee clocks in on their registered phone
- **THEN** no `unregistered_device` or `new_device` flag is raised

#### Scenario: Scan result
- **WHEN** a clock-in on an unregistered phone is recorded
- **THEN** the confirmation screen says the record may be reviewed because of "not their registered phone"

### Requirement: Employee sees their phone status
Employees SHALL see under **Profile → Your phone** whether the phone they are using is their registered phone, a short description of the registered phone (browser and device, for example "Safari on iPhone") and when it was registered, any pending request (with a cancel action) and their last decided request with its reason. On a phone that isn't their registered phone, the home and scan screens SHALL show a banner explaining that attendance from this phone will be flagged. The banner SHALL offer **Use this phone instead** on an unknown phone, say "Waiting for a manager to approve it." when this phone is already requested, and tell them to use their own phone when it is registered to another employee. With no registered phone at all, no banner is shown.

#### Scenario: Banner on another phone
- **WHEN** an employee opens the app on a phone that isn't their registered phone
- **THEN** a banner says "This isn't your registered phone. Attendance recorded here will be flagged for review." with a **Use this phone instead** action

#### Scenario: Colleague's phone
- **WHEN** an employee opens the app on a phone registered to another employee
- **THEN** the banner says the phone is registered to another employee and offers no request action

#### Scenario: No banner on the registered phone
- **WHEN** an employee opens the app on their registered phone
- **THEN** no banner is shown and the profile says "This is your registered phone"

### Requirement: Replacement requests
An employee SHALL be able to request that the phone they are using replace their registered phone, with an optional reason of up to 500 characters. An employee SHALL have at most one pending request; a new request SHALL replace the pending one. The employee SHALL be able to cancel a pending request. A request SHALL be refused with code `INVALID_STATE` if the phone is already their registered phone ("This is already your registered phone.") or is registered to another employee ("This phone is registered to another employee."). An employee with no registered phone who requests the phone they are using SHALL have it registered straight away, with no manager decision.

#### Scenario: Request from a new phone
- **WHEN** an employee taps **Use this phone instead** on their new phone and submits
- **THEN** a pending request is created for that phone, audited, and shown to managers in scope

#### Scenario: Request for a colleague's phone
- **WHEN** an employee requests a phone that is registered to another employee
- **THEN** the request is refused with code `INVALID_STATE` and "This phone is registered to another employee."

#### Scenario: No registered phone yet
- **WHEN** an employee without a registered phone taps **Use this phone instead**
- **THEN** the phone becomes their registered phone immediately and they see "This phone is now your registered phone."

#### Scenario: Second request replaces the first
- **WHEN** an employee with a pending request submits another from a different phone
- **THEN** the first request is cancelled and the new one is pending

### Requirement: Manager approval
A person holding `devices.approve` for the employee's home workplace SHALL be able to approve or reject pending requests. Rejection SHALL require a reason of at least 3 characters; approval MAY include one. Approval SHALL, in one transaction, end the employee's current registration (as replaced) and register the requested phone; it SHALL fail with code `INVALID_STATE` and leave the request pending if the phone has since been registered to another employee. Nobody SHALL decide their own request, superusers included; this SHALL be refused with code `SELF_APPROVAL` and also enforced by the database. Employees with no home workplace SHALL be decidable only by people holding `devices.approve` for all workplaces.

#### Scenario: Approve
- **WHEN** a manager approves an employee's pending request
- **THEN** the requested phone becomes the employee's registered phone, the old phone is no longer registered, and the decision is audited

#### Scenario: Reject
- **WHEN** a manager rejects a request with a reason
- **THEN** the registered phone is unchanged, the employee sees the rejection and reason, and the decision is audited

#### Scenario: Phone taken meanwhile
- **WHEN** a manager approves a request for a phone that another employee has registered since the request was made
- **THEN** the approval is refused with code `INVALID_STATE` and the request stays pending

#### Scenario: Own request
- **WHEN** a manager tries to approve their own phone request
- **THEN** the action is refused with code `SELF_APPROVAL`

#### Scenario: Out of scope
- **WHEN** a manager without `devices.approve` for the employee's home workplace tries to decide the request
- **THEN** the action is refused with code `FORBIDDEN`

### Requirement: Removing a registration
A person holding `devices.approve` for the employee's home workplace SHALL be able to remove an employee's registered phone, with a required reason of at least 3 characters, for example when the phone is lost. Any pending request SHALL stay pending. Afterwards the next phone the employee uses SHALL be registered automatically. Removing when there is no registered phone SHALL be refused with code `INVALID_STATE`. Nobody SHALL remove their own registration (code `SELF_APPROVAL`).

#### Scenario: Lost phone
- **WHEN** a manager removes the registration of an employee who lost their phone
- **THEN** the employee has no registered phone, the removal is audited with the reason, and the next phone they sign in or record attendance on becomes registered

### Requirement: Device permission
The permission catalogue SHALL include `devices.approve` ("Approve phone changes"), scoped to workplaces, allowing the employee's registered phone and phone history to be viewed and requests to be approved, rejected and registrations removed. The Manager preset SHALL include it. Existing grants of the Manager preset SHALL NOT be changed automatically.

#### Scenario: Manager preset
- **WHEN** a superuser applies the Manager preset to someone for a workplace
- **THEN** the person receives `devices.approve` for that workplace along with the other Manager permissions

### Requirement: Phone screens for managers
People with `devices.approve` SHALL see **Phone requests** in the Review section of the back office. Its **Waiting** view SHALL list pending requests for employees whose home workplace is in their scope (employee, new phone, current phone and since when, requested time, reason), oldest first, with approve and reject actions; their own request SHALL appear as "Your own request" with no actions. Its **Registered phones** view SHALL list active employees in their scope with their registered phone and whether a new phone is waiting, and a **Details** panel with the current phone, how and when it was registered, the history of registrations and requests, and **Remove registration**. The same panel SHALL appear as a **Phone** tab in the Users screen; it SHALL explain that the permission is needed when the viewer lacks `devices.approve` for that employee.

#### Scenario: Queue
- **WHEN** a manager opens **Phone requests**
- **THEN** they see the pending requests for employees whose home workplace is in their scope, oldest first

#### Scenario: Out of scope
- **WHEN** a manager whose scope doesn't include an employee's home workplace opens **Phone requests**
- **THEN** that employee's request is not listed

### Requirement: Audit and retention
Every automatic registration, request, cancellation, approval, rejection and removal SHALL be written to the audit log with the actor, employee and reason (actions `device.registered`, `device.request`, `device.request.cancel`, `device.request.approve`, `device.request.reject`, `device.remove`). Registration and request records SHALL store only a hash of the device token and a user-agent description. The registered phone's device record SHALL NOT be removed by the stale-device cleanup while it is registered. The daily maintenance SHALL remove the user-agent description of registrations that ended, and requests decided or cancelled, more than the evidence retention period ago. The employee's **Download my data** file SHALL include their registered phones and phone requests.

#### Scenario: Registered phone not pruned
- **WHEN** the daily maintenance runs and a registered phone has not been seen for longer than the retention period
- **THEN** its device record and registration are kept

#### Scenario: Old registration details purged
- **WHEN** a registration ended longer ago than the evidence retention period
- **THEN** its user-agent description is removed and the registration record remains
