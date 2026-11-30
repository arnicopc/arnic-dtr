import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { auditLog, leaveRecords, overtimeRequests, workScheduleDays } from "@/server/db/schema";
import {
  assignSchedule,
  cancelAssignment,
  cancelHoliday,
  cancelOverride,
  createHoliday,
  createOverride,
  createTemplate,
  scheduleBoard,
  setTemplateActive,
} from "@/server/services/schedules";
import { decideOvertime, fileOvertime, listOvertime, myOvertime, withdrawOvertime } from "@/server/services/overtime";
import {
  cancelLeave,
  leaveOverview,
  leaveUsage,
  recordLeave,
  setLeaveCredit,
  silEntitlement,
} from "@/server/services/leave";
import { employeeTimesheet, myTimesheet, teamTimesheets, timesheetFor } from "@/server/services/timesheets";
import { decideCorrection, submitCorrection } from "@/server/services/review";
import { wallTime } from "@/server/timesheets/dates";
import {
  at,
  ctx,
  grant,
  hours,
  makeManager,
  makeSuperuser,
  makeUser,
  makeWorkplace,
  minutes,
  scanAndConfirm,
  scenario,
  T0,
} from "../support/fixtures";

afterAll(() => closeDb());

const TZ = "Asia/Manila";
const local = (date: string, time: string) => wallTime(date, time, TZ);
/** T0 is 08:00:05 on Tuesday 3 November 2026 in Manila. */
const TUE = "2026-11-03";

const WEEKDAYS_8_TO_5 = Array.from({ length: 7 }, (_, weekday) =>
  weekday === 0
    ? { weekday, isRestDay: true }
    : { weekday, isRestDay: false, startTime: "08:00", endTime: "17:00", breakMinutes: 60 },
);

async function team() {
  const workplace = await makeWorkplace();
  const other = await makeWorkplace();
  const manager = await makeManager([workplace.id]);
  const employee = await makeUser({ name: "Employee", homeWorkplaceId: workplace.id });
  const elsewhere = await makeUser({ name: "Elsewhere", homeWorkplaceId: other.id });
  const template = await createTemplate(ctx(manager, T0), {
    name: `Day ${workplace.id.slice(0, 4)}`,
    days: WEEKDAYS_8_TO_5,
  });
  return { workplace, other, manager, employee, elsewhere, template };
}

const audits = (entityId: string) => db.select().from(auditLog).where(eq(auditLog.entityId, entityId));

