import type { PagibigTable, PhilhealthTable, RuleSet, SssTable, WithholdingTable } from "./statutory";

/**
 * Versions seeded by migration 0007. They are reference values to be confirmed by the accountant before the
 * first payroll run; a change is entered as a new version, never by editing these.
 */
export const SEED_EFFECTIVE_FROM = "2025-01-01";
export const SEED_NOTE = "Seeded reference values: to verify with the accountant before the first payroll run.";

export const SEED_RULES: RuleSet = {
  multipliersBp: {
    ordinary: { regular: 10000, overtime: 12500 },
    rest_day: { regular: 13000, overtime: 16900 },
    special: { regular: 13000, overtime: 16900 },
    special_rest: { regular: 15000, overtime: 19500 },
    regular: { regular: 20000, overtime: 26000 },
    regular_rest: { regular: 26000, overtime: 33800 },
    double: { regular: 30000, overtime: 39000 },
    double_rest: { regular: 39000, overtime: 50700 },
  },
  nightDiffBp: 1000,
  unworkedRegularHolidayBp: 10000,
  unworkedSpecialDayBp: 10000,
};

/** SSS 2025 schedule: 15% of the monthly salary credit (5% employee, 10% employer), ₱5,000–₱35,000. */
export const SEED_SSS: SssTable = {
  eeBp: 500,
  erBp: 1000,
  mscMinCentavos: 500_000,
  mscMaxCentavos: 3_500_000,
  mscStepCentavos: 50_000,
  ecLowCentavos: 1_000,
  ecHighCentavos: 3_000,
  ecThresholdCentavos: 1_500_000,
};

/** PhilHealth: 5% of basic monthly pay, shared equally, floor ₱10,000 and ceiling ₱100,000. */
export const SEED_PHILHEALTH: PhilhealthTable = { rateBp: 500, floorCentavos: 1_000_000, ceilingCentavos: 10_000_000 };

/** Pag-IBIG: 2% each on up to ₱10,000; the employee pays 1% at ₱1,500 or less. */
export const SEED_PAGIBIG: PagibigTable = {
  eeBp: 200,
  eeLowBp: 100,
  lowThresholdCentavos: 150_000,
  erBp: 200,
  capCentavos: 1_000_000,
};

/** BIR semi-monthly withholding table, TRAIN law, 2023 onward. */
export const SEED_WITHHOLDING_SEMI: WithholdingTable = {
  brackets: [
    { overCentavos: 0, baseCentavos: 0, rateBp: 0 },
    { overCentavos: 1_041_700, baseCentavos: 0, rateBp: 1500 },
    { overCentavos: 1_666_700, baseCentavos: 93_750, rateBp: 2000 },
    { overCentavos: 3_333_300, baseCentavos: 427_070, rateBp: 2500 },
    { overCentavos: 8_333_300, baseCentavos: 1_677_070, rateBp: 3000 },
    { overCentavos: 33_333_300, baseCentavos: 9_177_070, rateBp: 3500 },
  ],
};

/** BIR annual table, TRAIN law, 2023 onward, used for the year-end adjustment. */
export const SEED_WITHHOLDING_ANNUAL: WithholdingTable = {
  brackets: [
    { overCentavos: 0, baseCentavos: 0, rateBp: 0 },
    { overCentavos: 25_000_000, baseCentavos: 0, rateBp: 1500 },
    { overCentavos: 40_000_000, baseCentavos: 2_250_000, rateBp: 2000 },
    { overCentavos: 80_000_000, baseCentavos: 10_250_000, rateBp: 2500 },
    { overCentavos: 200_000_000, baseCentavos: 40_250_000, rateBp: 3000 },
    { overCentavos: 800_000_000, baseCentavos: 220_250_000, rateBp: 3500 },
  ],
};

export const SEED_STATUTORY = {
  sss: SEED_SSS,
  philhealth: SEED_PHILHEALTH,
  pagibig: SEED_PAGIBIG,
  withholding_semi_monthly: SEED_WITHHOLDING_SEMI,
  withholding_annual: SEED_WITHHOLDING_ANNUAL,
} as const;
