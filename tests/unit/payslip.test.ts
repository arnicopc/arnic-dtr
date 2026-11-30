import { describe, expect, it } from "vitest";
import { wallTime } from "@/server/timesheets/dates";
import { scheduleFor, type DayPattern, type ScheduleTemplate } from "@/server/timesheets/schedule";
import { computeTimesheet, type HolidayKind, type LeaveOnDay, type Shift } from "@/server/timesheets/compute";
import {
  computeRegularPayslip,
  computeThirteenthMonth,
  NOTHING_EARLIER,
  type RegularInput,
} from "@/server/payroll/payslip";
import {
  SEED_PAGIBIG,
  SEED_PHILHEALTH,
  SEED_RULES,
  SEED_SSS,
  SEED_WITHHOLDING_ANNUAL,
  SEED_WITHHOLDING_SEMI,
} from "@/server/payroll/seed-tables";

const TZ = "Asia/Manila";
const P = (pesos: number) => Math.round(pesos * 100);
const t = (d: string, time: string) => wallTime(d, time, TZ);
const work = (start = "08:00", end = "17:00"): DayPattern => ({
  isRestDay: false,
  startTime: start,
  endTime: end,
  breakMinutes: 60,
  breakStart: null,
});
const DAY_SHIFT: ScheduleTemplate = {
  id: "day",
  name: "Day",
  days: new Map([1, 2, 3, 4, 5, 6].map((w) => [w, work()])),
};
/** 1–15 November 2026: Sundays are the 1st, 8th and 15th, so there are 12 work days. */
const PERIOD = { startsOn: "2026-11-01", endsOn: "2026-11-15", payDate: "2026-11-13" };
const WORK_DAYS = ["02", "03", "04", "05", "06", "07", "09", "10", "11", "12", "13", "14"].map((d) => `2026-11-${d}`);

let n = 0;
const shift = (date: string, inT: string, outT: string, outDate = date): Shift => ({
  inAt: t(date, inT),
  outAt: t(outDate, outT),
  inEventId: `i${++n}`,
  outEventId: `o${n}`,
});

function days(opts: {
  shifts?: Shift[];
  holidays?: Record<string, { kind: HolidayKind; name: string }[]>;
  overtime?: [Date, Date][];
  leave?: Record<string, LeaveOnDay>;
  payUnworkedRegularHolidays?: boolean;
}) {
  const src = {
    templates: new Map([["day", DAY_SHIFT]]),
    assignments: [{ scheduleId: "day", effectiveFrom: "2026-01-01" }],
    overrides: new Map(),
  };
  return computeTimesheet({
    timeZone: TZ,
    from: PERIOD.startsOn,
    to: PERIOD.endsOn,
    now: t("2026-12-01", "12:00"),
    scheduleFor: (d) => scheduleFor(src, d),
    holidaysOn: (d) => opts.holidays?.[d] ?? [],
    shifts: opts.shifts ?? WORK_DAYS.map((d) => shift(d, "08:00", "17:00")),
    approvedOvertime: (opts.overtime ?? []).map(([s, e], i) => ({ id: `ot${i}`, startsAt: s, endsAt: e })),
    pendingOvertimeDates: new Set(),
    leaveOn: (d) => opts.leave?.[d] ?? null,
    settings: {
      lateGraceMin: 0,
      otBlockMin: 1,
      payUnworkedSpecialDays: false,
      payUnworkedRegularHolidays: opts.payUnworkedRegularHolidays ?? true,
      maxOpenShiftH: 16,
    },
  });
}

