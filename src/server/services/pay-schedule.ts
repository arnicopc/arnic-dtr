import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { holidays, payDateOverrides, payrollRuns, payScheduleVersions, user } from "../db/schema";
import { audit } from "../audit";
import { can, canAnywhere } from "../access";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import {
  isCoverageStart,
  payScheduleSchema,
  periodsBetween,
  scheduleProblems,
  type PeriodContext,
} from "../payroll/periods";
import { addDays, isLocalDate, type LocalDate } from "../timesheets/dates";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

const creator = alias(user, "creator");
const localDate = z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD).");
const reason = z.string().trim().min(3, "A reason is required.").max(500);

export const newScheduleSchema = z.object({ effectiveFrom: localDate, schedule: payScheduleSchema, reason });
export const payDateSchema = z.object({ periodStartsOn: localDate, payDate: localDate, reason });

export async function loadPeriodContext(conn: DbOrTx): Promise<PeriodContext> {
  const versions = await conn.select().from(payScheduleVersions).orderBy(asc(payScheduleVersions.effectiveFrom));
  const overrides = await conn
    .select()
    .from(payDateOverrides)
    .orderBy(asc(payDateOverrides.createdAt), asc(payDateOverrides.id));
  const hols = await conn
    .select({ date: holidays.holidayDate, kind: holidays.kind })
    .from(holidays)
    .where(and(isNull(holidays.workplaceId), isNull(holidays.cancelledAt)));
  return {
    versions: versions.map((v) => ({ effectiveFrom: v.effectiveFrom, schedule: payScheduleSchema.parse(v.schedule) })),
    payDateOverrides: new Map(overrides.map((o) => [o.periodStartsOn, o.payDate])),
    nonBankingHolidays: new Set(hols.filter((h) => h.kind !== "special_working").map((h) => h.date)),
  };
}

async function requireStaff(conn: DbOrTx, ctx: ServiceCtx) {
  const access = await accessOf(conn, ctx);
  enforce(
    permitted(
      canAnywhere(access, "payroll.configure") ||
        canAnywhere(access, "payroll.prepare") ||
        canAnywhere(access, "payroll.approve"),
      "Only payroll staff can see the pay schedule.",
    ),
  );
  return access;
}

/** The end of the latest period that has a payroll run; schedule and pay date changes can't reach back past it. */
async function lastRunEnd(conn: DbOrTx): Promise<LocalDate | null> {
  const [row] = await conn
    .select({ endsOn: payrollRuns.endsOn })
    .from(payrollRuns)
    .where(and(eq(payrollRuns.kind, "regular"), ne(payrollRuns.status, "cancelled")))
    .orderBy(desc(payrollRuns.endsOn))
    .limit(1);
  return row?.endsOn ?? null;
}

export async function payScheduleOverview(ctx: ServiceCtx, today: LocalDate) {
  const access = await requireStaff(db, ctx);
  const pc = await loadPeriodContext(db);
  const versions = await db
    .select({ v: payScheduleVersions, createdByName: creator.name })
    .from(payScheduleVersions)
    .leftJoin(creator, eq(creator.id, payScheduleVersions.createdBy))
    .orderBy(desc(payScheduleVersions.effectiveFrom));
  const periods = periodsBetween(pc, addDays(today, -40), addDays(today, 330)).slice(0, 26);
  const runs = periods.length
    ? await db
        .select({ startsOn: payrollRuns.startsOn, status: payrollRuns.status })
        .from(payrollRuns)
        .where(
          and(
            eq(payrollRuns.kind, "regular"),
            inArray(
              payrollRuns.startsOn,
              periods.map((p) => p.startsOn),
            ),
            ne(payrollRuns.status, "cancelled"),
          ),
        )
    : [];
  return {
    canConfigure: can(access, "payroll.configure"),
    lastRunEnd: await lastRunEnd(db),
    versions: versions.map(({ v, createdByName }) => ({
      id: v.id,
      effectiveFrom: v.effectiveFrom,
      schedule: payScheduleSchema.parse(v.schedule),
      reason: v.reason,
      createdByName: createdByName ?? "Default",
    })),
    periods: periods.map((p) => ({ ...p, runStatus: runs.find((r) => r.startsOn === p.startsOn)?.status ?? null })),
  };
}

