import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx, type Tx } from "../db";
import {
  attendanceEvents,
  attendanceFlags,
  correctionRequests,
  departments,
  employeePayProfiles,
  payAdjustments,
  payRates,
  payrollRuns,
  payslipLines,
  payslips,
  recurringDeductions,
  scheduleAssignments,
  user,
  workplaces,
  type PayrollRun,
} from "../db/schema";
import { audit } from "../audit";
import { can, canAnywhere } from "../access";
import { dbNow } from "../clock";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { getSettings } from "../settings";
import { DEFAULT_TZ } from "@/lib/time";
import { addDays, isLocalDate, localDateFor, type LocalDate } from "../timesheets/dates";
import { periodsBetween, periodsPaidInMonthOf, type Period } from "../payroll/periods";
import {
  computeRegularPayslip,
  computeThirteenthMonth,
  NOTHING_EARLIER,
  type EarlierInMonth,
  type PayslipResult,
} from "../payroll/payslip";
import { yearToDate } from "../payroll/ytd";
import { currentOpening } from "./opening-balances";
import { deductionBalances, deductionsDue } from "./pay-deductions";
import { loadPeriodContext } from "./pay-schedule";
import { fullName } from "./pay-records";
import { versionsInForce, type VersionsInForce } from "./pay-tables";
import { timesheetFor } from "./timesheets";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

/** ₱90,000: 13th-month pay and other benefits up to this amount a year are not taxed. */
export const BENEFITS_EXEMPTION_CENTAVOS = 9_000_000;

export type Issue = { code: string; message: string; userId?: string; href?: string };

export const createRunSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("regular"), startsOn: z.string().refine(isLocalDate) }),
  z.object({
    kind: z.literal("thirteenth_month"),
    year: z.number().int().min(2000).max(2100),
    payDate: z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD)."),
  }),
]);
const reasonSchema = z.object({ reason: z.string().trim().min(3, "A reason is required.").max(500) });

type RunLike = Pick<PayrollRun, "kind" | "startsOn" | "endsOn" | "payDate"> & { id?: string };

type Slip = { userId: string; result: PayslipResult; inputs: Record<string, unknown> };
type Built = {
  slips: Slip[];
  issues: Issue[];
  warnings: Issue[];
  versions: Record<string, string | null>;
  fingerprint: string;
};

const label = (d: LocalDate) =>
  new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${d}T12:00:00Z`),
  );
const periodLabel = (p: { startsOn: LocalDate; endsOn: LocalDate }) => `${label(p.startsOn)}–${label(p.endsOn)}`;

function fingerprintOf(slips: Slip[], issues: Issue[]): string {
  const stable = slips
    .map((s) => ({
      u: s.userId,
      l: s.result.lines,
      n: s.result.netCentavos,
      t: s.result.taxCentavos,
      c: s.result.contributions,
    }))
    .sort((a, b) => (a.u < b.u ? -1 : 1));
  return createHash("sha256").update(JSON.stringify({ stable, issues })).digest("hex");
}

async function employeesFor(conn: DbOrTx, from: LocalDate, to: LocalDate) {
  return conn
    .select({
      p: employeePayProfiles,
      name: user.name,
      departmentName: departments.name,
      workplaceName: workplaces.name,
    })
    .from(employeePayProfiles)
    .innerJoin(user, eq(user.id, employeePayProfiles.userId))
    .leftJoin(departments, eq(departments.id, employeePayProfiles.departmentId))
    .leftJoin(workplaces, eq(workplaces.id, user.homeWorkplaceId))
    .where(
      and(
        lte(employeePayProfiles.dateHired, to),
        or(isNull(employeePayProfiles.dateSeparated), gte(employeePayProfiles.dateSeparated, from)),
      ),
    )
    .orderBy(asc(employeePayProfiles.lastName), asc(employeePayProfiles.firstName));
}

type Employee = Awaited<ReturnType<typeof employeesFor>>[number];

const snapshot = (e: Employee) => ({
  employeeCode: e.p.employeeCode,
  fullName: fullName(e.p),
  departmentName: e.departmentName,
  designation: e.p.designation,
  workplaceName: e.workplaceName,
  taxStatus: e.p.taxStatus,
  paymentMethod: e.p.paymentMethod,
});

type RegularContext = {
  period: Period;
  versions: VersionsInForce;
  mode: "half" | "settle" | "none";
  earlierRunIds: string[];
  isYearEnd: boolean;
  payMonth: string;
};

async function regularContext(conn: DbOrTx, run: RunLike): Promise<{ ctx: RegularContext | null; issues: Issue[] }> {
  const issues: Issue[] = [];
  const pc = await loadPeriodContext(conn);
  const period = periodsBetween(pc, run.startsOn, run.startsOn).find((p) => p.startsOn === run.startsOn);
  if (!period)
    return { ctx: null, issues: [{ code: "no_period", message: "This period no longer matches the pay schedule." }] };
  const versions = await versionsInForce(conn, run.endsOn);
  for (const m of versions.missing)
    issues.push({
      code: "missing_table",
      message: `No ${m.toLowerCase()} in force on ${label(run.endsOn)}.`,
      href: "/console/payroll/settings",
    });
  const s = await getSettings(conn);
  const month = periodsPaidInMonthOf(pc, period);
  const idx = month.findIndex((p) => p.startsOn === period.startsOn);
  const isLast = idx === month.length - 1;
  const mode = isLast ? "settle" : s.contribution_split === 1 ? "half" : "none";
  const earlier = month.slice(0, Math.max(0, idx));
  const earlierRuns = earlier.length
    ? await conn
        .select({ id: payrollRuns.id, startsOn: payrollRuns.startsOn, status: payrollRuns.status })
        .from(payrollRuns)
        .where(
          and(
            eq(payrollRuns.kind, "regular"),
            inArray(
              payrollRuns.startsOn,
              earlier.map((p) => p.startsOn),
            ),
            ne(payrollRuns.status, "cancelled"),
          ),
        )
    : [];
  if (mode === "settle") {
    for (const p of earlier) {
      if (!earlierRuns.some((r) => r.startsOn === p.startsOn && r.status === "released")) {
        issues.push({
          code: "earlier_unreleased",
          message: `Release the ${periodLabel(p)} payroll first: this payroll settles the month's contributions from it.`,
          href: "/console/payroll/runs",
        });
      }
    }
  }
  const next = periodsBetween(pc, addDays(period.endsOn, 1), addDays(period.endsOn, 1))[0];
  const isYearEnd =
    period.nominalPayDate.slice(5, 7) === "12" &&
    (!next || next.nominalPayDate.slice(0, 4) !== period.nominalPayDate.slice(0, 4));
  return {
    ctx: {
      period,
      versions,
      mode,
      earlierRunIds: earlierRuns.filter((r) => r.status === "released").map((r) => r.id),
      isYearEnd,
      payMonth: period.nominalPayDate.slice(0, 7),
    },
    issues,
  };
}

