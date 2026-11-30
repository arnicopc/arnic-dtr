import { and, eq, inArray, sql } from "drizzle-orm";
import { db, type DbOrTx } from "../db";
import { employeePayProfiles, payrollRuns, payslipLines, payslips, type PayrollRun } from "../db/schema";
import { audit } from "../audit";
import { canAnywhere } from "../access";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { periodsBetween } from "../payroll/periods";
import { parseCsv } from "../payroll/csv";
import { yearToDate } from "../payroll/ytd";
import { formatProtected, maskProtected, parsePesos, type ProtectedField } from "@/lib/gov-ids";
import { loadPeriodContext } from "./pay-schedule";
import { readProtected } from "./pay-records";
import type { DayPay } from "../payroll/payslip";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

type Contributions = {
  sssEe: number;
  sssEr: number;
  sssEc: number;
  philhealthEe: number;
  philhealthEr: number;
  pagibigEe: number;
  pagibigEr: number;
};
type Employee = { employeeCode: string; fullName: string; departmentName: string | null };

async function requireReports(conn: DbOrTx, ctx: ServiceCtx) {
  const access = await accessOf(conn, ctx);
  enforce(
    permitted(
      canAnywhere(access, "payroll.prepare") ||
        canAnywhere(access, "payroll.approve") ||
        canAnywhere(access, "payroll.configure"),
      "Only payroll staff can see payroll reports.",
    ),
  );
}

/** Earnings and deductions grouped into register columns, in a fixed order. */
const EARNING_COLUMNS: [string, string, (code: string) => boolean][] = [
  ["basic", "Basic pay", (c) => c === "basic"],
  ["leave", "Paid leave", (c) => c === "leave"],
  ["holiday", "Holiday pay (not worked)", (c) => c === "holiday_unworked"],
  ["premiums", "Holiday and rest-day pay", (c) => c.startsWith("premium_") || c.startsWith("rest_")],
  ["overtime", "Overtime", (c) => c.startsWith("ot_")],
  ["night", "Night differential", (c) => c === "night"],
  ["thirteenth", "13th-month pay", (c) => c === "thirteenth_month"],
  ["adjustments", "Allowances and adjustments", (c) => c === "adjustment"],
];
const DEDUCTION_COLUMNS: [string, string, (code: string) => boolean][] = [
  ["late", "Late", (c) => c === "late"],
  ["undertime", "Undertime", (c) => c === "undertime"],
  ["sssEe", "SSS employee", (c) => c === "sss_ee"],
  ["philhealthEe", "PhilHealth employee", (c) => c === "philhealth_ee"],
  ["pagibigEe", "Pag-IBIG employee", (c) => c === "pagibig_ee"],
  ["tax", "Withholding tax", (c) => c === "tax" || c === "tax_year_end"],
  ["loans", "Loans", (c) => c === "loan"],
  ["otherDeductions", "Other deductions", (c) => c === "adjustment_deduction"],
];
export const REGISTER_COLUMNS = [
  ...EARNING_COLUMNS.map(([k, l]) => ({ key: k, label: l, section: "earning" as const })),
  ...DEDUCTION_COLUMNS.map(([k, l]) => ({ key: k, label: l, section: "deduction" as const })),
];

