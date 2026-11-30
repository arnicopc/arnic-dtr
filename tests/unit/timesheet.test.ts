import { describe, expect, it } from "vitest";
import { addDays, defaultCoverageFor, eachDate, lastDayOfMonth, wallTime, weekdayOf } from "@/server/timesheets/dates";
import { intersect, lengthMin, subtract, union } from "@/server/timesheets/intervals";
import {
  scheduleFor,
  windowFor,
  type DayPattern,
  type ScheduleSource,
  type ScheduleTemplate,
} from "@/server/timesheets/schedule";
import {
  computeTimesheet,
  dayHoliday,
  totalsOf,
  type HolidayKind,
  type LeaveOnDay,
  type Shift,
  type TimesheetInput,
} from "@/server/timesheets/compute";

const TZ = "Asia/Manila";
/** 2 November 2026 is a Monday. */
const MON = "2026-11-02";
const t = (date: string, time: string) => wallTime(date, time, TZ);

const work = (start: string, end: string, breakMinutes = 60, breakStart: string | null = null): DayPattern => ({
  isRestDay: false,
  startTime: start,
  endTime: end,
  breakMinutes,
  breakStart,
});
const template = (id: string, days: Record<number, DayPattern>): ScheduleTemplate => ({
  id,
  name: id,
  days: new Map(Object.entries(days).map(([k, v]) => [Number(k), v])),
});
/** Monday to Saturday 08:00–17:00 with a 60-minute break; Sunday is the rest day. */
const DAY_SHIFT = template("Day shift", {
  1: work("08:00", "17:00"),
  2: work("08:00", "17:00"),
  3: work("08:00", "17:00"),
  4: work("08:00", "17:00"),
  5: work("08:00", "17:00"),
  6: work("08:00", "17:00"),
});
const NIGHT_SHIFT = template("Night shift", {
  1: work("22:00", "07:00"),
  2: work("22:00", "07:00"),
  3: work("22:00", "07:00"),
  4: work("22:00", "07:00"),
  5: work("22:00", "07:00"),
});

let seq = 0;
const shift = (date: string, inTime: string, outDate: string | null, outTime?: string): Shift => ({
  inAt: t(date, inTime),
  outAt: outDate ? t(outDate, outTime!) : null,
  inEventId: `in-${++seq}`,
  outEventId: outDate ? `out-${seq}` : null,
});
const day = (date: string, inTime: string, outTime: string) => shift(date, inTime, date, outTime);

type Opts = {
  shifts?: Shift[];
  from?: string;
  to?: string;
  templates?: ScheduleTemplate[];
  assignments?: { scheduleId: string; effectiveFrom: string }[];
  overrides?: Record<string, DayPattern & { reason?: string }>;
  holidays?: Record<string, { kind: HolidayKind; name: string }[]>;
  overtime?: [Date, Date][];
  pending?: string[];
  leave?: Record<string, LeaveOnDay>;
  now?: Date;
  settings?: Partial<TimesheetInput["settings"]>;
};

function source(o: Opts): ScheduleSource {
  const templates = o.templates ?? [DAY_SHIFT];
  return {
    templates: new Map(templates.map((tpl) => [tpl.id, tpl])),
    assignments: o.assignments ?? [{ scheduleId: templates[0].id, effectiveFrom: "2026-01-01" }],
    overrides: new Map(
      Object.entries(o.overrides ?? {}).map(([d, p]) => [d, { ...p, workDate: d, reason: p.reason ?? "x" }]),
    ),
  };
}

function run(o: Opts) {
  const src = source(o);
  return computeTimesheet({
    timeZone: TZ,
    from: o.from ?? MON,
    to: o.to ?? o.from ?? MON,
    now: o.now ?? t("2026-12-31", "12:00"),
    scheduleFor: (d) => scheduleFor(src, d),
    holidaysOn: (d) => o.holidays?.[d] ?? [],
    shifts: o.shifts ?? [],
    approvedOvertime: (o.overtime ?? []).map(([s, e], i) => ({ id: `ot-${i}`, startsAt: s, endsAt: e })),
    pendingOvertimeDates: new Set(o.pending ?? []),
    leaveOn: (d) => o.leave?.[d] ?? null,
    settings: {
      lateGraceMin: 0,
      otBlockMin: 1,
      payUnworkedSpecialDays: false,
      payUnworkedRegularHolidays: true,
      maxOpenShiftH: 16,
      ...o.settings,
    },
  });
}
const one = (o: Opts) => {
  const days = run(o);
  return days.find((d) => d.date === (o.from ?? MON))!;
};

