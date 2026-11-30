import { z } from "zod";
import type { DayHoliday } from "../timesheets/compute";

/** Money is integer centavos; rates are basis points (125% = 12500). */
const cents = z.number().int().min(0);
const bp = z.number().int().min(0).max(100_000);

export const DAY_TYPES = [
  "ordinary",
  "rest_day",
  "special",
  "special_rest",
  "regular",
  "regular_rest",
  "double",
  "double_rest",
] as const;
export type DayType = (typeof DAY_TYPES)[number];

export const DAY_TYPE_LABELS: Record<DayType, string> = {
  ordinary: "Ordinary work day",
  rest_day: "Rest day",
  special: "Special non-working day",
  special_rest: "Special non-working day on a rest day",
  regular: "Regular holiday",
  regular_rest: "Regular holiday on a rest day",
  double: "Double regular holiday",
  double_rest: "Double regular holiday on a rest day",
};

export const ruleSetSchema = z.object({
  multipliersBp: z.object(
    Object.fromEntries(DAY_TYPES.map((d) => [d, z.object({ regular: bp, overtime: bp })])) as Record<
      DayType,
      z.ZodObject<{ regular: typeof bp; overtime: typeof bp }>
    >,
  ),
  nightDiffBp: bp,
  unworkedRegularHolidayBp: bp,
  unworkedSpecialDayBp: bp,
});
export type RuleSet = z.infer<typeof ruleSetSchema>;

export const sssSchema = z
  .object({
    eeBp: bp,
    erBp: bp,
    mscMinCentavos: cents,
    mscMaxCentavos: cents,
    mscStepCentavos: cents.min(1),
    ecLowCentavos: cents,
    ecHighCentavos: cents,
    ecThresholdCentavos: cents,
  })
  .refine((t) => t.mscMaxCentavos >= t.mscMinCentavos, "The maximum salary credit must not be below the minimum.");
export type SssTable = z.infer<typeof sssSchema>;

export const philhealthSchema = z
  .object({ rateBp: bp, floorCentavos: cents, ceilingCentavos: cents })
  .refine((t) => t.ceilingCentavos >= t.floorCentavos, "The ceiling must not be below the floor.");
export type PhilhealthTable = z.infer<typeof philhealthSchema>;

export const pagibigSchema = z.object({
  eeBp: bp,
  eeLowBp: bp,
  lowThresholdCentavos: cents,
  erBp: bp,
  capCentavos: cents,
});
export type PagibigTable = z.infer<typeof pagibigSchema>;

export const withholdingSchema = z.object({
  brackets: z
    .array(z.object({ overCentavos: cents, baseCentavos: cents, rateBp: bp }))
    .min(1)
    .refine(
      (b) => b[0].overCentavos === 0 && b.every((x, i) => i === 0 || x.overCentavos > b[i - 1].overCentavos),
      "Brackets must start at 0 and increase.",
    ),
});
export type WithholdingTable = z.infer<typeof withholdingSchema>;

export const STATUTORY_SCHEMAS = {
  sss: sssSchema,
  philhealth: philhealthSchema,
  pagibig: pagibigSchema,
  withholding_semi_monthly: withholdingSchema,
  withholding_annual: withholdingSchema,
} as const;
export type StatutoryKind = keyof typeof STATUTORY_SCHEMAS;

export const STATUTORY_LABELS: Record<StatutoryKind, string> = {
  sss: "SSS contributions",
  philhealth: "PhilHealth premiums",
  pagibig: "Pag-IBIG contributions",
  withholding_semi_monthly: "Withholding tax (semi-monthly)",
  withholding_annual: "Withholding tax (annual, for the year-end adjustment)",
};

/** round(n / d) with halves rounded up, exactly, for non-negative integers. */
export function roundHalfUp(n: bigint, d: bigint): number {
  if (n < BigInt(0)) return -roundHalfUp(-n, d);
  return Number((BigInt(2) * n + d) / (BigInt(2) * d));
}

