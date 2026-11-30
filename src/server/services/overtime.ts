import { and, asc, desc, eq, gt, inArray, lt, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db } from "../db";
import { overtimeRequests, user, workplaces } from "../db/schema";
import { audit } from "../audit";
import { can, pageScope, scopeIds, scopeOf } from "../access";
import { dbNow } from "../clock";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { addDays, isLocalDate, localDateFor, type LocalDate } from "../timesheets/dates";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

const employee = alias(user, "employee");
const decider = alias(user, "decider");
const filer = alias(user, "filer");

const reason = z.string().trim().min(3, "A reason is required.").max(500);

export const overtimeSchema = z
  .object({
    /** Omit to file for yourself. */
    userId: z.string().min(1).optional(),
    workplaceId: z.uuid().optional(),
    workDate: z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD)."),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    reason,
  })
  .refine((v) => v.endsAt > v.startsAt, { message: "End must be after start.", path: ["endsAt"] })
  .refine((v) => v.endsAt.getTime() - v.startsAt.getTime() <= 16 * 3_600_000, {
    message: "A request can cover at most 16 hours.",
    path: ["endsAt"],
  });

export const decideOvertimeSchema = z.object({ decision: z.enum(["approve", "reject"]), reason });

/** An employee asks for overtime or rest-day work, or a manager files it for them. */
export async function fileOvertime(ctx: ServiceCtx, input: z.input<typeof overtimeSchema>) {
  const data = overtimeSchema.parse(input);
  const userId = data.userId ?? ctx.actor.id;
  return db.transaction(async (tx) => {
    const [target] = await tx.select().from(user).where(eq(user.id, userId));
    if (!target?.active) fail("NOT_FOUND", "Employee not found.");
    const workplaceId = data.workplaceId ?? target.homeWorkplaceId;
    if (!workplaceId) fail("VALIDATION", "Choose the workplace where the work happens.");
    const [wp] = await tx.select().from(workplaces).where(eq(workplaces.id, workplaceId));
    if (!wp?.active) fail("NOT_FOUND", "Workplace not found.");
    if (userId !== ctx.actor.id) {
      enforce(
        permitted(
          can(await accessOf(tx, ctx), "overtime.decide", workplaceId),
          "You can only file requests for your own team.",
        ),
      );
    }
    const startDate = localDateFor(data.startsAt, wp.timezone);
    if (startDate < addDays(data.workDate, -1) || startDate > addDays(data.workDate, 1)) {
      fail("VALIDATION", "The times must be on or next to the work date.", [
        { path: "startsAt", message: "The times must be on or next to the work date." },
      ]);
    }
    const [overlap] = await tx
      .select({ id: overtimeRequests.id })
      .from(overtimeRequests)
      .where(
        and(
          eq(overtimeRequests.userId, userId),
          inArray(overtimeRequests.status, ["pending", "approved"]),
          lt(overtimeRequests.startsAt, data.endsAt),
          gt(overtimeRequests.endsAt, data.startsAt),
        ),
      );
    if (overlap) fail("INVALID_STATE", "This overlaps another pending or approved request.");
    const [row] = await tx
      .insert(overtimeRequests)
      .values({
        userId,
        workplaceId,
        workDate: data.workDate,
        startsAt: data.startsAt,
        endsAt: data.endsAt,
        reason: data.reason,
        filedBy: ctx.actor.id,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "overtime.file",
      entityType: "overtime_request",
      entityId: row.id,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function withdrawOvertime(ctx: ServiceCtx, id: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(overtimeRequests).where(eq(overtimeRequests.id, id)).for("update");
    if (!row || (row.userId !== ctx.actor.id && row.filedBy !== ctx.actor.id)) fail("NOT_FOUND", "Request not found.");
    if (row.status !== "pending") fail("INVALID_STATE", "Only a pending request can be withdrawn.");
    const [after] = await tx
      .update(overtimeRequests)
      .set({ status: "withdrawn" })
      .where(eq(overtimeRequests.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "overtime.withdraw",
      entityType: "overtime_request",
      entityId: id,
      before: row,
      after,
      ...auditMeta(ctx),
    });
    return after;
  });
}

export async function decideOvertime(ctx: ServiceCtx, id: string, input: z.input<typeof decideOvertimeSchema>) {
  const data = decideOvertimeSchema.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(overtimeRequests).where(eq(overtimeRequests.id, id)).for("update");
    if (!row) fail("NOT_FOUND", "Request not found.");
    if (row.userId === ctx.actor.id) fail("SELF_APPROVAL", "Someone else must decide your own overtime.");
    enforce(permitted(can(await accessOf(tx, ctx), "overtime.decide", row.workplaceId)));
    if (row.status !== "pending") fail("INVALID_STATE", "This request has already been decided or withdrawn.");
    const now = ctx.now ?? (await dbNow(tx));
    const [after] = await tx
      .update(overtimeRequests)
      .set({
        status: data.decision === "approve" ? "approved" : "rejected",
        decidedBy: ctx.actor.id,
        decidedAt: now,
        decisionReason: data.reason,
      })
      .where(eq(overtimeRequests.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: data.decision === "approve" ? "overtime.approve" : "overtime.reject",
      entityType: "overtime_request",
      entityId: id,
      before: row,
      after,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return after;
  });
}

const view = (r: {
  o: typeof overtimeRequests.$inferSelect;
  employeeName: string;
  workplaceName: string;
  timezone: string;
  deciderName: string | null;
  filerName: string;
}) => ({
  id: r.o.id,
  userId: r.o.userId,
  employeeName: r.employeeName,
  workplaceId: r.o.workplaceId,
  workplaceName: r.workplaceName,
  timezone: r.timezone,
  workDate: r.o.workDate,
  startsAt: r.o.startsAt.toISOString(),
  endsAt: r.o.endsAt.toISOString(),
  minutes: Math.round((r.o.endsAt.getTime() - r.o.startsAt.getTime()) / 60_000),
  reason: r.o.reason,
  status: r.o.status,
  filedByOther: r.o.filedBy !== r.o.userId,
  filerName: r.filerName,
  deciderName: r.deciderName,
  decidedAt: r.o.decidedAt?.toISOString() ?? null,
  decisionReason: r.o.decisionReason,
  createdAt: r.o.createdAt.toISOString(),
});

function baseQuery() {
  return db
    .select({
      o: overtimeRequests,
      employeeName: employee.name,
      workplaceName: workplaces.name,
      timezone: workplaces.timezone,
      deciderName: decider.name,
      filerName: filer.name,
    })
    .from(overtimeRequests)
    .innerJoin(employee, eq(employee.id, overtimeRequests.userId))
    .innerJoin(filer, eq(filer.id, overtimeRequests.filedBy))
    .innerJoin(workplaces, eq(workplaces.id, overtimeRequests.workplaceId))
    .leftJoin(decider, eq(decider.id, overtimeRequests.decidedBy));
}

export async function listOvertime(ctx: ServiceCtx, query: { status?: "pending" | "decided"; from?: LocalDate }) {
  const access = await accessOf(db, ctx);
  const ids = await scopeIds(db, pageScope(access, "overtime"));
  if (!ids.length) return { rows: [], decideScope: [] as string[] | "all" };
  const rows = await baseQuery()
    .where(
      and(
        inArray(overtimeRequests.workplaceId, ids),
        query.status === "pending"
          ? eq(overtimeRequests.status, "pending")
          : query.status === "decided"
            ? or(eq(overtimeRequests.status, "approved"), eq(overtimeRequests.status, "rejected"))
            : undefined,
        query.from ? gt(overtimeRequests.workDate, addDays(query.from, -1)) : undefined,
      ),
    )
    .orderBy(query.status === "pending" ? asc(overtimeRequests.workDate) : desc(overtimeRequests.workDate))
    .limit(500);
  const decideScope = scopeOf(access, ["overtime.decide"]);
  return { rows: rows.map(view), decideScope: decideScope === "all" ? ("all" as const) : [...decideScope] };
}

export async function myOvertime(ctx: ServiceCtx) {
  const rows = await baseQuery()
    .where(eq(overtimeRequests.userId, ctx.actor.id))
    .orderBy(desc(overtimeRequests.workDate), desc(overtimeRequests.createdAt))
    .limit(100);
  return rows.map(view);
}
