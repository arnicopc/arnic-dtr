import { closeDb, db } from "../../src/server/db";
import { dutyAssignments, privacyNotices, user, workplaces } from "../../src/server/db/schema";
import { eq } from "drizzle-orm";
import { createUserRecord, createUserSchema } from "../../src/server/services/admin";
import { insertGrants } from "../../src/server/services/access";
import { PRESETS } from "../../src/lib/permissions-catalogue";
import { PRIVACY_NOTICE_DRAFT } from "../../src/server/privacy-notice-draft";
import { PASSWORD } from "./constants";

/** Workplace, manager, a lead on duty now, three employees and a published privacy notice. */
async function main() {
  const [office] = await db
    .insert(workplaces)
    .values({
      name: "Main Office",
      timezone: "Asia/Manila",
      latitude: 14.5547,
      longitude: 121.0244,
      geofenceRadiusM: 100,
    })
    .returning();
  const make = (username: string, name: string, extra: Record<string, unknown> = {}) =>
    createUserRecord(
      db,
      createUserSchema.parse({ username, name, password: PASSWORD, homeWorkplaceId: office.id, ...extra }),
    );

  const admin = await make("admin", "System Administrator", { role: "admin", homeWorkplaceId: null });
  await db.update(user).set({ isSuperuser: true }).where(eq(user.id, admin.id));
  const manager = await make("mgr-reyes", "Maria Reyes", { role: "manager" });
  await insertGrants(db, {
    userId: manager.id,
    permissions: PRESETS.manager.permissions,
    workplaceIds: [office.id],
    grantedBy: admin.id,
    reason: "E2E seed",
  });
  await make("exec-tan", "Rosa Tan", { role: "manager" });
  const lead = await make("lead-cruz", "Juan Cruz", { isLeadEligible: true });
  await make("emp-santos", "Ana Santos");
  await make("emp-lim", "Carlo Lim");
  await make("emp-dela", "Bea Dela Cruz");
  const payApprover = await make("pay-ramos", "Lea Ramos");
  await insertGrants(db, {
    userId: payApprover.id,
    permissions: ["payroll.approve"],
    workplaceIds: null,
    grantedBy: admin.id,
    reason: "E2E seed",
  });

  const now = Date.now();
  await db.insert(dutyAssignments).values({
    leadId: lead.id,
    workplaceId: office.id,
    startsAt: new Date(now - 3600_000),
    endsAt: new Date(now + 10 * 3600_000),
    createdBy: manager.id,
  });
  await db.insert(privacyNotices).values({ version: "e2e-1", bodyMd: PRIVACY_NOTICE_DRAFT });
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