/** One row per payslip in a run, with every earning and deduction column, and a totals row. */
export async function payrollRegister(ctx: ServiceCtx, runId: string) {
  await requireReports(db, ctx);
  const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, runId));
  if (!run) fail("NOT_FOUND", "Payroll run not found.");
  const slips = await db.select().from(payslips).where(eq(payslips.runId, runId));
  const lines = slips.length
    ? await db
        .select()
        .from(payslipLines)
        .where(
          inArray(
            payslipLines.payslipId,
            slips.map((s) => s.id),
          ),
        )
    : [];
  const rows = slips.map((s) => {
    const emp = (s.inputs as { employee: Employee }).employee;
    const mine = lines.filter((l) => l.payslipId === s.id);
    const amounts: Record<string, number> = {};
    for (const [key, , match] of [...EARNING_COLUMNS, ...DEDUCTION_COLUMNS]) {
      amounts[key] = mine
        .filter((l) => l.section !== "employer" && l.section !== "info" && match(l.code))
        .reduce((sum, l) => sum + l.amountCentavos, 0);
    }
    const c = ((s.inputs as { contributions?: Contributions }).contributions ?? {}) as Partial<Contributions>;
    const daily = (s.daily as DayPay[]).filter((d) => d.employed);
    return {
      userId: s.userId,
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      departmentName: emp.departmentName,
      daysWorked: daily.filter((d) => d.regularMinutes > 0).length,
      overtimeHours: Math.round(daily.reduce((sum, d) => sum + d.overtimeMinutes, 0) / 0.6) / 100,
      amounts,
      grossCentavos: s.grossCentavos,
      deductionsCentavos: s.deductionsCentavos,
      netCentavos: s.netCentavos,
      employerSss: (c.sssEr ?? 0) + (c.sssEc ?? 0),
      employerPhilhealth: c.philhealthEr ?? 0,
      employerPagibig: c.pagibigEr ?? 0,
    };
  });
  rows.sort((a, b) => a.fullName.localeCompare(b.fullName));
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
  const totals = {
    daysWorked: sum((r) => r.daysWorked),
    overtimeHours: Math.round(sum((r) => r.overtimeHours) * 100) / 100,
    amounts: Object.fromEntries(REGISTER_COLUMNS.map((c) => [c.key, sum((r) => r.amounts[c.key])])),
    grossCentavos: sum((r) => r.grossCentavos),
    deductionsCentavos: sum((r) => r.deductionsCentavos),
    netCentavos: sum((r) => r.netCentavos),
    employerSss: sum((r) => r.employerSss),
    employerPhilhealth: sum((r) => r.employerPhilhealth),
    employerPagibig: sum((r) => r.employerPagibig),
  };
  return { run, columns: REGISTER_COLUMNS, rows, totals };
}

/** Released regular runs whose payroll belongs to a month (the month of the scheduled pay day). */
async function releasedRunsForMonth(conn: DbOrTx, month: string): Promise<PayrollRun[]> {
  const runs = await conn
    .select()
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.status, "released"),
        eq(payrollRuns.kind, "regular"),
        sql`${payrollRuns.payDate} between (${`${month}-01`}::date - interval '40 days') and (${`${month}-01`}::date + interval '2 months')`,
      ),
    );
  const pc = await loadPeriodContext(conn);
  return runs.filter((r) => {
    const p = periodsBetween(pc, r.startsOn, r.startsOn).find((x) => x.startsOn === r.startsOn);
    return (p?.nominalPayDate ?? r.payDate).slice(0, 7) === month;
  });
}

async function governmentNumbers(conn: DbOrTx, userIds: string[], full: boolean) {
  const profiles = userIds.length
    ? await conn.select().from(employeePayProfiles).where(inArray(employeePayProfiles.userId, userIds))
    : [];
  const out = new Map<string, Record<ProtectedField, string | null>>();
  for (const p of profiles) {
    const read = (f: ProtectedField) => {
      const digits = readProtected(p, f);
      return digits ? (full ? formatProtected(f, digits) : maskProtected(digits)) : null;
    };
    out.set(p.userId, {
      sss: read("sss"),
      philhealth: read("philhealth"),
      pagibig: read("pagibig"),
      tin: read("tin"),
      bank_account: null,
    });
  }
  return out;
}

/**
 * Employee and employer contributions for a month, per employee, from released payslips. Shown masked on screen;
 * the download carries full numbers for the remittance forms and is audited.
 */
