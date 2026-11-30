import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db";
import { dutyAssignments, user, workplaces } from "../db/schema";
import { audit } from "../audit";
import { can, pageScope, scopeIds } from "../access";
import { dbNow } from "../clock";
import { fail } from "../errors";
import { canAssignDuty, enforce, permitted } from "../policies";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

export const createDutySchema = z
  .object({
    leadId: z.string().min(1),
    workplaceId: z.uuid(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    isException: z.boolean().default(false),
    exceptionReason: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.endsAt > v.startsAt, {
    message: "End must be after start.",
    path: ["endsAt"],
  })
  .refine((v) => !v.isException || !!v.exceptionReason, {
    message: "A reason is required for an exception assignment.",
    path: ["exceptionReason"],
  });

export async function createDutyAssignment(ctx: ServiceCtx, input: z.input<typeof createDutySchema>) {
  const data = createDutySchema.parse(input);
  return db.transaction(async (tx) => {
    const [lead] = await tx.select().from(user).where(eq(user.id, data.leadId));
    if (!lead) fail("NOT_FOUND", "Lead not found.");
    const allowed = can(await accessOf(tx, ctx), "duty.manage", data.workplaceId);
    enforce(canAssignDuty(ctx.actor, allowed, lead, data.isException));
    const [row] = await tx
      .insert(dutyAssignments)
      .values({
        leadId: data.leadId,
        workplaceId: data.workplaceId,
        startsAt: data.startsAt,
        endsAt: data.endsAt,
        isException: data.isException,
        exceptionReason: data.isException ? data.exceptionReason! : null,
        createdBy: ctx.actor.id,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: data.isException ? "duty.create_exception" : "duty.create",
      entityType: "duty_assignment",
      entityId: row.id,
      after: row,
      reason: data.exceptionReason ?? null,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function cancelDutyAssignment(ctx: ServiceCtx, id: string, reason: string) {
  if (!reason?.trim()) fail("VALIDATION", "A reason is required.");
  return db.transaction(async (tx) => {
    const [duty] = await tx.select().from(dutyAssignments).where(eq(dutyAssignments.id, id)).for("update");
    if (!duty) fail("NOT_FOUND", "Duty assignment not found.");
    enforce(permitted(can(await accessOf(tx, ctx), "duty.manage", duty.workplaceId)));
    if (duty.cancelledAt) fail("INVALID_STATE", "This assignment is already cancelled.");
    const now = ctx.now ?? (await dbNow(tx));
    const [row] = await tx
      .update(dutyAssignments)
      .set({
        cancelledAt: now,
        cancelledBy: ctx.actor.id,
        cancelReason: reason.trim(),
      })
      .where(eq(dutyAssignments.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "duty.cancel",
      entityType: "duty_assignment",
      entityId: id,
      before: duty,
      after: row,
      reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function listDutyAssignments(ctx: ServiceCtx, range: { from: Date; to: Date }) {
  const scope = await scopeIds(db, pageScope(await accessOf(db, ctx), "duty"));
  if (scope.length === 0) return [];
  return db
    .select({
      id: dutyAssignments.id,
      leadId: dutyAssignments.leadId,
      leadName: user.name,
      workplaceId: dutyAssignments.workplaceId,
      workplaceName: workplaces.name,
      timezone: workplaces.timezone,
      startsAt: dutyAssignments.startsAt,
      endsAt: dutyAssignments.endsAt,
      isException: dutyAssignments.isException,
      exceptionReason: dutyAssignments.exceptionReason,
      cancelledAt: dutyAssignments.cancelledAt,
      cancelReason: dutyAssignments.cancelReason,
    })
    .from(dutyAssignments)
    .innerJoin(user, eq(user.id, dutyAssignments.leadId))
    .innerJoin(workplaces, eq(workplaces.id, dutyAssignments.workplaceId))
    .where(
      and(
        inArray(dutyAssignments.workplaceId, scope),
        lte(dutyAssignments.startsAt, range.to),
        gte(dutyAssignments.endsAt, range.from),
      ),
    )
    .orderBy(asc(dutyAssignments.startsAt));
}
