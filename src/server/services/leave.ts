import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { employeePayProfiles, leaveCredits, leaveRecords, leaveTypes, user, workplaces } from "../db/schema";
import { audit } from "../audit";
import { pageScope, scopeIds, scopeOf } from "../access";
import { dbNow } from "../clock";
import { fail } from "../errors";
import { getSettings } from "../settings";
import { dayHoliday } from "../timesheets/compute";
import { isLocalDate, type LocalDate } from "../timesheets/dates";
import { scheduleFor } from "../timesheets/schedule";
import { employeeInScope, holidaysBetween, loadScheduleSource } from "./schedules";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";
import { peopleOnly } from "../people";

const recorder = alias(user, "recorder");
const reason = z.string().trim().min(3, "A reason is required.").max(500);
const localDate = z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD).");

export const recordLeaveSchema = z.object({
  userId: z.string().min(1),
  leaveDate: localDate,
  leaveType: z.string().min(1),
  portion: z.enum(["full", "half"]).default("full"),
  reason,
  /** Confirms recording leave beyond the remaining balance. */
  allowOverBalance: z.boolean().default(false),
});

export const leaveCreditSchema = z.object({
  userId: z.string().min(1),
  year: z.number().int().min(2000).max(2100),
  leaveType: z.string().min(1),
  days: z.number().min(0).max(365).multipleOf(0.5),
  reason,
});

/**
 * Service incentive leave a year: the legal minimum for employees with at least one year of service.
 * Null when the hire date isn't known yet, so the credit must be set by hand.
 */
export function silEntitlement(hireDate: LocalDate | null, year: number, daysPerYear: number): number | null {
  if (!hireDate) return null;
  const anniversary = `${Number(hireDate.slice(0, 4)) + 1}${hireDate.slice(4)}`;
  return anniversary <= `${year}-12-31` ? daysPerYear : 0;
}

export async function listLeaveTypes() {
  return db.select().from(leaveTypes).where(eq(leaveTypes.active, true)).orderBy(asc(leaveTypes.label));
}

/** Days of leave charged against each balance in a year: only leave on scheduled work days that aren't holidays. */
export async function leaveUsage(conn: DbOrTx, userId: string, year: number): Promise<Map<string, number>> {
  const rows = await conn
    .select({ r: leaveRecords, counts: leaveTypes.countsAgainstBalance })
    .from(leaveRecords)
    .innerJoin(leaveTypes, eq(leaveTypes.code, leaveRecords.leaveType))
    .where(
      and(
        eq(leaveRecords.userId, userId),
        isNull(leaveRecords.cancelledAt),
        gte(leaveRecords.leaveDate, `${year}-01-01`),
        lte(leaveRecords.leaveDate, `${year}-12-31`),
      ),
    );
  const used = new Map<string, number>();
  if (!rows.length) return used;
  const [person] = await conn.select({ home: user.homeWorkplaceId }).from(user).where(eq(user.id, userId));
  const source = await loadScheduleSource(conn, userId);
  const hols = await holidaysBetween(conn, `${year}-01-01`, `${year}-12-31`, person?.home ?? null);
  for (const { r, counts } of rows) {
    if (!counts) continue;
    const scheduled = scheduleFor(source, r.leaveDate).kind === "work";
    const holiday = dayHoliday(hols.filter((h) => h.holidayDate === r.leaveDate));
    if (!scheduled || holiday === "regular" || holiday === "double_regular" || holiday === "special_non_working")
      continue;
    used.set(r.leaveType, (used.get(r.leaveType) ?? 0) + (r.portion === "full" ? 1 : 0.5));
  }
  return used;
}

/** Credits set by hand, plus the service incentive leave entitlement from the hire date when none was set. */
async function creditsFor(conn: DbOrTx, userId: string, year: number) {
  const rows = await conn
    .select()
    .from(leaveCredits)
    .where(and(eq(leaveCredits.userId, userId), eq(leaveCredits.year, year)));
  const out = new Map(rows.map((r) => [r.leaveType, Number(r.days)]));
  if (!out.has("sil")) {
    const [profile] = await conn
      .select({ dateHired: employeePayProfiles.dateHired })
      .from(employeePayProfiles)
      .where(eq(employeePayProfiles.userId, userId));
    const sil = silEntitlement(profile?.dateHired ?? null, year, (await getSettings(conn)).sil_days_per_year);
    if (sil !== null) out.set("sil", sil);
  }
  return out;
}