export async function remittanceReport(ctx: ServiceCtx, month: string, opts: { fullNumbers: boolean }) {
  await requireReports(db, ctx);
  if (!/^\d{4}-\d{2}$/.test(month)) fail("VALIDATION", "Choose a month.");
  const runs = await releasedRunsForMonth(db, month);
  const slips = runs.length
    ? await db
        .select()
        .from(payslips)
        .where(
          inArray(
            payslips.runId,
            runs.map((r) => r.id),
          ),
        )
    : [];
  const byUser = new Map<string, { employee: Employee; c: Contributions; compensation: number }>();
  for (const s of slips) {
    const emp = (s.inputs as { employee: Employee }).employee;
    const c = ((s.inputs as { contributions?: Partial<Contributions> }).contributions ?? {}) as Partial<Contributions>;
    const cur = byUser.get(s.userId) ?? {
      employee: emp,
      c: { sssEe: 0, sssEr: 0, sssEc: 0, philhealthEe: 0, philhealthEr: 0, pagibigEe: 0, pagibigEr: 0 },
      compensation: 0,
    };
    for (const k of Object.keys(cur.c) as (keyof Contributions)[]) cur.c[k] += c[k] ?? 0;
    cur.compensation += s.compensationCentavos;
    byUser.set(s.userId, cur);
  }
  const numbers = await governmentNumbers(db, [...byUser.keys()], opts.fullNumbers);
  if (opts.fullNumbers) {
    await audit(db, auditActor(ctx), {
      action: "report.download_remittance",
      entityType: "payroll_report",
      entityId: month,
      after: { employees: byUser.size },
      ...auditMeta(ctx),
    });
  }
  const rows = [...byUser.entries()]
    .map(([userId, v]) => ({
      userId,
      ...v.employee,
      numbers: numbers.get(userId) ?? null,
      compensationCentavos: v.compensation,
      ...v.c,
    }))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
  return { month, runs: runs.map((r) => ({ id: r.id, startsOn: r.startsOn, endsOn: r.endsOn })), rows };
}

/** Taxable pay and tax withheld per employee for a month, with year-to-date figures. TINs are audited on download. */
export async function taxReport(ctx: ServiceCtx, month: string, opts: { fullNumbers: boolean }) {
  await requireReports(db, ctx);
  if (!/^\d{4}-\d{2}$/.test(month)) fail("VALIDATION", "Choose a month.");
  const year = Number(month.slice(0, 4));
  const monthEnd = new Date(Date.UTC(year, Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const slips = await db
    .select({ s: payslips })
    .from(payslips)
    .innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId))
    .where(and(eq(payrollRuns.status, "released"), sql`to_char(${payrollRuns.payDate}, 'YYYY-MM') = ${month}`));
  const byUser = new Map<string, { employee: Employee; taxable: number; tax: number; gross: number }>();
  for (const { s } of slips) {
    const cur = byUser.get(s.userId) ?? {
      employee: (s.inputs as { employee: Employee }).employee,
      taxable: 0,
      tax: 0,
      gross: 0,
    };
    cur.taxable += s.taxableCentavos;
    cur.tax += s.taxCentavos;
    cur.gross += s.grossCentavos;
    byUser.set(s.userId, cur);
  }
  const numbers = await governmentNumbers(db, [...byUser.keys()], opts.fullNumbers);
  if (opts.fullNumbers) {
    await audit(db, auditActor(ctx), {
      action: "report.download_tax",
      entityType: "payroll_report",
      entityId: month,
      after: { employees: byUser.size },
      ...auditMeta(ctx),
    });
  }
  const rows = [];
  for (const [userId, v] of byUser) {
    const ytd = await yearToDate(db, userId, year, { throughPayDate: monthEnd });
    rows.push({
      userId,
      ...v.employee,
      tin: numbers.get(userId)?.tin ?? null,
      grossCentavos: v.gross,
      taxableCentavos: v.taxable,
      taxCentavos: v.tax,
      ytdTaxableCentavos: ytd.taxableCentavos,
      ytdTaxCentavos: ytd.taxCentavos,
    });
  }
  rows.sort((a, b) => a.fullName.localeCompare(b.fullName));
  return { month, rows };
}

