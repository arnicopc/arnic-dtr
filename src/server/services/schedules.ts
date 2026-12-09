import { and, asc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx, type Tx } from "../db";
import {
  holidays,
  scheduleAssignments,
  scheduleOverrides,
  user,
  workplaces,
  workScheduleDays,
  workSchedules,
} from "../db/schema";
import { audit } from "../audit";
import { can, canAnywhere, canViewPage, pageScope, scopeIds, scopeOf } from "../access";
import { dbNow } from "../clock";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import type { Permission } from "@/lib/permissions-catalogue";
import { isLocalDate, type LocalDate } from "../timesheets/dates";
import { hhmm } from "../timesheets/dates";
import type { DayPattern, ScheduleSource, ScheduleTemplate } from "../timesheets/schedule";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";
import { peopleOnly } from "../people";

const reason = z.string().trim().min(3, "A reason is required.").max(500);
const localDate = z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD).");
const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time like 08:00.")
  .nullable()
  .optional();

const dayPattern = z
  .object({
    isRestDay: z.boolean(),
    startTime: clock,
    endTime: clock,
    breakMinutes: z.number().int().min(0).max(240).default(60),
    breakStart: clock,
  })
  .refine((d) => d.isRestDay || (!!d.startTime && !!d.endTime && d.startTime !== d.endTime), {
    message: "A work day needs a start and an end time.",
    path: ["startTime"],
  });

export const templateSchema = z.object({
  name: z.string().trim().min(2, "Give the schedule a name.").max(80),
  days: z
    .array(dayPattern.and(z.object({ weekday: z.number().int().min(0).max(6) })))
    .length(7, "Set all seven days of the week.")
    .refine((days) => new Set(days.map((d) => d.weekday)).size === 7, "Each weekday must appear once."),
});

export const assignSchema = z.object({
  userId: z.string().min(1),
  scheduleId: z.uuid(),
  effectiveFrom: localDate,
  reason,
});

export const overrideSchema = dayPattern.and(z.object({ userId: z.string().min(1), workDate: localDate, reason }));

export const holidaySchema = z.object({
  holidayDate: localDate,
  name: z.string().trim().min(2, "Name the holiday.").max(120),
  kind: z.enum(["regular", "special_non_working", "special_working"]),
  workplaceId: z.uuid().nullable().default(null),
  proclamation: z.string().trim().max(200).nullable().optional(),
});

export const cancelSchema = z.object({ reason });

const pattern = (d: z.output<typeof dayPattern>) => ({
  isRestDay: d.isRestDay,
  startTime: d.isRestDay ? null : d.startTime!,
  endTime: d.isRestDay ? null : d.endTime!,
  breakMinutes: d.isRestDay ? 0 : d.breakMinutes,
  breakStart: d.isRestDay ? null : (d.breakStart ?? null),
});

/**
 * Loads an employee for a scheduling change: they must exist, the actor must hold the permission for the
 * employee's home workplace, and nobody changes their own schedule, overtime or leave.
 */
export async function employeeInScope(conn: DbOrTx, ctx: ServiceCtx, permission: Permission, userId: string) {
  const [target] = await conn.select().from(user).where(eq(user.id, userId));
  if (!target) fail("NOT_FOUND", "Employee not found.");
  if (target.id === ctx.actor.id)
    fail("SELF_APPROVAL", "Someone else must make changes to your own schedule, overtime or leave.");
  enforce(
    permitted(
      can(await accessOf(conn, ctx), permission, target.homeWorkplaceId),
      "This employee is based at a workplace you don't manage.",
    ),
  );
  return target;
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export async function loadTemplates(
  conn: DbOrTx,
  ids?: string[],
): Promise<Map<string, ScheduleTemplate & { active: boolean }>> {
  const rows = await conn
    .select()
    .from(workSchedules)
    .where(ids ? inArray(workSchedules.id, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]) : undefined)
    .orderBy(asc(workSchedules.name));
  const days = rows.length
    ? await conn
        .select()
        .from(workScheduleDays)
        .where(
          inArray(
            workScheduleDays.scheduleId,
            rows.map((r) => r.id),
          ),
        )
    : [];
  const out = new Map<string, ScheduleTemplate & { active: boolean }>();
  for (const r of rows) {
    const map = new Map<number, DayPattern>();
    for (const d of days.filter((x) => x.scheduleId === r.id)) {
      map.set(
        d.weekday,
        d.isRestDay
          ? { isRestDay: true }
          : {
              isRestDay: false,
              startTime: hhmm(d.startTime!),
              endTime: hhmm(d.endTime!),
              breakMinutes: d.breakMinutes,
              breakStart: d.breakStart ? hhmm(d.breakStart) : null,
            },
      );
    }
    out.set(r.id, { id: r.id, name: r.name, days: map, active: r.active });
  }
  return out;
}