export async function recordLeave(ctx: ServiceCtx, input: z.input<typeof recordLeaveSchema>) {
  const data = recordLeaveSchema.parse(input);
  return db.transaction(async (tx) => {
    await employeeInScope(tx, ctx, "leave.manage", data.userId);
    const [type] = await tx.select().from(leaveTypes).where(eq(leaveTypes.code, data.leaveType));
    if (!type?.active) fail("VALIDATION", "Choose a leave type.");
    const [clash] = await tx
      .select({ id: leaveRecords.id })
      .from(leaveRecords)
      .where(
        and(
          eq(leaveRecords.userId, data.userId),
          eq(leaveRecords.leaveDate, data.leaveDate),
          isNull(leaveRecords.cancelledAt),
        ),
      );
    if (clash) fail("INVALID_STATE", "Leave is already recorded for this day. Cancel it first.");
    if (type.countsAgainstBalance) {
      const year = Number(data.leaveDate.slice(0, 4));
      const credit = (await creditsFor(tx, data.userId, year)).get(type.code) ?? 0;
      const used = (await leaveUsage(tx, data.userId, year)).get(type.code) ?? 0;
      const remaining = credit - used;
      const needed = data.portion === "full" ? 1 : 0.5;
      if (needed > remaining && !data.allowOverBalance) {
        fail(
          "INVALID_STATE",
          `Only ${remaining} day${remaining === 1 ? "" : "s"} of ${type.label.toLowerCase()} left.`,
          {
            overBalance: true,
            remaining,
          },
        );
      }
    }
    const [row] = await tx
      .insert(leaveRecords)
      .values({
        userId: data.userId,
        leaveDate: data.leaveDate,
        leaveType: type.code,
        portion: data.portion,
        reason: data.reason,
        recordedBy: ctx.actor.id,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: data.allowOverBalance ? "leave.record_over_balance" : "leave.record",
      entityType: "leave_record",
      entityId: row.id,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function cancelLeave(ctx: ServiceCtx, id: string, why: string) {
  const r = reason.parse(why);
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(leaveRecords).where(eq(leaveRecords.id, id)).for("update");
    if (!row) fail("NOT_FOUND", "Leave not found.");
    await employeeInScope(tx, ctx, "leave.manage", row.userId);
    if (row.cancelledAt) fail("INVALID_STATE", "This leave is already cancelled.");
    const now = ctx.now ?? (await dbNow(tx));
    const [after] = await tx
      .update(leaveRecords)
      .set({ cancelledAt: now, cancelledBy: ctx.actor.id, cancelReason: r })
      .where(eq(leaveRecords.id, id))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "leave.cancel",
      entityType: "leave_record",
      entityId: id,
      before: row,
      after,
      reason: r,
      ...auditMeta(ctx),
    });
    return after;
  });
}

export async function setLeaveCredit(ctx: ServiceCtx, input: z.input<typeof leaveCreditSchema>) {
  const data = leaveCreditSchema.parse(input);
  return db.transaction(async (tx) => {
    await employeeInScope(tx, ctx, "leave.manage", data.userId);
    const [type] = await tx.select().from(leaveTypes).where(eq(leaveTypes.code, data.leaveType));
    if (!type?.countsAgainstBalance) fail("VALIDATION", "This leave type has no balance.");
    const [before] = await tx
      .select()
      .from(leaveCredits)
      .where(
        and(
          eq(leaveCredits.userId, data.userId),
          eq(leaveCredits.year, data.year),
          eq(leaveCredits.leaveType, data.leaveType),
        ),
      );
    const now = ctx.now ?? (await dbNow(tx));
    const values = { ...data, setBy: ctx.actor.id, setAt: now };
    const [row] = await tx
      .insert(leaveCredits)
      .values(values)
      .onConflictDoUpdate({
        target: [leaveCredits.userId, leaveCredits.year, leaveCredits.leaveType],
        set: { days: data.days, setBy: ctx.actor.id, setAt: now, reason: data.reason },
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "leave.set_credit",
      entityType: "leave_credit",
      entityId: `${data.userId}:${data.year}:${data.leaveType}`,
      before: before ?? null,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

/** Leave records and balances for everyone the actor can see on the leave page. */
export async function leaveOverview(ctx: ServiceCtx, year: number) {
  const access = await accessOf(db, ctx);
  const scope = pageScope(access, "leave");
  const ids = await scopeIds(db, scope);
  if (scope !== "all" && !ids.length) fail("FORBIDDEN", "You can't see leave.");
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
    .where(and(eq(user.active, true), peopleOnly(), scope === "all" ? undefined : inArray(user.homeWorkplaceId, ids)))
    .orderBy(asc(user.name));
  const userIds = people.map((p) => p.id);
  const types = await listLeaveTypes();
  const records = userIds.length
    ? await db
        .select({ r: leaveRecords, typeLabel: leaveTypes.label, recorderName: recorder.name })
        .from(leaveRecords)
        .innerJoin(leaveTypes, eq(leaveTypes.code, leaveRecords.leaveType))
        .innerJoin(recorder, eq(recorder.id, leaveRecords.recordedBy))
        .where(
          and(
            inArray(leaveRecords.userId, userIds),
            gte(leaveRecords.leaveDate, `${year}-01-01`),
            lte(leaveRecords.leaveDate, `${year}-12-31`),
          ),
        )
        .orderBy(asc(leaveRecords.leaveDate))
    : [];
  const manageScope = scopeOf(access, ["leave.manage"]);
  const s = await getSettings(db);
  const out = [];
  for (const p of people) {
    const used = await leaveUsage(db, p.id, year);
    const credits = await creditsFor(db, p.id, year);
    out.push({
      ...p,
      canManage:
        p.id !== ctx.actor.id && (manageScope === "all" || (!!p.homeWorkplaceId && manageScope.has(p.homeWorkplaceId))),
      balances: types
        .filter((t) => t.countsAgainstBalance)
        .map((t) => {
          const credit = credits.get(t.code) ?? null;
          const u = used.get(t.code) ?? 0;
          return { type: t.code, label: t.label, credit, used: u, remaining: credit === null ? null : credit - u };
        }),
      records: records
        .filter((r) => r.r.userId === p.id)
        .map((r) => ({
          id: r.r.id,
          leaveDate: r.r.leaveDate,
          type: r.r.leaveType,
          typeLabel: r.typeLabel,
          portion: r.r.portion,
          reason: r.r.reason,
          recorderName: r.recorderName,
          cancelled: !!r.r.cancelledAt,
          cancelReason: r.r.cancelReason,
        })),
    });
  }
  return { people: out, types, silDaysPerYear: s.sil_days_per_year };
}

/** Leave recorded for the employee themselves, with balances. */
export async function myLeave(ctx: ServiceCtx, year: number) {
  const types = await listLeaveTypes();
  const credits = await creditsFor(db, ctx.actor.id, year);
  const used = await leaveUsage(db, ctx.actor.id, year);
  const records = await db
    .select({ r: leaveRecords, typeLabel: leaveTypes.label })
    .from(leaveRecords)
    .innerJoin(leaveTypes, eq(leaveTypes.code, leaveRecords.leaveType))
    .where(
      and(
        eq(leaveRecords.userId, ctx.actor.id),
        isNull(leaveRecords.cancelledAt),
        gte(leaveRecords.leaveDate, `${year}-01-01`),
        lte(leaveRecords.leaveDate, `${year}-12-31`),
      ),
    )
    .orderBy(asc(leaveRecords.leaveDate));
  return {
    balances: types
      .filter((t) => t.countsAgainstBalance)
      .map((t) => {
        const credit = credits.get(t.code) ?? null;
        const u = used.get(t.code) ?? 0;
        return { type: t.code, label: t.label, credit, used: u, remaining: credit === null ? null : credit - u };
      }),
    records: records.map((r) => ({
      id: r.r.id,
      leaveDate: r.r.leaveDate,
      typeLabel: r.typeLabel,
      portion: r.r.portion,
    })),
  };
}
