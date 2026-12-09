import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { deviceChangeRequests, deviceRegistrations, user } from "../db/schema";
import { audit } from "../audit";
import { can, scopeIds, scopeOf } from "../access";
import { dbNow } from "../clock";
import { sha256 } from "../crypto";
import {
  activeRegistrationOf,
  activeRegistrationOfPhone,
  checkRegistration,
  isDeviceToken,
  registrationStatus,
} from "../devices";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { describePhone } from "@/lib/user-agent";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";
import { peopleOnly } from "../people";

/** Registered phones (D-40, BR-63): status, requests, decisions, removal and history. */

const employee = alias(user, "employee");
const decider = alias(user, "decider");

export const requestPhoneSchema = z.object({
  reason: z.string().trim().max(500, "Keep the reason under 500 characters.").optional(),
});

export const decidePhoneSchema = z
  .object({
    decision: z.enum(["approve", "reject"]),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.decision === "approve" || (v.reason?.length ?? 0) >= 3, {
    message: "Give a reason for rejecting.",
    path: ["reason"],
  });

export const removePhoneSchema = z.object({
  reason: z.string().trim().min(3, "A reason is required.").max(500),
});

function thisPhoneHash(ctx: ServiceCtx): string | null {
  const token = ctx.meta?.deviceToken;
  return isDeviceToken(token) ? sha256(token) : null;
}

async function homeWorkplaceOf(conn: DbOrTx, userId: string) {
  const [row] = await conn
    .select({ id: user.id, name: user.name, homeWorkplaceId: user.homeWorkplaceId })
    .from(user)
    .where(eq(user.id, userId));
  if (!row) fail("NOT_FOUND", "Employee not found.");
  return row;
}

/** People decide only for employees based at workplaces in their `devices.approve` scope, never for themselves. */
async function assertCanDecideFor(conn: DbOrTx, ctx: ServiceCtx, userId: string, selfMessage: string) {
  if (userId === ctx.actor.id) fail("SELF_APPROVAL", selfMessage);
  const target = await homeWorkplaceOf(conn, userId);
  enforce(permitted(can(await accessOf(conn, ctx), "devices.approve", target.homeWorkplaceId)));
  return target;
}

// ---------------------------------------------------------------------------
// Employee
// ---------------------------------------------------------------------------

export type PhoneStatus = "registered" | "unknown" | "other_employee" | "none";

/** The employee's registration and how the phone they are using right now relates to it. */
export async function myPhoneStatus(ctx: ServiceCtx) {
  const hash = thisPhoneHash(ctx);
  const [registration, pending, latestDecided] = await Promise.all([
    activeRegistrationOf(db, ctx.actor.id),
    db
      .select()
      .from(deviceChangeRequests)
      .where(and(eq(deviceChangeRequests.userId, ctx.actor.id), eq(deviceChangeRequests.status, "pending"))),
    db
      .select()
      .from(deviceChangeRequests)
      .where(
        and(
          eq(deviceChangeRequests.userId, ctx.actor.id),
          inArray(deviceChangeRequests.status, ["approved", "rejected"]),
        ),
      )
      .orderBy(desc(deviceChangeRequests.decidedAt))
      .limit(1),
  ]);
  const status: PhoneStatus = hash
    ? await registrationStatus(db, ctx.actor.id, hash)
    : registration
      ? "unknown"
      : "none";
  const p = pending[0];
  const d = latestDecided[0];
  return {
    status,
    registered: registration
      ? { description: describePhone(registration.userAgent), registeredAt: registration.registeredAt.toISOString() }
      : null,
    pending: p
      ? {
          id: p.id,
          description: describePhone(p.userAgent),
          requestedAt: p.requestedAt.toISOString(),
          reason: p.reason,
          isThisPhone: p.deviceTokenHash === hash,
        }
      : null,
    lastDecision: d
      ? {
          status: d.status as "approved" | "rejected",
          decidedAt: d.decidedAt!.toISOString(),
          reason: d.decisionReason,
          description: describePhone(d.userAgent),
        }
      : null,
  };
}

/**
 * Asks for the phone in use to become the registered phone. With no registration at all, the phone is
 * registered straight away, as on first use. A new request cancels a pending one.
 */
export async function requestPhoneChange(ctx: ServiceCtx, input: z.input<typeof requestPhoneSchema>) {
  const data = requestPhoneSchema.parse(input);
  const hash = thisPhoneHash(ctx);
  if (!hash) fail("VALIDATION", "This browser has no device ID yet. Reload the page and try again.");
  const userAgent = ctx.meta?.userAgent ?? null;
  return db.transaction(async (tx) => {
    const now = ctx.now ?? (await dbNow(tx));
    const status = await registrationStatus(tx, ctx.actor.id, hash);
    if (status === "registered") fail("INVALID_STATE", "This is already your registered phone.");
    if (status === "other_employee") fail("INVALID_STATE", "This phone is registered to another employee.");
    if (status === "none") {
      const result = await checkRegistration(tx, {
        userId: ctx.actor.id,
        tokenHash: hash,
        userAgent,
        now,
        actor: auditActor(ctx),
        ...auditMeta(ctx),
      });
      if (result === "auto_registered") return { registered: true as const, requestId: null };
      fail("INVALID_STATE", "This phone could not be registered. Reload the page and try again.");
    }

    const [pending] = await tx
      .select()
      .from(deviceChangeRequests)
      .where(and(eq(deviceChangeRequests.userId, ctx.actor.id), eq(deviceChangeRequests.status, "pending")))
      .for("update");
    if (pending) {
      await tx
        .update(deviceChangeRequests)
        .set({ status: "cancelled", decidedAt: now })
        .where(eq(deviceChangeRequests.id, pending.id));
      await audit(tx, auditActor(ctx), {
        action: "device.request.cancel",
        entityType: "device_change_request",
        entityId: pending.id,
        reason: "Replaced by a newer request",
        ...auditMeta(ctx),
      });
    }
    const [row] = await tx
      .insert(deviceChangeRequests)
      .values({
        userId: ctx.actor.id,
        deviceTokenHash: hash,
        userAgent,
        reason: data.reason || null,
        requestedAt: now,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "device.request",
      entityType: "device_change_request",
      entityId: row.id,
      after: { userAgent, reason: row.reason },
      ...auditMeta(ctx),
    });
    return { registered: false as const, requestId: row.id };
  });
}

export async function cancelPhoneRequest(ctx: ServiceCtx, id: string) {
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(deviceChangeRequests).where(eq(deviceChangeRequests.id, id)).for("update");
    if (!row || row.userId !== ctx.actor.id) fail("NOT_FOUND", "Request not found.");
    if (row.status !== "pending") fail("INVALID_STATE", "Only a pending request can be cancelled.");
    const now = ctx.now ?? (await dbNow(tx));
    await tx
      .update(deviceChangeRequests)
      .set({ status: "cancelled", decidedAt: now })
      .where(eq(deviceChangeRequests.id, id));
    await audit(tx, auditActor(ctx), {
      action: "device.request.cancel",
      entityType: "device_change_request",
      entityId: id,
      ...auditMeta(ctx),
    });
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// Managers
// ---------------------------------------------------------------------------

/** Pending requests for employees whose home workplace is in the actor's `devices.approve` scope, oldest first. */
export async function listPhoneRequests(ctx: ServiceCtx) {
  const scope = scopeOf(await accessOf(db, ctx), ["devices.approve"]);
  if (scope !== "all" && scope.size === 0) fail("FORBIDDEN", "You don't have permission to see phone requests.");
  const ids = scope === "all" ? null : await scopeIds(db, scope);
  const rows = await db
    .select({
      r: deviceChangeRequests,
      employeeName: employee.name,
      username: employee.displayUsername,
      homeWorkplaceId: employee.homeWorkplaceId,
    })
    .from(deviceChangeRequests)
    .innerJoin(employee, eq(employee.id, deviceChangeRequests.userId))
    .where(
      and(
        eq(deviceChangeRequests.status, "pending"),
        ids === null
          ? undefined
          : inArray(employee.homeWorkplaceId, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
      ),
    )
    .orderBy(asc(deviceChangeRequests.requestedAt));
  const current = rows.length
    ? await db
        .select()
        .from(deviceRegistrations)
        .where(
          and(
            inArray(
              deviceRegistrations.userId,
              rows.map((x) => x.r.userId),
            ),
            isNull(deviceRegistrations.endedAt),
          ),
        )
    : [];
  return rows.map((x) => {
    const reg = current.find((c) => c.userId === x.r.userId);
    return {
      id: x.r.id,
      userId: x.r.userId,
      employeeName: x.employeeName,
      username: x.username,
      requestedPhone: describePhone(x.r.userAgent),
      currentPhone: reg ? describePhone(reg.userAgent) : null,
      currentSince: reg?.registeredAt.toISOString() ?? null,
      requestedAt: x.r.requestedAt.toISOString(),
      reason: x.r.reason,
      isOwn: x.r.userId === ctx.actor.id,
    };
  });
}

export async function decidePhoneRequest(ctx: ServiceCtx, id: string, input: z.input<typeof decidePhoneSchema>) {
  const data = decidePhoneSchema.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(deviceChangeRequests).where(eq(deviceChangeRequests.id, id)).for("update");
    if (!row) fail("NOT_FOUND", "Request not found.");
    await assertCanDecideFor(tx, ctx, row.userId, "Someone else must decide your own phone request.");
    if (row.status !== "pending") fail("INVALID_STATE", "This request has already been decided or cancelled.");
    const now = ctx.now ?? (await dbNow(tx));
    const reason = data.reason || null;

    if (data.decision === "approve") {
      const owner = await activeRegistrationOfPhone(tx, row.deviceTokenHash);
      if (owner && owner.userId !== row.userId) {
        fail("INVALID_STATE", "This phone has since been registered to another employee.");
      }
      const previous = await activeRegistrationOf(tx, row.userId);
      if (previous) {
        await tx
          .update(deviceRegistrations)
          .set({
            endedAt: now,
            endedReason: "replaced",
            endedBy: ctx.actor.id,
            endedNote: "Replaced by an approved request",
          })
          .where(eq(deviceRegistrations.id, previous.id));
      }
      const [registered] = await tx
        .insert(deviceRegistrations)
        .values({
          userId: row.userId,
          deviceTokenHash: row.deviceTokenHash,
          userAgent: row.userAgent,
          source: "approved_request",
          requestId: row.id,
          registeredAt: now,
        })
        .onConflictDoNothing()
        .returning();
      if (!registered) fail("INVALID_STATE", "This phone has since been registered to another employee.");
    }

    const [after] = await tx
      .update(deviceChangeRequests)
      .set({
        status: data.decision === "approve" ? "approved" : "rejected",
        decidedBy: ctx.actor.id,
        decidedAt: now,
        decisionReason: reason,
      })
      .where(eq(deviceChangeRequests.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: data.decision === "approve" ? "device.request.approve" : "device.request.reject",
      entityType: "device_change_request",
      entityId: id,
      before: { status: row.status },
      after: { status: after.status, userId: row.userId },
      reason,
      ...auditMeta(ctx),
    });
    return { id, status: after.status };
  });
}

/** Ends an employee's registration (for example, a lost phone). Their next phone registers automatically. */
export async function removePhoneRegistration(
  ctx: ServiceCtx,
  userId: string,
  input: z.input<typeof removePhoneSchema>,
) {
  const data = removePhoneSchema.parse(input);
  return db.transaction(async (tx) => {
    await assertCanDecideFor(tx, ctx, userId, "Someone else must remove your registered phone.");
    const [current] = await tx
      .select()
      .from(deviceRegistrations)
      .where(and(eq(deviceRegistrations.userId, userId), isNull(deviceRegistrations.endedAt)))
      .for("update");
    if (!current) fail("INVALID_STATE", "This employee has no registered phone.");
    const now = ctx.now ?? (await dbNow(tx));
    await tx
      .update(deviceRegistrations)
      .set({ endedAt: now, endedReason: "removed", endedBy: ctx.actor.id, endedNote: data.reason })
      .where(eq(deviceRegistrations.id, current.id));
    await audit(tx, auditActor(ctx), {
      action: "device.remove",
      entityType: "device_registration",
      entityId: current.id,
      after: { userId, endedReason: "removed" },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return { ok: true };
  });
}

/** The employee's registered phone and the history of registrations and requests, for the user details page. */
export async function phoneHistory(ctx: ServiceCtx, userId: string) {
  const target = await homeWorkplaceOf(db, userId);
  const access = await accessOf(db, ctx);
  enforce(permitted(can(access, "devices.approve", target.homeWorkplaceId)));
  const ender = alias(user, "ender");
  const [registrations, requests] = await Promise.all([
    db
      .select({ r: deviceRegistrations, endedByName: ender.name })
      .from(deviceRegistrations)
      .leftJoin(ender, eq(ender.id, deviceRegistrations.endedBy))
      .where(eq(deviceRegistrations.userId, userId))
      .orderBy(desc(deviceRegistrations.registeredAt)),
    db
      .select({ r: deviceChangeRequests, deciderName: decider.name })
      .from(deviceChangeRequests)
      .leftJoin(decider, eq(decider.id, deviceChangeRequests.decidedBy))
      .where(eq(deviceChangeRequests.userId, userId))
      .orderBy(desc(deviceChangeRequests.requestedAt)),
  ]);
  const current = registrations.find((x) => !x.r.endedAt);
  return {
    canManage: userId !== ctx.actor.id,
    current: current
      ? {
          description: describePhone(current.r.userAgent),
          registeredAt: current.r.registeredAt.toISOString(),
          source: current.r.source,
        }
      : null,
    registrations: registrations.map((x) => ({
      id: x.r.id,
      description: describePhone(x.r.userAgent),
      source: x.r.source,
      registeredAt: x.r.registeredAt.toISOString(),
      endedAt: x.r.endedAt?.toISOString() ?? null,
      endedReason: x.r.endedReason,
      endedByName: x.endedByName,
      endedNote: x.r.endedNote,
    })),
    requests: requests.map((x) => ({
      id: x.r.id,
      description: describePhone(x.r.userAgent),
      status: x.r.status,
      requestedAt: x.r.requestedAt.toISOString(),
      reason: x.r.reason,
      decidedAt: x.r.decidedAt?.toISOString() ?? null,
      deciderName: x.deciderName,
      decisionReason: x.r.decisionReason,
    })),
  };
}

/** Active employees whose home workplace is in the actor's `devices.approve` scope, with their registered phone. */
export async function listRegisteredPhones(ctx: ServiceCtx) {
  const scope = scopeOf(await accessOf(db, ctx), ["devices.approve"]);
  if (scope !== "all" && scope.size === 0) fail("FORBIDDEN", "You don't have permission to see registered phones.");
  const ids = scope === "all" ? null : await scopeIds(db, scope);
  const people = await db
    .select({ id: user.id, name: user.name, username: user.displayUsername })
    .from(user)
    .where(
      and(
        eq(user.active, true),
        peopleOnly(),
        ids === null
          ? undefined
          : inArray(user.homeWorkplaceId, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
      ),
    )
    .orderBy(asc(user.name));
  const userIds = people.map((p) => p.id);
  const [regs, pending] = userIds.length
    ? await Promise.all([
        db
          .select()
          .from(deviceRegistrations)
          .where(and(inArray(deviceRegistrations.userId, userIds), isNull(deviceRegistrations.endedAt))),
        db
          .select({ userId: deviceChangeRequests.userId })
          .from(deviceChangeRequests)
          .where(and(inArray(deviceChangeRequests.userId, userIds), eq(deviceChangeRequests.status, "pending"))),
      ])
    : [[], []];
  return people.map((p) => {
    const reg = regs.find((r) => r.userId === p.id);
    return {
      userId: p.id,
      name: p.name,
      username: p.username,
      phone: reg ? describePhone(reg.userAgent) : null,
      registeredAt: reg?.registeredAt.toISOString() ?? null,
      source: reg?.source ?? null,
      hasPendingRequest: pending.some((x) => x.userId === p.id),
      isSelf: p.id === ctx.actor.id,
    };
  });
}
