import { and, asc, desc, eq } from "drizzle-orm";
import { db } from "../db";
import { payrollRuns, payslipLines, payslips } from "../db/schema";
import { canAnywhere } from "../access";
import { fail } from "../errors";
import { yearToDate } from "../payroll/ytd";
import type { DayPay } from "../payroll/payslip";
import { accessOf, type ServiceCtx } from "./context";

export type PayslipEmployee = {
  employeeCode: string;
  fullName: string;
  departmentName: string | null;
  designation: string | null;
  workplaceName: string | null;
  taxStatus: "regular" | "minimum_wage";
  paymentMethod?: "cash" | "bank";
};

/**
 * One payslip with its lines and year-to-date figures. Employees see only their own, and only once released;
 * payroll staff see any. A missing or hidden payslip is reported as not found.
 */
export async function getPayslip(ctx: ServiceCtx, id: string) {
  const [row] = await db
    .select({ p: payslips, run: payrollRuns })
    .from(payslips)
    .innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId))
    .where(eq(payslips.id, id));
  if (!row) fail("NOT_FOUND", "Payslip not found.");
  const access = await accessOf(db, ctx);
  const staff =
    canAnywhere(access, "payroll.prepare") ||
    canAnywhere(access, "payroll.approve") ||
    canAnywhere(access, "payroll.employees");
  const own = row.p.userId === ctx.actor.id && row.run.status === "released";
  if (!own && !staff) fail("NOT_FOUND", "Payslip not found.");
  const lines = await db
    .select()
    .from(payslipLines)
    .where(eq(payslipLines.payslipId, id))
    .orderBy(asc(payslipLines.sort));
  const year = Number(row.run.payDate.slice(0, 4));
  const released = row.run.status === "released";
  const before = await yearToDate(db, row.p.userId, year, {
    throughPayDate: row.run.payDate,
    excludeRunId: row.run.id,
  });
  const ytd = {
    grossCentavos: before.grossCentavos + row.p.grossCentavos,
    taxCentavos: before.taxCentavos + row.p.taxCentavos,
    sssEeCentavos: before.sssEeCentavos + row.p.sssEeCentavos,
    philhealthEeCentavos: before.philhealthEeCentavos + row.p.philhealthEeCentavos,
    pagibigEeCentavos: before.pagibigEeCentavos + row.p.pagibigEeCentavos,
  };
  const inputs = row.p.inputs as {
    employee: PayslipEmployee;
    contributionMode?: "half" | "settle" | "none";
    dailyRates?: number[];
  };
  return {
    id: row.p.id,
    released,
    run: {
      id: row.run.id,
      kind: row.run.kind,
      status: row.run.status,
      startsOn: row.run.startsOn,
      endsOn: row.run.endsOn,
      payDate: row.run.payDate,
    },
    employee: inputs.employee,
    dailyRates: inputs.dailyRates ?? [],
    contributionMode: inputs.contributionMode ?? null,
    totals: {
      grossCentavos: row.p.grossCentavos,
      deductionsCentavos: row.p.deductionsCentavos,
      netCentavos: row.p.netCentavos,
      employerCentavos: row.p.employerCentavos,
      taxableCentavos: row.p.taxableCentavos,
    },
    lines: lines.map((l) => ({
      section: l.section,
      code: l.code,
      label: l.label,
      quantity: l.quantity,
      unit: l.unit,
      amountCentavos: l.amountCentavos,
    })),
    daily: row.p.daily as DayPay[],
    warnings: (row.p.warnings as string[]) ?? [],
    ytd,
  };
}

export type PayslipDetail = Awaited<ReturnType<typeof getPayslip>>;

/** The signed-in employee's released payslips, newest first. */
export async function myPayslips(ctx: ServiceCtx) {
  const rows = await db
    .select({ p: payslips, run: payrollRuns })
    .from(payslips)
    .innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId))
    .where(and(eq(payslips.userId, ctx.actor.id), eq(payrollRuns.status, "released")))
    .orderBy(desc(payrollRuns.payDate));
  return rows.map(({ p, run }) => ({
    id: p.id,
    kind: run.kind,
    startsOn: run.startsOn,
    endsOn: run.endsOn,
    payDate: run.payDate,
    netCentavos: p.netCentavos,
    grossCentavos: p.grossCentavos,
  }));
}
