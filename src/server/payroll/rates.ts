import type { LocalDate } from "../timesheets/dates";

export type RateRow = { effectiveFrom: LocalDate; dailyRateCentavos: number };

/** The daily rate in force on a date: the latest one effective on or before it, or null if none yet. */
export function rateOn(rates: readonly RateRow[], date: LocalDate): number | null {
  let best: RateRow | null = null;
  for (const r of rates) if (r.effectiveFrom <= date && (!best || r.effectiveFrom > best.effectiveFrom)) best = r;
  return best?.dailyRateCentavos ?? null;
}