const SIL: LeaveOnDay = { type: "sil", label: "Service incentive leave", paid: true, portion: "full" };

describe("dates and intervals", () => {
  it("handles calendar arithmetic and coverage periods", () => {
    expect(weekdayOf(MON)).toBe(1);
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(lastDayOfMonth("2028-02-10")).toBe("2028-02-29");
    expect(eachDate("2026-12-30", "2027-01-02")).toHaveLength(4);
    expect(defaultCoverageFor("2026-11-15")).toEqual({ from: "2026-11-01", to: "2026-11-15" });
    expect(defaultCoverageFor("2027-02-20")).toEqual({ from: "2027-02-16", to: "2027-02-28" });
  });
  it("unions, intersects and subtracts", () => {
    expect(
      union([
        [0, 10],
        [5, 20],
        [30, 40],
      ]),
    ).toEqual([
      [0, 20],
      [30, 40],
    ]);
    expect(intersect([[0, 100]], [[50, 150]])).toEqual([[50, 100]]);
    expect(subtract([[0, 100]], [[20, 30]])).toEqual([
      [0, 20],
      [30, 100],
    ]);
    expect(lengthMin([[0, 120_000]])).toBe(2);
  });
});

describe("schedules", () => {
  it("uses the latest assignment on or before the date, overrides first, and nothing before the first assignment", () => {
    const src = source({
      templates: [DAY_SHIFT, NIGHT_SHIFT],
      assignments: [
        { scheduleId: "Night shift", effectiveFrom: "2026-11-10" },
        { scheduleId: "Day shift", effectiveFrom: "2026-11-01" },
      ],
      overrides: { "2026-11-08": work("08:00", "17:00") },
    });
    expect(scheduleFor(src, "2026-10-31")).toEqual({ kind: "none" });
    expect(scheduleFor(src, "2026-11-09")).toMatchObject({
      kind: "work",
      scheduleName: "Day shift",
      startTime: "08:00",
    });
    expect(scheduleFor(src, "2026-11-10")).toMatchObject({
      kind: "work",
      scheduleName: "Night shift",
      startTime: "22:00",
    });
    expect(scheduleFor(src, "2026-11-01")).toMatchObject({ kind: "rest" });
    expect(scheduleFor(src, "2026-11-08")).toMatchObject({ kind: "work", overridden: true });
  });

  it("a night window ends the next day and pays 480 minutes", () => {
    const w = windowFor(
      MON,
      {
        kind: "work",
        scheduleName: null,
        overridden: false,
        startTime: "22:00",
        endTime: "07:00",
        breakMinutes: 60,
        breakStart: null,
      },
      TZ,
    );
    expect(w.start).toEqual(t(MON, "22:00"));
    expect(w.end).toEqual(t("2026-11-03", "07:00"));
    expect(w.paidMinutes).toBe(480);
  });

  it("names the day type from holidays", () => {
    expect(dayHoliday([])).toBe("none");
    expect(dayHoliday([{ kind: "regular" }, { kind: "regular" }])).toBe("double_regular");
    expect(dayHoliday([{ kind: "special_non_working" }, { kind: "regular" }])).toBe("regular");
    expect(dayHoliday([{ kind: "special_working" }])).toBe("special_working");
  });
});

