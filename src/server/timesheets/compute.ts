import { addDays, eachDate, localDateFor, wallTime, type LocalDate } from "./dates";
import { intersect, interval, lengthMin, MINUTE, subtract, union, type Interval } from "./intervals";
import { windowFor, type ScheduledDay, type Window } from "./schedule";

export type HolidayKind = "regular" | "special_non_working" | "special_working";
export type DayHoliday = "none" | "regular" | "double_regular" | "special_non_working" | "special_working";

export type Shift = {
  inAt: Date;
  outAt: Date | null;
  inEventId: string;
  outEventId: string | null;
};

export type LeaveOnDay = { type: string; label: string; paid: boolean; portion: "full" | "half" };

export type TimesheetSettings = {
  lateGraceMin: number;
  otBlockMin: number;
  payUnworkedSpecialDays: boolean;
  /** Off when the company pays regular holidays only to those who work them. */
  payUnworkedRegularHolidays: boolean;
  /** An open shift older than this needs a correction; younger ones are still in progress. */
  maxOpenShiftH: number;
};

export type TimesheetInput = {
  timeZone: string;
  from: LocalDate;
  to: LocalDate;
  now: Date;
  scheduleFor: (date: LocalDate) => ScheduledDay;
  holidaysOn: (date: LocalDate) => readonly { kind: HolidayKind; name: string }[];
  /** Effective clock-in/clock-out pairs, any order. */
  shifts: readonly Shift[];
  approvedOvertime: readonly { id: string; startsAt: Date; endsAt: Date }[];
  pendingOvertimeDates: ReadonlySet<LocalDate>;
  leaveOn: (date: LocalDate) => LeaveOnDay | null;
  settings: TimesheetSettings;
};

export type DayResult = {
  date: LocalDate;
  schedule: ScheduledDay;
  holiday: DayHoliday;
  holidayNames: string[];
  window: { start: string; end: string; paidMinutes: number } | null;
  shifts: { inAt: string; outAt: string | null; inEventId: string; outEventId: string | null }[];
  /** First 8 hours (or the scheduled paid time) of the day's type. On rest days, approved work only. */
  regularMinutes: number;
  lateMinutes: number;
  undertimeMinutes: number;
  /** Scheduled time not worked that isn't late, undertime or the unpaid break. */
  awayMinutes: number;
  overtimeMinutes: number;
  unpaidExtraMinutes: number;
  nightRegularMinutes: number;
  nightOvertimeMinutes: number;
  leave: (LeaveOnDay & { paidMinutes: number; charged: boolean }) | null;
  absent: boolean;
  /** Pay for an unworked holiday, and why it is or isn't paid. */
  holidayPay: { paid: boolean; reason: string } | null;
  openShift: boolean;
  inProgress: boolean;
  /** Worked on a rest day or without a schedule, and no approved request covers it. */
  needsApproval: boolean;
  pendingOvertime: boolean;
  upcoming: boolean;
  notes: string[];
};

const NIGHT_START = "22:00";
const NIGHT_END = "06:00";
/** Rest-day and unscheduled work: an unpaid meal break is taken after 4 hours, up to this long. */
const UNSCHEDULED_BREAK_MIN = 60;
const LOOKBACK_DAYS = 10;

export function dayHoliday(list: readonly { kind: HolidayKind }[]): DayHoliday {
  const regular = list.filter((h) => h.kind === "regular").length;
  if (regular >= 2) return "double_regular";
  if (regular === 1) return "regular";
  if (list.some((h) => h.kind === "special_non_working")) return "special_non_working";
  if (list.some((h) => h.kind === "special_working")) return "special_working";
  return "none";
}

const isNonWorkingHoliday = (h: DayHoliday) => h === "regular" || h === "double_regular" || h === "special_non_working";

function nightIntervals(date: LocalDate, timeZone: string): Interval[] {
  const out: Interval[] = [];
  for (const d of [addDays(date, -1), date, addDays(date, 1)]) {
    out.push(interval(wallTime(d, NIGHT_START, timeZone), wallTime(addDays(d, 1), NIGHT_END, timeZone)));
  }
  return union(out);
}

const floorTo = (minutes: number, block: number) => (block > 1 ? Math.floor(minutes / block) * block : minutes);

/**
 * Turns attendance, schedules, approved overtime, leave and holidays into a day-by-day timesheet.
 * Pure: everything it needs is passed in, so the same inputs always give the same result.
 */