export function templateForClient(t: ScheduleTemplate & { active: boolean }) {
  return {
    id: t.id,
    name: t.name,
    active: t.active,
    days: Array.from({ length: 7 }, (_, weekday) => {
      const d = t.days.get(weekday) ?? { isRestDay: true as const };
      return d.isRestDay
        ? { weekday, isRestDay: true, startTime: null, endTime: null, breakMinutes: 0, breakStart: null }
        : { weekday, ...d };
    }),
  };
}

export async function listTemplates() {
  return [...(await loadTemplates(db)).values()].map(templateForClient);
}

export async function createTemplate(ctx: ServiceCtx, input: z.input<typeof templateSchema>) {
  const data = templateSchema.parse(input);
  return db.transaction(async (tx) => {
    enforce(permitted(canAnywhere(await accessOf(tx, ctx), "schedules.manage")));
    const [row] = await tx.insert(workSchedules).values({ name: data.name, createdBy: ctx.actor.id }).returning();
    await tx
      .insert(workScheduleDays)
      .values(data.days.map((d) => ({ scheduleId: row.id, weekday: d.weekday, ...pattern(d) })));
    await audit(tx, auditActor(ctx), {
      action: "schedule_template.create",
      entityType: "work_schedule",
      entityId: row.id,
      after: { name: row.name, days: data.days },
      ...auditMeta(ctx),
    });
    return row;
  });
}

/** Templates can't be edited (past timesheets would change); they're retired and replaced instead. */
export async function setTemplateActive(ctx: ServiceCtx, id: string, active: boolean, why: string) {
  const r = reason.parse(why);
  return db.transaction(async (tx) => {
    enforce(permitted(canAnywhere(await accessOf(tx, ctx), "schedules.manage")));
    const [before] = await tx.select().from(workSchedules).where(eq(workSchedules.id, id)).for("update");
    if (!before) fail("NOT_FOUND", "Schedule not found.");
    const [row] = await tx.update(workSchedules).set({ active }).where(eq(workSchedules.id, id)).returning();
    await audit(tx, auditActor(ctx), {
      action: active ? "schedule_template.reactivate" : "schedule_template.retire",
      entityType: "work_schedule",
      entityId: id,
      before,
      after: row,
      reason: r,
      ...auditMeta(ctx),
    });
    return row;
  });
}

// ---------------------------------------------------------------------------
// Assignments and overrides
// ---------------------------------------------------------------------------

