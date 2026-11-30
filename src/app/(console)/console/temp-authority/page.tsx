import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { pageActor } from "@/server/auth/page";
import { canViewPage, scopeForClient, scopeOf } from "@/server/access";
import { listActiveGrants, listPendingRequests } from "@/server/services/temp-authority";
import { grantCandidates, scopedWorkplaces } from "@/server/services/options";
import { getSettings } from "@/server/settings";
import { db } from "@/server/db";
import { TempAuthorityView } from "./temp-authority-view";

export const metadata: Metadata = { title: "Temporary authority" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "temp") });
  const ctx = { actor };
  const [pending, grants, people, workplaces, s] = await Promise.all([
    listPendingRequests(ctx),
    listActiveGrants(ctx),
    grantCandidates(ctx),
    scopedWorkplaces(ctx, "temp.manage"),
    getSettings(db),
  ]);
  return (
    <TempAuthorityView
      decideScope={scopeForClient(scopeOf(actor.access, ["temp.manage"]))}
      defaultMinutes={s.temp_default_min}
      maxMinutes={s.temp_max_min}
      workplaces={workplaces.map((w) => ({ id: w.id, name: w.name }))}
      people={people
        .filter((p) => p.id !== actor.id)
        .map((p) => ({ id: p.id, name: p.name, username: p.username, homeWorkplaceId: p.homeWorkplaceId }))}
      pending={pending.map((p) => ({
        id: p.grant.id,
        workplaceId: p.grant.workplaceId,
        granteeName: p.granteeName,
        workplaceName: p.workplaceName,
        timezone: p.timezone,
        reason: p.grant.requestReason ?? "",
        at: (p.grant.requestedAt ?? p.grant.createdAt).toISOString(),
      }))}
      grants={grants.map((g) => ({
        id: g.grant.id,
        workplaceId: g.grant.workplaceId,
        granteeName: g.granteeName,
        workplaceName: g.workplaceName,
        timezone: g.timezone,
        validFrom: g.grant.validFrom!.toISOString(),
        validUntil: g.grant.validUntil!.toISOString(),
        approverName: g.deciderName ?? "",
      }))}
    />
  );
}