/** CSV with a header row; values are quoted when needed. Amounts are pesos with two decimals. */
export function toCsv(header: string[], rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    const s = v === null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
export const pesos = (c: number) => (c / 100).toFixed(2);

const COMPARE_FIELDS = {
  gross: { label: "Gross", headers: ["gross", "grossearnings", "grosspay"] },
  net: { label: "Net", headers: ["net", "netpay", "netearnings"] },
  tax: { label: "Withholding tax", headers: ["tax", "withholdingtax", "wtax"] },
  sss: { label: "SSS employee", headers: ["sss", "sssemployee", "sssee"] },
  philhealth: { label: "PhilHealth employee", headers: ["philhealth", "philhealthemployee", "phic"] },
  pagibig: { label: "Pag-IBIG employee", headers: ["hdmf", "pagibig", "hdmfemployee", "pagibigemployee"] },
} as const;
type CompareField = keyof typeof COMPARE_FIELDS;

/**
 * Parallel run check: compares this run's payslips with the old system's payroll export for the same period,
 * employee by employee. Nothing is saved.
 */
export async function compareWithOldSystem(ctx: ServiceCtx, runId: string, csv: string) {
  await requireReports(db, ctx);
  const table = parseCsv(csv);
  if (table.length < 2) fail("VALIDATION", "The file needs a header row and at least one employee.");
  const header = table[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const codeIdx = header.findIndex((h) => ["employeecode", "code", "employeeno"].includes(h));
  if (codeIdx < 0) fail("VALIDATION", "The file has no EmployeeCode column.");
  const fields = (Object.keys(COMPARE_FIELDS) as CompareField[]).filter((f) =>
    header.some((h) => (COMPARE_FIELDS[f].headers as readonly string[]).includes(h)),
  );
  if (!fields.length)
    fail("VALIDATION", "The file has no amount columns to compare (Gross, Net, Tax, SSS, Philhealth, HDMF).");
  const col = (f: CompareField) =>
    header.findIndex((h) => (COMPARE_FIELDS[f].headers as readonly string[]).includes(h));
  const slips = await db.select().from(payslips).where(eq(payslips.runId, runId));
  const ours = new Map(
    slips.map((s) => {
      const emp = (s.inputs as { employee: Employee }).employee;
      return [
        emp.employeeCode.toLowerCase(),
        {
          fullName: emp.fullName,
          values: {
            gross: s.grossCentavos,
            net: s.netCentavos,
            tax: s.taxCentavos,
            sss: s.sssEeCentavos,
            philhealth: s.philhealthEeCentavos,
            pagibig: s.pagibigEeCentavos,
          } as Record<CompareField, number>,
        },
      ];
    }),
  );
  const seen = new Set<string>();
  const rows = table.slice(1).map((cells) => {
    const code = (cells[codeIdx] ?? "").trim();
    const mine = ours.get(code.toLowerCase());
    seen.add(code.toLowerCase());
    const values = fields.map((f) => {
      const theirs = parsePesos((cells[col(f)] ?? "").trim() || "0");
      const our = mine?.values[f] ?? null;
      return {
        field: f,
        label: COMPARE_FIELDS[f].label,
        ours: our,
        theirs,
        difference: our !== null && theirs !== null ? our - theirs : null,
      };
    });
    return {
      code,
      fullName: mine?.fullName ?? null,
      inThisRun: !!mine,
      values,
      matches: !!mine && values.every((v) => v.difference === 0),
    };
  });
  const missingFromFile = [...ours.entries()]
    .filter(([code]) => !seen.has(code))
    .map(([code, v]) => ({ code, fullName: v.fullName }));
  return {
    fields: fields.map((f) => ({ field: f, label: COMPARE_FIELDS[f].label })),
    rows,
    missingFromFile,
    summary: {
      compared: rows.length,
      matching: rows.filter((r) => r.matches).length,
      different: rows.filter((r) => r.inThisRun && !r.matches).length,
      notInRun: rows.filter((r) => !r.inThisRun).length,
    },
  };
}
