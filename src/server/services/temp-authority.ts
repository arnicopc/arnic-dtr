import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { tempVerifierGrants, user, workplaces, type TempVerifierGrant } from "../db/schema";
import { audit } from "../audit";
import { activeDutiesFor, isGrantActive } from "../authority";
import { can, pageScope, scopeIds } from "../access";
import { addMinutes, dbNow } from "../clock";
import { fail } from "../errors";
import { canDecideGrant, canDirectGrant, canRevokeGrant, enforce } from "../policies";
import { getSettings, type Settings } from "../settings";
import { getAttendanceState } from "../attendance/state";
import { lockEmployee } from "../tx";
import { endSessionsForGrant } from "./sessions";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

export const requestGrantSchema = z.object({
  workplaceId: z.uuid(),
  reason: z.string().trim().min(3, "Please give a reason.").max(500),
});

export const decideGrantSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("approve"),
    durationMinutes: z.number().int().positive().optional(),
  }),
  z.object({
    decision: z.literal("reject"),
    reason: z.string().trim().min(3, "A reason is required.").max(500),
  }),
]);

export const directGrantSchema = z.object({
  granteeId: z.string().min(1),
  workplaceId: z.uuid(),
  durationMinutes: z.number().int().positive(),
  reason: z.string().trim().min(3, "A reason is required.").max(500),
});

export const revokeGrantSchema = z.object({
  reason: z.string().trim().min(3, "A reason is required.").max(500),
});

async function assertGranteeEligible(conn: DbOrTx, granteeId: string, workplaceId: string, now: Date) {
  const [grantee] = await conn.select().from(user).where(eq(user.id, granteeId));
  if (!grantee || !grantee.active || !grantee.tempVerifierEligible) {
    fail("NOT_ELIGIBLE", "This person is not eligible for temporary verifier authority.");
  }
  const state = await getAttendanceState(conn, granteeId);
  if (state.state !== "in" || state.openClockIn?.workplaceId !== workplaceId) {
    fail("NOT_ELIGIBLE", "Temporary authority requires being clocked in at this workplace.");
  }
  const existing = await conn
    .select()
    .from(tempVerifierGrants)
    .where(
      and(
        eq(tempVerifierGrants.granteeId, granteeId),
        or(eq(tempVerifierGrants.status, "pending"), eq(tempVerifierGrants.status, "approved")),
      ),
    );
  if (existing.some((g) => g.status === "pending" || isGrantActive(g, now))) {
    fail("INVALID_STATE", "There is already a pending or active temporary authority for this person.");
  }
  return grantee;
}

async function currentLeadAt(conn: DbOrTx, workplaceId: string, now: Date, s: Settings) {
  const [duty] = await activeDutiesFor(conn, { workplaceId }, now, s.duty_grace_min);
  return duty ?? null;
}

async function holdsActiveGrant(conn: DbOrTx, userId: string, now: Date) {
  const grants = await conn
    .select()
    .from(tempVerifierGrants)
    .where(and(eq(tempVerifierGrants.granteeId, userId), eq(tempVerifierGrants.status, "approved")));
  return grants.some((g) => isGrantActive(g, now));
}

