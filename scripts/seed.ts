import "dotenv/config";
import { eq } from "drizzle-orm";
import { closeDb, db } from "../src/server/db";
import { settings, user, workplaces } from "../src/server/db/schema";
import { defaultSettings } from "../src/server/settings";
import { createUserRecord, createUserSchema } from "../src/server/services/admin";
import { insertGrants } from "../src/server/services/access";
import { PRESETS, type PresetKey } from "../src/lib/permissions-catalogue";

/**
 * Seeds default settings and the first admin. With --demo, also creates a sample workplace,
 * a manager, a lead and two employees for local trials (password: the admin password).
 */
async function main() {
  const demo = process.argv.includes("--demo");
  const adminUsername = process.env.SEED_ADMIN_USERNAME ?? "admin";
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!password || password.length < 10) throw new Error("Set SEED_ADMIN_PASSWORD (10+ characters) in .env");

  for (const [key, value] of Object.entries(defaultSettings())) {
    if (value === null) continue;
    await db.insert(settings).values({ key, value }).onConflictDoNothing();
  }

  let [admin] = await db.select().from(user).where(eq(user.username, adminUsername));
  if (!admin) {
    admin = await createUserRecord(
      db,
      createUserSchema.parse({ username: adminUsername, name: "System Administrator", password, role: "admin" }),
    );
    console.log(`Created admin "${adminUsername}".`);
  }
  if (!admin.isSuperuser) {
    await db.update(user).set({ isSuperuser: true }).where(eq(user.id, admin.id));
    console.log(`"${adminUsername}" is the superuser.`);
  }

  if (demo) {
    let [office] = await db.select().from(workplaces).where(eq(workplaces.name, "Main Office"));
    office ??= (
      await db
        .insert(workplaces)
        .values({
          name: "Main Office",
          timezone: "Asia/Manila",
          latitude: 14.5547,
          longitude: 121.0244,
          geofenceRadiusM: 100,
        })
        .returning()
    )[0];
    const people: {
      username: string;
      name: string;
      role: "employee" | "manager";
      isLeadEligible?: boolean;
      preset?: PresetKey;
    }[] = [
      { username: "mgr-reyes", name: "Maria Reyes", role: "manager", preset: "manager" },
      { username: "lead-cruz", name: "Juan Cruz", role: "employee", isLeadEligible: true },
      { username: "emp-santos", name: "Ana Santos", role: "employee" },
      { username: "emp-lim", name: "Carlo Lim", role: "employee" },
    ];
    for (const p of people) {
      const [exists] = await db.select({ id: user.id }).from(user).where(eq(user.username, p.username));
      if (exists) continue;
      const created = await createUserRecord(
        db,
        createUserSchema.parse({ ...p, password, homeWorkplaceId: office.id }),
      );
      if (p.preset) {
        await insertGrants(db, {
          userId: created.id,
          permissions: PRESETS[p.preset].permissions,
          workplaceIds: [office.id],
          grantedBy: admin.id,
          reason: "Demo data",
        });
      }
      console.log(`Created demo user "${p.username}".`);
    }
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