describe("schedule templates and assignments", () => {
  it("creates templates, never edits their days, and retires them with a reason", async () => {
    const { manager, template } = await team();
    expect((await audits(template.id))[0].action).toBe("schedule_template.create");
    await expect(
      db.update(workScheduleDays).set({ breakMinutes: 30 }).where(eq(workScheduleDays.scheduleId, template.id)),
    ).rejects.toThrow();
    await expect(db.delete(workScheduleDays).where(eq(workScheduleDays.scheduleId, template.id))).rejects.toThrow();
    await setTemplateActive(ctx(manager, T0), template.id, false, "Replaced by summer hours");
    expect((await audits(template.id)).map((a) => a.action)).toContain("schedule_template.retire");
  });

  it("validates templates", async () => {
    const { manager } = await team();
    await expect(
      createTemplate(ctx(manager, T0), { name: "Bad", days: WEEKDAYS_8_TO_5.slice(0, 6) }),
    ).rejects.toMatchObject({ name: "ZodError" });
    const noTimes = WEEKDAYS_8_TO_5.map((d) => (d.weekday === 2 ? { weekday: 2, isRestDay: false } : d));
    await expect(createTemplate(ctx(manager, T0), { name: "Bad", days: noTimes })).rejects.toMatchObject({
      name: "ZodError",
    });
    const plain = await makeUser();
    await expect(createTemplate(ctx(plain, T0), { name: "Mine", days: WEEKDAYS_8_TO_5 })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("assigns within scope only, never to yourself, and only active templates (spec scenario)", async () => {
    const { manager, employee, elsewhere, template } = await team();
    const a = await assignSchedule(ctx(manager, T0), {
      userId: employee.id,
      scheduleId: template.id,
      effectiveFrom: "2026-11-01",
      reason: "New hire",
    });
    expect((await audits(a.id))[0].action).toBe("schedule.assign");
    await expect(
      assignSchedule(ctx(manager, T0), {
        userId: employee.id,
        scheduleId: template.id,
        effectiveFrom: "2026-11-01",
        reason: "Again",
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    await expect(
      assignSchedule(ctx(manager, T0), {
        userId: elsewhere.id,
        scheduleId: template.id,
        effectiveFrom: "2026-11-01",
        reason: "x" + "yz",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      assignSchedule(ctx(manager, T0), {
        userId: manager.id,
        scheduleId: template.id,
        effectiveFrom: "2026-11-01",
        reason: "Mine",
      }),
    ).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    await cancelAssignment(ctx(manager, T0), a.id, "Wrong template");
    await setTemplateActive(ctx(manager, T0), template.id, false, "Retired");
    await expect(
      assignSchedule(ctx(manager, T0), {
        userId: employee.id,
        scheduleId: template.id,
        effectiveFrom: "2026-11-02",
        reason: "Late",
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("overrides one day and cancels with a reason", async () => {
    const { manager, employee, template } = await team();
    await assignSchedule(ctx(manager, T0), {
      userId: employee.id,
      scheduleId: template.id,
      effectiveFrom: "2026-11-01",
      reason: "Start",
    });
    const o = await createOverride(ctx(manager, T0), {
      userId: employee.id,
      workDate: "2026-11-08",
      isRestDay: false,
      startTime: "08:00",
      endTime: "17:00",
      reason: "Swap with Monday",
    });
    await expect(
      createOverride(ctx(manager, T0), {
        userId: employee.id,
        workDate: "2026-11-08",
        isRestDay: true,
        reason: "Twice",
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    const board = await scheduleBoard(ctx(manager, T0), { from: "2026-11-01", to: "2026-11-30" });
    const row = board.people.find((p) => p.id === employee.id)!;
    expect(row).toMatchObject({ canManage: true });
    expect(row.overrides).toHaveLength(1);
    expect(board.people.find((p) => p.id === manager.id)).toBeUndefined();
    await cancelOverride(ctx(manager, T0), o.id, "Swap called off");
    expect((await audits(o.id)).map((a) => a.action)).toEqual(["schedule_override.create", "schedule_override.cancel"]);
  });
});

describe("holidays", () => {
  it("national holidays need payroll configuration; local ones need schedules at that workplace (spec scenario)", async () => {
    const { manager, workplace, other } = await team();
    await expect(
      createHoliday(ctx(manager, T0), { holidayDate: "2026-12-25", name: "Christmas", kind: "regular" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const local = await createHoliday(ctx(manager, T0), {
      holidayDate: "2026-11-20",
      name: `Town fiesta ${workplace.id.slice(0, 4)}`,
      kind: "special_non_working",
      workplaceId: workplace.id,
    });
    await expect(
      createHoliday(ctx(manager, T0), {
        holidayDate: "2026-11-20",
        name: "Fiesta",
        kind: "special_non_working",
        workplaceId: other.id,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      createHoliday(ctx(manager, T0), {
        holidayDate: "2026-11-20",
        name: local.name.toUpperCase(),
        kind: "regular",
        workplaceId: workplace.id,
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    const configurer = await grant(await makeUser({ name: "Payroll config" }), ["payroll.configure"], null);
    const xmas = await createHoliday(ctx(configurer, T0), {
      holidayDate: "2027-12-25",
      name: `Christmas ${workplace.id.slice(0, 4)}`,
      kind: "regular",
      proclamation: "Proclamation No. 000",
    });
    await cancelHoliday(ctx(configurer, T0), xmas.id, "Entered twice");
    await expect(cancelHoliday(ctx(manager, T0), local.id, "x")).rejects.toMatchObject({ name: "ZodError" });
    await cancelHoliday(ctx(manager, T0), local.id, "Moved by the mayor");
  });
});

describe("overtime requests", () => {
  it("employees file, managers decide in scope with a reason, and nobody decides their own (spec scenario)", async () => {
    const { manager, employee, elsewhere, workplace } = await team();
    const req = await fileOvertime(ctx(employee, T0), {
      workDate: TUE,
      startsAt: local(TUE, "17:00"),
      endsAt: local(TUE, "19:00"),
      reason: "Inventory count",
    });
    expect(req).toMatchObject({ workplaceId: workplace.id, status: "pending", filedBy: employee.id });
    await expect(
      fileOvertime(ctx(employee, T0), {
        workDate: TUE,
        startsAt: local(TUE, "18:00"),
        endsAt: local(TUE, "20:00"),
        reason: "Overlap",
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    const queue = await listOvertime(ctx(manager, T0), { status: "pending" });
    expect(queue.rows.map((r) => r.id)).toContain(req.id);
    await expect(
      decideOvertime(ctx(employee, T0), req.id, { decision: "approve", reason: "Mine" }),
    ).rejects.toMatchObject({
      code: "SELF_APPROVAL",
    });
    const outsider = await makeManager([(await makeWorkplace()).id]);
    await expect(
      decideOvertime(ctx(outsider, T0), req.id, { decision: "approve", reason: "Not mine" }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const approved = await decideOvertime(ctx(manager, T0), req.id, {
      decision: "approve",
      reason: "Needed for count",
    });
    expect(approved).toMatchObject({ status: "approved", decidedBy: manager.id });
    await expect(
      decideOvertime(ctx(manager, T0), req.id, { decision: "reject", reason: "Changed mind" }),
    ).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
    expect((await audits(req.id)).map((a) => a.action)).toEqual(["overtime.file", "overtime.approve"]);

    await expect(
      db.update(overtimeRequests).set({ decidedBy: employee.id }).where(eq(overtimeRequests.id, req.id)),
    ).rejects.toThrow();

    await expect(
      fileOvertime(ctx(manager, T0), {
        userId: elsewhere.id,
        workDate: TUE,
        startsAt: local(TUE, "17:00"),
        endsAt: local(TUE, "18:00"),
        reason: "Help",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const onBehalf = await fileOvertime(ctx(manager, T0), {
      userId: employee.id,
      workDate: "2026-11-04",
      startsAt: local("2026-11-04", "17:00"),
      endsAt: local("2026-11-04", "18:00"),
      reason: "Asked to stay",
    });
    expect(onBehalf.filedBy).toBe(manager.id);
    await withdrawOvertime(ctx(employee, T0), onBehalf.id);
    expect((await myOvertime(ctx(employee, T0))).map((r) => r.status).sort()).toEqual(["approved", "withdrawn"]);
  });

  it("rejects times far from the work date and requests over 16 hours", async () => {
    const { employee } = await team();
    await expect(
      fileOvertime(ctx(employee, T0), {
        workDate: TUE,
        startsAt: local("2026-11-10", "17:00"),
        endsAt: local("2026-11-10", "18:00"),
        reason: "Wrong",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      fileOvertime(ctx(employee, T0), {
        workDate: TUE,
        startsAt: local(TUE, "00:00"),
        endsAt: local("2026-11-04", "01:00"),
        reason: "Too long",
      }),
    ).rejects.toMatchObject({ name: "ZodError" });
  });
});

describe("leave", () => {
  it("records within scope, never for yourself, and warns before going over the balance", async () => {
    const { manager, employee, elsewhere, template } = await team();
    await assignSchedule(ctx(manager, T0), {
      userId: employee.id,
      scheduleId: template.id,
      effectiveFrom: "2026-01-01",
      reason: "Start",
    });
    await expect(
      recordLeave(ctx(manager, T0), { userId: manager.id, leaveDate: "2026-11-05", leaveType: "sil", reason: "Mine" }),
    ).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    await expect(
      recordLeave(ctx(manager, T0), {
        userId: elsewhere.id,
        leaveDate: "2026-11-05",
        leaveType: "sil",
        reason: "Not mine",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      recordLeave(ctx(manager, T0), {
        userId: employee.id,
        leaveDate: "2026-11-05",
        leaveType: "sil",
        reason: "Family",
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE", details: { overBalance: true, remaining: 0 } });

    await setLeaveCredit(ctx(manager, T0), {
      userId: employee.id,
      year: 2026,
      leaveType: "sil",
      days: 5,
      reason: "Annual credit",
    });
    const leave = await recordLeave(ctx(manager, T0), {
      userId: employee.id,
      leaveDate: "2026-11-05",
      leaveType: "sil",
      reason: "Family",
    });
    await recordLeave(ctx(manager, T0), {
      userId: employee.id,
      leaveDate: "2026-11-06",
      leaveType: "sil",
      portion: "half",
      reason: "Doctor",
    });
    // Sunday is a rest day, so leave there isn't charged.
    await recordLeave(ctx(manager, T0), {
      userId: employee.id,
      leaveDate: "2026-11-08",
      leaveType: "sil",
      reason: "Weekend trip",
    });
    expect((await leaveUsage(db, employee.id, 2026)).get("sil")).toBe(1.5);
    await expect(
      recordLeave(ctx(manager, T0), {
        userId: employee.id,
        leaveDate: "2026-11-05",
        leaveType: "vacation",
        reason: "Twice",
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    await expect(
      db.insert(leaveRecords).values({
        userId: manager.id,
        leaveDate: "2026-11-05",
        leaveType: "sil",
        reason: "Self",
        recordedBy: manager.id,
      }),
    ).rejects.toThrow();

    const overview = await leaveOverview(ctx(manager, T0), 2026);
    const row = overview.people.find((p) => p.id === employee.id)!;
    expect(row.balances.find((b) => b.type === "sil")).toMatchObject({ credit: 5, used: 1.5, remaining: 3.5 });
    await cancelLeave(ctx(manager, T0), leave.id, "Came to work after all");
    expect((await leaveUsage(db, employee.id, 2026)).get("sil")).toBe(0.5);

    const executive = await grant(await makeUser({ name: "Exec" }), ["oversight.view"], null);
    await expect(leaveOverview(ctx(executive, T0), 2026)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("service incentive leave starts after one year of service", () => {
    expect(silEntitlement(null, 2026, 5)).toBeNull();
    expect(silEntitlement("2025-03-01", 2026, 5)).toBe(5);
    expect(silEntitlement("2026-03-01", 2026, 5)).toBe(0);
  });
});

describe("timesheets from real attendance", () => {
  it("computes late and undertime from scans, follows approved corrections and approved overtime", async () => {
    const { workplace, manager, session } = await scenario();
    const employee = await makeUser({ name: "Scanner", homeWorkplaceId: workplace.id });
    const template = await createTemplate(ctx(manager, T0), { name: "Day", days: WEEKDAYS_8_TO_5 });
    await assignSchedule(ctx(manager, T0), {
      userId: employee.id,
      scheduleId: template.id,
      effectiveFrom: "2026-11-01",
      reason: "Start",
    });

    await scanAndConfirm(employee, session.id, at(minutes(12)));
    const out = await scanAndConfirm(employee, session.id, at(hours(8) + minutes(45)));

    const range = { from: TUE, to: TUE };
    let day = (await timesheetFor(db, employee.id, range, at(hours(10)))).days[0];
    expect(day).toMatchObject({ lateMinutes: 12, undertimeMinutes: 15, regularMinutes: 453, absent: false });
    expect(day.shifts[0].inEventId).toBeTruthy();

    const req = await submitCorrection(ctx(employee, at(hours(9))), {
      kind: "change_time",
      targetEventId: out.event.id,
      effectiveAt: local(TUE, "17:00"),
      reason: "Forgot to scan until later; left at 5",
    });
    await decideCorrection(ctx(manager, at(hours(9) + 60)), req.id, { decision: "approve", reason: "Guard log" });
    day = (await timesheetFor(db, employee.id, range, at(hours(10)))).days[0];
    expect(day).toMatchObject({ undertimeMinutes: 0, regularMinutes: 468 });

    const mine = await myTimesheet(ctx(employee, at(hours(10))));
    expect(mine.from).toBe("2026-11-01");
    expect(mine.to).toBe("2026-11-15");
    expect(mine.days.find((d) => d.date === TUE)?.regularMinutes).toBe(468);
  });

  it("only people who can see timesheets at the employee's workplace can open them", async () => {
    const { workplace, manager, employee, elsewhere } = await team();
    const range = { from: TUE, to: TUE };
    await expect(employeeTimesheet(ctx(manager, T0), employee.id, range)).resolves.toMatchObject({
      userId: employee.id,
    });
    await expect(employeeTimesheet(ctx(manager, T0), elsewhere.id, range)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(employeeTimesheet(ctx(employee, T0), manager.id, range)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const list = await teamTimesheets(ctx(manager, T0), { ...range, workplaceId: workplace.id });
    expect(list.rows.map((r) => r.id)).toContain(employee.id);
    expect(list.rows.map((r) => r.id)).not.toContain(elsewhere.id);
    await expect(teamTimesheets(ctx(employee, T0), range)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const president = await makeSuperuser();
    const all = await teamTimesheets(ctx(president, T0), range);
    expect(all.rows.map((r) => r.id)).toEqual(expect.arrayContaining([employee.id, elsewhere.id]));
    await expect(
      employeeTimesheet(ctx(manager, T0), employee.id, { from: "2026-01-01", to: "2026-12-31" }),
    ).rejects.toMatchObject({
      name: "ZodError",
    });
  });

  it("pays only the approved part of overtime", async () => {
    const { workplace, manager, session } = await scenario();
    const employee = await makeUser({ name: "Stayer", homeWorkplaceId: workplace.id });
    const template = await createTemplate(ctx(manager, T0), { name: "Day", days: WEEKDAYS_8_TO_5 });
    await assignSchedule(ctx(manager, T0), {
      userId: employee.id,
      scheduleId: template.id,
      effectiveFrom: "2026-11-01",
      reason: "Start",
    });
    await scanAndConfirm(employee, session.id, at(0));
    // The duty session ends at 17:00, so the 19:30 clock-out is added through an approved correction.
    const fix = await submitCorrection(ctx(employee, at(hours(12))), {
      kind: "add_missing",
      eventType: "clock_out",
      effectiveAt: local(TUE, "19:30"),
      workplaceId: workplace.id,
      reason: "Stayed for the count, no verifier left",
    });
    await decideCorrection(ctx(manager, at(hours(12) + 60)), fix.id, { decision: "approve", reason: "Confirmed" });
    const req = await fileOvertime(ctx(employee, at(hours(12))), {
      workDate: TUE,
      startsAt: local(TUE, "17:00"),
      endsAt: local(TUE, "19:00"),
      reason: "Stock count",
    });
    const range = { from: TUE, to: TUE };
    const pending = (await timesheetFor(db, employee.id, range, at(hours(13)))).days[0];
    expect(pending).toMatchObject({
      pendingOvertime: true,
      overtimeMinutes: 0,
      unpaidExtraMinutes: 150,
      regularMinutes: 480,
    });
    await decideOvertime(ctx(manager, at(hours(13))), req.id, { decision: "approve", reason: "Needed" });
    const approved = (await timesheetFor(db, employee.id, range, at(hours(13)))).days[0];
    expect(approved).toMatchObject({ pendingOvertime: false, overtimeMinutes: 120, unpaidExtraMinutes: 30 });
    const rejected = await db
      .select()
      .from(overtimeRequests)
      .where(and(eq(overtimeRequests.userId, employee.id), eq(overtimeRequests.status, "rejected")));
    expect(rejected).toHaveLength(0);
  });
});
