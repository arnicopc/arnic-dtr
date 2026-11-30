import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { payAdjustments, payrollRuns, payslipLines, payslips, recurringDeductions, user } from "../db/schema";
import { audit } from "../audit";
import { can } from "../access";
import { dbNow } from "../clock";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { addDays, isLocalDate, localDateFor, type LocalDate } from "../timesheets/dates";
import { DEFAULT_TZ } from "@/lib/time";
import { parsePesos } from "@/lib/gov-ids";
import { loadPeriodContext } from "./pay-schedule";
import { periodsBetween } from "../payroll/periods";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

const creator = alias(user, "creator");
const reason = z.string().trim().min(3, "A reason is required.").max(500);
const localDate = z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD).");
const pesos = z.union([z.string(), z.number()]);

export const deductionSchema = z.object({
  kind: z.enum(["sss_loan", "pagibig_loan", "cash_advance", "other"]),
  description: z.string().trim().min(2, "Describe the deduction.").max(80),
  principal: pesos,
  perPeriod: pesos,
  startsOn: localDate,
  reason,
});
export const deductionStatusSchema = z.object({ status: z.enum(["active", "paused", "cancelled"]), reason });

export const adjustmentSchema = z.object({
  periodStartsOn: localDate,
  direction: z.enum(["earning", "deduction"]),
  taxable: z.boolean(),
  description: z.string().trim().min(2, "Describe the adjustment.").max(80),
  amount: pesos,
  reason,
});
export const adjustmentDecisionSchema = z.object({ decision: z.enum(["accept", "dismiss", "cancel"]), reason });

export const DEDUCTION_LABELS = {
  sss_loan: "SSS salary loan",
  pagibig_loan: "Pag-IBIG loan",
  cash_advance: "Cash advance",
  other: "Other deduction",
} as const;

const amountOf = (raw: string | number, path: string) => {
  const cents = parsePesos(raw);
  if (!cents) fail("VALIDATION", "Enter an amount in pesos.", [{ path, message: "Enter an amount like 500.00." }]);
  return cents;
};

/** Amount still owed: the principal less what released payslips have deducted. */
export async function deductionBalances(conn: DbOrTx, ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const deducted = await conn
    .select({
      id: payslipLines.recurringDeductionId,
      total: sql<number>`coalesce(sum(${payslipLines.amountCentavos}), 0)::bigint`,
    })
    .from(payslipLines)
    .innerJoin(payslips, eq(payslips.id, payslipLines.payslipId))
    .innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId))
    .where(and(inArray(payslipLines.recurringDeductionId, ids), eq(payrollRuns.status, "released")))
    .groupBy(payslipLines.recurringDeductionId);
  const rows = await conn.select().from(recurringDeductions).where(inArray(recurringDeductions.id, ids));
  return new Map(
    rows.map((r) => [r.id, r.principalCentavos - Number(deducted.find((d) => d.id === r.id)?.total ?? 0)]),
  );
}

async function requireOrg(conn: DbOrTx, ctx: ServiceCtx, permission: "payroll.employees" | "payroll.prepare") {
  enforce(permitted(can(await accessOf(conn, ctx), permission), "You don't have permission to change this."));
}