export async function assignSchedule(ctx: ServiceCtx, input: z.input<typeof assignSchema>) {
  const data = assignSchema.parse(input);
  return db.transaction(async (tx) => {
    await employeeInScope(tx, ctx, "schedules.manage", data.userId);
    const [tpl] = await tx.select().from(workSchedules).where(eq(workSchedules.id, data.scheduleId));
    if (!tpl) fail("NOT_FOUND", "Schedule not found.");
    if (!tpl.active) fail("INVALID_STATE", "This schedule has been retired. Choose an active one.");
    const [clash] = await tx
      .select({ id: scheduleAssignments.id })
      .from(scheduleAssignments)
      .where(
        and(
          eq(scheduleAssignments.userId, data.userId),
          eq(scheduleAssignments.effectiveFrom, data.effectiveFrom),
          isNull(scheduleAssignments.cancelledAt),
        ),
      );
    if (clash) fail("INVALID_STATE", "A schedule already starts on that date. Cancel it first.");
    const [row] = await tx
      .insert(scheduleAssignments)
      .values({ ...data, createdBy: ctx.actor.id })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "schedule.assign",
      entityType: "schedule_assignment",
      entityId: row.id,
      after: { ...row, scheduleName: tpl.name },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

async function cancelRow(
  ctx: ServiceCtx,
  table: typeof scheduleAssignments | typeof scheduleOverrides,
  entityType: string,
  id: string,
  why: string,
) {
  const r = reason.parse(why);
  return db.transaction(async (tx: Tx) => {
    const [row] = await tx.select().from(table).where(eq(table.id, id)).for("update");
    if (!row) fail("NOT_FOUND", "Not found.");
    await employeeInScope(tx, ctx, "schedules.manage", row.userId);
    if (row.cancelledAt) fail("INVALID_STATE", "This is already cancelled.");
    const now = ctx.now ?? (await dbNow(tx));
    const [after] = await tx
      .update(table)
      .set({ cancelledAt: now, cancelledBy: ctx.actor.id, cancelReason: r })
      .where(eq(table.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: `${entityType}.cancel`,
      entityType,
      entityId: id,
      before: row,
      after,
      reason: r,
      ...auditMeta(ctx),
    });
    return after;
  });
}

export const cancelAssignment = (ctx: ServiceCtx, id: string, why: string) =>
  cancelRow(ctx, scheduleAssignments, "schedule_assignment", id, why);

export async function createOverride(ctx: ServiceCtx, input: z.input<typeof overrideSchema>) {
  const data = overrideSchema.parse(input);
  return db.transaction(async (tx) => {
    await employeeInScope(tx, ctx, "schedules.manage", data.userId);
    const [clash] = await tx
      .select({ id: scheduleOverrides.id })
      .from(scheduleOverrides)
      .where(
        and(
          eq(scheduleOverrides.userId, data.userId),
          eq(scheduleOverrides.workDate, data.workDate),
          isNull(scheduleOverrides.cancelledAt),
        ),
      );
    if (clash) fail("INVALID_STATE", "This day already has a change. Cancel it first.");
    const [row] = await tx
      .insert(scheduleOverrides)
      .values({
        userId: data.userId,
        workDate: data.workDate,
        reason: data.reason,
        createdBy: ctx.actor.id,
        ...pattern(data),
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "schedule_override.create",
      entityType: "schedule_override",
      entityId: row.id,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export const cancelOverride = (ctx: ServiceCtx, id: string, why: string) =>
  cancelRow(ctx, scheduleOverrides, "schedule_override", id, why);

/** Everything needed to work out one employee's schedule on any date. */
export async function loadScheduleSource(conn: DbOrTx, userId: string): Promise<ScheduleSource> {
  const assignments = await conn
    .select({ scheduleId: scheduleAssignments.scheduleId, effectiveFrom: scheduleAssignments.effectiveFrom })
    .from(scheduleAssignments)
    .where(and(eq(scheduleAssignments.userId, userId), isNull(scheduleAssignments.cancelledAt)));
  const overrides = await conn
    .select()
    .from(scheduleOverrides)
    .where(and(eq(scheduleOverrides.userId, userId), isNull(scheduleOverrides.cancelledAt)));
  const templates = await loadTemplates(conn, [...new Set(assignments.map((a) => a.scheduleId))]);
  return {
    templates,
    assignments,
    overrides: new Map(
      overrides.map((o) => [
        o.workDate,
        o.isRestDay
          ? { isRestDay: true as const, workDate: o.workDate, reason: o.reason }
          : {
              isRestDay: false as const,
              startTime: hhmm(o.startTime!),
              endTime: hhmm(o.endTime!),
              breakMinutes: o.breakMinutes,
              breakStart: o.breakStart ? hhmm(o.breakStart) : null,
              workDate: o.workDate,
              reason: o.reason,
            },
      ]),
    ),
  };
}

/** Employees the actor can see on the schedules page, with their assignment history and upcoming overrides. */
export async function scheduleBoard(ctx: ServiceCtx, range: { from: LocalDate; to: LocalDate }) {
  const access = await accessOf(db, ctx);
  if (!canViewPage(access, "schedules")) fail("FORBIDDEN", "You can't see work schedules.");
  const scope = pageScope(access, "schedules");
  const ids = await scopeIds(db, scope);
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
        scope === "all"
          ? undefined
          : inArray(user.homeWorkplaceId, ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
      ),
    )
    .orderBy(asc(user.name));
  const userIds = people.map((p) => p.id);
  const assignments = userIds.length
    ? await db
        .select({ a: scheduleAssignments, scheduleName: workSchedules.name })
        .from(scheduleAssignments)
        .innerJoin(workSchedules, eq(workSchedules.id, scheduleAssignments.scheduleId))
        .where(and(inArray(scheduleAssignments.userId, userIds), isNull(scheduleAssignments.cancelledAt)))
        .orderBy(asc(scheduleAssignments.effectiveFrom))
    : [];
  const overrides = userIds.length
    ? await db
        .select()
        .from(scheduleOverrides)
        .where(
          and(
            inArray(scheduleOverrides.userId, userIds),
            isNull(scheduleOverrides.cancelledAt),
            gte(scheduleOverrides.workDate, range.from),
            lte(scheduleOverrides.workDate, range.to),
          ),
        )
        .orderBy(asc(scheduleOverrides.workDate))
    : [];
  const manageScope = scopeOf(access, ["schedules.manage"]);
  return {
    people: people.map((p) => ({
      ...p,
      canManage:
        p.id !== ctx.actor.id && (manageScope === "all" || (!!p.homeWorkplaceId && manageScope.has(p.homeWorkplaceId))),
      assignments: assignments
        .filter((a) => a.a.userId === p.id)
        .map((a) => ({
          id: a.a.id,
          scheduleId: a.a.scheduleId,
          scheduleName: a.scheduleName,
          effectiveFrom: a.a.effectiveFrom,
          reason: a.a.reason,
        })),
      overrides: overrides
        .filter((o) => o.userId === p.id)
        .map((o) => ({
          id: o.id,
          workDate: o.workDate,
          isRestDay: o.isRestDay,
          startTime: o.startTime ? hhmm(o.startTime) : null,
          endTime: o.endTime ? hhmm(o.endTime) : null,
          breakMinutes: o.breakMinutes,
          reason: o.reason,
        })),
    })),
  };
}

// ---------------------------------------------------------------------------
// Holidays
// ---------------------------------------------------------------------------

async function assertCanManageHoliday(conn: DbOrTx, ctx: ServiceCtx, workplaceId: string | null) {
  const access = await accessOf(conn, ctx);
  enforce(
    permitted(
      workplaceId ? can(access, "schedules.manage", workplaceId) : can(access, "payroll.configure"),
      workplaceId
        ? "You don't manage schedules at this workplace."
        : "Only people who configure payroll can change national holidays.",
    ),
  );
}

export async function createHoliday(ctx: ServiceCtx, input: z.input<typeof holidaySchema>) {
  const data = holidaySchema.parse(input);
  return db.transaction(async (tx) => {
    await assertCanManageHoliday(tx, ctx, data.workplaceId);
    const existing = await tx
      .select()
      .from(holidays)
      .where(and(eq(holidays.holidayDate, data.holidayDate), isNull(holidays.cancelledAt)));
    const sameScope = existing.filter((h) => h.workplaceId === data.workplaceId);
    if (sameScope.some((h) => h.name.toLowerCase() === data.name.toLowerCase())) {
      fail("INVALID_STATE", "This holiday is already on the calendar.");
    }
    const [row] = await tx
      .insert(holidays)
      .values({ ...data, proclamation: data.proclamation ?? null, createdBy: ctx.actor.id })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "holiday.create",
      entityType: "holiday",
      entityId: row.id,
      after: row,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function cancelHoliday(ctx: ServiceCtx, id: string, why: string) {
  const r = reason.parse(why);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(holidays).where(eq(holidays.id, id)).for("update");
    if (!row) fail("NOT_FOUND", "Holiday not found.");
    await assertCanManageHoliday(tx, ctx, row.workplaceId);
    if (row.cancelledAt) fail("INVALID_STATE", "This holiday is already cancelled.");
    const now = ctx.now ?? (await dbNow(tx));
    const [after] = await tx
      .update(holidays)
      .set({ cancelledAt: now, cancelledBy: ctx.actor.id, cancelReason: r })
      .where(eq(holidays.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "holiday.cancel",
      entityType: "holiday",
      entityId: id,
      before: row,
      after,
      reason: r,
      ...auditMeta(ctx),
    });
    return after;
  });
}

/** Holidays in a date range that apply nationally or at the given workplace (null = national only). */
export async function holidaysBetween(conn: DbOrTx, from: LocalDate, to: LocalDate, workplaceId: string | null) {
  return conn
    .select()
    .from(holidays)
    .where(
      and(
        gte(holidays.holidayDate, from),
        lte(holidays.holidayDate, to),
        isNull(holidays.cancelledAt),
        workplaceId
          ? or(isNull(holidays.workplaceId), eq(holidays.workplaceId, workplaceId))
          : isNull(holidays.workplaceId),
      ),
    )
    .orderBy(asc(holidays.holidayDate));
}

export async function listHolidays(ctx: ServiceCtx, year: number) {
  const access = await accessOf(db, ctx);
  const rows = await db
    .select({ h: holidays, workplaceName: workplaces.name })
    .from(holidays)
    .leftJoin(workplaces, eq(workplaces.id, holidays.workplaceId))
    .where(and(gte(holidays.holidayDate, `${year}-01-01`), lte(holidays.holidayDate, `${year}-12-31`)))
    .orderBy(asc(holidays.holidayDate));
  return rows.map(({ h, workplaceName }) => ({
    id: h.id,
    holidayDate: h.holidayDate,
    name: h.name,
    kind: h.kind,
    workplaceId: h.workplaceId,
    workplaceName,
    proclamation: h.proclamation,
    cancelled: !!h.cancelledAt,
    cancelReason: h.cancelReason,
    canManage: h.workplaceId ? can(access, "schedules.manage", h.workplaceId) : can(access, "payroll.configure"),
  }));
}
