import { eq } from "drizzle-orm";
import { user } from "./db/schema";

/**
 * Store devices (D-41) are `user` rows but not people. Every query that lists people adds this condition
 * so they never appear in users, pickers, schedules, timesheets, leave, pay records or reports.
 */
export const peopleOnly = (table: { isStoreDevice: typeof user.isStoreDevice } = user) =>
  eq(table.isStoreDevice, false);
