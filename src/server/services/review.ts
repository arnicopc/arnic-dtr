import { and, desc, eq, gte, ilike, inArray, lte, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type Tx } from "../db";
import {
  attendanceEvents,
  attendanceEvidence,
  attendanceFlags,
  correctionRequests,
  user,
  verificationSessions,
  workplaces,
  type AttendanceEvent,
  type CorrectionRequest,
} from "../db/schema";
import { audit } from "../audit";
import { activeDutiesFor } from "../authority";
import { can, pageScope, scopeIds } from "../access";
import { dbNow } from "../clock";
import { fail } from "../errors";
import { raiseFlag } from "../flags";
import { canDecideCorrection, canResolveFlag, canViewEvidence, enforce } from "../policies";
import { getSettings } from "../settings";
import { lockEmployee } from "../tx";
import { loadEmployeeEvents, sequenceAlternates } from "../attendance/state";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

const employee = alias(user, "employee");
const verifier = alias(user, "verifier");
const approver = alias(user, "approver");
const originalLead = alias(user, "original_lead");

// ---------------------------------------------------------------------------
// Flags
// ---------------------------------------------------------------------------

export const verifierFlagSchema = z
  .object({
    eventId: z.uuid().optional(),
    sessionId: z.uuid().optional(),
    note: z.string().trim().min(3, "Please describe the concern.").max(500),
  })
  .refine((v) => v.eventId || v.sessionId, {
    message: "Choose an event or session to flag.",
  });

/** Verifiers flag events from their own sessions; an on-duty lead may flag temporary sessions at their workplace; managers flag within scope. */
export async function flagEvent(ctx: ServiceCtx, input: z.input<typeof verifierFlagSchema>) {
  const data = verifierFlagSchema.parse(input);
  return db.transaction(async (tx) => {
    const now = ctx.now ?? (await dbNow(tx));
    const s = await getSettings(tx);
    let target: {
      employeeId: string;
      workplaceId: string;
      sessionId: string | null;
      eventId: string | null;
    };
    let sessionVerifierId: string | null = null;
    let sessionType: string | null = null;
    if (data.eventId) {
      const [ev] = await tx.select().from(attendanceEvents).where(eq(attendanceEvents.id, data.eventId));
      if (!ev) fail("NOT_FOUND", "Event not found.");
      target = {
        employeeId: ev.employeeId,
        workplaceId: ev.workplaceId,
        sessionId: ev.sessionId,
        eventId: ev.id,
      };
      if (ev.sessionId) {
        const [ses] = await tx.select().from(verificationSessions).where(eq(verificationSessions.id, ev.sessionId));
        sessionVerifierId = ses.verifierId;
        sessionType = ses.authorityType;
      }
    } else {
      const [ses] = await tx.select().from(verificationSessions).where(eq(verificationSessions.id, data.sessionId!));
      if (!ses) fail("NOT_FOUND", "Session not found.");
      target = {
        employeeId: ses.verifierId,
        workplaceId: ses.workplaceId,
        sessionId: ses.id,
        eventId: null,
      };
      sessionVerifierId = ses.verifierId;
      sessionType = ses.authorityType;
    }
    const manages = can(await accessOf(tx, ctx), "flags.decide", target.workplaceId);
    const ownSession = sessionVerifierId === ctx.actor.id;
    const leadOverTemp =
      sessionType === "temporary" &&
      ctx.actor.isLeadEligible &&
      (await activeDutiesFor(tx, { leadId: ctx.actor.id, workplaceId: target.workplaceId }, now, s.duty_grace_min))
        .length > 0;
    if (!manages && !ownSession && !leadOverTemp)
      fail("FORBIDDEN", "You can only flag events from sessions you oversee.");
    if (target.employeeId === ctx.actor.id) fail("SELF_APPROVAL", "You cannot flag your own attendance.");

    const flag = await raiseFlag(tx, {
      employeeId: target.employeeId,
      workplaceId: target.workplaceId,
      eventId: target.eventId,
      sessionId: target.eventId ? null : target.sessionId,
      type: "lead_flag",
      origin: manages && !ownSession ? "manager" : "verifier",
      raisedBy: ctx.actor.id,
      note: data.note,
      now,
    });
    await audit(tx, auditActor(ctx), {
      action: "flag.create",
      entityType: "attendance_flag",
      entityId: flag.id,
      after: flag,
      reason: data.note,
      ...auditMeta(ctx),
    });
    return flag;
  });
}

