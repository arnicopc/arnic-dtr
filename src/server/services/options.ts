import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "../db";
import { user, verificationSessions, workplaces } from "../db/schema";
import { activeDutiesFor, isGrantActive } from "../authority";
import { scopeIds, scopeOf } from "../access";
import type { Permission } from "@/lib/permissions-catalogue";
import { dbNow } from "../clock";
import { getSettings } from "../settings";
import { myTempAuthority } from "./temp-authority";
import { accessOf, type ServiceCtx } from "./context";
import { peopleOnly } from "../people";

export type StartOption = {
  workplaceId: string;
  workplaceName: string;
  kind: "duty" | "temporary" | "manager";
  endsAt: string | null;
};

/** Workplaces where the actor could start a verification session right now, strongest authority first. */
export async function startOptions(ctx: ServiceCtx): Promise<StartOption[]> {
  const now = ctx.now ?? (await dbNow(db));
  const s = await getSettings(db);
  const all = await db.select().from(workplaces).where(eq(workplaces.active, true));
  const name = (id: string) => all.find((w) => w.id === id)?.name ?? "Workplace";
  const out: StartOption[] = [];
  const seen = new Set<string>();
  if (ctx.actor.isLeadEligible) {
    for (const d of await activeDutiesFor(db, { leadId: ctx.actor.id }, now, s.duty_grace_min)) {
      if (seen.has(d.workplaceId)) continue;
      seen.add(d.workplaceId);
      out.push({
        workplaceId: d.workplaceId,
        workplaceName: name(d.workplaceId),
        kind: "duty",
        endsAt: d.endsAt.toISOString(),
      });
    }
  }
  const temp = await myTempAuthority({ ...ctx, now });
  if (temp.active && isGrantActive(temp.active.grant, now) && !seen.has(temp.active.grant.workplaceId)) {
    seen.add(temp.active.grant.workplaceId);
    out.push({
      workplaceId: temp.active.grant.workplaceId,
      workplaceName: temp.active.workplaceName,
      kind: "temporary",
      endsAt: temp.active.grant.validUntil!.toISOString(),
    });
  }
  const verifyScope = scopeOf(await accessOf(db, ctx), ["sessions.verify"]);
  for (const w of all) {
    if (seen.has(w.id) || !(verifyScope === "all" || verifyScope.has(w.id))) continue;
    out.push({ workplaceId: w.id, workplaceName: w.name, kind: "manager", endsAt: null });
  }
  return out;
}

/** Workplaces where the actor holds a permission, for pickers in create forms. */
export async function scopedWorkplaces(ctx: ServiceCtx, permission: Permission) {
  const ids = await scopeIds(db, scopeOf(await accessOf(db, ctx), [permission]));
  if (!ids.length) return [];
  return db.select().from(workplaces).where(inArray(workplaces.id, ids)).orderBy(asc(workplaces.name));
}

export async function leadCandidates() {
  return db
    .select({ id: user.id, name: user.name, username: user.username })
    .from(user)
    .where(and(eq(user.isLeadEligible, true), eq(user.active, true), peopleOnly()))
    .orderBy(asc(user.name));
}

export async function grantCandidates(ctx: ServiceCtx) {
  const ids = await scopeIds(db, scopeOf(await accessOf(db, ctx), ["temp.manage"]));
  if (!ids.length) return [];
  return db
    .select({ id: user.id, name: user.name, username: user.username, homeWorkplaceId: user.homeWorkplaceId })
    .from(user)
    .where(
      and(eq(user.tempVerifierEligible, true), eq(user.active, true), peopleOnly(), inArray(user.homeWorkplaceId, ids)),
    )
    .orderBy(asc(user.name));
}

/** Open session per temporary grant, so a lead can open that verifier's roster. */
export async function openSessionsForGrants(grantIds: string[]): Promise<Map<string, string>> {
  if (!grantIds.length) return new Map();
  const rows = await db
    .select({ id: verificationSessions.id, grantId: verificationSessions.tempGrantId })
    .from(verificationSessions)
    .where(and(inArray(verificationSessions.tempGrantId, grantIds), isNull(verificationSessions.endedAt)));
  return new Map(rows.map((r) => [r.grantId!, r.id]));
}
