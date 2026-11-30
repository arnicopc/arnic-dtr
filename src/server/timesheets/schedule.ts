import { addDays, hhmm, minutesOfDay, wallTime, weekdayOf, type LocalDate } from "./dates";

export type DayPattern =
  | { isRestDay: true }
  | {
      isRestDay: false;
      startTime: string;
      endTime: string;
      breakMinutes: number;
      breakStart: string | null;
    };

export type ScheduleTemplate = {
  id: string;
  name: string;
  /** Keyed by weekday, 0 = Sunday. A missing weekday is a rest day. */
  days: ReadonlyMap<number, DayPattern>;
};

export type AssignmentRef = { scheduleId: string; effectiveFrom: LocalDate };
export type OverrideRef = DayPattern & { workDate: LocalDate; reason: string };

export type ScheduledDay =
  | { kind: "none" }
  | { kind: "rest"; scheduleName: string | null; overridden: boolean }
  | {
      kind: "work";
      scheduleName: string | null;
      overridden: boolean;
      startTime: string;
      endTime: string;
      breakMinutes: number;
      breakStart: string | null;
    };

export type ScheduleSource = {
  templates: ReadonlyMap<string, ScheduleTemplate>;
  /** Active (not cancelled) assignments for one employee, any order. */
  assignments: readonly AssignmentRef[];
  /** Active overrides keyed by date. */
  overrides: ReadonlyMap<LocalDate, OverrideRef>;
};

/** The schedule that applies to an employee on a date: an override, else the latest assignment on or before it. */
export function scheduleFor(source: ScheduleSource, date: LocalDate): ScheduledDay {
  const assignment = [...source.assignments]
    .filter((a) => a.effectiveFrom <= date)
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0];
  const template = assignment ? source.templates.get(assignment.scheduleId) : undefined;
  const override = source.overrides.get(date);
  const name = template?.name ?? null;
  if (override) return toScheduled(override, name, true);
  if (!template) return { kind: "none" };
  return toScheduled(template.days.get(weekdayOf(date)) ?? { isRestDay: true }, name, false);
}

function toScheduled(p: DayPattern, scheduleName: string | null, overridden: boolean): ScheduledDay {
  if (p.isRestDay) return { kind: "rest", scheduleName, overridden };
  return {
    kind: "work",
    scheduleName,
    overridden,
    startTime: hhmm(p.startTime),
    endTime: hhmm(p.endTime),
    breakMinutes: p.breakMinutes,
    breakStart: p.breakStart ? hhmm(p.breakStart) : null,
  };
}

export type Window = {
  start: Date;
  end: Date;
  /** Fixed unpaid break, when the schedule sets one. */
  fixedBreak: { start: Date; end: Date } | null;
  breakMinutes: number;
  /** Scheduled paid minutes: the window minus the unpaid break. */
  paidMinutes: number;
};

/** Concrete times of a work day. An end at or before the start means the shift ends the next day. */
export function windowFor(date: LocalDate, day: Extract<ScheduledDay, { kind: "work" }>, timeZone: string): Window {
  const overnight = minutesOfDay(day.endTime) <= minutesOfDay(day.startTime);
  const start = wallTime(date, day.startTime, timeZone);
  const end = wallTime(overnight ? addDays(date, 1) : date, day.endTime, timeZone);
  let fixedBreak: Window["fixedBreak"] = null;
  if (day.breakStart && day.breakMinutes > 0) {
    const nextDay = minutesOfDay(day.breakStart) < minutesOfDay(day.startTime);
    const bs = wallTime(nextDay ? addDays(date, 1) : date, day.breakStart, timeZone);
    fixedBreak = { start: bs, end: new Date(bs.getTime() + day.breakMinutes * 60_000) };
  }
  const length = Math.round((end.getTime() - start.getTime()) / 60_000);
  return {
    start,
    end,
    fixedBreak,
    breakMinutes: day.breakMinutes,
    paidMinutes: Math.max(0, length - day.breakMinutes),
  };
}

export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
