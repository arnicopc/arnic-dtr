import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAY_SCHEDULE,
  isCoverageStart,
  moveToBankingDay,
  periodContaining,
  periodsBetween,
  periodsPaidInMonthOf,
  scheduleProblems,
  type PaySchedule,
} from "@/server/payroll/periods";

const LAG: PaySchedule = {
  payrolls: [
    { start: { day: 26, previousMonth: true }, end: { day: 10, previousMonth: false }, payDay: 15 },
    { start: { day: 11, previousMonth: false }, end: { day: 25, previousMonth: false }, payDay: "end" },
  ],
  moveOffNonBankingDays: true,
};
const ctx = (
  versions = [{ effectiveFrom: "2000-01-01", schedule: DEFAULT_PAY_SCHEDULE }],
  holidays: string[] = [],
  overrides: [string, string][] = [],
) => ({
  versions,
  payDateOverrides: new Map(overrides),
  nonBankingHolidays: new Set(holidays),
});

describe("pay schedule", () => {
  it("the default and a lag schedule are valid", () => {
    expect(scheduleProblems(DEFAULT_PAY_SCHEDULE)).toEqual([]);
    expect(scheduleProblems(LAG)).toEqual([]);
  });

  it("names gaps, overlaps and early pay dates (spec scenario)", () => {
    const gap: PaySchedule = {
      ...DEFAULT_PAY_SCHEDULE,
      payrolls: [
        DEFAULT_PAY_SCHEDULE.payrolls[0],
        { ...DEFAULT_PAY_SCHEDULE.payrolls[1], start: { day: 17, previousMonth: false } },
      ],
    };
    expect(scheduleProblems(gap)).toContain("The 16th of the month isn't covered.");
    const overlap: PaySchedule = {
      ...DEFAULT_PAY_SCHEDULE,
      payrolls: [
        { ...DEFAULT_PAY_SCHEDULE.payrolls[0], end: { day: 16, previousMonth: false } },
        DEFAULT_PAY_SCHEDULE.payrolls[1],
      ],
    };
    expect(scheduleProblems(overlap)).toContain("The 16th of the month is covered twice.");
    const early: PaySchedule = {
      ...DEFAULT_PAY_SCHEDULE,
      payrolls: [{ ...DEFAULT_PAY_SCHEDULE.payrolls[0], payDay: 10 }, DEFAULT_PAY_SCHEDULE.payrolls[1]],
    };
    expect(scheduleProblems(early)).toContain("A payroll can't be paid before the end of the days it covers.");
  });

  it("default periods in February 2027, with the pay date moved off Sunday the 28th (spec scenario)", () => {
    expect(periodsBetween(ctx(), "2027-02-01", "2027-02-28").map((p) => [p.startsOn, p.endsOn, p.payDate])).toEqual([
      ["2027-02-01", "2027-02-15", "2027-02-15"],
      ["2027-02-16", "2027-02-28", "2027-02-26"],
    ]);
  });

  it("moves pay dates off weekends and national holidays", () => {
    expect(moveToBankingDay("2026-11-15", new Set())).toBe("2026-11-13");
    expect(moveToBankingDay("2026-12-31", new Set(["2026-12-31", "2026-12-30"]))).toBe("2026-12-29");
    const p = periodContaining(ctx(undefined, ["2026-11-13"]), "2026-11-10")!;
    expect(p.payDate).toBe("2026-11-12");
  });

  it("covers the lag schedule's December payrolls (spec scenario)", () => {
    const p = periodsBetween(ctx([{ effectiveFrom: "2000-01-01", schedule: LAG }]), "2026-12-01", "2026-12-25");
    expect(p.map((x) => [x.startsOn, x.endsOn])).toEqual([
      ["2026-11-26", "2026-12-10"],
      ["2026-12-11", "2026-12-25"],
    ]);
  });

  it("a schedule change shortens the last old period into a one-time transition (spec scenario)", () => {
    const versions = [
      { effectiveFrom: "2000-01-01", schedule: DEFAULT_PAY_SCHEDULE },
      { effectiveFrom: "2026-12-26", schedule: LAG },
    ];
    expect(isCoverageStart(LAG, "2026-12-26")).toBe(true);
    expect(isCoverageStart(LAG, "2026-12-27")).toBe(false);
    const p = periodsBetween(ctx(versions), "2026-12-01", "2027-01-31");
    expect(p.map((x) => [x.startsOn, x.endsOn, x.transition])).toEqual([
      ["2026-12-01", "2026-12-15", false],
      ["2026-12-16", "2026-12-25", true],
      ["2026-12-26", "2027-01-10", false],
      ["2027-01-11", "2027-01-25", false],
      ["2027-01-26", "2027-02-10", false],
    ]);
  });

  it("applies a one-off pay date change to its period only", () => {
    const p = periodsBetween(ctx(undefined, [], [["2026-12-16", "2026-12-23"]]), "2026-12-01", "2026-12-31");
    expect(p.map((x) => [x.payDate, x.payDateChanged])).toEqual([
      ["2026-12-15", false],
      ["2026-12-23", true],
    ]);
  });

  it("finds the payrolls of the same month, in pay order", () => {
    const c = ctx();
    const second = periodContaining(c, "2026-11-20")!;
    expect(periodsPaidInMonthOf(c, second).map((p) => p.startsOn)).toEqual(["2026-11-01", "2026-11-16"]);
  });
});
