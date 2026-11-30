import { eq } from "drizzle-orm";
import type { Tx } from "./db";
import { user } from "./db/schema";
import { fail } from "./errors";

/**
 * Serialises every attendance write for one employee. Concurrent confirmations,
 * exceptions and correction approvals for the same person queue behind this lock.
 */
export async function lockEmployee(tx: Tx, employeeId: string) {
  const [row] = await tx.select().from(user).where(eq(user.id, employeeId)).for("update");
  if (!row) fail("NOT_FOUND", "Employee not found.");
  return row;
}
