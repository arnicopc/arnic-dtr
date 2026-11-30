import { and, eq, gte, lte, ne, sql } from "drizzle-orm";
import type { DbOrTx } from "../db";
import { payrollRuns, payslips } from "../db/schema";
import { currentOpening } from "../services/opening-balances";
import type { LocalDate } from "../timesheets/dates";

export type YearToDate = {
  grossCentavos: number;
  taxableCentavos: number;
  taxCentavos: number;
  sssEeCentavos: number;
  philhealthEeCentavos: number;
  pagibigEeCentavos: number;
  basicCentavos: number;
  benefitsCentavos: number;
};

/**
 * Year-to-date figures: the totals entered for before go-live plus every released payslip paid in the year.
 * Worked out when read, never stored, so a release updates them with nothing else to do.
 */
export async function yearToDate(
  conn: DbOrTx,
  userId: string,
  year: number,
  opts: { throughPayDate?: LocalDate; excludeRunId?: string } = {},
): Promise<YearToDate> {
  const opening = await currentOpening(conn, userId, year);
  const [released] = await conn
    .select({
      gross: sql<string>`coalesce(sum(${payslips.grossCentavos}), 0)`,
      taxable: sql<string>`coalesce(sum(${payslips.taxableCentavos}), 0)`,
      tax: sql<string>`coalesce(sum(${payslips.taxCentavos}), 0)`,
      sss: sql<string>`coalesce(sum(${payslips.sssEeCentavos}), 0)`,
      ph: sql<string>`coalesce(sum(${payslips.philhealthEeCentavos}), 0)`,
      pi: sql<string>`coalesce(sum(${payslips.pagibigEeCentavos}), 0)`,
      basic: sql<string>`coalesce(sum(${payslips.basicCentavos}), 0)`,
      benefits: sql<string>`coalesce(sum(${payslips.benefitsCentavos}), 0)`,
    })
    .from(payslips)
    .innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId))
    .where(
      and(
        eq(payslips.userId, userId),
        eq(payrollRuns.status, "released"),
        gte(payrollRuns.payDate, `${year}-01-01`),
        lte(payrollRuns.payDate, opts.throughPayDate ?? `${year}-12-31`),
        opts.excludeRunId ? ne(payrollRuns.id, opts.excludeRunId) : undefined,
      ),
    );
  const o = opening;
  return {
    grossCentavos: (o?.grossCentavos ?? 0) + Number(released.gross),
    taxableCentavos: (o?.taxableCentavos ?? 0) + Number(released.taxable),
    taxCentavos: (o?.taxWithheldCentavos ?? 0) + Number(released.tax),
    sssEeCentavos: (o?.sssEeCentavos ?? 0) + Number(released.sss),
    philhealthEeCentavos: (o?.philhealthEeCentavos ?? 0) + Number(released.ph),
    pagibigEeCentavos: (o?.pagibigEeCentavos ?? 0) + Number(released.pi),
    basicCentavos: (o?.basicFor13thCentavos ?? 0) + Number(released.basic),
    benefitsCentavos: (o?.nontaxableBenefitsCentavos ?? 0) + Number(released.benefits),
  };
}
