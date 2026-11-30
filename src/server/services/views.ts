import { and, desc, eq, gt, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "../db";
import {
  attendanceEvents,
  attendanceFlags,
  correctionRequests,
  dutyAssignments,
  scanAttempts,
  user,
  userPhotos,
  verificationSessions,
  workplaces,
} from "../db/schema";
import { activeDutiesFor, isGrantActive, resolveAuthority } from "../authority";
import { pageScope, type Scope } from "../access";
import { dbNow, secondsBetween } from "../clock";
import { fail } from "../errors";
import { getSettings } from "../settings";
import { effectiveEvents, stateFromEvents, loadEmployeeEvents } from "../attendance/state";
import { exceptionAvailability } from "./exceptions";
import { myTempAuthority } from "./temp-authority";
import { accessOf, type ServiceCtx } from "./context";

const inScopeOf = (scope: Scope, id: string) => scope === "all" || scope.has(id);
import { localDateKey } from "@/lib/time";

const verifier = alias(user, "verifier");
const employee = alias(user, "employee");

export async function employeeStatus(ctx: ServiceCtx) {
  const now = ctx.now ?? (await dbNow(db));
  const s = await getSettings(db);
  const events = await loadEmployeeEvents(db, ctx.actor.id);
  const state = stateFromEvents(events);
  const last = state.lastEvent;
  let lastVerifierName: string | null = null;
  let workplace: { id: string; name: string; timezone: string } | null = null;
  if (last) {
    const [row] = await db
      .select({
        verifierName: verifier.name,
        wid: workplaces.id,
        wname: workplaces.name,
        tz: workplaces.timezone,
      })
      .from(attendanceEvents)
      .innerJoin(workplaces, eq(workplaces.id, attendanceEvents.workplaceId))
      .leftJoin(verifier, eq(verifier.id, attendanceEvents.verifierId))
      .where(eq(attendanceEvents.id, last.id));
    lastVerifierName = row?.verifierName ?? null;
    workplace = row ? { id: row.wid, name: row.wname, timezone: row.tz } : null;
  }
  if (!workplace && ctx.actor.homeWorkplaceId) {
    const [w] = await db.select().from(workplaces).where(eq(workplaces.id, ctx.actor.homeWorkplaceId));
    if (w) workplace = { id: w.id, name: w.name, timezone: w.timezone };
  }
  const openHours = state.openClockIn ? secondsBetween(state.openClockIn.effectiveAt, now) / 3600 : 0;
  const availability = await exceptionAvailability(db, ctx.actor, now, s);
  const temp = await myTempAuthority({ ...ctx, now });
  const duties = ctx.actor.isLeadEligible
    ? await activeDutiesFor(db, { leadId: ctx.actor.id }, now, s.duty_grace_min)
    : [];
  return {
    serverTime: now.toISOString(),
    state: state.state,
    since: state.openClockIn?.effectiveAt.toISOString() ?? last?.effectiveAt.toISOString() ?? null,
    openHours,
    longShift: state.state === "in" && openHours > s.max_open_shift_h,
    maxOpenShiftH: s.max_open_shift_h,
    lastEvent: last
      ? {
          id: last.id,
          type: last.eventType,
          at: last.effectiveAt.toISOString(),
          verificationStatus: last.verificationStatus,
          verifierType: last.verifierType,
          verifierName: lastVerifierName,
          geoStatus: last.geoStatus,
        }
      : null,
    workplace,
    ...availability,
    isLeadOnDuty: duties.length > 0,
    tempAuthority: {
      pending: temp.pending
        ? {
            id: temp.pending.grant.id,
            workplaceName: temp.pending.workplaceName,
          }
        : null,
      active: temp.active
        ? {
            id: temp.active.grant.id,
            workplaceId: temp.active.grant.workplaceId,
            workplaceName: temp.active.workplaceName,
            validUntil: temp.active.grant.validUntil!.toISOString(),
            approverName: temp.active.deciderName,
          }
        : null,
    },
  };
}

export type HistoryDay = {
  date: string;
  events: {
    id: string;
    type: string;
    at: string;
    recordedAt: string;
    source: string;
    verificationStatus: string;
    verifierType: string | null;
    verifierName: string | null;
    geoStatus: string | null;
    voided: boolean;
    exceptionReason: string | null;
    flags: { type: string; status: string; informational: boolean }[];
  }[];
};

export async function employeeHistory(ctx: ServiceCtx, range: { from: Date; to: Date }) {
  const rows = await db
    .select({
      event: attendanceEvents,
      verifierName: verifier.name,
      timezone: workplaces.timezone,
    })
    .from(attendanceEvents)
    .innerJoin(workplaces, eq(workplaces.id, attendanceEvents.workplaceId))
    .leftJoin(verifier, eq(verifier.id, attendanceEvents.verifierId))
    .where(
      and(
        eq(attendanceEvents.employeeId, ctx.actor.id),
        gte(attendanceEvents.effectiveAt, range.from),
        lte(attendanceEvents.effectiveAt, range.to),
      ),
    )
    .orderBy(desc(attendanceEvents.effectiveAt));
  const all = await loadEmployeeEvents(db, ctx.actor.id);
  const effectiveIds = new Set(effectiveEvents(all).map((e) => e.id));
  const ids = rows.map((r) => r.event.id);
  const flags = ids.length
    ? await db
        .select({
          eventId: attendanceFlags.eventId,
          type: attendanceFlags.type,
          status: attendanceFlags.status,
          informational: attendanceFlags.informational,
        })
        .from(attendanceFlags)
        .where(inArray(attendanceFlags.eventId, ids))
    : [];
  const byDay = new Map<string, HistoryDay>();
  for (const r of rows) {
    if (r.event.eventType === "void") continue;
    const key = localDateKey(r.event.effectiveAt, r.timezone);
    if (!byDay.has(key)) byDay.set(key, { date: key, events: [] });
    byDay.get(key)!.events.push({
      id: r.event.id,
      type: r.event.eventType,
      at: r.event.effectiveAt.toISOString(),
      recordedAt: r.event.recordedAt.toISOString(),
      source: r.event.source,
      verificationStatus: r.event.verificationStatus,
      verifierType: r.event.verifierType,
      verifierName: r.verifierName,
      geoStatus: r.event.geoStatus,
      voided: !effectiveIds.has(r.event.id),
      exceptionReason: r.event.exceptionReason,
      flags: flags
        .filter((f) => f.eventId === r.event.id)
        .map((f) => ({
          type: f.type,
          status: f.status,
          informational: f.informational,
        })),
    });
  }
  const corrections = await db
    .select()
    .from(correctionRequests)
    .where(and(eq(correctionRequests.employeeId, ctx.actor.id), gte(correctionRequests.createdAt, range.from)))
    .orderBy(desc(correctionRequests.createdAt));
  return { days: [...byDay.values()], corrections };
}

/** Roster for a session: the verifier, an on-duty lead overseeing a temporary session, or a manager in scope. */
export async function sessionRoster(ctx: ServiceCtx, sessionId: string, since?: Date) {
  const now = ctx.now ?? (await dbNow(db));
  const s = await getSettings(db);
  const [session] = await db.select().from(verificationSessions).where(eq(verificationSessions.id, sessionId));
  if (!session) fail("NOT_FOUND", "Session not found.");
  const own = session.verifierId === ctx.actor.id;
  if (!own) {
    const manages = inScopeOf(pageScope(await accessOf(db, ctx), "roster"), session.workplaceId);
    const leadOverTemp =
      session.authorityType === "temporary" &&
      ctx.actor.isLeadEligible &&
      (await activeDutiesFor(db, { leadId: ctx.actor.id, workplaceId: session.workplaceId }, now, s.duty_grace_min))
        .length > 0;
    if (!manages && !leadOverTemp) fail("NOT_FOUND", "Session not found.");
  }
  const sinceCond = since ? gt(attendanceEvents.recordedAt, since) : undefined;
  const events = await db
    .select({
      id: attendanceEvents.id,
      employeeId: attendanceEvents.employeeId,
      employeeName: employee.name,
      employeeNo: employee.username,
      type: attendanceEvents.eventType,
      at: attendanceEvents.recordedAt,
      geoStatus: attendanceEvents.geoStatus,
      hasPhoto: userPhotos.userId,
    })
    .from(attendanceEvents)
    .innerJoin(employee, eq(employee.id, attendanceEvents.employeeId))
    .leftJoin(userPhotos, eq(userPhotos.userId, attendanceEvents.employeeId))
    .where(and(eq(attendanceEvents.sessionId, sessionId), sinceCond))
    .orderBy(desc(attendanceEvents.recordedAt))
    .limit(300);
  const eventFlags = events.length
    ? await db
        .select({
          eventId: attendanceFlags.eventId,
          type: attendanceFlags.type,
          informational: attendanceFlags.informational,
        })
        .from(attendanceFlags)
        .where(
          inArray(
            attendanceFlags.eventId,
            events.map((e) => e.id),
          ),
        )
    : [];
  const attempts = await db
    .select({
      id: scanAttempts.id,
      employeeName: employee.name,
      result: scanAttempts.result,
      at: scanAttempts.createdAt,
    })
    .from(scanAttempts)
    .innerJoin(employee, eq(employee.id, scanAttempts.employeeId))
    .where(
      and(
        eq(scanAttempts.sessionId, sessionId),
        ne(scanAttempts.result, "accepted"),
        since ? gt(scanAttempts.createdAt, since) : undefined,
      ),
    )
    .orderBy(desc(scanAttempts.createdAt))
    .limit(100);
  const authority = await resolveAuthority(db, session, now, s);
  return {
    serverTime: now.toISOString(),
    active: authority.valid,
    session: {
      id: session.id,
      authorityType: session.authorityType,
      authorityEndsAt: session.authorityEndsAt.toISOString(),
      startedAt: session.startedAt.toISOString(),
      endedAt: session.endedAt?.toISOString() ?? null,
    },
    events: events.map((e) => ({
      id: e.id,
      employee: {
        id: e.employeeId,
        name: e.employeeName,
        employeeNo: e.employeeNo,
        hasPhoto: !!e.hasPhoto,
      },
      type: e.type,
      at: e.at.toISOString(),
      geoStatus: e.geoStatus,
      flags: eventFlags
        .filter((f) => f.eventId === e.id)
        .map((f) => ({ type: f.type, informational: f.informational })),
    })),
    attention: [
      ...attempts.map((a) => ({
        id: a.id,
        employeeName: a.employeeName,
        kind: "rejected" as const,
        reason: a.result,
        at: a.at.toISOString(),
      })),
      ...events
        .filter((e) => eventFlags.some((f) => f.eventId === e.id && !f.informational))
        .map((e) => ({
          id: e.id,
          employeeName: e.employeeName,
          kind: "flagged" as const,
          reason: eventFlags
            .filter((f) => f.eventId === e.id && !f.informational)
            .map((f) => f.type)
            .join(", "),
          at: e.at.toISOString(),
        })),
    ].sort((a, b) => b.at.localeCompare(a.at)),
    pollS: s.roster_poll_s,
  };
}

/** What the verify screen needs: active session, and which workplaces the actor could start one at. */
export async function verifierHome(ctx: ServiceCtx) {
  const now = ctx.now ?? (await dbNow(db));
  const s = await getSettings(db);
  const open = await db
    .select({
      session: verificationSessions,
      workplaceName: workplaces.name,
      timezone: workplaces.timezone,
    })
    .from(verificationSessions)
    .innerJoin(workplaces, eq(workplaces.id, verificationSessions.workplaceId))
    .where(and(eq(verificationSessions.verifierId, ctx.actor.id)))
    .orderBy(desc(verificationSessions.startedAt))
    .limit(5);
  let active: (typeof open)[number] | null = null;
  for (const row of open) {
    if (!row.session.endedAt && (await resolveAuthority(db, row.session, now, s)).valid) {
      active = row;
      break;
    }
  }
  const upcoming = ctx.actor.isLeadEligible
    ? await db
        .select()
        .from(dutyAssignments)
        .where(
          and(
            eq(dutyAssignments.leadId, ctx.actor.id),
            isNull(dutyAssignments.cancelledAt),
            gt(dutyAssignments.startsAt, now),
            lte(dutyAssignments.startsAt, new Date(now.getTime() + 24 * 3600 * 1000)),
          ),
        )
        .orderBy(dutyAssignments.startsAt)
    : [];
  const current = ctx.actor.isLeadEligible
    ? await activeDutiesFor(db, { leadId: ctx.actor.id }, now, s.duty_grace_min)
    : [];
  const temp = await myTempAuthority({ ...ctx, now });
  return {
    serverTime: now.toISOString(),
    graceMin: s.duty_grace_min,
    active: active
      ? {
          id: active.session.id,
          workplaceId: active.session.workplaceId,
          workplaceName: active.workplaceName,
          timezone: active.timezone,
          authorityType: active.session.authorityType,
          authorityEndsAt: active.session.authorityEndsAt.toISOString(),
        }
      : null,
    currentDuties: current,
    upcomingDuties: upcoming.filter((d) => !current.some((c) => c.id === d.id)),
    tempGrant: temp.active && isGrantActive(temp.active.grant, now) ? temp.active : null,
  };
}
