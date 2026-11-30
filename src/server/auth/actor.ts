import "server-only";
import { desc, eq, and } from "drizzle-orm";
import { db, type DbOrTx } from "../db";
import { privacyNoticeAcceptances, privacyNotices, user, type User } from "../db/schema";
import { fail } from "../errors";
import { requiresTwoFactor, type ActorFacts, type Role } from "../policies";
import { auth } from "./auth";
import { loadAccess, NO_ACCESS, type Access } from "../access";

export type Actor = ActorFacts & {
  name: string;
  username: string | null;
  homeWorkplaceId: string | null;
  twoFactorEnabled: boolean;
  /** Permissions at sign-in time, for building the UI. Services re-read access for every decision. */
  access: Access;
};

export type ActorOptions = {
  /** Allow access before the current privacy notice is accepted (notice and sign-out pages). */
  skipNotice?: boolean;
  /** Allow access before required two-factor enrolment (enrolment pages). */
  skipTwoFactor?: boolean;
};

export function toActor(u: User, access: Access = NO_ACCESS): Actor {
  return {
    id: u.id,
    name: u.name,
    username: u.username,
    role: u.role as Role,
    isLeadEligible: u.isLeadEligible,
    tempVerifierEligible: u.tempVerifierEligible,
    active: u.active,
    homeWorkplaceId: u.homeWorkplaceId,
    twoFactorEnabled: !!u.twoFactorEnabled,
    access,
  };
}

export async function currentNoticeVersion(conn: DbOrTx): Promise<string | null> {
  const [row] = await conn
    .select({ version: privacyNotices.version })
    .from(privacyNotices)
    .orderBy(desc(privacyNotices.publishedAt))
    .limit(1);
  return row?.version ?? null;
}

export async function hasAcceptedCurrentNotice(conn: DbOrTx, userId: string): Promise<boolean> {
  const version = await currentNoticeVersion(conn);
  if (!version) return true;
  const [row] = await conn
    .select({ v: privacyNoticeAcceptances.noticeVersion })
    .from(privacyNoticeAcceptances)
    .where(and(eq(privacyNoticeAcceptances.userId, userId), eq(privacyNoticeAcceptances.noticeVersion, version)));
  return !!row;
}

export type ActorGate = "ok" | "unauthenticated" | "two_factor" | "notice";

/** Loads the signed-in user fresh from the database and reports which gate, if any, blocks them. */
export async function loadActor(
  headers: Headers,
  opts: ActorOptions = {},
): Promise<{ gate: ActorGate; actor: Actor | null }> {
  const sessionData = await auth.api.getSession({ headers });
  if (!sessionData) return { gate: "unauthenticated", actor: null };
  const [row] = await db.select().from(user).where(eq(user.id, sessionData.user.id));
  if (!row || !row.active) return { gate: "unauthenticated", actor: null };
  const actor = toActor(row, await loadAccess(db, row.id));
  if (!opts.skipTwoFactor && requiresTwoFactor(actor, actor.access) && !actor.twoFactorEnabled) {
    return { gate: "two_factor", actor };
  }
  if (!opts.skipNotice && !(await hasAcceptedCurrentNotice(db, actor.id))) return { gate: "notice", actor };
  return { gate: "ok", actor };
}

/** For route handlers: every API call re-checks authentication and gates here, never only in proxy. */
export async function requireActor(headers: Headers, opts: ActorOptions = {}): Promise<Actor> {
  const { gate, actor } = await loadActor(headers, opts);
  switch (gate) {
    case "unauthenticated":
      fail("UNAUTHENTICATED", "Please sign in.");
    case "two_factor":
      fail("TWO_FACTOR_REQUIRED", "Set up two-factor sign-in to continue.");
    case "notice":
      fail("NOTICE_REQUIRED", "Please review and accept the privacy notice.");
  }
  return actor!;
}