/** Which multiplier row applies: the day's holiday combined with whether it was a rest day. */
export function dayTypeOf(holiday: DayHoliday, restDay: boolean): DayType {
  switch (holiday) {
    case "regular":
      return restDay ? "regular_rest" : "regular";
    case "double_regular":
      return restDay ? "double_rest" : "double";
    case "special_non_working":
      return restDay ? "special_rest" : "special";
    default:
      return restDay ? "rest_day" : "ordinary";
  }
}

/** Pay for minutes at a multiplier of the daily rate (480 minutes a day). One rounding per line. */
export function lineAmount(dailyRateCentavos: number, minutes: number, multiplierBp: number): number {
  return roundHalfUp(BigInt(dailyRateCentavos) * BigInt(minutes) * BigInt(multiplierBp), BigInt(4_800_000));
}

/** Night differential: a percentage of the pay for those minutes at the day's multiplier. */
export function nightAmount(dailyRateCentavos: number, minutes: number, multiplierBp: number, nightBp: number): number {
  return roundHalfUp(
    BigInt(dailyRateCentavos) * BigInt(minutes) * BigInt(multiplierBp) * BigInt(nightBp),
    BigInt(48_000_000_000),
  );
}

export function sssShares(t: SssTable, monthlyCompensationCentavos: number) {
  if (monthlyCompensationCentavos <= 0) return { mscCentavos: 0, ee: 0, er: 0, ec: 0 };
  const half = Math.floor(t.mscStepCentavos / 2);
  const rounded = Math.floor((monthlyCompensationCentavos + half) / t.mscStepCentavos) * t.mscStepCentavos;
  const msc = Math.min(t.mscMaxCentavos, Math.max(t.mscMinCentavos, rounded));
  return {
    mscCentavos: msc,
    ee: roundHalfUp(BigInt(msc) * BigInt(t.eeBp), BigInt(10_000)),
    er: roundHalfUp(BigInt(msc) * BigInt(t.erBp), BigInt(10_000)),
    ec: msc < t.ecThresholdCentavos ? t.ecLowCentavos : t.ecHighCentavos,
  };
}

export function philhealthShares(t: PhilhealthTable, basicMonthlyCentavos: number) {
  if (basicMonthlyCentavos <= 0) return { baseCentavos: 0, premium: 0, ee: 0, er: 0 };
  const base = Math.min(t.ceilingCentavos, Math.max(t.floorCentavos, basicMonthlyCentavos));
  const premium = roundHalfUp(BigInt(base) * BigInt(t.rateBp), BigInt(10_000));
  const ee = roundHalfUp(BigInt(premium), BigInt(2));
  return { baseCentavos: base, premium, ee, er: premium - ee };
}

export function pagibigShares(t: PagibigTable, monthlyCompensationCentavos: number) {
  if (monthlyCompensationCentavos <= 0) return { ee: 0, er: 0 };
  const base = BigInt(Math.min(t.capCentavos, monthlyCompensationCentavos));
  const eeBp = monthlyCompensationCentavos <= t.lowThresholdCentavos ? t.eeLowBp : t.eeBp;
  return {
    ee: roundHalfUp(base * BigInt(eeBp), BigInt(10_000)),
    er: roundHalfUp(base * BigInt(t.erBp), BigInt(10_000)),
  };
}

/** Tax on taxable pay from a bracket table: base amount plus the rate on the excess over the bracket floor. */
export function withholdingTax(t: WithholdingTable, taxableCentavos: number): number {
  if (taxableCentavos <= 0) return 0;
  const bracket = [...t.brackets].reverse().find((b) => taxableCentavos > b.overCentavos) ?? t.brackets[0];
  return (
    bracket.baseCentavos +
    roundHalfUp(BigInt(taxableCentavos - bracket.overCentavos) * BigInt(bracket.rateBp), BigInt(10_000))
  );
}
