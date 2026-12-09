import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { leaveRecords, leaveTypes, overtimeRequests, user, workplaces, type AttendanceEvent } from "../db/schema";
import { canViewPage, pageScope, scopeIds, type Scope } from "../access";
import { dbNow } from "../clock";
import { fail } from "../errors";
import { getSettings } from "../settings";
import { effectiveEvents, loadEmployeeEvents } from "../attendance/state";
import { computeTimesheet, totalsOf, type LeaveOnDay, type Shift } from "../timesheets/compute";
import {
  addDays,
  daysBetween,
  defaultCoverageFor,
  isLocalDate,
  localDateFor,
  type LocalDate,
} from "../timesheets/dates";
import { scheduleFor } from "../timesheets/schedule";
import { DEFAULT_TZ } from "@/lib/time";
import { holidaysBetween, loadScheduleSource } from "./schedules";
import { accessOf, type ServiceCtx } from "./context";
import { peopleOnly } from "../people";

export const rangeSchema = z
  .object({
    from: z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD)."),
    to: z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD)."),
  })
  .refine((r) => r.to >= r.from && daysBetween(r.from, r.to) <= 62, "Choose a range of up to 62 days.");

/** Pairs effective events into shifts. A clock-in without a clock-out stays open. */
export function pairShifts(events: AttendanceEvent[]): Shift[] {
  const shifts: Shift[] = [];
  let open: AttendanceEvent | null = null;
  for (const e of effectiveEvents(events)) {
    if (e.eventType === "clock_in") {
      if (open) shifts.push({ inAt: open.effectiveAt, outAt: null, inEventId: open.id, outEventId: null });
      open = e;
    } else if (e.eventType === "clock_out" && open) {
      shifts.push({ inAt: open.effectiveAt, outAt: e.effectiveAt, inEventId: open.id, outEventId: e.id });
      open = null;
    }
  }
  if (open) shifts.push({ inAt: open.effectiveAt, outAt: null, inEventId: open.id, outEventId: null });
  return shifts;
}

/** The day-by-day timesheet for one employee. No permission checks: callers decide who may see it. */
export async function timesheetFor(conn: DbOrTx, userId: string, range: { from: LocalDate; to: LocalDate }, now: Date) {
  const [person] = await conn
    .select({ id: user.id, name: user.name, home: user.homeWorkplaceId, timezone: workplaces.timezone })
    .from(user)
    .leftJoin(workplaces, eq(workplaces.id, user.homeWorkplaceId))
    .where(eq(user.id, userId));
  if (!person) fail("NOT_FOUND", "Employee not found.");
  const timeZone = person.timezone ?? DEFAULT_TZ;
  const lookFrom = addDays(range.from, -12);
  const lookTo = addDays(range.to, 2);

  const [events, source, hols, overtime, leave, s] = await Promise.all([
    loadEmployeeEvents(conn, userId),
    loadScheduleSource(conn, userId),
    holidaysBetween(conn, lookFrom, lookTo, person.home),
    conn
      .select()
      .from(overtimeRequests)
      .where(
        and(
          eq(overtimeRequests.userId, userId),
          inArray(overtimeRequests.status, ["pending", "approved"]),
          gte(overtimeRequests.workDate, lookFrom),
          lte(overtimeRequests.workDate, lookTo),
        ),
      ),
    conn
      .select({ r: leaveRecords, t: leaveTypes })
      .from(leaveRecords)
      .innerJoin(leaveTypes, eq(leaveTypes.code, leaveRecords.leaveType))
      .where(
        and(
          eq(leaveRecords.userId, userId),
          isNull(leaveRecords.cancelledAt),
          gte(leaveRecords.leaveDate, lookFrom),
          lte(leaveRecords.leaveDate, lookTo),
        ),
      ),
    getSettings(conn),
  ]);

  const shifts = pairShifts(events).filter((sh) => {
    const d = localDateFor(sh.inAt, timeZone);
    return d >= addDays(lookFrom, -1) && d <= lookTo;
  });
  const leaveByDate = new Map<LocalDate, LeaveOnDay>(
    leave.map(({ r, t }) => [r.leaveDate, { type: t.code, label: t.label, paid: t.paid, portion: r.portion }]),
  );
  const days = computeTimesheet({
    timeZone,
    from: range.from,
    to: range.to,
    now,
    scheduleFor: (d) => scheduleFor(source, d),
    holidaysOn: (d) => hols.filter((h) => h.holidayDate === d).map((h) => ({ kind: h.kind, name: h.name })),
    shifts,
    approvedOvertime: overtime
      .filter((o) => o.status === "approved")
      .map((o) => ({ id: o.id, startsAt: o.startsAt, endsAt: o.endsAt })),
    pendingOvertimeDates: new Set(overtime.filter((o) => o.status === "pending").map((o) => o.workDate)),
    leaveOn: (d) => leaveByDate.get(d) ?? null,
    settings: {
      lateGraceMin: s.late_grace_min,
      otBlockMin: s.ot_block_min,
      payUnworkedSpecialDays: s.pay_unworked_special_days === 1,
      payUnworkedRegularHolidays: s.pay_unworked_regular_holidays === 1,
      maxOpenShiftH: s.max_open_shift_h,
    },
  });
  return { userId, name: person.name, timeZone, from: range.from, to: range.to, days, totals: totalsOf(days) };
}

