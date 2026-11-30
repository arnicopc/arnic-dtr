import { and, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import type { DbOrTx } from "../db";
import { attendanceEvents, type AttendanceEvent } from "../db/schema";

export type ClockAction = "clock_in" | "clock_out";

export type AttendanceState = {
  state: "in" | "out";
  lastEvent: AttendanceEvent | null;
  /** The clock-in that opened the current shift, when state is "in". */
  openClockIn: AttendanceEvent | null;
};

/** Events that count: not void markers and not voided by a later correction. */
export function effectiveEvents(events: AttendanceEvent[]): AttendanceEvent[] {
  const voided = new Set(events.filter((e) => e.voidsEventId).map((e) => e.voidsEventId!));
  return events
    .filter((e) => e.eventType !== "void" && !voided.has(e.id))
    .sort(
      (a, b) => a.effectiveAt.getTime() - b.effectiveAt.getTime() || a.recordedAt.getTime() - b.recordedAt.getTime(),
    );
}

export function stateFromEvents(events: AttendanceEvent[]): AttendanceState {
  const effective = effectiveEvents(events);
  const last = effective.at(-1) ?? null;
  const isIn = last?.eventType === "clock_in";
  return {
    state: isIn ? "in" : "out",
    lastEvent: last,
    openClockIn: isIn ? last : null,
  };
}

/** True when the effective sequence alternates in → out → in … starting with a clock-in. */
export function sequenceAlternates(events: AttendanceEvent[]): boolean {
  const effective = effectiveEvents(events);
  let expected: ClockAction = "clock_in";
  for (const e of effective) {
    if (e.eventType !== expected) return false;
    expected = expected === "clock_in" ? "clock_out" : "clock_in";
  }
  return true;
}

export async function loadEmployeeEvents(db: DbOrTx, employeeId: string): Promise<AttendanceEvent[]> {
  return db.select().from(attendanceEvents).where(eq(attendanceEvents.employeeId, employeeId));
}

export async function getAttendanceState(db: DbOrTx, employeeId: string): Promise<AttendanceState> {
  return stateFromEvents(await loadEmployeeEvents(db, employeeId));
}

export function suggestedAction(state: AttendanceState): ClockAction {
  return state.state === "in" ? "clock_out" : "clock_in";
}

export async function isVoided(db: DbOrTx, eventId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: attendanceEvents.id })
    .from(attendanceEvents)
    .where(and(eq(attendanceEvents.voidsEventId, eventId), isNotNull(attendanceEvents.voidsEventId)));
  return !!row;
}

export async function latestEventsFor(db: DbOrTx, employeeIds: string[]) {
  if (employeeIds.length === 0) return [];
  return db
    .select()
    .from(attendanceEvents)
    .where(and(inArray(attendanceEvents.employeeId, employeeIds), ne(attendanceEvents.eventType, "void")))
    .orderBy(desc(attendanceEvents.effectiveAt));
}