export function computeTimesheet(input: TimesheetInput): DayResult[] {
  const { timeZone } = input;
  const firstDate = addDays(input.from, -LOOKBACK_DAYS);
  const dates = eachDate(firstDate, input.to);
  const schedules = new Map<LocalDate, ScheduledDay>();
  const windows = new Map<LocalDate, Window>();
  for (const d of eachDate(addDays(firstDate, -1), addDays(input.to, 1))) {
    const s = input.scheduleFor(d);
    schedules.set(d, s);
    if (s.kind === "work") windows.set(d, windowFor(d, s, timeZone));
  }

  const byDate = new Map<LocalDate, Shift[]>();
  for (const shift of input.shifts) {
    const date = businessDateOf(shift, windows, timeZone);
    byDate.set(date, [...(byDate.get(date) ?? []), shift]);
  }

  const approved = union(input.approvedOvertime.map((o) => interval(o.startsAt, o.endsAt)));
  const results = new Map<LocalDate, DayResult>();
  for (const date of dates) {
    results.set(
      date,
      computeDay(date, input, schedules.get(date)!, windows.get(date) ?? null, byDate.get(date) ?? [], approved),
    );
  }
  for (const date of dates) applyHolidayPay(date, results, input.settings);
  return dates.filter((d) => d >= input.from).map((d) => results.get(d)!);
}

/** A shift belongs to the work day whose window it overlaps most, otherwise to the local date of its clock-in. */
function businessDateOf(shift: Shift, windows: ReadonlyMap<LocalDate, Window>, timeZone: string): LocalDate {
  const clockInDate = localDateFor(shift.inAt, timeZone);
  const span = interval(shift.inAt, shift.outAt ?? shift.inAt.getTime() + MINUTE);
  let best: { date: LocalDate; overlap: number } | null = null;
  for (const date of [addDays(clockInDate, -1), clockInDate, addDays(clockInDate, 1)]) {
    const w = windows.get(date);
    if (!w) continue;
    const overlap = lengthMin(intersect([span], [interval(w.start, w.end)]));
    if (overlap > 0 && (!best || overlap > best.overlap)) best = { date, overlap };
  }
  return best?.date ?? clockInDate;
}

function computeDay(
  date: LocalDate,
  input: TimesheetInput,
  schedule: ScheduledDay,
  window: Window | null,
  shifts: Shift[],
  approved: readonly Interval[],
): DayResult {
  const { settings, now, timeZone } = input;
  const holidayList = input.holidaysOn(date);
  const holiday = dayHoliday(holidayList);
  const sorted = [...shifts].sort((a, b) => +a.inAt - +b.inAt);
  const open = sorted.filter((s) => !s.outAt);
  const running = open.filter((s) => now.getTime() - s.inAt.getTime() < settings.maxOpenShiftH * 3_600_000);
  const inProgress = running.length > 0;
  // A running shift counts up to now, so the employee sees their provisional hours; a stale one counts nothing.
  const worked = union([
    ...sorted.filter((s) => s.outAt).map((s) => interval(s.inAt, s.outAt!)),
    ...running.map((s) => interval(s.inAt, now)),
  ]);
  const night = nightIntervals(date, timeZone);
  const notes: string[] = [];

  const result: DayResult = {
    date,
    schedule,
    holiday,
    holidayNames: holidayList.map((h) => h.name),
    window: window
      ? { start: window.start.toISOString(), end: window.end.toISOString(), paidMinutes: window.paidMinutes }
      : null,
    shifts: sorted.map((s) => ({
      inAt: s.inAt.toISOString(),
      outAt: s.outAt?.toISOString() ?? null,
      inEventId: s.inEventId,
      outEventId: s.outEventId,
    })),
    regularMinutes: 0,
    lateMinutes: 0,
    undertimeMinutes: 0,
    awayMinutes: 0,
    overtimeMinutes: 0,
    unpaidExtraMinutes: 0,
    nightRegularMinutes: 0,
    nightOvertimeMinutes: 0,
    leave: null,
    absent: false,
    holidayPay: null,
    openShift: open.length > 0 && !inProgress,
    inProgress,
    needsApproval: false,
    pendingOvertime: input.pendingOvertimeDates.has(date),
    upcoming: date > localDateFor(now, timeZone),
    notes,
  };

  const leave = input.leaveOn(date);
  if (leave) {
    const chargeable = schedule.kind === "work" && !isNonWorkingHoliday(holiday);
    result.leave = {
      ...leave,
      paidMinutes: chargeable && leave.paid ? (leave.portion === "full" ? 480 : 240) : 0,
      charged: chargeable,
    };
    if (!chargeable)
      notes.push(
        schedule.kind === "work" ? "Leave on a holiday is not charged." : "Leave on a rest day is not charged.",
      );
  }

  if (schedule.kind === "work" && window) {
    computeWorkDay(result, window, worked, approved, night, settings);
    const ended = window.end.getTime() <= now.getTime();
    const started = window.start.getTime() <= now.getTime();
    if (!started) result.upcoming = true;
    const hasPaidTime = result.regularMinutes > 0 || result.overtimeMinutes > 0;
    if (ended && !hasPaidTime && !result.leave && !inProgress && !isNonWorkingHoliday(holiday)) result.absent = true;
    if (result.leave?.portion === "full" && result.leave.charged && worked.length) {
      notes.push("Worked on a day with full-day leave.");
    }
    if (!ended) {
      result.lateMinutes = started ? result.lateMinutes : 0;
      result.undertimeMinutes = 0;
      result.awayMinutes = 0;
    }
  } else {
    computeUnscheduledDay(result, worked, approved, night, settings);
    if (schedule.kind === "none" && worked.length) notes.push("No work schedule assigned for this day.");
  }
  return result;
}

