import type { DayResult } from "../timesheets/compute";
import type { LocalDate } from "../timesheets/dates";
import { rateOn, type RateRow } from "./rates";
import {
  dayTypeOf,
  DAY_TYPE_LABELS,
  lineAmount,
  nightAmount,
  pagibigShares,
  philhealthShares,
  roundHalfUp,
  sssShares,
  withholdingTax,
  type DayType,
  type PagibigTable,
  type PhilhealthTable,
  type RuleSet,
  type SssTable,
  type WithholdingTable,
} from "./statutory";

export type Line = {
  section: "earning" | "deduction" | "employer" | "info";
  code: string;
  label: string;
  quantity: number | null;
  unit: "days" | "hours" | "minutes" | null;
  amountCentavos: number;
  taxable: boolean;
  recurringDeductionId?: string;
  adjustmentId?: string;
};

export type Tables = {
  sss: SssTable;
  philhealth: PhilhealthTable;
  pagibig: PagibigTable;
  semiMonthly: WithholdingTable;
  annual: WithholdingTable;
};

/** Contribution shares already deducted earlier in the same contribution month (and before go-live). */
export type EarlierInMonth = {
  compensationCentavos: number;
  basicCentavos: number;
  sssEe: number;
  sssEr: number;
  sssEc: number;
  philhealthEe: number;
  philhealthEr: number;
  pagibigEe: number;
  pagibigEr: number;
};

export const NOTHING_EARLIER: EarlierInMonth = {
  compensationCentavos: 0,
  basicCentavos: 0,
  sssEe: 0,
  sssEr: 0,
  sssEc: 0,
  philhealthEe: 0,
  philhealthEr: 0,
  pagibigEe: 0,
  pagibigEr: 0,
};

/** Tax figures for the year before this payslip: totals before go-live plus released payslips. */
export type YearSoFar = {
  taxableCentavos: number;
  taxCentavos: number;
  basicCentavos: number;
  benefitsCentavos: number;
};

export type RegularInput = {
  period: { startsOn: LocalDate; endsOn: LocalDate; payDate: LocalDate };
  profile: { taxStatus: "regular" | "minimum_wage"; dateHired: LocalDate; dateSeparated: LocalDate | null };
  rates: readonly RateRow[];
  days: readonly DayResult[];
  rules: RuleSet;
  tables: Tables;
  /** "half": deduct half of the projected month; "settle": the month's last payroll; "none": nothing this payroll. */
  contributionMode: "half" | "settle" | "none";
  earlierInMonth: EarlierInMonth;
  adjustments: readonly {
    id: string;
    direction: "earning" | "deduction";
    taxable: boolean;
    description: string;
    amountCentavos: number;
  }[];
  deductions: readonly { id: string; description: string; perPeriodCentavos: number; balanceCentavos: number }[];
  /** Set on the year's last regular payslip (or a separated employee's last one) to annualise the tax. */
  yearEnd: YearSoFar | null;
};

export type ThirteenthInput = { year: number; soFar: YearSoFar; exemptionCentavos: number };

export type DayPay = {
  date: LocalDate;
  dayType: DayType | null;
  rateCentavos: number | null;
  regularMinutes: number;
  lateMinutes: number;
  undertimeMinutes: number;
  overtimeMinutes: number;
  nightMinutes: number;
  leaveMinutes: number;
  holidayPaid: boolean;
  employed: boolean;
};

export type PayslipResult = {
  lines: Line[];
  grossCentavos: number;
  deductionsCentavos: number;
  netCentavos: number;
  employerCentavos: number;
  taxableCentavos: number;
  taxCentavos: number;
  sssEeCentavos: number;
  philhealthEeCentavos: number;
  pagibigEeCentavos: number;
  basicCentavos: number;
  benefitsCentavos: number;
  compensationCentavos: number;
  /** Shares for this payslip, so later payslips in the month can settle the balance. */
  contributions: {
    sssEe: number;
    sssEr: number;
    sssEc: number;
    philhealthEe: number;
    philhealthEr: number;
    pagibigEe: number;
    pagibigEr: number;
  };
  daily: DayPay[];
  /** Dates with paid time but no daily rate: a blocking issue for the run. */
  missingRateDates: LocalDate[];
  warnings: string[];
};