async function earlierInMonth(conn: DbOrTx, rc: RegularContext, userId: string): Promise<EarlierInMonth> {
  const out = { ...NOTHING_EARLIER };
  if (rc.earlierRunIds.length) {
    const rows = await conn
      .select()
      .from(payslips)
      .where(and(eq(payslips.userId, userId), inArray(payslips.runId, rc.earlierRunIds)));
    for (const r of rows) {
      const c = (r.inputs as { contributions?: Partial<EarlierInMonth> & { sssEc?: number } }).contributions ?? {};
      out.compensationCentavos += r.compensationCentavos;
      out.basicCentavos += r.basicCentavos;
      out.sssEe += c.sssEe ?? 0;
      out.sssEr += c.sssEr ?? 0;
      out.sssEc += c.sssEc ?? 0;
      out.philhealthEe += c.philhealthEe ?? 0;
      out.philhealthEr += c.philhealthEr ?? 0;
      out.pagibigEe += c.pagibigEe ?? 0;
      out.pagibigEr += c.pagibigEr ?? 0;
    }
  }
  const opening = await currentOpening(conn, userId, Number(rc.payMonth.slice(0, 4)));
  if (opening && opening.throughDate.slice(0, 7) === rc.payMonth) {
    out.sssEe += opening.goliveMonthSssEeCentavos;
    out.philhealthEe += opening.goliveMonthPhilhealthEeCentavos;
    out.pagibigEe += opening.goliveMonthPagibigEeCentavos;
  }
  return out;
}