function input(over: Partial<RegularInput> = {}): RegularInput {
  return {
    period: PERIOD,
    profile: { taxStatus: "regular", dateHired: "2020-01-01", dateSeparated: null },
    rates: [{ effectiveFrom: "2020-01-01", dailyRateCentavos: P(695) }],
    days: days({}),
    rules: SEED_RULES,
    tables: {
      sss: SEED_SSS,
      philhealth: SEED_PHILHEALTH,
      pagibig: SEED_PAGIBIG,
      semiMonthly: SEED_WITHHOLDING_SEMI,
      annual: SEED_WITHHOLDING_ANNUAL,
    },
    contributionMode: "half",
    earlierInMonth: NOTHING_EARLIER,
    adjustments: [],
    deductions: [],
    yearEnd: null,
    ...over,
  };
}
const line = (r: ReturnType<typeof computeRegularPayslip>, code: string) => r.lines.filter((l) => l.code === code);
const amount = (r: ReturnType<typeof computeRegularPayslip>, code: string) =>
  line(r, code).reduce((s, l) => s + l.amountCentavos, 0);

describe("regular payslip", () => {
  it("a full period: 12 days of basic pay and half of the month's contributions", () => {
    const r = computeRegularPayslip(input());
    expect(line(r, "basic")).toMatchObject([{ quantity: 12, unit: "days", amountCentavos: P(8340) }]);
    // Projected month ₱16,680: SSS credit ₱16,500, PhilHealth on ₱16,680, Pag-IBIG capped at ₱10,000.
    expect(amount(r, "sss_ee")).toBe(P(412.5));
    expect(amount(r, "philhealth_ee")).toBe(P(208.5));
    expect(amount(r, "pagibig_ee")).toBe(P(100));
    expect(amount(r, "sss_er")).toBe(P(825 + 15));
    expect(r).toMatchObject({
      grossCentavos: P(8340),
      taxCentavos: 0,
      taxableCentavos: P(7619),
      netCentavos: P(7619),
      basicCentavos: P(8340),
    });
    expect(line(r, "sss_ee")[0].label).toBe("SSS employee (½ month)");
  });

  it("deducts lateness and undertime by the minute", () => {
    const shifts = WORK_DAYS.map((d) => (d === "2026-11-02" ? shift(d, "08:12", "16:45") : shift(d, "08:00", "17:00")));
    const r = computeRegularPayslip(input({ days: days({ shifts }) }));
    expect(line(r, "late")).toMatchObject([{ quantity: 12, unit: "minutes", amountCentavos: 1738 }]);
    expect(line(r, "undertime")).toMatchObject([{ quantity: 15, amountCentavos: 2172 }]);
    expect(r.basicCentavos).toBe(P(8340) - 1738 - 2172);
  });

  it("splits basic pay at a mid-period raise (spec scenario)", () => {
    const r = computeRegularPayslip(
      input({
        rates: [
          { effectiveFrom: "2020-01-01", dailyRateCentavos: P(695) },
          { effectiveFrom: "2026-11-08", dailyRateCentavos: P(720) },
        ],
      }),
    );
    expect(line(r, "basic").map((l) => [l.label, l.quantity, l.amountCentavos])).toEqual([
      ["Basic pay at ₱695.00 a day", 6, P(4170)],
      ["Basic pay at ₱720.00 a day", 6, P(4320)],
    ]);
  });

  it("pays approved overtime at 125% and night hours at 10% more", () => {
    const shifts = WORK_DAYS.map((d) => (d === "2026-11-04" ? shift(d, "08:00", "23:00") : shift(d, "08:00", "17:00")));
    const r = computeRegularPayslip(
      input({ days: days({ shifts, overtime: [[t("2026-11-04", "17:00"), t("2026-11-04", "23:00")]] }) }),
    );
    expect(line(r, "ot_ordinary")).toMatchObject([
      { label: "Overtime (125%)", quantity: 6, amountCentavos: lineAmountCheck(69500, 360, 12500) },
    ]);
    expect(line(r, "night")).toMatchObject([
      { quantity: 1, amountCentavos: Math.round((69500 * 60 * 12500 * 1000) / 48e9) },
    ]);
  });

  it("worked regular holiday: basic plus a 100% premium; unworked: holiday pay if eligible", () => {
    const holidays = { "2026-11-03": [{ kind: "regular" as const, name: "Holiday" }] };
    const worked = computeRegularPayslip(input({ days: days({ holidays }) }));
    expect(line(worked, "premium_regular")).toMatchObject([
      { label: "Regular holiday premium", quantity: 8, amountCentavos: P(695) },
    ]);
    const shifts = WORK_DAYS.filter((d) => d !== "2026-11-03").map((d) => shift(d, "08:00", "17:00"));
    const unworked = computeRegularPayslip(input({ days: days({ holidays, shifts }) }));
    expect(line(unworked, "holiday_unworked")).toMatchObject([{ quantity: 1, amountCentavos: P(695) }]);
    expect(line(unworked, "basic")[0].quantity).toBe(11);
    // Absent on Monday the 2nd, the work day before the holiday: no holiday pay.
    const absentMonday = WORK_DAYS.filter((d) => d !== "2026-11-02" && d !== "2026-11-03").map((d) =>
      shift(d, "08:00", "17:00"),
    );
    const ineligible = computeRegularPayslip(input({ days: days({ holidays, shifts: absentMonday }) }));
    expect(line(ineligible, "holiday_unworked")).toEqual([]);
    expect(line(ineligible, "basic")[0].quantity).toBe(10);
  });

  it("with the company setting off, a worked regular holiday still pays double and an unworked one pays nothing", () => {
    const holidays = { "2026-11-03": [{ kind: "regular" as const, name: "Holiday" }] };
    const worked = computeRegularPayslip(input({ days: days({ holidays, payUnworkedRegularHolidays: false }) }));
    expect(amount(worked, "premium_regular")).toBe(P(695));
    expect(line(worked, "basic")[0].quantity).toBe(12);
    const shifts = WORK_DAYS.filter((d) => d !== "2026-11-03").map((d) => shift(d, "08:00", "17:00"));
    const unworked = computeRegularPayslip(
      input({ days: days({ holidays, shifts, payUnworkedRegularHolidays: false }) }),
    );
    expect(line(unworked, "holiday_unworked")).toEqual([]);
    expect(unworked.grossCentavos).toBe(P(695 * 11));
  });

  it("special non-working day worked: 30% premium (spec scenario); rest day worked with approval: 130%", () => {
    const special = computeRegularPayslip(
      input({ days: days({ holidays: { "2026-11-02": [{ kind: "special_non_working", name: "Special" }] } }) }),
    );
    expect(amount(special, "premium_special")).toBe(P(208.5));
    const sunday = "2026-11-08";
    const rest = computeRegularPayslip(
      input({
        days: days({
          shifts: [...WORK_DAYS, sunday].map((d) => shift(d, "08:00", "17:00")),
          overtime: [[t(sunday, "08:00"), t(sunday, "17:00")]],
        }),
      }),
    );
    expect(line(rest, "rest_rest_day")).toMatchObject([
      { label: "Work on rest day (130%)", quantity: 8, amountCentavos: P(903.5) },
    ]);
  });

  it("half-day paid leave pays half a day and the worked half as basic", () => {
    const leave = { "2026-11-05": { type: "sil", label: "SIL", paid: true, portion: "half" as const } };
    const shifts = WORK_DAYS.map((d) => (d === "2026-11-05" ? shift(d, "13:00", "17:00") : shift(d, "08:00", "17:00")));
    const r = computeRegularPayslip(input({ days: days({ shifts, leave }) }));
    expect(line(r, "leave")).toMatchObject([{ quantity: 0.5, amountCentavos: P(347.5) }]);
    expect(line(r, "basic")).toMatchObject([{ quantity: 11.5, amountCentavos: P(7992.5) }]);
  });

  it("settles the month in the second payroll, including a refund when the first half over-deducted (spec scenario)", () => {
    const first = computeRegularPayslip(input());
    const earlier = {
      compensationCentavos: first.compensationCentavos,
      basicCentavos: first.basicCentavos,
      ...first.contributions,
    };
    const second = computeRegularPayslip(input({ contributionMode: "settle", earlierInMonth: earlier }));
    // Whole month ₱16,680 actual: the same as projected, so the second half equals the first.
    expect(second.contributions).toEqual(first.contributions);
    expect(line(second, "sss_ee")[0].label).toBe("SSS employee (rest of the month)");

    const shortDays = days({ shifts: [shift("2026-11-02", "08:00", "17:00")] });
    const short = computeRegularPayslip(
      input({ contributionMode: "settle", earlierInMonth: earlier, days: shortDays }),
    );
    // Month ₱8,340 + ₱695 = ₱9,035: SSS credit ₱9,000 → ₱450 for the month, ₱412.50 already taken.
    expect(amount(short, "sss_ee")).toBe(P(37.5));
    // PhilHealth floor ₱10,000 → ₱250 for the month, ₱208.50 taken. Pag-IBIG 2% of ₱9,035 = ₱180.70, ₱100 taken.
    expect(amount(short, "philhealth_ee")).toBe(P(41.5));
    expect(amount(short, "pagibig_ee")).toBe(P(80.7));

    const overTaken = { ...earlier, sssEe: P(500) };
    const refund = computeRegularPayslip(
      input({ contributionMode: "settle", earlierInMonth: overTaken, days: shortDays }),
    );
    expect(amount(refund, "sss_ee")).toBe(P(-50));
  });

  it("all contributions in the second payroll when not splitting", () => {
    const r = computeRegularPayslip(input({ contributionMode: "none" }));
    expect(r.contributions).toEqual({
      sssEe: 0,
      sssEr: 0,
      sssEc: 0,
      philhealthEe: 0,
      philhealthEr: 0,
      pagibigEe: 0,
      pagibigEr: 0,
    });
  });

  it("withholds tax above the threshold, and none for minimum wage earners", () => {
    const rates = [{ effectiveFrom: "2020-01-01", dailyRateCentavos: P(2000) }];
    const r = computeRegularPayslip(input({ rates }));
    // ₱24,000 − (₱875 SSS + ₱600 PhilHealth + ₱100 Pag-IBIG) = ₱22,425 → ₱937.50 + 20% of ₱5,758.
    expect(r.taxableCentavos).toBe(P(22425));
    expect(r.taxCentavos).toBe(P(2089.1));
    const mwe = computeRegularPayslip(
      input({ rates, profile: { taxStatus: "minimum_wage", dateHired: "2020-01-01", dateSeparated: null } }),
    );
    expect(mwe.taxCentavos).toBe(0);
    const mweAllowance = computeRegularPayslip(
      input({
        rates,
        profile: { taxStatus: "minimum_wage", dateHired: "2020-01-01", dateSeparated: null },
        adjustments: [{ id: "a", direction: "earning", taxable: true, description: "Bonus", amountCentavos: P(20000) }],
      }),
    );
    expect(mweAllowance.taxableCentavos).toBe(P(20000));
  });

  it("allowances and adjustments: non-taxable ones change neither taxable pay nor contributions", () => {
    const base = computeRegularPayslip(input());
    const rice = computeRegularPayslip(
      input({
        adjustments: [
          { id: "a1", direction: "earning", taxable: false, description: "Rice allowance", amountCentavos: P(500) },
        ],
      }),
    );
    expect(rice.grossCentavos).toBe(base.grossCentavos + P(500));
    expect(rice.taxableCentavos).toBe(base.taxableCentavos);
    expect(rice.contributions).toEqual(base.contributions);
    expect(line(rice, "adjustment")).toMatchObject([{ label: "Rice allowance", adjustmentId: "a1" }]);
    const deduction = computeRegularPayslip(
      input({
        adjustments: [
          { id: "a2", direction: "deduction", taxable: false, description: "Uniform", amountCentavos: P(300) },
        ],
      }),
    );
    expect(deduction.netCentavos).toBe(base.netCentavos - P(300));
  });

  it("deducts loans up to the balance (spec scenario) and warns when net goes negative", () => {
    const r = computeRegularPayslip(
      input({
        deductions: [{ id: "d1", description: "Cash advance", perPeriodCentavos: P(500), balanceCentavos: P(300) }],
      }),
    );
    expect(line(r, "loan")).toMatchObject([
      { amountCentavos: P(300), recurringDeductionId: "d1", label: "Cash advance (balance after: ₱0.00)" },
    ]);
    const huge = computeRegularPayslip(
      input({ deductions: [{ id: "d2", description: "Loan", perPeriodCentavos: P(9000), balanceCentavos: P(9000) }] }),
    );
    expect(huge.netCentavos).toBeLessThan(0);
    expect(huge.warnings[0]).toMatch(/Deductions are more than earnings/);
  });

  it("annualises the tax in the year's last payslip, refunding over-withholding", () => {
    const r = computeRegularPayslip(
      input({ yearEnd: { taxableCentavos: P(300000), taxCentavos: P(10000), basicCentavos: 0, benefitsCentavos: 0 } }),
    );
    // Annual taxable ₱307,619 → 15% of ₱57,619 = ₱8,642.85 due; ₱10,000 withheld → ₱1,357.15 refund.
    expect(line(r, "tax_year_end")).toMatchObject([{ label: "Year-end tax refund", amountCentavos: P(-1357.15) }]);
    expect(r.taxCentavos).toBe(P(-1357.15));
    expect(r.netCentavos).toBe(P(7619) + P(1357.15));
  });

  it("annualises a shortfall: more tax is withheld in the year's last payslip", () => {
    const r = computeRegularPayslip(
      input({ yearEnd: { taxableCentavos: P(400000), taxCentavos: P(15000), basicCentavos: 0, benefitsCentavos: 0 } }),
    );
    // Annual taxable ₱407,619 → ₱22,500 + 20% of ₱7,619 = ₱24,023.80 due; ₱15,000 withheld → ₱9,023.80 more.
    expect(line(r, "tax_year_end")).toMatchObject([{ label: "Year-end tax adjustment", amountCentavos: P(9023.8) }]);
    expect(r.netCentavos).toBe(P(7619) - P(9023.8));
  });

  it("pays only employed days, and reports days with no rate", () => {
    const hired = computeRegularPayslip(
      input({ profile: { taxStatus: "regular", dateHired: "2026-11-09", dateSeparated: null } }),
    );
    expect(line(hired, "basic")[0].quantity).toBe(6);
    const noRate = computeRegularPayslip(
      input({ rates: [{ effectiveFrom: "2026-11-10", dailyRateCentavos: P(695) }] }),
    );
    expect(noRate.missingRateDates).toEqual([
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-07",
      "2026-11-09",
    ]);
  });
});

