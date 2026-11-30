import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DAY_TYPES,
  dayTypeOf,
  lineAmount,
  nightAmount,
  pagibigShares,
  philhealthShares,
  roundHalfUp,
  ruleSetSchema,
  sssShares,
  STATUTORY_SCHEMAS,
  withholdingTax,
  type DayType,
} from "@/server/payroll/statutory";
import {
  SEED_PAGIBIG,
  SEED_PHILHEALTH,
  SEED_RULES,
  SEED_SSS,
  SEED_STATUTORY,
  SEED_WITHHOLDING_ANNUAL,
  SEED_WITHHOLDING_SEMI,
} from "@/server/payroll/seed-tables";

const P = (pesos: number) => Math.round(pesos * 100);

describe("rounding", () => {
  it("rounds halves up, once", () => {
    expect(roundHalfUp(BigInt(5), BigInt(2))).toBe(3);
    expect(roundHalfUp(BigInt(4), BigInt(2))).toBe(2);
    expect(roundHalfUp(BigInt(14), BigInt(10))).toBe(1);
    expect(roundHalfUp(BigInt(15), BigInt(10))).toBe(2);
    expect(roundHalfUp(-BigInt(15), BigInt(10))).toBe(-2);
  });
});

describe("premium pay (seeded rules)", () => {
  // ₱600 a day = ₱1.25 a minute; 60 minutes at each row's first-8-hours and overtime multiplier.
  const expected: Record<DayType, [number, number]> = {
    ordinary: [75, 93.75],
    rest_day: [97.5, 126.75],
    special: [97.5, 126.75],
    special_rest: [112.5, 146.25],
    regular: [150, 195],
    regular_rest: [195, 253.5],
    double: [225, 292.5],
    double_rest: [292.5, 380.25],
  };
  for (const d of DAY_TYPES) {
    it(`${d}: first 8 hours and overtime`, () => {
      const m = SEED_RULES.multipliersBp[d];
      expect(lineAmount(P(600), 60, m.regular)).toBe(P(expected[d][0]));
      expect(lineAmount(P(600), 60, m.overtime)).toBe(P(expected[d][1]));
    });
  }

  it("night overtime on a regular holiday (spec scenario)", () => {
    const m = SEED_RULES.multipliersBp.regular.overtime;
    expect(lineAmount(P(600), 60, m)).toBe(P(195));
    expect(nightAmount(P(600), 60, m, SEED_RULES.nightDiffBp)).toBe(P(19.5));
  });

  it("special-day premium on a worked 8-hour day (spec scenario)", () => {
    expect(lineAmount(P(695), 480, SEED_RULES.multipliersBp.special.regular - 10000)).toBe(P(208.5));
  });

  it("the payslip example: overtime, night differential and lateness on a ₱695 rate", () => {
    expect(lineAmount(P(695), 390, 12500)).toBe(P(705.86));
    expect(nightAmount(P(695), 240, 10000, 1000)).toBe(P(34.75));
    expect(lineAmount(P(695), 22, 10000)).toBe(P(31.85));
  });

  it("maps holidays and rest days to multiplier rows", () => {
    expect(dayTypeOf("none", false)).toBe("ordinary");
    expect(dayTypeOf("special_working", true)).toBe("rest_day");
    expect(dayTypeOf("special_non_working", true)).toBe("special_rest");
    expect(dayTypeOf("regular", true)).toBe("regular_rest");
    expect(dayTypeOf("double_regular", false)).toBe("double");
  });
});

describe("SSS", () => {
  const cases: [number, number, number, number, number][] = [
    // monthly pay, salary credit, employee, employer, EC
    [3000, 5000, 250, 500, 10],
    [5249.99, 5000, 250, 500, 10],
    [5250, 5500, 275, 550, 10],
    [14749.99, 14500, 725, 1450, 10],
    [14750, 15000, 750, 1500, 30],
    [18500, 18500, 925, 1850, 30],
    [18925.72, 19000, 950, 1900, 30],
    [34749.99, 34500, 1725, 3450, 30],
    [34750, 35000, 1750, 3500, 30],
    [100000, 35000, 1750, 3500, 30],
  ];
  for (const [pay, msc, ee, er, ec] of cases) {
    it(`₱${pay} a month`, () => {
      expect(sssShares(SEED_SSS, P(pay))).toEqual({ mscCentavos: P(msc), ee: P(ee), er: P(er), ec: P(ec) });
    });
  }
  it("nothing for a month with no pay", () => {
    expect(sssShares(SEED_SSS, 0)).toEqual({ mscCentavos: 0, ee: 0, er: 0, ec: 0 });
  });
});