/** One employee's regular payslip for a period, plus the issues that block paying it. */
async function regularSlip(
  conn: DbOrTx,
  run: RunLike,
  rc: RegularContext,
  e: Employee,
  now: Date,
): Promise<{ slip: Slip | null; issues: Issue[] }> {
  const v = rc.versions;
  if (!v.rules || !v.sss || !v.philhealth || !v.pagibig || !v.withholding_semi_monthly || !v.withholding_annual)
    return { slip: null, issues: [] };
  const userId = e.p.userId;
  const name = fullName(e.p);
  const issues: Issue[] = [];
  const sheet = await timesheetFor(conn, userId, { from: run.startsOn, to: run.endsOn }, now);
  const employed = (d: LocalDate) => d >= e.p.dateHired && (!e.p.dateSeparated || d <= e.p.dateSeparated);
  const href = `/console/timesheets/${userId}?from=${run.startsOn}`;
  const unscheduled = sheet.days.filter((d) => employed(d.date) && d.schedule.kind === "none");
  if (unscheduled.length)
    issues.push({
      code: "no_schedule",
      userId,
      href: `/console/schedules`,
      message: `${name}: no work schedule on ${unscheduled.length} day${unscheduled.length === 1 ? "" : "s"}.`,
    });
  for (const d of sheet.days.filter((x) => x.openShift))
    issues.push({
      code: "open_shift",
      userId,
      href,
      message: `${name}: open shift on ${label(d.date)} needs a correction.`,
    });
  for (const d of sheet.days.filter((x) => x.pendingOvertime))
    issues.push({
      code: "pending_overtime",
      userId,
      href: "/console/overtime",
      message: `${name}: overtime request on ${label(d.date)} is waiting for a decision.`,
    });

  const rates = await conn.select().from(payRates).where(eq(payRates.userId, userId));
  const adjustments = await conn
    .select()
    .from(payAdjustments)
    .where(
      and(
        eq(payAdjustments.userId, userId),
        eq(payAdjustments.periodStartsOn, run.startsOn),
        eq(payAdjustments.status, "accepted"),
      ),
    )
    .orderBy(asc(payAdjustments.createdAt), asc(payAdjustments.id));
  const separatedNow = !!e.p.dateSeparated && e.p.dateSeparated <= run.endsOn;
  const year = Number(rc.payMonth.slice(0, 4));
  const ytd = rc.isYearEnd || separatedNow ? await yearToDate(conn, userId, year, { excludeRunId: run.id }) : null;
  const result = computeRegularPayslip({
    period: run,
    profile: { taxStatus: e.p.taxStatus, dateHired: e.p.dateHired, dateSeparated: e.p.dateSeparated },
    rates,
    days: sheet.days,
    rules: v.rules.data,
    tables: {
      sss: v.sss.data,
      philhealth: v.philhealth.data,
      pagibig: v.pagibig.data,
      semiMonthly: v.withholding_semi_monthly.data,
      annual: v.withholding_annual.data,
    },
    contributionMode: rc.mode,
    earlierInMonth: await earlierInMonth(conn, rc, userId),
    adjustments: adjustments.map((a) => ({
      id: a.id,
      direction: a.direction,
      taxable: a.taxable,
      description: a.description,
      amountCentavos: a.amountCentavos,
    })),
    deductions: await deductionsDue(conn, userId, run.payDate),
    yearEnd: ytd
      ? {
          taxableCentavos: ytd.taxableCentavos,
          taxCentavos: ytd.taxCentavos,
          basicCentavos: ytd.basicCentavos,
          benefitsCentavos: ytd.benefitsCentavos,
        }
      : null,
  });
  if (result.missingRateDates.length) {
    issues.push({
      code: "no_rate",
      userId,
      href: "/console/payroll/employees",
      message: `${name}: no daily rate on ${result.missingRateDates.map(label).join(", ")}.`,
    });
  }
  return {
    slip: {
      userId,
      result,
      inputs: {
        employee: snapshot(e),
        contributionMode: rc.mode,
        contributions: result.contributions,
        yearEnd: !!ytd,
        dailyRates: [...new Set(result.daily.map((d) => d.rateCentavos).filter((r) => r !== null))],
        versions: Object.fromEntries(
          Object.entries(v)
            .filter(([k]) => k !== "missing")
            .map(([k, x]) => [k, (x as { id: string } | null)?.id ?? null]),
        ),
      },
    },
    issues,
  };
}

async function attendanceIssues(conn: DbOrTx, run: RunLike, people: Employee[]): Promise<Issue[]> {
  const ids = people.map((e) => e.p.userId);
  if (!ids.length) return [];
  const name = (id: string) => fullName(people.find((e) => e.p.userId === id)!.p);
  const from = new Date(`${addDays(run.startsOn, -1)}T00:00:00Z`);
  const to = new Date(`${addDays(run.endsOn, 2)}T00:00:00Z`);
  const pending = await conn
    .select({ c: correctionRequests, at: attendanceEvents.effectiveAt })
    .from(correctionRequests)
    .leftJoin(attendanceEvents, eq(attendanceEvents.id, correctionRequests.targetEventId))
    .where(and(inArray(correctionRequests.employeeId, ids), eq(correctionRequests.status, "pending")));
  const issues: Issue[] = [];
  for (const { c, at } of pending) {
    const when = c.requestedEffectiveAt ?? at;
    if (when && when >= from && when < to) {
      issues.push({
        code: "pending_correction",
        userId: c.employeeId,
        href: "/console/corrections",
        message: `${name(c.employeeId)}: a correction request is waiting for a decision.`,
      });
    }
  }
  const flags = await conn
    .select({ f: attendanceFlags, at: attendanceEvents.effectiveAt })
    .from(attendanceFlags)
    .innerJoin(attendanceEvents, eq(attendanceEvents.id, attendanceFlags.eventId))
    .where(
      and(
        inArray(attendanceFlags.employeeId, ids),
        eq(attendanceFlags.status, "open"),
        inArray(attendanceFlags.type, ["exception_clock_out", "exception_clock_in"]),
        gte(attendanceEvents.effectiveAt, from),
        lt(attendanceEvents.effectiveAt, to),
      ),
    );
  for (const { f } of flags) {
    issues.push({
      code: "open_exception",
      userId: f.employeeId,
      href: "/console/flags",
      message: `${name(f.employeeId)}: an exception clock-in or clock-out hasn't been reviewed.`,
    });
  }
  return issues;
}

