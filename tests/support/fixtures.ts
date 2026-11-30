import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/server/db";
import { user, workplaces } from "@/server/db/schema";
import { loadAccess } from "@/server/access";
import { insertGrants } from "@/server/services/access";
import { PRESETS, type Permission } from "@/lib/permissions-catalogue";
import { toActor, type Actor } from "@/server/auth/actor";
import type { ServiceCtx } from "@/server/services/context";
import { env } from "@/server/env";
import { signToken } from "@/server/tokens";
import { scanToken, confirmAttendance } from "@/server/services/attendance";
import { startSession } from "@/server/services/sessions";
import { createDutyAssignment } from "@/server/services/duty";

export const OFFICE = { lat: 14.5547, lng: 121.0244 };
export const AT_OFFICE = { lat: 14.5548, lng: 121.0245, accuracy: 10 };
export const FAR_AWAY = { lat: 14.6, lng: 121.1, accuracy: 10 };

/** A fixed base time well away from window boundaries: 2026-11-03T00:00:05Z. */
export const T0 = new Date(Date.UTC(2026, 10, 3, 0, 0, 5));
export const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
export const minutes = (m: number) => m * 60;
export const hours = (h: number) => h * 3600;

export async function makeWorkplace(overrides: Partial<typeof workplaces.$inferInsert> = {}) {
  const [w] = await db
    .insert(workplaces)
    .values({ name: `WP ${randomUUID().slice(0, 6)}`, latitude: OFFICE.lat, longitude: OFFICE.lng, ...overrides })
    .returning();
  return w;
}

export async function makeUser(overrides: Partial<typeof user.$inferInsert> = {}): Promise<Actor> {
  const id = randomUUID();
  const username = `u-${id.slice(0, 8)}`;
  const [row] = await db
    .insert(user)
    .values({
      id,
      name: overrides.name ?? `User ${id.slice(0, 4)}`,
      email: `${username}@test.invalid`,
      username,
      ...overrides,
    })
    .returning();
  return toActor(row, await loadAccess(db, row.id));
}

let rootSuperuser: Actor | undefined;

/** A superuser that exists only to sign grants made by fixtures. */
export async function root(): Promise<Actor> {
  rootSuperuser ??= await makeUser({ role: "admin", name: "Fixture Root", isSuperuser: true });
  return rootSuperuser;
}

export async function grant(person: Actor, permissions: readonly Permission[], workplaceIds: string[] | null) {
  await insertGrants(db, {
    userId: person.id,
    permissions,
    workplaceIds,
    grantedBy: (await root()).id,
    reason: "Test fixture",
  });
  return { ...person, access: await loadAccess(db, person.id) };
}

/** A manager with the Manager preset at the given workplaces, as migrated from the old role. */
export async function makeManager(workplaceIds: string[]) {
  const m = await makeUser({ role: "manager", name: "Manager" });
  return workplaceIds.length ? grant(m, PRESETS.manager.permissions, workplaceIds) : m;
}

/** An administrator as migrated from the old role: account administration plus view-only oversight everywhere. */
export async function makeAdmin() {
  const a = await makeUser({ role: "admin", name: "Admin" });
  return grant(a, [...PRESETS.administrator.permissions, "oversight.view"], null);
}

export async function makeSuperuser(name = "President") {
  return makeUser({ role: "admin", name, isSuperuser: true });
}

export const ctx = (actor: Actor, now: Date, meta: ServiceCtx["meta"] = {}): ServiceCtx => ({
  actor,
  now,
  meta: {
    ip: `2001:db8::${actor.id.replace(/-/g, "").slice(0, 4)}`,
    userAgent: "vitest",
    deviceToken: `device-${actor.id}-xxxxxxxxxxxxxxxxxxxx`,
    ...meta,
  },
});

export async function makeDuty(
  lead: Actor,
  workplaceId: string,
  manager: Actor,
  startsAt: Date,
  endsAt: Date,
  isException = false,
) {
  return createDutyAssignment(ctx(manager, T0), {
    leadId: lead.id,
    workplaceId,
    startsAt,
    endsAt,
    isException,
    exceptionReason: isException ? "Emergency cover" : undefined,
  });
}

/** A workplace with a manager and a lead on duty from T0 to T0+9h, plus a started duty session. */
export async function scenario(base: Date = T0) {
  const rel = (s: number) => new Date(base.getTime() + s * 1000);
  const workplace = await makeWorkplace();
  const manager = await makeManager([workplace.id]);
  const lead = await makeUser({ isLeadEligible: true, name: "Lead" });
  const duty = await makeDuty(lead, workplace.id, manager, base, rel(hours(9)));
  const { session } = await startSession(ctx(lead, rel(1)), { workplaceId: workplace.id, location: AT_OFFICE });
  return { workplace, manager, lead, duty, session };
}

export function tokenFor(sessionId: string, now: Date) {
  return signToken(env().QR_SECRETS, sessionId, now, { windowS: 30, overlapS: 10 }).token;
}

export async function scanAndConfirm(
  employee: Actor,
  sessionId: string,
  now: Date,
  opts: {
    action?: "clock_in" | "clock_out";
    location?: typeof AT_OFFICE | null;
    ack?: boolean;
    meta?: ServiceCtx["meta"];
  } = {},
) {
  const c = ctx(employee, now, opts.meta);
  const scan = await scanToken(c, { token: tokenFor(sessionId, now) });
  return confirmAttendance(c, {
    nonce: scan.nonce,
    action: opts.action ?? scan.suggestedAction,
    location: opts.location === undefined ? AT_OFFICE : opts.location,
    acknowledgeQuickReversal: opts.ack,
  });
}

export async function reload<T extends { id: string }>(table: typeof user, id: string) {
  const [row] = await db.select().from(table).where(eq(table.id, id));
  return row as unknown as T;
}