const OT_LABEL = (dt: DayType, bp: number) =>
  dt === "ordinary" ? `Overtime (${bp / 100}%)` : `Overtime on ${DAY_TYPE_LABELS[dt].toLowerCase()} (${bp / 100}%)`;

type Group = {
  key: string;
  section: Line["section"];
  code: string;
  label: string;
  unit: Line["unit"];
  minutes: number;
  amount: number;
  taxable: boolean;
};

/** Pays a regular period from its timesheet. Pure: same inputs, same payslip. */
export function computeRegularPayslip(input: RegularInput): PayslipResult {
  const { rules, profile, period } = input;
  const statutoryTaxable = profile.taxStatus === "regular";
  const groups = new Map<string, Group>();
  const multiRate = new Set(input.days.map((d) => rateOn(input.rates, d.date)).filter((r) => r !== null)).size > 1;
  const rateNote = (rate: number) => (multiRate ? ` at ₱${(rate / 100).toFixed(2)} a day` : "");
  const add = (key: string, g: Omit<Group, "key" | "minutes" | "amount">, minutes: number, amount: number) => {
    if (!minutes && !amount) return;
    const cur = groups.get(key) ?? { key, ...g, minutes: 0, amount: 0 };
    cur.minutes += minutes;
    cur.amount += amount;
    groups.set(key, cur);
  };
  /** Minutes at one rate and multiplier are summed first, then rounded once. */
  const pending = new Map<
    string,
    {
      rate: number;
      bp: number;
      minutes: number;
      group: Omit<Group, "key" | "minutes" | "amount">;
      groupKey: string;
      night?: number;
    }
  >();
  const pay = (
    groupKey: string,
    g: Omit<Group, "key" | "minutes" | "amount">,
    rate: number,
    minutes: number,
    bp: number,
    night?: number,
  ) => {
    if (minutes <= 0) return;
    const k = `${groupKey}|${rate}|${bp}`;
    const cur = pending.get(k) ?? { rate, bp, minutes: 0, group: g, groupKey, night };
    cur.minutes += minutes;
    pending.set(k, cur);
  };

  const missingRateDates: LocalDate[] = [];
  const daily: DayPay[] = [];
  const warnings: string[] = [];
  let needsApproval = 0;

  for (const d of input.days) {
    const employed = d.date >= profile.dateHired && (!profile.dateSeparated || d.date <= profile.dateSeparated);
    const rate = rateOn(input.rates, d.date);
    const restDay = d.schedule.kind === "rest";
    const dt = dayTypeOf(d.holiday, restDay);
    const m = rules.multipliersBp[dt];
    const hasPay = d.regularMinutes > 0 || d.overtimeMinutes > 0 || !!d.leave?.paidMinutes || !!d.holidayPay?.paid;
    daily.push({
      date: d.date,
      dayType: d.schedule.kind === "none" ? null : dt,
      rateCentavos: rate,
      regularMinutes: employed ? d.regularMinutes : 0,
      lateMinutes: employed ? d.lateMinutes : 0,
      undertimeMinutes: employed ? d.undertimeMinutes + d.awayMinutes : 0,
      overtimeMinutes: employed ? d.overtimeMinutes : 0,
      nightMinutes: employed ? d.nightRegularMinutes + d.nightOvertimeMinutes : 0,
      leaveMinutes: employed ? (d.leave?.paidMinutes ?? 0) : 0,
      holidayPaid: employed && !!d.holidayPay?.paid,
      employed,
    });
    if (!employed || !hasPay) continue;
    if (rate === null) {
      missingRateDates.push(d.date);
      continue;
    }
    if (d.needsApproval) needsApproval++;
    const r = rateNote(rate);

    if (d.schedule.kind === "work" && d.window && d.regularMinutes > 0) {
      const halfLeave = d.leave?.charged && d.leave.portion === "half" ? 240 : 0;
      const credit = Math.max(0, d.window.paidMinutes - halfLeave);
      pay(
        "basic",
        { section: "earning", code: "basic", label: `Basic pay${r}`, unit: "days", taxable: statutoryTaxable },
        rate,
        credit,
        10000,
      );
      pay(
        "late",
        { section: "deduction", code: "late", label: `Late${r}`, unit: "minutes", taxable: statutoryTaxable },
        rate,
        d.lateMinutes,
        10000,
      );
      pay(
        "undertime",
        { section: "deduction", code: "undertime", label: `Undertime${r}`, unit: "minutes", taxable: statutoryTaxable },
        rate,
        d.undertimeMinutes + d.awayMinutes,
        10000,
      );
      if (dt !== "ordinary") {
        pay(
          `premium_${dt}`,
          {
            section: "earning",
            code: `premium_${dt}`,
            label: `${DAY_TYPE_LABELS[dt]} premium`,
            unit: "hours",
            taxable: statutoryTaxable,
          },
          rate,
          d.regularMinutes,
          m.regular - 10000,
        );
      }
    } else if (restDay && d.regularMinutes > 0) {
      pay(
        `rest_${dt}`,
        {
          section: "earning",
          code: `rest_${dt}`,
          label: `Work on ${DAY_TYPE_LABELS[dt].toLowerCase()} (${m.regular / 100}%)`,
          unit: "hours",
          taxable: statutoryTaxable,
        },
        rate,
        d.regularMinutes,
        m.regular,
      );
    }
    if (d.overtimeMinutes > 0) {
      pay(
        `ot_${dt}`,
        {
          section: "earning",
          code: `ot_${dt}`,
          label: OT_LABEL(dt, m.overtime),
          unit: "hours",
          taxable: statutoryTaxable,
        },
        rate,
        d.overtimeMinutes,
        m.overtime,
      );
    }
    const nightGroup = {
      section: "earning" as const,
      code: "night",
      label: "Night differential",
      unit: "hours" as const,
      taxable: statutoryTaxable,
    };
    pay("night", nightGroup, rate, d.nightRegularMinutes, m.regular, rules.nightDiffBp);
    pay("night", nightGroup, rate, d.nightOvertimeMinutes, m.overtime, rules.nightDiffBp);
    if (d.leave?.paidMinutes) {
      pay(
        "leave",
        { section: "earning", code: "leave", label: `Paid leave${r}`, unit: "days", taxable: statutoryTaxable },
        rate,
        d.leave.paidMinutes,
        10000,
      );
    }
    if (d.holidayPay?.paid && d.regularMinutes === 0) {
      const bp =
        d.holiday === "special_non_working"
          ? rules.unworkedSpecialDayBp
          : rules.unworkedRegularHolidayBp * (d.holiday === "double_regular" ? 2 : 1);
      pay(
        "holiday_unworked",
        {
          section: "earning",
          code: "holiday_unworked",
          label: `Holiday pay, not worked${r}`,
          unit: "days",
          taxable: statutoryTaxable,
        },
        rate,
        480,
        bp,
      );
    }
  }
  for (const p of pending.values()) {
    const amount =
      p.night === undefined ? lineAmount(p.rate, p.minutes, p.bp) : nightAmount(p.rate, p.minutes, p.bp, p.night);
    add(p.groupKey === "night" ? "night" : `${p.groupKey}|${p.rate}`, p.group, p.minutes, amount);
  }

  const lines: Line[] = [];
  const ORDER = ["basic", "leave", "holiday_unworked", "premium", "rest", "ot", "night"];
  const rank = (code: string) => ORDER.findIndex((o) => code === o || code.startsWith(`${o}_`));
  for (const g of [...groups.values()].sort((a, b) => rank(a.code) - rank(b.code) || a.label.localeCompare(b.label))) {
    lines.push({
      section: g.section,
      code: g.code,
      label: g.label,
      quantity: g.unit === "days" ? round2(g.minutes / 480) : g.unit === "hours" ? round2(g.minutes / 60) : g.minutes,
      unit: g.unit,
      amountCentavos: g.amount,
      taxable: g.taxable,
    });
  }
  for (const a of input.adjustments) {
    lines.push({
      section: a.direction,
      code: a.direction === "earning" ? "adjustment" : "adjustment_deduction",
      label: a.description,
      quantity: null,
      unit: null,
      amountCentavos: a.amountCentavos,
      taxable: a.taxable,
      adjustmentId: a.id,
    });
  }

  const sum = (pred: (l: Line) => boolean) => lines.filter(pred).reduce((s, l) => s + l.amountCentavos, 0);
  const earnings = sum((l) => l.section === "earning");
  const timeOff = sum((l) => l.code === "late" || l.code === "undertime");
  const nonTaxableAdj = sum((l) => l.code === "adjustment" && !l.taxable);
  const basicCentavos = Math.max(0, sum((l) => ["basic", "leave", "holiday_unworked"].includes(l.code)) - timeOff);
  const compensation = Math.max(0, earnings - nonTaxableAdj - timeOff);
  const taxableEarnings = Math.max(
    0,
    sum((l) => l.section === "earning" && l.taxable) -
      sum((l) => (l.code === "late" || l.code === "undertime") && l.taxable) -
      sum((l) => l.code === "adjustment_deduction" && l.taxable),
  );

  const c = contributions(input, compensation, basicCentavos);
  const contributionLine = (code: string, label: string, amount: number, section: "deduction" | "employer") => {
    if (!amount) return;
    const settle =
      input.contributionMode === "settle" &&
      (input.earlierInMonth.compensationCentavos > 0 || input.earlierInMonth.sssEe > 0);
    lines.push({
      section,
      code,
      label: `${label}${input.contributionMode === "half" ? " (½ month)" : settle ? " (rest of the month)" : ""}`,
      quantity: null,
      unit: null,
      amountCentavos: amount,
      taxable: false,
    });
  };
  contributionLine("sss_ee", "SSS employee", c.sssEe, "deduction");
  contributionLine("philhealth_ee", "PhilHealth employee", c.philhealthEe, "deduction");
  contributionLine("pagibig_ee", "Pag-IBIG employee", c.pagibigEe, "deduction");
  contributionLine("sss_er", "SSS employer", c.sssEr + c.sssEc, "employer");
  contributionLine("philhealth_er", "PhilHealth employer", c.philhealthEr, "employer");
  contributionLine("pagibig_er", "Pag-IBIG employer", c.pagibigEr, "employer");

  const eeTotal = c.sssEe + c.philhealthEe + c.pagibigEe;
  const taxable = Math.max(0, taxableEarnings - (statutoryTaxable ? eeTotal : 0));
  let tax = withholdingTax(input.tables.semiMonthly, taxable);
  if (tax)
    lines.push({
      section: "deduction",
      code: "tax",
      label: "Withholding tax",
      quantity: null,
      unit: null,
      amountCentavos: tax,
      taxable: false,
    });
  if (input.yearEnd) {
    const annualTaxable = input.yearEnd.taxableCentavos + taxable;
    const due = withholdingTax(input.tables.annual, annualTaxable);
    const adjustment = due - (input.yearEnd.taxCentavos + tax);
    if (adjustment) {
      lines.push({
        section: "deduction",
        code: "tax_year_end",
        label: adjustment > 0 ? "Year-end tax adjustment" : "Year-end tax refund",
        quantity: null,
        unit: null,
        amountCentavos: adjustment,
        taxable: false,
      });
      tax += adjustment;
    }
  }

  const deductionsSoFar = sum((l) => l.section === "deduction");
  let room = earnings - deductionsSoFar;
  for (const d of input.deductions) {
    const amount = Math.min(d.perPeriodCentavos, d.balanceCentavos);
    if (amount <= 0) continue;
    const remaining = d.balanceCentavos - amount;
    lines.push({
      section: "deduction",
      code: "loan",
      label: `${d.description} (balance after: ₱${(remaining / 100).toLocaleString("en-PH", { minimumFractionDigits: 2 })})`,
      quantity: null,
      unit: null,
      amountCentavos: amount,
      taxable: false,
      recurringDeductionId: d.id,
    });
    room -= amount;
  }

  const deductions = sum((l) => l.section === "deduction");
  const net = earnings - deductions;
  if (net < 0)
    warnings.push("Deductions are more than earnings. Pause a loan deduction or move an adjustment before submitting.");
  if (room < 0 && net >= 0) warnings.push("Loan deductions take most of this payslip.");
  if (needsApproval)
    warnings.push(
      `${needsApproval} day${needsApproval === 1 ? "" : "s"} of rest-day work without approval (not paid).`,
    );
  if (profile.dateSeparated && profile.dateSeparated >= period.startsOn && profile.dateSeparated <= period.endsOn) {
    warnings.push("Separated during this period: this is their last regular payslip.");
  }
  if (!earnings && !deductions) warnings.push("Nothing to pay this period.");

  return {
    lines,
    grossCentavos: earnings,
    deductionsCentavos: deductions,
    netCentavos: net,
    employerCentavos: c.sssEr + c.sssEc + c.philhealthEr + c.pagibigEr,
    taxableCentavos: taxable,
    taxCentavos: tax,
    sssEeCentavos: c.sssEe,
    philhealthEeCentavos: c.philhealthEe,
    pagibigEeCentavos: c.pagibigEe,
    basicCentavos,
    benefitsCentavos: 0,
    compensationCentavos: compensation,
    contributions: c,
    daily,
    missingRateDates,
    warnings,
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function contributions(input: RegularInput, compensation: number, basic: number) {
  const zero = { sssEe: 0, sssEr: 0, sssEc: 0, philhealthEe: 0, philhealthEr: 0, pagibigEe: 0, pagibigEr: 0 };
  const t = input.tables;
  if (input.contributionMode === "none") return zero;
  if (input.contributionMode === "half") {
    if (!compensation) return zero;
    const s = sssShares(t.sss, compensation * 2);
    const p = philhealthShares(t.philhealth, basic * 2);
    const g = pagibigShares(t.pagibig, compensation * 2);
    const half = (n: number) => roundHalfUp(BigInt(n), BigInt(2));
    return {
      sssEe: half(s.ee),
      sssEr: half(s.er),
      sssEc: half(s.ec),
      philhealthEe: half(p.ee),
      philhealthEr: half(p.er),
      pagibigEe: half(g.ee),
      pagibigEr: half(g.er),
    };
  }
  const e = input.earlierInMonth;
  const monthComp = e.compensationCentavos + compensation;
  const monthBasic = e.basicCentavos + basic;
  const s = sssShares(t.sss, monthComp);
  const p = philhealthShares(t.philhealth, monthBasic);
  const g = pagibigShares(t.pagibig, monthComp);
  return {
    sssEe: s.ee - e.sssEe,
    sssEr: s.er - e.sssEr,
    sssEc: s.ec - e.sssEc,
    philhealthEe: p.ee - e.philhealthEe,
    philhealthEr: p.er - e.philhealthEr,
    pagibigEe: g.ee - e.pagibigEe,
    pagibigEr: g.er - e.pagibigEr,
  };
}

/** One-twelfth of the basic pay earned in the year, with the ₱90,000 benefits exemption applied. */
export function computeThirteenthMonth(input: ThirteenthInput): PayslipResult {
  const amount = roundHalfUp(BigInt(input.soFar.basicCentavos), BigInt(12));
  const exemptLeft = Math.max(0, input.exemptionCentavos - input.soFar.benefitsCentavos);
  const taxablePart = Math.max(0, amount - exemptLeft);
  const lines: Line[] = amount
    ? [
        {
          section: "earning",
          code: "thirteenth_month",
          label: `13th-month pay ${input.year}`,
          quantity: null,
          unit: null,
          amountCentavos: amount,
          taxable: taxablePart > 0,
        },
      ]
    : [];
  if (taxablePart) {
    lines.push({
      section: "info",
      code: "thirteenth_taxable",
      label: "Part above the ₱90,000 exemption, taxed in the year-end adjustment",
      quantity: null,
      unit: null,
      amountCentavos: taxablePart,
      taxable: true,
    });
  }
  return {
    lines,
    grossCentavos: amount,
    deductionsCentavos: 0,
    netCentavos: amount,
    employerCentavos: 0,
    taxableCentavos: taxablePart,
    taxCentavos: 0,
    sssEeCentavos: 0,
    philhealthEeCentavos: 0,
    pagibigEeCentavos: 0,
    basicCentavos: 0,
    benefitsCentavos: amount,
    compensationCentavos: 0,
    contributions: { sssEe: 0, sssEr: 0, sssEc: 0, philhealthEe: 0, philhealthEr: 0, pagibigEe: 0, pagibigEr: 0 },
    daily: [],
    missingRateDates: [],
    warnings: amount ? [] : ["No basic pay this year, so no 13th-month pay."],
  };
}