describe("13th-month pay", () => {
  it("is one-twelfth of the year's basic pay (spec scenario), with the ₱90,000 exemption", () => {
    expect(
      computeThirteenthMonth({
        year: 2026,
        soFar: { basicCentavos: P(75000), benefitsCentavos: 0, taxableCentavos: 0, taxCentavos: 0 },
        exemptionCentavos: P(90000),
      }),
    ).toMatchObject({
      grossCentavos: P(6250),
      netCentavos: P(6250),
      taxableCentavos: 0,
      benefitsCentavos: P(6250),
    });
    // Left in June after earning ₱40,000 basic pay: one-twelfth of what was earned, so pro rata.
    expect(
      computeThirteenthMonth({
        year: 2026,
        soFar: { basicCentavos: P(40000), benefitsCentavos: 0, taxableCentavos: 0, taxCentavos: 0 },
        exemptionCentavos: P(90000),
      }).grossCentavos,
    ).toBe(P(3333.33));
    const over = computeThirteenthMonth({
      year: 2026,
      soFar: { basicCentavos: P(75000), benefitsCentavos: P(88000), taxableCentavos: 0, taxCentavos: 0 },
      exemptionCentavos: P(90000),
    });
    expect(over.taxableCentavos).toBe(P(4250));
  });
});

function lineAmountCheck(rate: number, minutes: number, bp: number) {
  return Math.round((rate * minutes * bp) / 4.8e6);
}
