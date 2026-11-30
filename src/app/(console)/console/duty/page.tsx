import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { pageActor } from "@/server/auth/page";
import { canViewPage, scopeForClient, scopeOf } from "@/server/access";
import { listDutyAssignments } from "@/server/services/duty";
import { leadCandidates, scopedWorkplaces } from "@/server/services/options";
import { dbNow } from "@/server/clock";
import { getSettings } from "@/server/settings";
import { db } from "@/server/db";
import { DutyView } from "./duty-view";

export const metadata: Metadata = { title: "Duty schedule" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "duty") });
  const now = await dbNow(db);
  const [rows, workplaces, leads, s] = await Promise.all([
    listDutyAssignments(
      { actor },
      { from: new Date(now.getTime() - 86400 * 1000), to: new Date(now.getTime() + 21 * 86400 * 1000) },
    ),
    scopedWorkplaces({ actor }, "duty.manage"),
    leadCandidates(),
    getSettings(db),
  ]);
  return (
    <DutyView
      decideScope={scopeForClient(scopeOf(actor.access, ["duty.manage"]))}
      graceMin={s.duty_grace_min}
      serverTime={now.toISOString()}
      currentUserId={actor.id}
      workplaces={workplaces.map((w) => ({ id: w.id, name: w.name, timezone: w.timezone }))}
      leads={leads.map((l) => ({ id: l.id, name: l.name, username: l.username }))}
      rows={rows.map((r) => ({
        id: r.id,
        leadName: r.leadName,
        workplaceId: r.workplaceId,
        workplaceName: r.workplaceName,
        timezone: r.timezone,
        startsAt: r.startsAt.toISOString(),
        endsAt: r.endsAt.toISOString(),
        isException: r.isException,
        exceptionReason: r.exceptionReason,
        cancelled: !!r.cancelledAt,
        cancelReason: r.cancelReason,
      }))}
    />
  );
}