/** Works out every payslip for a run without writing anything. */
export async function buildRun(conn: DbOrTx, run: RunLike, now: Date): Promise<Built> {
  const issues: Issue[] = [];
  const warnings: Issue[] = [];
  const slips: Slip[] = [];
  let versions: Record<string, string | null> = {};
  const today = localDateFor(now, DEFAULT_TZ);

  if (run.kind === "regular") {
    if (today <= run.endsOn) {
      issues.push({
        code: "not_ended",
        message: `This period ends on ${label(run.endsOn)}. You can compute a preview now, but not submit until after it ends.`,
      });
    }
    const { ctx: rc, issues: ctxIssues } = await regularContext(conn, run);
    issues.push(...ctxIssues);
    const people = await employeesFor(conn, run.startsOn, run.endsOn);
    if (rc) {
      versions = Object.fromEntries(
        Object.entries(rc.versions)
          .filter(([k]) => k !== "missing")
          .map(([k, x]) => [k, (x as { id: string } | null)?.id ?? null]),
      );
      for (const e of people) {
        const { slip, issues: mine } = await regularSlip(conn, run, rc, e, now);
        issues.push(...mine);
        if (slip) {
          slips.push(slip);
          for (const w of slip.result.warnings)
            warnings.push({ code: "payslip", userId: e.p.userId, message: `${fullName(e.p)}: ${w}` });
        }
      }
    }
    issues.push(...(await attendanceIssues(conn, run, people)));
    const scheduled = await conn
      .selectDistinct({ id: user.id, name: user.name })
      .from(scheduleAssignments)
      .innerJoin(user, eq(user.id, scheduleAssignments.userId))
      .leftJoin(employeePayProfiles, eq(employeePayProfiles.userId, user.id))
      .where(and(eq(user.active, true), isNull(employeePayProfiles.userId), isNull(scheduleAssignments.cancelledAt)));
    for (const u of scheduled) {
      warnings.push({
        code: "no_profile",
        userId: u.id,
        href: "/console/payroll/employees",
        message: `${u.name} has a work schedule but no pay record, so isn't in this payroll.`,
      });
    }
  } else {
    const year = Number(run.endsOn.slice(0, 4));
    const people = await employeesFor(conn, `${year}-01-01`, `${year}-12-31`);
    for (const e of people) {
      const soFar = await yearToDate(conn, e.p.userId, year, { excludeRunId: run.id });
      const result = computeThirteenthMonth({ year, soFar, exemptionCentavos: BENEFITS_EXEMPTION_CENTAVOS });
      slips.push({
        userId: e.p.userId,
        result,
        inputs: { employee: snapshot(e), basicForYearCentavos: soFar.basicCentavos },
      });
      for (const w of result.warnings)
        warnings.push({ code: "payslip", userId: e.p.userId, message: `${fullName(e.p)}: ${w}` });
    }
    const unreleased = await conn
      .select({ id: payrollRuns.id })
      .from(payrollRuns)
      .where(
        and(
          eq(payrollRuns.kind, "regular"),
          gte(payrollRuns.payDate, `${year}-01-01`),
          lte(payrollRuns.payDate, run.payDate),
          inArray(payrollRuns.status, ["draft", "computed", "submitted", "approved"]),
        ),
      );
    if (unreleased.length) {
      warnings.push({
        code: "unreleased",
        message: "Some regular payrolls of the year aren't released yet. 13th-month pay counts released payslips only.",
      });
    }
  }
  return { slips, issues, warnings, versions, fingerprint: fingerprintOf(slips, issues) };
}

