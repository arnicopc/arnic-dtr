import { z } from "zod";
import { addDays, eachDate, weekdayOf, type LocalDate } from "../timesheets/dates";

const dayRef = z.union([z.number().int().min(1).max(31), z.literal("end")]);

export const payrollDefSchema = z.object({
  start: z.object({ day: z.number().int().min(1).max(31), previousMonth: z.boolean() }),
  end: z.object({ day: dayRef, previousMonth: z.boolean() }),
  payDay: dayRef,
});

export const payScheduleSchema = z.object({
  payrolls: z.tuple([payrollDefSchema, payrollDefSchema]),
  /** Pay dates on a weekend or a national non-working holiday move to the previous banking day. */
  moveOffNonBankingDays: z.boolean(),
});
export type PaySchedule = z.infer<typeof payScheduleSchema>;
type DayRef = z.infer<typeof dayRef>;

export const DEFAULT_PAY_SCHEDULE: PaySchedule = {
  payrolls: [
    { start: { day: 1, previousMonth: false }, end: { day: 15, previousMonth: false }, payDay: 15 },
    { start: { day: 16, previousMonth: false }, end: { day: "end", previousMonth: false }, payDay: "end" },
  ],
  moveOffNonBankingDays: true,
};

export type Period = {
  startsOn: LocalDate;
  endsOn: LocalDate;
  /** After moving off non-banking days and any one-off change. */
  payDate: LocalDate;
  scheduledPayDate: LocalDate;
  /** The pay day the schedule names, before any move; it decides which month a payroll belongs to. */
  nominalPayDate: LocalDate;
  /** The one-time shortened period where a schedule change takes over. */
  transition: boolean;
  payDateChanged: boolean;
};

const pad = (n: number) => String(n).padStart(2, "0");
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function clampDay(y: number, m: number, day: DayRef): LocalDate {
  const last = daysIn(y, m);
  return `${y}-${pad(m)}-${pad(day === "end" ? last : Math.min(day, last))}`;
}

function shiftMonth(y: number, m: number, by: number): [number, number] {
  const idx = y * 12 + (m - 1) + by;
  return [Math.floor(idx / 12), (idx % 12) + 1];
}

/** The two periods paid in a month, before moving pay dates. */
export function periodsPaidIn(schedule: PaySchedule, year: number, month: number) {
  return schedule.payrolls.map((p) => {
    const [sy, sm] = p.start.previousMonth ? shiftMonth(year, month, -1) : [year, month];
    const [ey, em] = p.end.previousMonth ? shiftMonth(year, month, -1) : [year, month];
    return {
      startsOn: clampDay(sy, sm, p.start.day),
      endsOn: clampDay(ey, em, p.end.day),
      payDate: clampDay(year, month, p.payDay),
    };
  });
}

function ordinal(n: number) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${s}`;
}

/** Problems with a schedule, in words: gaps, overlaps, or a pay date before its coverage ends. Empty when valid. */
export function scheduleProblems(schedule: PaySchedule): string[] {
  const problems = new Set<string>();
  const periods: { startsOn: string; endsOn: string; payDate: string }[] = [];
  for (let i = 0; i < 48; i++) {
    const [y, m] = shiftMonth(2027, 1, i);
    const [a, b] = periodsPaidIn(schedule, y, m);
    if (a.payDate >= b.payDate) problems.add("The first payroll of the month must be paid before the second.");
    periods.push(a, b);
  }
  periods.sort((x, y) => (x.startsOn < y.startsOn ? -1 : 1));
  for (const p of periods) {
    if (p.endsOn < p.startsOn) problems.add("A payroll's coverage ends before it starts.");
    if (p.payDate < p.endsOn) problems.add("A payroll can't be paid before the end of the days it covers.");
  }
  for (let i = 1; i < periods.length; i++) {
    const expected = addDays(periods[i - 1].endsOn, 1);
    const start = periods[i].startsOn;
    if (start > expected) {
      for (const d of eachDate(expected, addDays(start, -1)))
        problems.add(`The ${ordinal(Number(d.slice(8)))} of the month isn't covered.`);
    } else if (start < expected) {
      for (const d of eachDate(start, periods[i - 1].endsOn))
        problems.add(`The ${ordinal(Number(d.slice(8)))} of the month is covered twice.`);
    }
  }
  return [...problems];
}