async function defaultRange(conn: DbOrTx, ctx: ServiceCtx, timeZone: string) {
  const now = ctx.now ?? (await dbNow(conn));
  return { now, range: defaultCoverageFor(localDateFor(now, timeZone)) };
}

/** The timezone of the employee's home workplace, which their timesheet days follow. */
export async function homeTimeZone(conn: DbOrTx, homeWorkplaceId: string | null): Promise<string> {
  if (!homeWorkplaceId) return DEFAULT_TZ;
  const [home] = await conn
    .select({ tz: workplaces.timezone })
    .from(workplaces)
    .where(eq(workplaces.id, homeWorkplaceId));
  return home?.tz ?? DEFAULT_TZ;
}

/** The signed-in employee's own timesheet. Defaults to the current coverage period. */
export async function myTimesheet(ctx: ServiceCtx, range?: { from: string; to: string }) {
  const d = await defaultRange(db, ctx, await homeTimeZone(db, ctx.actor.homeWorkplaceId));
  const r = range ? rangeSchema.parse(range) : d.range;
  return { ...(await timesheetFor(db, ctx.actor.id, r, d.now)), serverTime: d.now.toISOString() };
}

const inScope = (scope: Scope, workplaceId: string | null) =>
  scope === "all" || (!!workplaceId && scope.has(workplaceId));

/** Another employee's timesheet, for people who can see timesheets at that employee's workplace. */
export async function employeeTimesheet(ctx: ServiceCtx, userId: string, range: { from: string; to: string }) {
  const r = rangeSchema.parse(range);
  if (userId !== ctx.actor.id) {
    const [target] = await db.select({ home: user.homeWorkplaceId }).from(user).where(eq(user.id, userId));
    if (!target) fail("NOT_FOUND", "Employee not found.");
    if (!inScope(pageScope(await accessOf(db, ctx), "timesheets"), target.home)) {
      fail("NOT_FOUND", "Employee not found.");
    }
  }
  const now = ctx.now ?? (await dbNow(db));
  return { ...(await timesheetFor(db, userId, r, now)), serverTime: now.toISOString() };
}

/** Period totals for every active employee the actor can see, optionally for one workplace. */
export async function teamTimesheets(
  ctx: ServiceCtx,
  query: { from: string; to: string; workplaceId?: string | null },
) {
  const r = rangeSchema.parse({ from: query.from, to: query.to });
  const access = await accessOf(db, ctx);
  if (!canViewPage(access, "timesheets")) fail("FORBIDDEN", "You can't see timesheets.");
  const scope = pageScope(access, "timesheets");
  let ids = await scopeIds(db, scope);
  if (query.workplaceId) ids = ids.filter((id) => id === query.workplaceId);
  const people = await db
    .select({
      id: user.id,
      name: user.name,
      username: user.username,
      homeWorkplaceId: user.homeWorkplaceId,
      workplaceName: workplaces.name,
    })
    .from(user)
    .leftJoin(workplaces, eq(workplaces.id, user.homeWorkplaceId))
    .where(
      and(
        eq(user.active, true),
        peopleOnly(),
        scope === "all" && !query.workplaceId
          ? undefined
          : inArray(user.homeWorkplaceId, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
      ),
    )
    .orderBy(asc(user.name));
  const now = ctx.now ?? (await dbNow(db));
  const rows = [];
  for (const p of people) {
    const sheet = await timesheetFor(db, p.id, r, now);
    rows.push({
      ...p,
      totals: sheet.totals,
      scheduledDays: sheet.days.filter((d) => d.schedule.kind === "work").length,
    });
  }
  return { from: r.from, to: r.to, serverTime: now.toISOString(), rows };
}