export async function requestGrant(ctx: ServiceCtx, input: z.input<typeof requestGrantSchema>) {
  const data = requestGrantSchema.parse(input);
  return db.transaction(async (tx) => {
    await lockEmployee(tx, ctx.actor.id);
    const now = ctx.now ?? (await dbNow(tx));
    await assertGranteeEligible(tx, ctx.actor.id, data.workplaceId, now);
    const [row] = await tx
      .insert(tempVerifierGrants)
      .values({
        granteeId: ctx.actor.id,
        workplaceId: data.workplaceId,
        requestedAt: now,
        requestReason: data.reason,
        status: "pending",
        createdAt: now,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "temp_authority.request",
      entityType: "temp_verifier_grant",
      entityId: row.id,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function cancelOwnRequest(ctx: ServiceCtx, grantId: string) {
  return db.transaction(async (tx) => {
    const [grant] = await tx.select().from(tempVerifierGrants).where(eq(tempVerifierGrants.id, grantId)).for("update");
    if (!grant || grant.granteeId !== ctx.actor.id) fail("NOT_FOUND", "Request not found.");
    if (grant.status !== "pending") fail("INVALID_STATE", "Only pending requests can be cancelled.");
    const [row] = await tx
      .update(tempVerifierGrants)
      .set({ status: "cancelled" })
      .where(eq(tempVerifierGrants.id, grantId))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "temp_authority.cancel_request",
      entityType: "temp_verifier_grant",
      entityId: grantId,
      before: { status: "pending" },
      after: { status: "cancelled" },
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function decideGrant(ctx: ServiceCtx, grantId: string, input: z.input<typeof decideGrantSchema>) {
  const data = decideGrantSchema.parse(input);
  return db.transaction(async (tx) => {
    const [grant] = await tx.select().from(tempVerifierGrants).where(eq(tempVerifierGrants.id, grantId)).for("update");
    if (!grant) fail("NOT_FOUND", "Request not found.");
    if (grant.status !== "pending") fail("INVALID_STATE", "This request has already been decided.");
    const now = ctx.now ?? (await dbNow(tx));
    const s = await getSettings(tx);
    const actorDuty = ctx.actor.isLeadEligible
      ? (await activeDutiesFor(tx, { leadId: ctx.actor.id, workplaceId: grant.workplaceId }, now, s.duty_grace_min))[0]
      : undefined;
    const manages = can(await accessOf(tx, ctx), "temp.manage", grant.workplaceId);
    enforce(
      canDecideGrant({
        actor: ctx.actor,
        granteeId: grant.granteeId,
        actorIsOnDutyLeadHere: !!actorDuty,
        actorCanManageTemp: manages,
        actorHoldsActiveTempGrant: await holdsActiveGrant(tx, ctx.actor.id, now),
      }),
    );
    const decidedByRole = manages ? ("manager" as const) : ("duty_lead" as const);

    let update: Partial<TempVerifierGrant>;
    if (data.decision === "approve") {
      let minutes = s.temp_default_min;
      if (decidedByRole === "manager" && data.durationMinutes) {
        if (data.durationMinutes > s.temp_max_min) {
          fail("VALIDATION", `Temporary authority can last at most ${s.temp_max_min} minutes.`);
        }
        minutes = data.durationMinutes;
      }
      await assertGranteeStillOnSite(tx, grant);
      const lead = actorDuty ?? (await currentLeadAt(tx, grant.workplaceId, now, s));
      update = {
        status: "approved",
        decidedBy: ctx.actor.id,
        decidedByRole,
        decidedAt: now,
        validFrom: now,
        validUntil: addMinutes(now, minutes),
        originalLeadId: lead?.leadId ?? null,
        originalDutyAssignmentId: lead?.id ?? null,
      };
    } else {
      update = {
        status: "rejected",
        decidedBy: ctx.actor.id,
        decidedByRole,
        decidedAt: now,
        decisionReason: data.reason,
      };
    }
    const [row] = await tx.update(tempVerifierGrants).set(update).where(eq(tempVerifierGrants.id, grantId)).returning();
    await audit(tx, auditActor(ctx), {
      action: data.decision === "approve" ? "temp_authority.approve" : "temp_authority.reject",
      entityType: "temp_verifier_grant",
      entityId: grantId,
      before: { status: grant.status },
      after: row,
      reason: data.decision === "reject" ? data.reason : null,
      ...auditMeta(ctx),
    });
    return row;
  });
}

async function assertGranteeStillOnSite(conn: DbOrTx, grant: TempVerifierGrant) {
  const [grantee] = await conn.select().from(user).where(eq(user.id, grant.granteeId));
  if (!grantee?.active || !grantee.tempVerifierEligible) fail("NOT_ELIGIBLE", "This person is no longer eligible.");
  const state = await getAttendanceState(conn, grant.granteeId);
  if (state.state !== "in" || state.openClockIn?.workplaceId !== grant.workplaceId) {
    fail("NOT_ELIGIBLE", "The requester is no longer clocked in at this workplace.");
  }
}

export async function directGrant(ctx: ServiceCtx, input: z.input<typeof directGrantSchema>) {
  const data = directGrantSchema.parse(input);
  return db.transaction(async (tx) => {
    await lockEmployee(tx, data.granteeId);
    const now = ctx.now ?? (await dbNow(tx));
    const s = await getSettings(tx);
    enforce(canDirectGrant(ctx.actor, data.granteeId, can(await accessOf(tx, ctx), "temp.manage", data.workplaceId)));
    if (data.durationMinutes > s.temp_max_min) {
      fail("VALIDATION", `Temporary authority can last at most ${s.temp_max_min} minutes.`);
    }
    await assertGranteeEligible(tx, data.granteeId, data.workplaceId, now);
    const lead = await currentLeadAt(tx, data.workplaceId, now, s);
    const [row] = await tx
      .insert(tempVerifierGrants)
      .values({
        granteeId: data.granteeId,
        workplaceId: data.workplaceId,
        status: "approved",
        decidedBy: ctx.actor.id,
        decidedByRole: "manager",
        decidedAt: now,
        decisionReason: data.reason,
        validFrom: now,
        validUntil: addMinutes(now, data.durationMinutes),
        originalLeadId: lead?.leadId ?? null,
        originalDutyAssignmentId: lead?.id ?? null,
        createdAt: now,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "temp_authority.grant",
      entityType: "temp_verifier_grant",
      entityId: row.id,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function revokeGrant(ctx: ServiceCtx, grantId: string, input: z.input<typeof revokeGrantSchema>) {
  const data = revokeGrantSchema.parse(input);
  return db.transaction(async (tx) => {
    const [grant] = await tx.select().from(tempVerifierGrants).where(eq(tempVerifierGrants.id, grantId)).for("update");
    if (!grant) fail("NOT_FOUND", "Grant not found.");
    const now = ctx.now ?? (await dbNow(tx));
    if (grant.status !== "approved" || grant.revokedAt || !isGrantActive(grant, now)) {
      fail("INVALID_STATE", "This authority is not active.");
    }
    enforce(
      canRevokeGrant({
        actor: ctx.actor,
        grant,
        actorCanManageTemp: can(await accessOf(tx, ctx), "temp.manage", grant.workplaceId),
      }),
    );
    const [row] = await tx
      .update(tempVerifierGrants)
      .set({
        revokedAt: now,
        revokedBy: ctx.actor.id,
        revokeReason: data.reason,
      })
      .where(eq(tempVerifierGrants.id, grantId))
      .returning();
    await endSessionsForGrant(tx, grantId, now);
    await audit(tx, auditActor(ctx), {
      action: "temp_authority.revoke",
      entityType: "temp_verifier_grant",
      entityId: grantId,
      before: { status: grant.status, revokedAt: null },
      after: { status: row.status, revokedAt: now },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

const grantee = alias(user, "grantee");
const decider = alias(user, "decider");

function grantSelect() {
  return db
    .select({
      grant: tempVerifierGrants,
      granteeName: grantee.name,
      deciderName: decider.name,
      workplaceName: workplaces.name,
      timezone: workplaces.timezone,
    })
    .from(tempVerifierGrants)
    .innerJoin(grantee, eq(grantee.id, tempVerifierGrants.granteeId))
    .innerJoin(workplaces, eq(workplaces.id, tempVerifierGrants.workplaceId))
    .leftJoin(decider, eq(decider.id, tempVerifierGrants.decidedBy));
}

/** Workplaces whose requests and grants the actor may see: where they are on duty, or hold a temporary-authority permission. */
export async function decisionWorkplaces(ctx: ServiceCtx, now: Date): Promise<string[]> {
  const s = await getSettings(db);
  const ids = new Set<string>();
  for (const id of await scopeIds(db, pageScope(await accessOf(db, ctx), "temp"))) ids.add(id);
  if (ctx.actor.isLeadEligible) {
    for (const d of await activeDutiesFor(db, { leadId: ctx.actor.id }, now, s.duty_grace_min)) ids.add(d.workplaceId);
  }
  return [...ids];
}

export async function listPendingRequests(ctx: ServiceCtx) {
  const now = ctx.now ?? (await dbNow(db));
  const ids = await decisionWorkplaces(ctx, now);
  if (ids.length === 0) return [];
  return grantSelect()
    .where(and(eq(tempVerifierGrants.status, "pending"), inArray(tempVerifierGrants.workplaceId, ids)))
    .orderBy(desc(tempVerifierGrants.requestedAt));
}

export async function listActiveGrants(ctx: ServiceCtx) {
  const now = ctx.now ?? (await dbNow(db));
  const ids = await decisionWorkplaces(ctx, now);
  if (ids.length === 0) return [];
  const rows = await grantSelect()
    .where(
      and(
        eq(tempVerifierGrants.status, "approved"),
        isNull(tempVerifierGrants.revokedAt),
        inArray(tempVerifierGrants.workplaceId, ids),
      ),
    )
    .orderBy(desc(tempVerifierGrants.validFrom));
  return rows.filter((r) => isGrantActive(r.grant, now));
}

export async function myTempAuthority(ctx: ServiceCtx) {
  const now = ctx.now ?? (await dbNow(db));
  const rows = await grantSelect()
    .where(
      and(
        eq(tempVerifierGrants.granteeId, ctx.actor.id),
        or(eq(tempVerifierGrants.status, "pending"), eq(tempVerifierGrants.status, "approved")),
      ),
    )
    .orderBy(desc(tempVerifierGrants.createdAt));
  const pending = rows.find((r) => r.grant.status === "pending") ?? null;
  const active = rows.find((r) => isGrantActive(r.grant, now)) ?? null;
  return { pending, active, now };
}