async function writePayslips(tx: Tx, runId: string, slips: Slip[]) {
  await tx.delete(payslips).where(eq(payslips.runId, runId));
  for (const s of slips) {
    const r = s.result;
    const [row] = await tx
      .insert(payslips)
      .values({
        runId,
        userId: s.userId,
        grossCentavos: r.grossCentavos,
        deductionsCentavos: r.deductionsCentavos,
        netCentavos: r.netCentavos,
        employerCentavos: r.employerCentavos,
        taxableCentavos: r.taxableCentavos,
        taxCentavos: r.taxCentavos,
        sssEeCentavos: r.sssEeCentavos,
        philhealthEeCentavos: r.philhealthEeCentavos,
        pagibigEeCentavos: r.pagibigEeCentavos,
        basicCentavos: r.basicCentavos,
        benefitsCentavos: r.benefitsCentavos,
        compensationCentavos: r.compensationCentavos,
        inputs: s.inputs,
        daily: r.daily,
        warnings: r.warnings,
      })
      .returning({ id: payslips.id });
    if (r.lines.length) {
      await tx.insert(payslipLines).values(
        r.lines.map((l, i) => ({
          payslipId: row.id,
          sort: i,
          section: l.section,
          code: l.code,
          label: l.label,
          quantity: l.quantity,
          unit: l.unit,
          amountCentavos: l.amountCentavos,
          taxable: l.taxable,
          recurringDeductionId: l.recurringDeductionId ?? null,
          adjustmentId: l.adjustmentId ?? null,
        })),
      );
    }
  }
}

/**
 * For each employee in the run, re-works out their released payslips from the last few periods with today's
 * attendance, rates and holidays. A difference in earnings becomes a proposed adjustment in this run's period.
 */
async function proposeRetro(tx: Tx, run: PayrollRun, userIds: string[], now: Date) {
  const s = await getSettings(tx);
  if (!s.retro_lookback_periods || !userIds.length) return;
  const earlier = await tx
    .select()
    .from(payrollRuns)
    .where(
      and(eq(payrollRuns.kind, "regular"), eq(payrollRuns.status, "released"), lt(payrollRuns.startsOn, run.startsOn)),
    )
    .orderBy(desc(payrollRuns.startsOn))
    .limit(s.retro_lookback_periods);
  for (const old of earlier) {
    const { ctx: rc } = await regularContext(tx, old);
    if (!rc) continue;
    const people = (await employeesFor(tx, old.startsOn, old.endsOn)).filter((e) => userIds.includes(e.p.userId));
    for (const e of people) {
      const [oldSlip] = await tx
        .select()
        .from(payslips)
        .where(and(eq(payslips.runId, old.id), eq(payslips.userId, e.p.userId)));
      if (!oldSlip) continue;
      const { slip } = await regularSlip(tx, old, rc, e, now);
      if (!slip) continue;
      const related = await tx.select().from(payAdjustments).where(eq(payAdjustments.retroOfPayslipId, oldSlip.id));
      const signed = (a: { direction: string; amountCentavos: number }) =>
        a.direction === "earning" ? a.amountCentavos : -a.amountCentavos;
      const paid = related.filter((a) => a.status === "accepted").reduce((sum, a) => sum + signed(a), 0);
      const diff = slip.result.grossCentavos - oldSlip.grossCentavos - paid;
      const open = related.filter((a) => a.status === "proposed");
      const keep = open.find((a) => signed(a) === diff && a.periodStartsOn === run.startsOn);
      for (const a of open.filter((x) => x !== keep)) {
        await tx
          .update(payAdjustments)
          .set({ status: "cancelled", decidedAt: now, decisionReason: "Superseded by a newer difference" })
          .where(eq(payAdjustments.id, a.id));
      }
      if (!diff || keep) continue;
      if (related.some((a) => a.status === "dismissed" && signed(a) === diff)) continue;
      const [row] = await tx
        .insert(payAdjustments)
        .values({
          userId: e.p.userId,
          periodStartsOn: run.startsOn,
          direction: diff > 0 ? "earning" : "deduction",
          taxable: true,
          description: `Adjustment for ${periodLabel(old)}`,
          amountCentavos: Math.abs(diff),
          status: "proposed",
          retroOfPayslipId: oldSlip.id,
        })
        .returning();
      await audit(
        tx,
        { id: null, role: "system" },
        {
          action: "adjustment.propose_retro",
          entityType: "pay_adjustment",
          entityId: row.id,
          after: row,
          reason: `Earnings for ${periodLabel(old)} changed since release`,
        },
      );
    }
  }
}

async function lockRun(tx: Tx, id: string) {
  const [run] = await tx.select().from(payrollRuns).where(eq(payrollRuns.id, id)).for("update");
  if (!run) fail("NOT_FOUND", "Payroll run not found.");
  return run;
}

async function requirePermission(conn: DbOrTx, ctx: ServiceCtx, permission: "payroll.prepare" | "payroll.approve") {
  enforce(
    permitted(
      can(await accessOf(conn, ctx), permission),
      permission === "payroll.prepare"
        ? "Only people who prepare payroll can do this."
        : "Only people who approve payroll can do this.",
    ),
  );
}