describe("PhilHealth", () => {
  it("applies the floor, the ceiling and an equal split", () => {
    expect(philhealthShares(SEED_PHILHEALTH, P(8000))).toMatchObject({
      baseCentavos: P(10000),
      ee: P(250),
      er: P(250),
    });
    expect(philhealthShares(SEED_PHILHEALTH, P(18500))).toMatchObject({ premium: P(925), ee: P(462.5), er: P(462.5) });
    expect(philhealthShares(SEED_PHILHEALTH, P(16616.3))).toMatchObject({
      premium: P(830.82),
      ee: P(415.41),
      er: P(415.41),
    });
    expect(philhealthShares(SEED_PHILHEALTH, P(150000))).toMatchObject({
      baseCentavos: P(100000),
      ee: P(2500),
      er: P(2500),
    });
    expect(philhealthShares(SEED_PHILHEALTH, P(16616.5)).premium).toBe(P(830.83));
    const odd = philhealthShares(SEED_PHILHEALTH, P(16616.5));
    expect(odd.ee + odd.er).toBe(odd.premium);
  });
});

describe("Pag-IBIG", () => {
  it("1% for the employee at ₱1,500 or less, 2% above, capped at ₱10,000", () => {
    expect(pagibigShares(SEED_PAGIBIG, P(1500))).toEqual({ ee: P(15), er: P(30) });
    expect(pagibigShares(SEED_PAGIBIG, P(1500.01))).toEqual({ ee: P(30), er: P(30) });
    expect(pagibigShares(SEED_PAGIBIG, P(8000))).toEqual({ ee: P(160), er: P(160) });
    expect(pagibigShares(SEED_PAGIBIG, P(18500))).toEqual({ ee: P(200), er: P(200) });
  });
});

describe("withholding tax", () => {
  const semi: [number, number][] = [
    [0, 0],
    [9462.86, 0],
    [10417, 0],
    [10418, 0.15],
    [16667, 937.5],
    [20000, 1604.1],
    [33333, 4270.7],
    [83333, 16770.7],
    [333333, 91770.7],
    [400000, 115104.15],
  ];
  for (const [taxable, tax] of semi) {
    it(`semi-monthly: ₱${taxable}`, () => expect(withholdingTax(SEED_WITHHOLDING_SEMI, P(taxable))).toBe(P(tax)));
  }
  const annual: [number, number][] = [
    [250000, 0],
    [400000, 22500],
    [800000, 102500],
    [2000000, 402500],
    [8000000, 2202500],
    [9000000, 2552500],
  ];
  for (const [taxable, tax] of annual) {
    it(`annual: ₱${taxable}`, () => expect(withholdingTax(SEED_WITHHOLDING_ANNUAL, P(taxable))).toBe(P(tax)));
  }
  it("each table is continuous at its bracket boundaries", () => {
    for (const table of [SEED_WITHHOLDING_SEMI, SEED_WITHHOLDING_ANNUAL]) {
      for (let i = 1; i < table.brackets.length; i++) {
        const prev = table.brackets[i - 1];
        const at = table.brackets[i].overCentavos;
        const fromPrev =
          prev.baseCentavos + roundHalfUp(BigInt(at - prev.overCentavos) * BigInt(prev.rateBp), BigInt(10_000));
        expect(Math.abs(fromPrev - table.brackets[i].baseCentavos)).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("seeded versions", () => {
  it("are valid and match the migration exactly", () => {
    expect(ruleSetSchema.parse(SEED_RULES)).toEqual(SEED_RULES);
    for (const [kind, table] of Object.entries(SEED_STATUTORY)) {
      expect(STATUTORY_SCHEMAS[kind as keyof typeof STATUTORY_SCHEMAS].parse(table)).toEqual(table);
    }
    const sql = readFileSync("drizzle/0007_pay_tables_seed_and_locks.sql", "utf8");
    const json = [...sql.matchAll(/'(\{.*?\})'::jsonb/g)].map((m) => JSON.parse(m[1]));
    expect(json).toEqual([SEED_RULES, ...Object.values(SEED_STATUTORY)]);
  });
});