export async function addDeduction(ctx: ServiceCtx, userId: string, input: z.input<typeof deductionSchema>) {
  const data = deductionSchema.parse(input);
  const principal = amountOf(data.principal, "principal");
  const perPeriod = amountOf(data.perPeriod, "perPeriod");
  if (perPeriod > principal)
    fail("VALIDATION", "The amount per payroll can't be more than the total.", [
      { path: "perPeriod", message: "More than the total." },
    ]);
  return db.transaction(async (tx) => {
    await requireOrg(tx, ctx, "payroll.employees");
    if (userId === ctx.actor.id) fail("SELF_APPROVAL", "Someone else must set up your own deductions.");
    const [row] = await tx
      .insert(recurringDeductions)
      .values({
        userId,
        kind: data.kind,
        description: data.description,
        principalCentavos: principal,
        perPeriodCentavos: perPeriod,
        startsOn: data.startsOn,
        reason: data.reason,
        createdBy: ctx.actor.id,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "deduction.add",
      entityType: "recurring_deduction",
      entityId: row.id,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function setDeductionStatus(ctx: ServiceCtx, id: string, input: z.input<typeof deductionStatusSchema>) {
  const data = deductionStatusSchema.parse(input);
  return db.transaction(async (tx) => {
    await requireOrg(tx, ctx, "payroll.employees");
    const [before] = await tx.select().from(recurringDeductions).where(eq(recurringDeductions.id, id)).for("update");
    if (!before) fail("NOT_FOUND", "Deduction not found.");
    if (before.userId === ctx.actor.id) fail("SELF_APPROVAL", "Someone else must change your own deductions.");
    if (before.status === "completed" || before.status === "cancelled")
      fail("INVALID_STATE", "This deduction is finished.");
    const now = ctx.now ?? (await dbNow(tx));
    const [row] = await tx
      .update(recurringDeductions)
      .set({ status: data.status, statusReason: data.reason, updatedAt: now })
      .where(eq(recurringDeductions.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: `deduction.${data.status === "active" ? "resume" : data.status === "paused" ? "pause" : "cancel"}`,
      entityType: "recurring_deduction",
      entityId: id,
      before,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

/** Deductions that apply to a payroll paid on the given date, with their balances. */
export async function deductionsDue(conn: DbOrTx, userId: string, payDate: LocalDate) {
  const rows = await conn
    .select()
    .from(recurringDeductions)
    .where(and(eq(recurringDeductions.userId, userId), eq(recurringDeductions.status, "active")));
  const due = rows.filter((r) => r.startsOn <= payDate);
  const balances = await deductionBalances(
    conn,
    due.map((r) => r.id),
  );
  return due
    .map((r) => ({
      id: r.id,
      description: r.description,
      perPeriodCentavos: r.perPeriodCentavos,
      balanceCentavos: balances.get(r.id) ?? 0,
    }))
    .filter((r) => r.balanceCentavos > 0);
}

async function assertPeriodOpen(conn: DbOrTx, periodStartsOn: LocalDate) {
  const pc = await loadPeriodContext(conn);
  if (!periodsBetween(pc, periodStartsOn, periodStartsOn).some((p) => p.startsOn === periodStartsOn)) {
    fail("VALIDATION", "Choose a pay period.", [
      { path: "periodStartsOn", message: "No pay period starts on that date." },
    ]);
  }
  const [run] = await conn
    .select({ status: payrollRuns.status })
    .from(payrollRuns)
    .where(
      and(
        eq(payrollRuns.kind, "regular"),
        eq(payrollRuns.startsOn, periodStartsOn),
        ne(payrollRuns.status, "cancelled"),
      ),
    );
  if (run && !["draft", "computed"].includes(run.status)) {
    fail("INVALID_STATE", "That period's payroll has been submitted. Choose a later period.");
  }
}

export async function addAdjustment(ctx: ServiceCtx, userId: string, input: z.input<typeof adjustmentSchema>) {
  const data = adjustmentSchema.parse(input);
  const amount = amountOf(data.amount, "amount");
  return db.transaction(async (tx) => {
    await requireOrg(tx, ctx, "payroll.prepare");
    if (userId === ctx.actor.id) fail("SELF_APPROVAL", "Someone else must add adjustments to your own pay.");
    await assertPeriodOpen(tx, data.periodStartsOn);
    const [row] = await tx
      .insert(payAdjustments)
      .values({
        userId,
        periodStartsOn: data.periodStartsOn,
        direction: data.direction,
        taxable: data.taxable,
        description: data.description,
        amountCentavos: amount,
        reason: data.reason,
        status: "accepted",
        createdBy: ctx.actor.id,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "adjustment.add",
      entityType: "pay_adjustment",
      entityId: row.id,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

/** Accept or dismiss a proposed retroactive difference, or cancel a manual adjustment that hasn't been paid. */
export async function decideAdjustment(ctx: ServiceCtx, id: string, input: z.input<typeof adjustmentDecisionSchema>) {
  const data = adjustmentDecisionSchema.parse(input);
  return db.transaction(async (tx) => {
    await requireOrg(tx, ctx, "payroll.prepare");
    const [before] = await tx.select().from(payAdjustments).where(eq(payAdjustments.id, id)).for("update");
    if (!before) fail("NOT_FOUND", "Adjustment not found.");
    if (before.userId === ctx.actor.id) fail("SELF_APPROVAL", "Someone else must decide adjustments to your own pay.");
    if (data.decision === "cancel" ? before.status !== "accepted" : before.status !== "proposed") {
      fail("INVALID_STATE", "This adjustment can't be changed now.");
    }
    await assertPeriodOpen(tx, before.periodStartsOn);
    const now = ctx.now ?? (await dbNow(tx));
    const status = data.decision === "accept" ? "accepted" : data.decision === "dismiss" ? "dismissed" : "cancelled";
    const [row] = await tx
      .update(payAdjustments)
      .set({ status, decidedBy: ctx.actor.id, decidedAt: now, decisionReason: data.reason })
      .where(eq(payAdjustments.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: `adjustment.${data.decision}`,
      entityType: "pay_adjustment",
      entityId: id,
      before,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

/** Loans, deductions and adjustments for the pay-record sheet. */
export async function payExtrasFor(ctx: ServiceCtx, userId: string) {
  const access = await accessOf(db, ctx);
  enforce(
    permitted(can(access, "payroll.employees") || can(access, "payroll.prepare"), "Only payroll staff can see this."),
  );
  const deductions = await db
    .select({ d: recurringDeductions, createdByName: creator.name })
    .from(recurringDeductions)
    .innerJoin(creator, eq(creator.id, recurringDeductions.createdBy))
    .where(eq(recurringDeductions.userId, userId))
    .orderBy(desc(recurringDeductions.createdAt));
  const balances = await deductionBalances(
    db,
    deductions.map((d) => d.d.id),
  );
  const adjustments = await db
    .select({ a: payAdjustments, createdByName: creator.name })
    .from(payAdjustments)
    .leftJoin(creator, eq(creator.id, payAdjustments.createdBy))
    .where(eq(payAdjustments.userId, userId))
    .orderBy(desc(payAdjustments.periodStartsOn), desc(payAdjustments.createdAt))
    .limit(50);
  const today = localDateFor(ctx.now ?? (await dbNow(db)), DEFAULT_TZ);
  const periods = periodsBetween(await loadPeriodContext(db), addDays(today, -20), addDays(today, 75));
  const closed = periods.length
    ? await db
        .select({ startsOn: payrollRuns.startsOn })
        .from(payrollRuns)
        .where(
          and(
            eq(payrollRuns.kind, "regular"),
            inArray(
              payrollRuns.startsOn,
              periods.map((p) => p.startsOn),
            ),
            inArray(payrollRuns.status, ["submitted", "approved", "released"]),
          ),
        )
    : [];
  return {
    openPeriods: periods
      .filter((p) => !closed.some((c) => c.startsOn === p.startsOn))
      .map((p) => ({ startsOn: p.startsOn, endsOn: p.endsOn, payDate: p.payDate })),
    canManageDeductions: can(access, "payroll.employees") && userId !== ctx.actor.id,
    canManageAdjustments: can(access, "payroll.prepare") && userId !== ctx.actor.id,
    deductions: deductions.map(({ d, createdByName }) => ({
      id: d.id,
      kind: d.kind,
      kindLabel: DEDUCTION_LABELS[d.kind],
      description: d.description,
      principalCentavos: d.principalCentavos,
      perPeriodCentavos: d.perPeriodCentavos,
      balanceCentavos: balances.get(d.id) ?? d.principalCentavos,
      startsOn: d.startsOn,
      status: d.status,
      statusReason: d.statusReason,
      createdByName,
    })),
    adjustments: adjustments.map(({ a, createdByName }) => ({
      id: a.id,
      periodStartsOn: a.periodStartsOn,
      direction: a.direction,
      taxable: a.taxable,
      description: a.description,
      amountCentavos: a.amountCentavos,
      status: a.status,
      retro: !!a.retroOfPayslipId,
      reason: a.reason ?? a.decisionReason,
      createdByName: createdByName ?? "System",
    })),
  };
}