export const resolveFlagSchema = z.object({
  decision: z.enum(["upheld", "dismissed"]),
  reason: z.string().trim().min(3, "A reason is required.").max(1000),
  /** For dismissed exception events: the corrected time, or null to void without replacement. */
  correctedAt: z.coerce.date().nullish(),
});

const EXCEPTION_FLAGS = new Set(["exception_clock_out", "exception_clock_in"]);

export async function resolveFlag(ctx: ServiceCtx, flagId: string, input: z.input<typeof resolveFlagSchema>) {
  const data = resolveFlagSchema.parse(input);
  return db.transaction(async (tx) => {
    const [flag] = await tx.select().from(attendanceFlags).where(eq(attendanceFlags.id, flagId)).for("update");
    if (!flag) fail("NOT_FOUND", "Flag not found.");
    enforce(canResolveFlag(ctx.actor, flag, can(await accessOf(tx, ctx), "flags.decide", flag.workplaceId)));
    if (flag.status !== "open") fail("INVALID_STATE", "This flag is already resolved.");
    const now = ctx.now ?? (await dbNow(tx));

    let correctionId: string | null = null;
    if (EXCEPTION_FLAGS.has(flag.type) && data.decision === "dismissed" && flag.eventId) {
      const [ev] = await tx.select().from(attendanceEvents).where(eq(attendanceEvents.id, flag.eventId));
      const [request] = await tx
        .insert(correctionRequests)
        .values({
          employeeId: ev.employeeId,
          workplaceId: ev.workplaceId,
          kind: data.correctedAt ? "change_time" : "void",
          targetEventId: ev.id,
          requestedEventType: ev.eventType === "void" ? null : ev.eventType,
          requestedEffectiveAt: data.correctedAt ?? null,
          reason: `Exception review: ${data.reason}`,
          status: "pending",
          createdAt: now,
        })
        .returning();
      await applyApprovedCorrection(tx, ctx, request, now);
      const [approved] = await tx
        .update(correctionRequests)
        .set({
          status: "approved",
          reviewedBy: ctx.actor.id,
          reviewedAt: now,
          decisionReason: data.reason,
        })
        .where(eq(correctionRequests.id, request.id))
        .returning();
      correctionId = approved.id;
    }

    const [row] = await tx
      .update(attendanceFlags)
      .set({
        status: data.decision,
        resolvedBy: ctx.actor.id,
        resolvedAt: now,
        resolutionReason: data.reason,
      })
      .where(eq(attendanceFlags.id, flagId))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "flag.resolve",
      entityType: "attendance_flag",
      entityId: flagId,
      before: { status: flag.status },
      after: { status: row.status, correctionRequestId: correctionId },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return { flag: row, correctionRequestId: correctionId };
  });
}