/** Checks a proposed schedule change and shows the periods it would produce, including any transition period. */
export async function previewScheduleChange(conn: DbOrTx, input: z.output<typeof newScheduleSchema>) {
  const problems = scheduleProblems(input.schedule);
  if (!isCoverageStart(input.schedule, input.effectiveFrom)) {
    problems.push("The start date must be the first day of one of the new schedule's payrolls.");
  }
  const pc = await loadPeriodContext(conn);
  const latest = pc.versions.at(-1);
  if (latest && input.effectiveFrom <= latest.effectiveFrom)
    problems.push("The start date must be after the current schedule's start.");
  const runEnd = await lastRunEnd(conn);
  if (runEnd && input.effectiveFrom <= runEnd)
    problems.push("The start date must be after the last period that already has a payroll run.");
  const next = { ...pc, versions: [...pc.versions, { effectiveFrom: input.effectiveFrom, schedule: input.schedule }] };
  const periods = problems.length
    ? []
    : periodsBetween(next, addDays(input.effectiveFrom, -20), addDays(input.effectiveFrom, 120));
  return { problems, periods, transition: periods.find((p) => p.transition) ?? null };
}

export async function addScheduleVersion(ctx: ServiceCtx, input: z.input<typeof newScheduleSchema>) {
  const data = newScheduleSchema.parse(input);
  return db.transaction(async (tx) => {
    enforce(
      permitted(
        can(await accessOf(tx, ctx), "payroll.configure"),
        "Only people who configure payroll can change the pay schedule.",
      ),
    );
    const preview = await previewScheduleChange(tx, data);
    if (preview.problems.length)
      fail(
        "VALIDATION",
        preview.problems[0],
        preview.problems.map((message) => ({ path: "schedule", message })),
      );
    const [row] = await tx
      .insert(payScheduleVersions)
      .values({
        effectiveFrom: data.effectiveFrom,
        schedule: data.schedule,
        reason: data.reason,
        createdBy: ctx.actor.id,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "pay_schedule.add_version",
      entityType: "pay_schedule_version",
      entityId: row.id,
      after: { ...row, transition: preview.transition },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return { version: row, transition: preview.transition };
  });
}

/** Moves one period's pay date, for example before a long holiday. Its coverage stays the same. */
export async function changePayDate(ctx: ServiceCtx, input: z.input<typeof payDateSchema>) {
  const data = payDateSchema.parse(input);
  return db.transaction(async (tx) => {
    enforce(
      permitted(
        can(await accessOf(tx, ctx), "payroll.configure"),
        "Only people who configure payroll can move pay dates.",
      ),
    );
    const pc = await loadPeriodContext(tx);
    const period = periodsBetween(pc, data.periodStartsOn, data.periodStartsOn).find(
      (p) => p.startsOn === data.periodStartsOn,
    );
    if (!period) fail("NOT_FOUND", "No pay period starts on that date.");
    if (data.payDate < addDays(period.endsOn, -14)) {
      fail("VALIDATION", "The pay date can be at most two weeks before the end of the period.");
    }
    const [run] = await tx
      .select({ id: payrollRuns.id })
      .from(payrollRuns)
      .where(
        and(
          eq(payrollRuns.kind, "regular"),
          eq(payrollRuns.startsOn, period.startsOn),
          ne(payrollRuns.status, "cancelled"),
        ),
      );
    if (run) fail("INVALID_STATE", "This period already has a payroll run. Cancel it before moving the pay date.");
    const [row] = await tx
      .insert(payDateOverrides)
      .values({ periodStartsOn: period.startsOn, payDate: data.payDate, reason: data.reason, createdBy: ctx.actor.id })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "pay_date.change",
      entityType: "pay_period",
      entityId: period.startsOn,
      before: { payDate: period.payDate },
      after: { payDate: data.payDate },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function upcomingPeriods(conn: DbOrTx, from: LocalDate, to: LocalDate) {
  const pc = await loadPeriodContext(conn);
  return periodsBetween(pc, from, to).filter((p) => p.startsOn >= from || p.endsOn >= from);
}