describe("work days", () => {
  it("counts late and undertime (spec scenario)", () => {
    const d = one({ shifts: [day(MON, "08:12", "16:45")] });
    expect(d).toMatchObject({
      lateMinutes: 12,
      undertimeMinutes: 15,
      regularMinutes: 453,
      awayMinutes: 0,
      absent: false,
    });
  });

  it("applies the late grace period", () => {
    expect(one({ shifts: [day(MON, "08:05", "17:00")], settings: { lateGraceMin: 10 } }).lateMinutes).toBe(0);
    expect(one({ shifts: [day(MON, "08:12", "17:00")], settings: { lateGraceMin: 10 } }).lateMinutes).toBe(12);
  });

  it("does not pay early arrival without approval", () => {
    const d = one({ shifts: [day(MON, "07:30", "17:00")] });
    expect(d).toMatchObject({ regularMinutes: 480, lateMinutes: 0, overtimeMinutes: 0, unpaidExtraMinutes: 30 });
  });

  it("pays only approved overtime (spec scenario)", () => {
    const d = one({ shifts: [day(MON, "08:00", "19:30")], overtime: [[t(MON, "17:00"), t(MON, "19:00")]] });
    expect(d).toMatchObject({ regularMinutes: 480, overtimeMinutes: 120, unpaidExtraMinutes: 30 });
  });

  it("rounds overtime down to the block size", () => {
    const d = one({
      shifts: [day(MON, "08:00", "18:20")],
      overtime: [[t(MON, "17:00"), t(MON, "19:00")]],
      settings: { otBlockMin: 30 },
    });
    expect(d).toMatchObject({ overtimeMinutes: 60, unpaidExtraMinutes: 20 });
  });

  it("does not deduct the break twice when the employee scans out for lunch", () => {
    const d = one({ shifts: [day(MON, "08:00", "12:00"), day(MON, "13:00", "17:00")] });
    expect(d).toMatchObject({ regularMinutes: 480, lateMinutes: 0, undertimeMinutes: 0, awayMinutes: 0 });
  });

  it("uses a fixed break slot when the schedule sets one", () => {
    const fixed = template("Fixed", { 1: work("08:00", "17:00", 60, "12:00") });
    expect(one({ templates: [fixed], shifts: [day(MON, "08:00", "17:00")] }).regularMinutes).toBe(480);
    expect(
      one({ templates: [fixed], shifts: [day(MON, "08:00", "12:00"), day(MON, "13:00", "17:00")] }).regularMinutes,
    ).toBe(480);
    const longGap = one({ templates: [fixed], shifts: [day(MON, "08:00", "11:00"), day(MON, "13:00", "17:00")] });
    expect(longGap).toMatchObject({ regularMinutes: 420, awayMinutes: 60 });
  });

  it("counts no break for four hours or less", () => {
    expect(one({ shifts: [day(MON, "08:00", "12:00")] })).toMatchObject({ regularMinutes: 240, undertimeMinutes: 300 });
  });

  it("puts a night shift crossing midnight on the day it was scheduled (spec scenario)", () => {
    const fri = "2026-11-06";
    const days = run({
      templates: [NIGHT_SHIFT],
      from: fri,
      to: "2026-11-07",
      shifts: [shift(fri, "21:55", "2026-11-07", "07:03")],
    });
    const [friday, saturday] = days;
    expect(friday).toMatchObject({ regularMinutes: 480, lateMinutes: 0, undertimeMinutes: 0, unpaidExtraMinutes: 8 });
    expect(friday.shifts).toHaveLength(1);
    expect(friday.nightRegularMinutes).toBe(420);
    expect(saturday).toMatchObject({ regularMinutes: 0, absent: false });
    expect(saturday.schedule.kind).toBe("rest");
  });

  it("assigns a clock-in just before a midnight start to the next day's schedule", () => {
    const midnight = template("Graveyard", { 2: work("00:00", "08:00", 0) });
    const tue = "2026-11-03";
    const days = run({ templates: [midnight], from: MON, to: tue, shifts: [shift(MON, "23:50", tue, "08:00")] });
    expect(days[0].shifts).toHaveLength(0);
    expect(days[1]).toMatchObject({ regularMinutes: 480, unpaidExtraMinutes: 10 });
  });

  it("splits night minutes between regular time and overtime", () => {
    const d = one({ shifts: [day(MON, "08:00", "23:00")], overtime: [[t(MON, "17:00"), t(MON, "23:00")]] });
    expect(d).toMatchObject({ overtimeMinutes: 360, nightOvertimeMinutes: 60, nightRegularMinutes: 0 });
  });

  it("marks every future date as upcoming, rest days included", () => {
    const days = run({ from: "2026-11-07", to: "2026-11-09", now: t("2026-11-07", "07:00") });
    expect(days.map((d) => [d.date, d.upcoming])).toEqual([
      ["2026-11-07", true],
      ["2026-11-08", true],
      ["2026-11-09", true],
    ]);
    expect(days[1].schedule.kind).toBe("rest");
  });

  it("marks a scheduled day with no attendance as absent, but not one that hasn't happened yet", () => {
    expect(one({}).absent).toBe(true);
    const future = one({ now: t(MON, "07:00") });
    expect(future).toMatchObject({ absent: false, upcoming: true });
  });

  it("does not count lateness as undertime while the shift is still running", () => {
    const d = one({ shifts: [shift(MON, "08:20", null)], now: t(MON, "10:00") });
    expect(d).toMatchObject({
      inProgress: true,
      openShift: false,
      lateMinutes: 20,
      undertimeMinutes: 0,
      absent: false,
    });
  });

  it("flags an old open shift for correction", () => {
    const d = one({ shifts: [shift(MON, "08:00", null)], now: t("2026-11-04", "08:00") });
    expect(d).toMatchObject({ openShift: true, inProgress: false });
  });

  it("follows a schedule change in the middle of a period (spec scenario)", () => {
    const days = run({
      templates: [DAY_SHIFT, NIGHT_SHIFT],
      assignments: [
        { scheduleId: "Day shift", effectiveFrom: "2026-11-01" },
        { scheduleId: "Night shift", effectiveFrom: "2026-11-10" },
      ],
      from: "2026-11-09",
      to: "2026-11-10",
      shifts: [day("2026-11-09", "08:00", "17:00"), shift("2026-11-10", "22:00", "2026-11-11", "07:00")],
    });
    expect(days.map((d) => d.regularMinutes)).toEqual([480, 480]);
    expect(days[1].window?.start).toBe(t("2026-11-10", "22:00").toISOString());
  });

  it("notes pending overtime requests", () => {
    expect(one({ pending: [MON] }).pendingOvertime).toBe(true);
  });
});