export type ScheduleVersion = { effectiveFrom: LocalDate; schedule: PaySchedule };

export type PeriodContext = {
  versions: readonly ScheduleVersion[];
  /** Latest pay-date change per period start. */
  payDateOverrides: ReadonlyMap<LocalDate, LocalDate>;
  /** National regular holidays and special non-working days, which are not banking days. */
  nonBankingHolidays: ReadonlySet<LocalDate>;
};

export function moveToBankingDay(date: LocalDate, holidays: ReadonlySet<LocalDate>): LocalDate {
  let d = date;
  while (weekdayOf(d) === 0 || weekdayOf(d) === 6 || holidays.has(d)) d = addDays(d, -1);
  return d;
}

/** Regular periods that overlap [from, to], in order, across schedule versions. */
export function periodsBetween(ctx: PeriodContext, from: LocalDate, to: LocalDate): Period[] {
  const versions = [...ctx.versions].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  const out: Period[] = [];
  const [fy, fm] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  const [ty, tm] = [Number(to.slice(0, 4)), Number(to.slice(5, 7))];
  versions.forEach((v, i) => {
    const next = versions[i + 1]?.effectiveFrom ?? "9999-12-31";
    for (let k = -2; ; k++) {
      const [y, m] = shiftMonth(fy, fm, k);
      if (y * 12 + m > ty * 12 + tm + 2) break;
      for (const p of periodsPaidIn(v.schedule, y, m)) {
        if (p.startsOn < v.effectiveFrom || p.startsOn >= next) continue;
        const transition = p.endsOn >= next;
        const endsOn = transition ? addDays(next, -1) : p.endsOn;
        if (endsOn < from || p.startsOn > to) continue;
        const scheduled = v.schedule.moveOffNonBankingDays
          ? moveToBankingDay(p.payDate, ctx.nonBankingHolidays)
          : p.payDate;
        const override = ctx.payDateOverrides.get(p.startsOn);
        out.push({
          startsOn: p.startsOn,
          endsOn,
          scheduledPayDate: scheduled,
          nominalPayDate: p.payDate,
          payDate: override ?? scheduled,
          transition,
          payDateChanged: !!override,
        });
      }
    }
  });
  return out.sort((a, b) => (a.startsOn < b.startsOn ? -1 : 1));
}

/** The regular period containing a date, if any. */
export function periodContaining(ctx: PeriodContext, date: LocalDate): Period | null {
  return periodsBetween(ctx, date, date).find((p) => p.startsOn <= date && p.endsOn >= date) ?? null;
}

/** Regular periods paid in the same month as the given one, in pay order. */
export function periodsPaidInMonthOf(ctx: PeriodContext, period: Period): Period[] {
  const month = period.nominalPayDate.slice(0, 7);
  return periodsBetween(ctx, addDays(`${month}-01`, -45), `${month}-28`)
    .filter((p) => p.nominalPayDate.slice(0, 7) === month)
    .sort((a, b) => (a.nominalPayDate < b.nominalPayDate ? -1 : 1));
}

/** Whether a date is the first day of a period under a schedule, so a new version can start there. */
export function isCoverageStart(schedule: PaySchedule, date: LocalDate): boolean {
  const [y, m] = [Number(date.slice(0, 4)), Number(date.slice(5, 7))];
  return [0, 1].some((k) => {
    const [yy, mm] = shiftMonth(y, m, k);
    return periodsPaidIn(schedule, yy, mm).some((p) => p.startsOn === date);
  });
}
