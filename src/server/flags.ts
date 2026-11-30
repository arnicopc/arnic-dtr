import type { DbOrTx } from "./db";
import { attendanceFlags } from "./db/schema";

export type FlagType = (typeof attendanceFlags.$inferInsert)["type"];

/** Informational flags appear in reports and history but do not need a manager decision. */
export const INFORMATIONAL_FLAGS: ReadonlySet<FlagType> = new Set([
  "temp_verifier_event",
  "quick_reversal",
  "new_device",
]);

export async function raiseFlag(
  db: DbOrTx,
  f: {
    employeeId: string;
    workplaceId: string;
    type: FlagType;
    now: Date;
    eventId?: string | null;
    sessionId?: string | null;
    origin?: "system" | "verifier" | "manager";
    raisedBy?: string | null;
    note?: string | null;
  },
) {
  const [row] = await db
    .insert(attendanceFlags)
    .values({
      employeeId: f.employeeId,
      workplaceId: f.workplaceId,
      eventId: f.eventId ?? null,
      sessionId: f.sessionId ?? null,
      type: f.type,
      informational: INFORMATIONAL_FLAGS.has(f.type),
      origin: f.origin ?? "system",
      raisedBy: f.raisedBy ?? null,
      note: f.note ?? null,
      createdAt: f.now,
    })
    .returning();
  return row;
}
