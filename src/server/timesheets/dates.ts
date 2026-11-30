import { localDateKey, zonedWallTimeToUtc } from "@/lib/time";

/** A calendar date in the workplace timezone, "YYYY-MM-DD". */
export type LocalDate = string;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isLocalDate(value: string): value is LocalDate {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function toUtcNoon(date: LocalDate): Date {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date ${date}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const d = toUtcNoon(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(date: LocalDate): number {
  return toUtcNoon(date).getUTCDay();
}

export function daysBetween(from: LocalDate, to: LocalDate): number {
  return Math.round((toUtcNoon(to).getTime() - toUtcNoon(from).getTime()) / 86_400_000);
}

export function eachDate(from: LocalDate, to: LocalDate): LocalDate[] {
  const out: LocalDate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export function lastDayOfMonth(date: LocalDate): LocalDate {
  const d = toUtcNoon(date);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 12)).toISOString().slice(0, 10);
}

/** "08:00:00" or "8:00" → "08:00". */
export function hhmm(time: string): string {
  const [h, m] = time.split(":");
  return `${h.padStart(2, "0")}:${(m ?? "00").padStart(2, "0")}`;
}

export function minutesOfDay(time: string): number {
  const [h, m] = hhmm(time).split(":").map(Number);
  return h * 60 + m;
}

export function localDateFor(instant: Date, timeZone: string): LocalDate {
  return localDateKey(instant, timeZone);
}

/** The instant a wall-clock time occurs on a local date. */
export function wallTime(date: LocalDate, time: string, timeZone: string): Date {
  return zonedWallTimeToUtc(`${date}T${hhmm(time)}`, timeZone);
}

/**
 * Default coverage until configurable pay schedules arrive with payroll runs: the 1st–15th and the
 * 16th–end of the month containing the given date.
 */
export function defaultCoverageFor(date: LocalDate): { from: LocalDate; to: LocalDate } {
  const day = Number(date.slice(8, 10));
  const month = date.slice(0, 8);
  return day <= 15 ? { from: `${month}01`, to: `${month}15` } : { from: `${month}16`, to: lastDayOfMonth(date) };
}

export function previousCoverage(c: { from: LocalDate }): { from: LocalDate; to: LocalDate } {
  return defaultCoverageFor(addDays(c.from, -1));
}