export const flagQuerySchema = z.object({
  status: z.enum(["open", "upheld", "dismissed", "all"]).default("open"),
  type: z.string().optional(),
  q: z.string().trim().max(100).optional(),
  includeInformational: z.coerce.boolean().default(false),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function listFlags(ctx: ServiceCtx, query: z.input<typeof flagQuerySchema>) {
  const q = flagQuerySchema.parse(query);
  const scope = await scopeIds(db, pageScope(await accessOf(db, ctx), "flags"));
  if (scope.length === 0) return { rows: [], total: 0 };
  const conds: SQL[] = [inArray(attendanceFlags.workplaceId, scope)];
  if (q.status !== "all") conds.push(eq(attendanceFlags.status, q.status));
  if (q.type) conds.push(sql`${attendanceFlags.type}::text = ${q.type}`);
  if (!q.includeInformational) conds.push(eq(attendanceFlags.informational, false));
  if (q.q) conds.push(ilike(employee.name, `%${q.q}%`));
  const where = and(...conds);
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(attendanceFlags)
    .innerJoin(employee, eq(employee.id, attendanceFlags.employeeId))
    .where(where);
  const rows = await db
    .select({
      flag: attendanceFlags,
      employeeName: employee.name,
      employeeNo: employee.username,
      workplaceName: workplaces.name,
      timezone: workplaces.timezone,
      event: attendanceEvents,
    })
    .from(attendanceFlags)
    .innerJoin(employee, eq(employee.id, attendanceFlags.employeeId))
    .innerJoin(workplaces, eq(workplaces.id, attendanceFlags.workplaceId))
    .leftJoin(attendanceEvents, eq(attendanceEvents.id, attendanceFlags.eventId))
    .where(where)
    .orderBy(desc(attendanceFlags.createdAt))
    .limit(q.limit)
    .offset(q.offset);
  return { rows, total };
}

// ---------------------------------------------------------------------------
// Corrections
// ---------------------------------------------------------------------------

export const correctionSchema = z
  .object({
    kind: z.enum(["add_missing", "void", "change_time"]),
    targetEventId: z.uuid().optional(),
    eventType: z.enum(["clock_in", "clock_out"]).optional(),
    effectiveAt: z.coerce.date().optional(),
    workplaceId: z.uuid().optional(),
    reason: z.string().trim().min(5, "Please explain what needs correcting.").max(1000),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "add_missing") {
      if (!v.eventType)
        ctx.addIssue({
          code: "custom",
          path: ["eventType"],
          message: "Choose clock-in or clock-out.",
        });
      if (!v.effectiveAt)
        ctx.addIssue({
          code: "custom",
          path: ["effectiveAt"],
          message: "Enter the correct time.",
        });
    } else {
      if (!v.targetEventId)
        ctx.addIssue({
          code: "custom",
          path: ["targetEventId"],
          message: "Choose the event to correct.",
        });
      if (v.kind === "change_time" && !v.effectiveAt) {
        ctx.addIssue({
          code: "custom",
          path: ["effectiveAt"],
          message: "Enter the correct time.",
        });
      }
    }
  });

async function voidedIds(tx: Tx | typeof db, employeeId: string) {
  const rows = await tx
    .select({ id: attendanceEvents.voidsEventId })
    .from(attendanceEvents)
    .where(and(eq(attendanceEvents.employeeId, employeeId), eq(attendanceEvents.eventType, "void")));
  return new Set(rows.map((r) => r.id!));
}

export async function submitCorrection(ctx: ServiceCtx, input: z.input<typeof correctionSchema>) {
  const data = correctionSchema.parse(input);
  return db.transaction(async (tx) => {
    const now = ctx.now ?? (await dbNow(tx));
    let workplaceId = data.workplaceId ?? ctx.actor.homeWorkplaceId ?? null;
    let requestedType = data.eventType ?? null;
    if (data.targetEventId) {
      const [ev] = await tx.select().from(attendanceEvents).where(eq(attendanceEvents.id, data.targetEventId));
      if (!ev || ev.employeeId !== ctx.actor.id) fail("NOT_FOUND", "Event not found.");
      if (ev.eventType === "void" || (await voidedIds(tx, ctx.actor.id)).has(ev.id)) {
        fail("INVALID_STATE", "This event has already been corrected.");
      }
      workplaceId = ev.workplaceId;
      requestedType = ev.eventType as "clock_in" | "clock_out";
    }
    if (!workplaceId) fail("VALIDATION", "Choose the workplace for this correction.");
    if (data.effectiveAt && data.effectiveAt > now) fail("VALIDATION", "The corrected time cannot be in the future.");
    const [row] = await tx
      .insert(correctionRequests)
      .values({
        employeeId: ctx.actor.id,
        workplaceId,
        kind: data.kind,
        targetEventId: data.targetEventId ?? null,
        requestedEventType: requestedType,
        requestedEffectiveAt: data.kind === "void" ? null : (data.effectiveAt ?? null),
        reason: data.reason,
        createdAt: now,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "correction.submit",
      entityType: "correction_request",
      entityId: row.id,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function withdrawCorrection(ctx: ServiceCtx, id: string) {
  return db.transaction(async (tx) => {
    const [req] = await tx.select().from(correctionRequests).where(eq(correctionRequests.id, id)).for("update");
    if (!req || req.employeeId !== ctx.actor.id) fail("NOT_FOUND", "Request not found.");
    if (req.status !== "pending") fail("INVALID_STATE", "Only pending requests can be withdrawn.");
    const [row] = await tx
      .update(correctionRequests)
      .set({ status: "withdrawn" })
      .where(eq(correctionRequests.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "correction.withdraw",
      entityType: "correction_request",
      entityId: id,
      before: { status: "pending" },
      after: { status: "withdrawn" },
      ...auditMeta(ctx),
    });
    return row;
  });
}

/** Adds the void and/or replacement events for an approved correction, after checking the sequence still alternates. */
export async function applyApprovedCorrection(tx: Tx, ctx: ServiceCtx, req: CorrectionRequest, now: Date) {
  await lockEmployee(tx, req.employeeId);
  const events = await loadEmployeeEvents(tx, req.employeeId);
  const target = req.targetEventId ? events.find((e) => e.id === req.targetEventId) : undefined;
  if (req.targetEventId) {
    if (!target) fail("NOT_FOUND", "The event to correct no longer exists.");
    if (events.some((e) => e.voidsEventId === target.id))
      fail("INVALID_STATE", "This event has already been corrected.");
  }
  const base = {
    employeeId: req.employeeId,
    workplaceId: req.workplaceId,
    recordedAt: now,
    source: "correction" as const,
    verificationStatus: "manager_corrected" as const,
    correctionRequestId: req.id,
    createdBy: ctx.actor.id,
  };
  const additions: (typeof attendanceEvents.$inferInsert)[] = [];
  if (target)
    additions.push({
      ...base,
      eventType: "void",
      effectiveAt: target.effectiveAt,
      voidsEventId: target.id,
    });
  if (req.kind !== "void") {
    additions.push({
      ...base,
      eventType: req.requestedEventType!,
      effectiveAt: req.requestedEffectiveAt!,
    });
  }

  const simulated: AttendanceEvent[] = [
    ...events,
    ...additions.map(
      (a, i) =>
        ({
          ...a,
          id: `pending-${i}`,
          voidsEventId: a.voidsEventId ?? null,
        }) as AttendanceEvent,
    ),
  ];
  if (!sequenceAlternates(simulated)) {
    fail("INVALID_STATE", "This correction would leave clock-ins and clock-outs out of order.");
  }
  return tx.insert(attendanceEvents).values(additions).returning();
}

export const decideCorrectionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  reason: z.string().trim().min(3, "A reason is required.").max(1000),
});

export async function decideCorrection(ctx: ServiceCtx, id: string, input: z.input<typeof decideCorrectionSchema>) {
  const data = decideCorrectionSchema.parse(input);
  return db.transaction(async (tx) => {
    const [req] = await tx.select().from(correctionRequests).where(eq(correctionRequests.id, id)).for("update");
    if (!req) fail("NOT_FOUND", "Request not found.");
    enforce(canDecideCorrection(ctx.actor, req, can(await accessOf(tx, ctx), "corrections.decide", req.workplaceId)));
    if (req.status !== "pending") fail("INVALID_STATE", "This request has already been decided.");
    const now = ctx.now ?? (await dbNow(tx));
    const created = data.decision === "approve" ? await applyApprovedCorrection(tx, ctx, req, now) : [];
    const [row] = await tx
      .update(correctionRequests)
      .set({
        status: data.decision === "approve" ? "approved" : "rejected",
        reviewedBy: ctx.actor.id,
        reviewedAt: now,
        decisionReason: data.reason,
      })
      .where(eq(correctionRequests.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: data.decision === "approve" ? "correction.approve" : "correction.reject",
      entityType: "correction_request",
      entityId: id,
      before: { status: "pending" },
      after: { status: row.status, eventIds: created.map((e) => e.id) },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return { request: row, events: created };
  });
}

export async function listCorrections(
  ctx: ServiceCtx,
  status: "pending" | "approved" | "rejected" | "withdrawn" | "all" = "pending",
) {
  const scope = await scopeIds(db, pageScope(await accessOf(db, ctx), "corrections"));
  if (scope.length === 0) return [];
  const conds: SQL[] = [inArray(correctionRequests.workplaceId, scope)];
  if (status !== "all") conds.push(eq(correctionRequests.status, status));
  return db
    .select({
      request: correctionRequests,
      employeeName: employee.name,
      employeeNo: employee.username,
      workplaceName: workplaces.name,
      timezone: workplaces.timezone,
      target: attendanceEvents,
    })
    .from(correctionRequests)
    .innerJoin(employee, eq(employee.id, correctionRequests.employeeId))
    .innerJoin(workplaces, eq(workplaces.id, correctionRequests.workplaceId))
    .leftJoin(attendanceEvents, eq(attendanceEvents.id, correctionRequests.targetEventId))
    .where(and(...conds))
    .orderBy(desc(correctionRequests.createdAt))
    .limit(200);
}

export async function myCorrections(ctx: ServiceCtx) {
  return db
    .select({
      request: correctionRequests,
      workplaceName: workplaces.name,
      timezone: workplaces.timezone,
      reviewerName: approver.name,
    })
    .from(correctionRequests)
    .innerJoin(workplaces, eq(workplaces.id, correctionRequests.workplaceId))
    .leftJoin(approver, eq(approver.id, correctionRequests.reviewedBy))
    .where(eq(correctionRequests.employeeId, ctx.actor.id))
    .orderBy(desc(correctionRequests.createdAt))
    .limit(100);
}

// ---------------------------------------------------------------------------
// Long open shifts
// ---------------------------------------------------------------------------

export type OpenShiftRow = {
  event_id: string;
  employee_id: string;
  employee_name: string;
  employee_no: string | null;
  workplace_id: string;
  workplace_name: string;
  timezone: string;
  effective_at: Date;
  open_hours: number;
};

/** Employees whose latest effective event is a clock-in older than the threshold. */
export async function findLongOpenShifts(conn: Tx | typeof db, now: Date, overHours: number, workplaceIds?: string[]) {
  const scopeFilter = workplaceIds
    ? workplaceIds.length
      ? sql`and l.workplace_id in (${sql.join(
          workplaceIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`
      : sql`and false`
    : sql``;
  const result = await conn.execute<OpenShiftRow>(sql`
    with effective as (
      select e.* from attendance_events e
      where e.event_type <> 'void'
        and not exists (select 1 from attendance_events v where v.voids_event_id = e.id)
    ), latest as (
      select distinct on (employee_id) * from effective
      order by employee_id, effective_at desc, recorded_at desc
    )
    select l.id as event_id, l.employee_id, u.name as employee_name, u.username as employee_no,
           l.workplace_id, w.name as workplace_name, w.timezone, l.effective_at,
           extract(epoch from (${now}::timestamptz - l.effective_at)) / 3600 as open_hours
    from latest l
    join "user" u on u.id = l.employee_id
    join workplaces w on w.id = l.workplace_id
    where l.event_type = 'clock_in'
      and l.effective_at < ${now}::timestamptz - make_interval(hours => ${overHours})
      ${scopeFilter}
    order by l.effective_at asc
  `);
  return result.rows.map((r) => ({
    ...r,
    effective_at: new Date(r.effective_at),
    open_hours: Number(r.open_hours),
  }));
}

export async function listLongOpenShifts(ctx: ServiceCtx) {
  const now = ctx.now ?? (await dbNow(db));
  const s = await getSettings(db);
  const scope = await scopeIds(db, pageScope(await accessOf(db, ctx), "shifts"));
  return findLongOpenShifts(db, now, s.max_open_shift_h, scope);
}

/** Raises a long_shift flag once per open clock-in past the threshold. Used by the daily maintenance job. */
export async function reconcileLongShifts(now: Date) {
  const s = await getSettings(db);
  const rows = await findLongOpenShifts(db, now, s.max_open_shift_h);
  let raised = 0;
  for (const r of rows) {
    const inserted = await db
      .insert(attendanceFlags)
      .values({
        employeeId: r.employee_id,
        workplaceId: r.workplace_id,
        eventId: r.event_id,
        type: "long_shift",
        origin: "system",
        note: `Shift open for more than ${s.max_open_shift_h} hours.`,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: attendanceFlags.id });
    raised += inserted.length;
  }
  return raised;
}

// ---------------------------------------------------------------------------
// Reports & evidence
// ---------------------------------------------------------------------------

export async function temporaryVerifierReport(ctx: ServiceCtx, range: { from: Date; to: Date }) {
  const scope = await scopeIds(db, pageScope(await accessOf(db, ctx), "report"));
  if (scope.length === 0) return [];
  return db
    .select({
      event: attendanceEvents,
      employeeName: employee.name,
      verifierName: verifier.name,
      approverName: approver.name,
      originalLeadName: originalLead.name,
      workplaceName: workplaces.name,
      timezone: workplaces.timezone,
    })
    .from(attendanceEvents)
    .innerJoin(employee, eq(employee.id, attendanceEvents.employeeId))
    .innerJoin(workplaces, eq(workplaces.id, attendanceEvents.workplaceId))
    .leftJoin(verifier, eq(verifier.id, attendanceEvents.verifierId))
    .leftJoin(approver, eq(approver.id, attendanceEvents.authorisedById))
    .leftJoin(originalLead, eq(originalLead.id, attendanceEvents.originalLeadId))
    .where(
      and(
        eq(attendanceEvents.verifierType, "temporary"),
        inArray(attendanceEvents.workplaceId, scope),
        gte(attendanceEvents.recordedAt, range.from),
        lte(attendanceEvents.recordedAt, range.to),
      ),
    )
    .orderBy(desc(attendanceEvents.recordedAt))
    .limit(1000);
}

/** Coordinates, IP and device for one event. Manager reads are written to the audit log. */
export async function viewEvidence(ctx: ServiceCtx, eventId: string) {
  const [row] = await db
    .select({ event: attendanceEvents, evidence: attendanceEvidence })
    .from(attendanceEvents)
    .leftJoin(attendanceEvidence, eq(attendanceEvidence.eventId, attendanceEvents.id))
    .where(eq(attendanceEvents.id, eventId));
  if (!row) fail("NOT_FOUND", "Event not found.");
  enforce(
    canViewEvidence(
      ctx.actor,
      row.event.employeeId,
      can(await accessOf(db, ctx), "evidence.view", row.event.workplaceId),
    ),
  );
  if (ctx.actor.id !== row.event.employeeId) {
    await audit(db, auditActor(ctx), {
      action: "evidence.view",
      entityType: "attendance_event",
      entityId: eventId,
      ...auditMeta(ctx),
    });
  }
  const ev = row.evidence;
  return {
    eventId,
    geoStatus: row.event.geoStatus,
    distanceBand: row.event.distanceBand,
    purged: !!ev?.purgedAt,
    latitude: ev?.latitude ?? null,
    longitude: ev?.longitude ?? null,
    accuracyM: ev?.accuracyM ?? null,
    distanceM: ev?.distanceM ?? null,
    ip: ev?.ip ?? null,
    userAgent: ev?.userAgent ?? null,
    deviceId: ev?.deviceId ?? null,
    capturedAt: ev?.capturedAt?.toISOString() ?? null,
  };
}