describe("rest days and unscheduled days", () => {
  const SUN = "2026-11-08";
  it("does not pay rest-day work without approval (spec scenario)", () => {
    const d = one({ from: SUN, shifts: [day(SUN, "08:00", "14:00")] });
    expect(d).toMatchObject({ regularMinutes: 0, unpaidExtraMinutes: 360, needsApproval: true, absent: false });
  });

  it("pays approved rest-day work, with a meal break after four hours and overtime after eight", () => {
    const d = one({ from: SUN, shifts: [day(SUN, "08:00", "19:00")], overtime: [[t(SUN, "08:00"), t(SUN, "19:00")]] });
    expect(d).toMatchObject({
      regularMinutes: 480,
      overtimeMinutes: 120,
      unpaidExtraMinutes: 60,
      needsApproval: false,
    });
  });

  it("swapped rest day: an override makes Sunday a work day and Monday a rest day", () => {
    const days = run({
      from: SUN,
      to: "2026-11-09",
      overrides: { [SUN]: work("08:00", "17:00"), "2026-11-09": { isRestDay: true } },
      shifts: [day(SUN, "08:00", "17:00")],
    });
    expect(days[0]).toMatchObject({ regularMinutes: 480, needsApproval: false });
    expect(days[1]).toMatchObject({ absent: false, regularMinutes: 0 });
  });

  it("does not pay work on a day with no schedule assigned", () => {
    const d = one({ assignments: [], shifts: [day(MON, "08:00", "17:00")] });
    expect(d).toMatchObject({ regularMinutes: 0, unpaidExtraMinutes: 540, absent: false });
    expect(d.notes).toContain("No work schedule assigned for this day.");
  });
});

describe("leave", () => {
  it("pays a full day of paid leave and is not absent", () => {
    const d = one({ leave: { [MON]: SIL } });
    expect(d).toMatchObject({ absent: false, regularMinutes: 0 });
    expect(d.leave).toMatchObject({ paidMinutes: 480, charged: true });
  });

  it("half-day leave: the other half is still expected", () => {
    const morning = one({ leave: { [MON]: { ...SIL, portion: "half" } }, shifts: [day(MON, "13:00", "17:00")] });
    expect(morning).toMatchObject({ regularMinutes: 240, undertimeMinutes: 0, lateMinutes: 0 });
    expect(morning.leave?.paidMinutes).toBe(240);
    const short = one({ leave: { [MON]: { ...SIL, portion: "half" } }, shifts: [day(MON, "13:00", "16:00")] });
    expect(short).toMatchObject({ regularMinutes: 180, undertimeMinutes: 60 });
  });

  it("unpaid leave is not paid and not absent", () => {
    const d = one({ leave: { [MON]: { type: "unpaid", label: "Unpaid leave", paid: false, portion: "full" } } });
    expect(d).toMatchObject({ absent: false });
    expect(d.leave?.paidMinutes).toBe(0);
  });

  it("leave on a holiday or a rest day is not charged (spec scenario)", () => {
    const holiday = { [MON]: [{ kind: "regular" as const, name: "Holiday" }] };
    const d = run({
      from: "2026-10-31",
      to: MON,
      holidays: holiday,
      leave: { [MON]: SIL },
      shifts: [day("2026-10-31", "08:00", "17:00")],
    }).at(-1)!;
    expect(d.leave).toMatchObject({ charged: false, paidMinutes: 0 });
    expect(d.holidayPay).toMatchObject({ paid: true });
    expect(one({ from: "2026-11-08", leave: { "2026-11-08": SIL } }).leave).toMatchObject({ charged: false });
  });
});