function computeWorkDay(
  r: DayResult,
  w: Window,
  worked: readonly Interval[],
  approved: readonly Interval[],
  night: readonly Interval[],
  settings: TimesheetSettings,
) {
  const win = [interval(w.start, w.end)];
  const inside = intersect(worked, win);
  const insideMin = lengthMin(inside);
  const firstIn = inside[0]?.[0];
  const lastOut = inside.at(-1)?.[1];

  let breakDeducted = 0;
  let breakSlot: Interval[] = [];
  if (w.fixedBreak) {
    breakSlot = [interval(w.fixedBreak.start, w.fixedBreak.end)];
    breakDeducted = lengthMin(intersect(inside, breakSlot));
  } else if (insideMin > 0) {
    const gaps = firstIn !== undefined && lastOut !== undefined ? lengthMin(subtract([[firstIn, lastOut]], inside)) : 0;
    breakDeducted = Math.min(Math.max(0, w.breakMinutes - gaps), Math.max(0, insideMin - 240));
    const start = Math.max(firstIn!, +w.start) + 240 * MINUTE;
    breakSlot = [[start, start + breakDeducted * MINUTE]];
  }

  const halfLeave = r.leave?.charged && r.leave.portion === "half";
  const expected = Math.max(0, w.paidMinutes - (halfLeave ? 240 : 0));
  r.regularMinutes = Math.min(halfLeave ? expected : w.paidMinutes, Math.max(0, insideMin - breakDeducted));

  if (insideMin > 0 && r.leave?.portion !== "full") {
    if (halfLeave) {
      r.undertimeMinutes = Math.max(0, expected - r.regularMinutes);
    } else {
      const late = Math.round((firstIn! - +w.start) / MINUTE);
      r.lateMinutes = late > settings.lateGraceMin ? late : 0;
      r.undertimeMinutes = Math.max(0, Math.round((+w.end - lastOut!) / MINUTE));
      r.awayMinutes = Math.max(0, w.paidMinutes - r.regularMinutes - r.lateMinutes - r.undertimeMinutes);
    }
  }

  const nightInside = lengthMin(intersect(inside, night)) - lengthMin(intersect(intersect(inside, breakSlot), night));
  r.nightRegularMinutes = Math.max(0, Math.min(r.regularMinutes, nightInside));

  const outside = subtract(worked, win);
  const covered = intersect(outside, approved);
  const coveredMin = lengthMin(covered);
  r.overtimeMinutes = floorTo(coveredMin, settings.otBlockMin);
  r.unpaidExtraMinutes = lengthMin(outside) - r.overtimeMinutes;
  r.nightOvertimeMinutes = Math.min(r.overtimeMinutes, lengthMin(intersect(covered, night)));
}