export async function createRun(ctx: ServiceCtx, input: z.input<typeof createRunSchema>) {
  const data = createRunSchema.parse(input);
  return db.transaction(async (tx) => {
    await requirePermission(tx, ctx, "payroll.prepare");
    let values: { kind: "regular" | "thirteenth_month"; startsOn: string; endsOn: string; payDate: string };
    if (data.kind === "regular") {
      const pc = await loadPeriodContext(tx);
      const p = periodsBetween(pc, data.startsOn, data.startsOn).find((x) => x.startsOn === data.startsOn);
      if (!p) fail("VALIDATION", "No pay period starts on that date.");
      values = { kind: "regular", startsOn: p.startsOn, endsOn: p.endsOn, payDate: p.payDate };
    } else {
      if (!data.payDate.startsWith(String(data.year))) fail("VALIDATION", "Pay the 13th month within the same year.");
      values = {
        kind: "thirteenth_month",
        startsOn: `${data.year}-01-01`,
        endsOn: `${data.year}-12-31`,
        payDate: data.payDate,
      };
    }
    const [live] = await tx
      .select({ id: payrollRuns.id })
      .from(payrollRuns)
      .where(
        and(
          eq(payrollRuns.kind, values.kind),
          eq(payrollRuns.startsOn, values.startsOn),
          ne(payrollRuns.status, "cancelled"),
        ),
      );
    if (live) fail("INVALID_STATE", "This period already has a payroll run.");
    const [row] = await tx
      .insert(payrollRuns)
      .values({ ...values, preparedBy: ctx.actor.id })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "payroll_run.create",
      entityType: "payroll_run",
      entityId: row.id,
      after: row,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function computeRun(ctx: ServiceCtx, id: string) {
  return db.transaction(async (tx) => {
    await requirePermission(tx, ctx, "payroll.prepare");
    const run = await lockRun(tx, id);
    if (run.status !== "draft" && run.status !== "computed")
      fail("INVALID_STATE", "Only a draft or computed run can be computed.");
    const now = ctx.now ?? (await dbNow(tx));
    if (run.kind === "regular") {
      const people = await employeesFor(tx, run.startsOn, run.endsOn);
      await proposeRetro(
        tx,
        run,
        people.map((e) => e.p.userId),
        now,
      );
    }
    const built = await buildRun(tx, run, now);
    await writePayslips(tx, run.id, built.slips);
    const [row] = await tx
      .update(payrollRuns)
      .set({
        status: "computed",
        computedBy: ctx.actor.id,
        computedAt: now,
        versions: built.versions,
        issues: built.issues,
        warnings: built.warnings,
        fingerprint: built.fingerprint,
        returnReason: null,
      })
      .where(eq(payrollRuns.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "payroll_run.compute",
      entityType: "payroll_run",
      entityId: id,
      after: {
        payslips: built.slips.length,
        issues: built.issues.length,
        warnings: built.warnings.length,
        fingerprint: built.fingerprint,
      },
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function submitRun(ctx: ServiceCtx, id: string) {
  return db.transaction(async (tx) => {
    await requirePermission(tx, ctx, "payroll.prepare");
    const run = await lockRun(tx, id);
    if (run.status !== "computed") fail("INVALID_STATE", "Compute the run before submitting it.");
    const now = ctx.now ?? (await dbNow(tx));
    const built = await buildRun(tx, run, now);
    if (built.fingerprint !== run.fingerprint)
      fail("INVALID_STATE", "Something changed since this run was computed. Compute it again, then submit.");
    if (built.issues.length)
      fail(
        "INVALID_STATE",
        `Resolve the ${built.issues.length} blocking issue${built.issues.length === 1 ? "" : "s"} first.`,
        built.issues,
      );
    const [row] = await tx
      .update(payrollRuns)
      .set({ status: "submitted", submittedBy: ctx.actor.id, submittedAt: now })
      .where(eq(payrollRuns.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "payroll_run.submit",
      entityType: "payroll_run",
      entityId: id,
      after: { fingerprint: run.fingerprint },
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function approveRun(ctx: ServiceCtx, id: string) {
  const outcome = await db.transaction(async (tx) => {
    await requirePermission(tx, ctx, "payroll.approve");
    const run = await lockRun(tx, id);
    if (run.status !== "submitted") fail("INVALID_STATE", "Only a submitted run can be approved.");
    if (run.preparedBy === ctx.actor.id || run.computedBy === ctx.actor.id) {
      fail("SELF_APPROVAL", "Someone else must approve this run: you prepared or computed it.");
    }
    const now = ctx.now ?? (await dbNow(tx));
    const built = await buildRun(tx, run, now);
    if (built.fingerprint !== run.fingerprint || built.issues.length) {
      const why = "Attendance, rates or adjustments changed after submission. Compute the run again and resubmit.";
      await tx.update(payrollRuns).set({ status: "computed", returnReason: why }).where(eq(payrollRuns.id, id));
      await audit(tx, auditActor(ctx), {
        action: "payroll_run.auto_return",
        entityType: "payroll_run",
        entityId: id,
        reason: why,
        ...auditMeta(ctx),
      });
      return { returned: why, run: null };
    }
    const [row] = await tx
      .update(payrollRuns)
      .set({ status: "approved", approvedBy: ctx.actor.id, approvedAt: now })
      .where(eq(payrollRuns.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "payroll_run.approve",
      entityType: "payroll_run",
      entityId: id,
      after: { fingerprint: run.fingerprint },
      ...auditMeta(ctx),
    });
    return { returned: null, run: row };
  });
  if (outcome.returned) fail("INVALID_STATE", outcome.returned);
  return outcome.run;
}

export async function returnRun(ctx: ServiceCtx, id: string, input: z.input<typeof reasonSchema>) {
  const { reason } = reasonSchema.parse(input);
  return db.transaction(async (tx) => {
    await requirePermission(tx, ctx, "payroll.approve");
    const run = await lockRun(tx, id);
    if (run.status !== "submitted") fail("INVALID_STATE", "Only a submitted run can be returned.");
    const [row] = await tx
      .update(payrollRuns)
      .set({ status: "computed", returnReason: reason })
      .where(eq(payrollRuns.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "payroll_run.return",
      entityType: "payroll_run",
      entityId: id,
      reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function releaseRun(ctx: ServiceCtx, id: string) {
  return db.transaction(async (tx) => {
    await requirePermission(tx, ctx, "payroll.approve");
    const run = await lockRun(tx, id);
    if (run.status !== "approved") fail("INVALID_STATE", "Only an approved run can be released.");
    const now = ctx.now ?? (await dbNow(tx));
    const [row] = await tx
      .update(payrollRuns)
      .set({ status: "released", releasedBy: ctx.actor.id, releasedAt: now })
      .where(eq(payrollRuns.id, id))
      .returning();
    const used = await tx
      .selectDistinct({ id: payslipLines.recurringDeductionId })
      .from(payslipLines)
      .innerJoin(payslips, eq(payslips.id, payslipLines.payslipId))
      .where(and(eq(payslips.runId, id)));
    const ids = used.map((u) => u.id).filter((x): x is string => !!x);
    const balances = await deductionBalances(tx, ids);
    for (const [deductionId, balance] of balances) {
      if (balance <= 0) {
        await tx
          .update(recurringDeductions)
          .set({ status: "completed", statusReason: "Paid in full", updatedAt: now })
          .where(eq(recurringDeductions.id, deductionId));
      }
    }
    await audit(tx, auditActor(ctx), {
      action: "payroll_run.release",
      entityType: "payroll_run",
      entityId: id,
      after: { completedDeductions: [...balances].filter(([, b]) => b <= 0).length },
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function cancelRun(ctx: ServiceCtx, id: string, input: z.input<typeof reasonSchema>) {
  const { reason } = reasonSchema.parse(input);
  return db.transaction(async (tx) => {
    await requirePermission(tx, ctx, "payroll.prepare");
    const run = await lockRun(tx, id);
    if (run.status !== "draft" && run.status !== "computed")
      fail("INVALID_STATE", "Only a draft or computed run can be cancelled.");
    const now = ctx.now ?? (await dbNow(tx));
    const [row] = await tx
      .update(payrollRuns)
      .set({ status: "cancelled", cancelledBy: ctx.actor.id, cancelledAt: now, cancelReason: reason })
      .where(eq(payrollRuns.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "payroll_run.cancel",
      entityType: "payroll_run",
      entityId: id,
      reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

async function requireRunViewer(ctx: ServiceCtx) {
  const access = await accessOf(db, ctx);
  enforce(
    permitted(
      canAnywhere(access, "payroll.prepare") || canAnywhere(access, "payroll.approve"),
      "Only payroll staff can see payroll runs.",
    ),
  );
  return access;
}

/** Recent and upcoming periods with their runs, and the 13th-month runs. */
export async function payrollOverview(ctx: ServiceCtx) {
  const access = await requireRunViewer(ctx);
  const now = ctx.now ?? (await dbNow(db));
  const today = localDateFor(now, DEFAULT_TZ);
  const pc = await loadPeriodContext(db);
  const periods = periodsBetween(pc, addDays(today, -75), addDays(today, 31));
  const runs = await db
    .select()
    .from(payrollRuns)
    .where(ne(payrollRuns.status, "cancelled"))
    .orderBy(desc(payrollRuns.startsOn));
  const totals = runs.length
    ? await db
        .select({ runId: payslips.runId, net: payslips.netCentavos })
        .from(payslips)
        .where(
          inArray(
            payslips.runId,
            runs.map((r) => r.id),
          ),
        )
    : [];
  const summary = (r: PayrollRun) => {
    const mine = totals.filter((t) => t.runId === r.id);
    return {
      id: r.id,
      status: r.status,
      payslips: mine.length,
      netCentavos: mine.reduce((s, t) => s + t.net, 0),
      issues: (r.issues as Issue[] | null)?.length ?? 0,
    };
  };
  return {
    canPrepare: can(access, "payroll.prepare"),
    today,
    periods: periods
      .reverse()
      .map((p) => ({ ...p, run: runs.find((r) => r.kind === "regular" && r.startsOn === p.startsOn) ?? null }))
      .map((p) => ({ ...p, run: p.run ? summary(p.run) : null })),
    thirteenth: runs
      .filter((r) => r.kind === "thirteenth_month")
      .map((r) => ({ ...summary(r), year: Number(r.startsOn.slice(0, 4)), payDate: r.payDate })),
  };
}

export async function getRun(ctx: ServiceCtx, id: string) {
  const access = await requireRunViewer(ctx);
  const [run] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, id));
  if (!run) fail("NOT_FOUND", "Payroll run not found.");
  const people = await db.select({ id: user.id, name: user.name }).from(user);
  const nameOf = (uid: string | null) => (uid ? (people.find((p) => p.id === uid)?.name ?? null) : null);
  const rows = await db.select().from(payslips).where(eq(payslips.runId, id));
  const now = ctx.now ?? (await dbNow(db));
  let stale = false;
  if (run.status === "computed" || run.status === "submitted") {
    stale = (await buildRun(db, run, now)).fingerprint !== run.fingerprint;
  }
  const retro =
    run.kind === "regular"
      ? await db
          .select()
          .from(payAdjustments)
          .where(
            and(
              eq(payAdjustments.periodStartsOn, run.startsOn),
              inArray(payAdjustments.status, ["proposed", "accepted", "dismissed"]),
            ),
          )
      : [];
  const independent = run.preparedBy !== ctx.actor.id && run.computedBy !== ctx.actor.id;
  return {
    run: {
      ...run,
      preparedByName: nameOf(run.preparedBy),
      computedByName: nameOf(run.computedBy),
      submittedByName: nameOf(run.submittedBy),
      approvedByName: nameOf(run.approvedBy),
      releasedByName: nameOf(run.releasedBy),
      issues: (run.issues as Issue[] | null) ?? [],
      warnings: (run.warnings as Issue[] | null) ?? [],
    },
    stale,
    can: {
      compute: can(access, "payroll.prepare") && (run.status === "draft" || run.status === "computed"),
      submit: can(access, "payroll.prepare") && run.status === "computed",
      cancel: can(access, "payroll.prepare") && (run.status === "draft" || run.status === "computed"),
      approve: can(access, "payroll.approve") && run.status === "submitted" && independent,
      return: can(access, "payroll.approve") && run.status === "submitted",
      release: can(access, "payroll.approve") && run.status === "approved",
      decideRetro: can(access, "payroll.prepare") && (run.status === "draft" || run.status === "computed"),
    },
    approverMustDiffer: run.status === "submitted" && can(access, "payroll.approve") && !independent,
    payslips: rows
      .map((p) => {
        const emp = (
          p.inputs as { employee?: { fullName: string; employeeCode: string; departmentName: string | null } }
        ).employee;
        return {
          id: p.id,
          userId: p.userId,
          fullName: emp?.fullName ?? nameOf(p.userId) ?? "",
          employeeCode: emp?.employeeCode ?? "",
          departmentName: emp?.departmentName ?? null,
          grossCentavos: p.grossCentavos,
          deductionsCentavos: p.deductionsCentavos,
          netCentavos: p.netCentavos,
          taxCentavos: p.taxCentavos,
          warnings: (p.warnings as string[]) ?? [],
          isSelf: p.userId === ctx.actor.id,
        };
      })
      .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    retro: retro
      .filter((a) => !!a.retroOfPayslipId)
      .map((a) => ({
        id: a.id,
        userId: a.userId,
        name: nameOf(a.userId),
        description: a.description,
        direction: a.direction,
        amountCentavos: a.amountCentavos,
        status: a.status,
        decisionReason: a.decisionReason,
        isSelf: a.userId === ctx.actor.id,
      })),
  };
}