describe("holidays", () => {
  const TUE = "2026-11-03";
  const regular = { [TUE]: [{ kind: "regular" as const, name: "Regular holiday" }] };

  it("pays an unworked regular holiday when the employee worked the work day before", () => {
    const d = run({ from: MON, to: TUE, holidays: regular, shifts: [day(MON, "08:00", "17:00")] })[1];
    expect(d).toMatchObject({ absent: false, regularMinutes: 0, holiday: "regular" });
    expect(d.holidayPay).toEqual({
      paid: true,
      reason: "Worked or on paid leave on the last work day before the holiday.",
    });
  });

  it("pays unworked regular holidays only to those who work when the company setting is off", () => {
    const off = { payUnworkedRegularHolidays: false };
    const unworked = run({
      from: MON,
      to: TUE,
      holidays: regular,
      shifts: [day(MON, "08:00", "17:00")],
      settings: off,
    })[1];
    expect(unworked.holidayPay).toEqual({
      paid: false,
      reason: "Company policy: regular holidays are paid only to those who work them.",
    });
    expect(unworked.absent).toBe(false);
    const worked = one({ from: TUE, holidays: regular, shifts: [day(TUE, "08:00", "17:00")], settings: off });
    expect(worked).toMatchObject({ regularMinutes: 480, holidayPay: null, holiday: "regular" });
  });

  it("does not pay it when the employee was absent the work day before (spec scenario)", () => {
    const d = run({ from: MON, to: TUE, holidays: regular })[1];
    expect(d.holidayPay).toEqual({ paid: false, reason: "Absent on the last work day before the holiday." });
  });

  it("looks past rest days to the last work day, and counts paid leave as present", () => {
    const sat = "2026-10-31";
    const holidays = { [MON]: [{ kind: "regular" as const, name: "After the weekend" }] };
    expect(run({ from: sat, to: MON, holidays, shifts: [day(sat, "08:00", "17:00")] }).at(-1)!.holidayPay?.paid).toBe(
      true,
    );
    expect(run({ from: sat, to: MON, holidays, leave: { [sat]: SIL } }).at(-1)!.holidayPay?.paid).toBe(true);
    expect(run({ from: sat, to: MON, holidays }).at(-1)!.holidayPay?.paid).toBe(false);
  });

  it("finds the work day before even when it falls before the requested range", () => {
    const d = one({ from: TUE, holidays: regular, shifts: [day(MON, "08:00", "17:00")] });
    expect(d.holidayPay?.paid).toBe(true);
  });

  it("treats a worked holiday as worked, with no holiday-pay entry", () => {
    const d = one({ from: TUE, holidays: regular, shifts: [day(TUE, "08:00", "17:00")] });
    expect(d).toMatchObject({ regularMinutes: 480, holidayPay: null });
  });

  it("recognises double holidays", () => {
    const d = one({
      from: TUE,
      holidays: {
        [TUE]: [
          { kind: "regular", name: "A" },
          { kind: "regular", name: "B" },
        ],
      },
      shifts: [day(TUE, "08:00", "17:00")],
    });
    expect(d.holiday).toBe("double_regular");
    expect(d.holidayNames).toEqual(["A", "B"]);
  });

  it("special non-working days: no work, no pay, unless the company pays them", () => {
    const special = { [TUE]: [{ kind: "special_non_working" as const, name: "Special day" }] };
    const unpaid = one({ from: TUE, holidays: special });
    expect(unpaid).toMatchObject({ absent: false, holidayPay: { paid: false } });
    const paid = one({ from: TUE, holidays: special, settings: { payUnworkedSpecialDays: true } });
    expect(paid.holidayPay?.paid).toBe(true);
  });

  it("a special working day is an ordinary day", () => {
    const d = one({ from: TUE, holidays: { [TUE]: [{ kind: "special_working", name: "Working holiday" }] } });
    expect(d).toMatchObject({ absent: true, holidayPay: null });
  });
});

describe("totals", () => {
  it("adds up the period", () => {
    const days = run({
      from: MON,
      to: "2026-11-04",
      shifts: [day(MON, "08:10", "17:00"), day("2026-11-03", "08:00", "19:00")],
      overtime: [[t("2026-11-03", "17:00"), t("2026-11-03", "19:00")]],
    });
    expect(totalsOf(days)).toMatchObject({
      daysWorked: 2,
      absences: 1,
      lateCount: 1,
      lateMinutes: 10,
      overtimeMinutes: 120,
      regularMinutes: 950,
    });
  });
});