function computeUnscheduledDay(
  r: DayResult,
  worked: readonly Interval[],
  approved: readonly Interval[],
  night: readonly Interval[],
  settings: TimesheetSettings,
) {
  const workedMin = lengthMin(worked);
  if (!workedMin) return;
  const covered = r.schedule.kind === "rest" ? intersect(worked, approved) : [];
  const coveredMin = lengthMin(covered);
  const breakMin = Math.min(UNSCHEDULED_BREAK_MIN, Math.max(0, coveredMin - 240));
  const paid = coveredMin - breakMin;
  r.regularMinutes = Math.min(480, paid);
  r.overtimeMinutes = floorTo(paid - r.regularMinutes, settings.otBlockMin);
  r.unpaidExtraMinutes = workedMin - r.regularMinutes - r.overtimeMinutes;
  r.needsApproval = workedMin > coveredMin;
  const nightCovered = lengthMin(intersect(covered, night));
  r.nightRegularMinutes = Math.min(r.regularMinutes, nightCovered);
  r.nightOvertimeMinutes = Math.min(r.overtimeMinutes, Math.max(0, nightCovered - r.nightRegularMinutes));
}

/**
 * Unworked holidays: regular holidays are paid if the last scheduled work day before was worked or on paid leave,
 * unless the company pays them only to those who work.
 */
function applyHolidayPay(date: LocalDate, results: ReadonlyMap<LocalDate, DayResult>, settings: TimesheetSettings) {
  const r = results.get(date)!;
  if (r.regularMinutes > 0 || r.upcoming) return;
  if (r.holiday === "special_non_working" && r.schedule.kind === "work") {
    r.holidayPay = settings.payUnworkedSpecialDays
      ? { paid: true, reason: "Company policy pays unworked special days." }
      : { paid: false, reason: "No work, no pay on a special non-working day." };
    return;
  }
  if (r.holiday !== "regular" && r.holiday !== "double_regular") return;
  if (!settings.payUnworkedRegularHolidays) {
    r.holidayPay = { paid: false, reason: "Company policy: regular holidays are paid only to those who work them." };
    return;
  }
  for (let d = addDays(date, -1), i = 0; i < LOOKBACK_DAYS; d = addDays(d, -1), i++) {
    const prev = results.get(d);
    if (!prev) break;
    if (prev.schedule.kind !== "work" || isNonWorkingHoliday(prev.holiday)) continue;
    const present = prev.regularMinutes > 0 || prev.inProgress || (prev.leave?.paid && prev.leave.charged);
    r.holidayPay = present
      ? { paid: true, reason: "Worked or on paid leave on the last work day before the holiday." }
      : { paid: false, reason: "Absent on the last work day before the holiday." };
    return;
  }
  r.holidayPay = { paid: false, reason: "No scheduled work day found in the 10 days before the holiday." };
}

export type TimesheetTotals = {
  daysWorked: number;
  absences: number;
  lateCount: number;
  lateMinutes: number;
  undertimeMinutes: number;
  regularMinutes: number;
  overtimeMinutes: number;
  nightMinutes: number;
  unpaidExtraMinutes: number;
  paidLeaveDays: number;
  paidHolidays: number;
  openShifts: number;
  needsApproval: number;
  pendingOvertime: number;
};

export function totalsOf(days: readonly DayResult[]): TimesheetTotals {
  const t: TimesheetTotals = {
    daysWorked: 0,
    absences: 0,
    lateCount: 0,
    lateMinutes: 0,
    undertimeMinutes: 0,
    regularMinutes: 0,
    overtimeMinutes: 0,
    nightMinutes: 0,
    unpaidExtraMinutes: 0,
    paidLeaveDays: 0,
    paidHolidays: 0,
    openShifts: 0,
    needsApproval: 0,
    pendingOvertime: 0,
  };
  for (const d of days) {
    if (d.regularMinutes > 0) t.daysWorked += 1;
    if (d.absent) t.absences += 1;
    if (d.lateMinutes > 0) t.lateCount += 1;
    t.lateMinutes += d.lateMinutes;
    t.undertimeMinutes += d.undertimeMinutes;
    t.regularMinutes += d.regularMinutes;
    t.overtimeMinutes += d.overtimeMinutes;
    t.nightMinutes += d.nightRegularMinutes + d.nightOvertimeMinutes;
    t.unpaidExtraMinutes += d.unpaidExtraMinutes;
    if (d.leave?.paidMinutes) t.paidLeaveDays += d.leave.portion === "full" ? 1 : 0.5;
    if (d.holidayPay?.paid) t.paidHolidays += 1;
    if (d.openShift) t.openShifts += 1;
    if (d.needsApproval) t.needsApproval += 1;
    if (d.pendingOvertime) t.pendingOvertime += 1;
  }
  return t;
}
