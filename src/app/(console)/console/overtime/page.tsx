import type { Metadata } from "next";
import { Suspense } from "react";
import { and, asc, eq, inArray } from "drizzle-orm";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canViewPage, scopeIds, scopeOf } from "@/server/access";
import { db } from "@/server/db";
import { user } from "@/server/db/schema";
import { dbNow } from "@/server/clock";
import { listOvertime } from "@/server/services/overtime";
import { localDateFor } from "@/server/timesheets/dates";
import { DEFAULT_TZ } from "@/lib/time";
import { OvertimeQueue } from "./overtime-queue";
import { peopleOnly } from "@/server/people";

export const metadata: Metadata = { title: "Overtime" };

export default function Page({ searchParams }: PageProps<"/console/overtime">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Overtime requests"
        description="Only approved overtime and rest-day work is paid. Every decision needs a reason, and nobody decides their own."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/console/overtime">, "searchParams">) {
  const sp = await searchParams;
  const status = sp.status === "decided" ? "decided" : "pending";
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "overtime") });
  const { rows, decideScope } = await listOvertime({ actor }, { status });
  const ids = await scopeIds(db, scopeOf(actor.access, ["overtime.decide"]));
  const team = ids.length
    ? await db
        .select({ id: user.id, name: user.name, username: user.username })
        .from(user)
        .where(and(eq(user.active, true), peopleOnly(), inArray(user.homeWorkplaceId, ids)))
        .orderBy(asc(user.name))
    : [];
  return (
    <OvertimeQueue
      status={status}
      rows={rows}
      decideScope={decideScope}
      currentUserId={actor.id}
      today={localDateFor(await dbNow(db), DEFAULT_TZ)}
      team={team.filter((p) => p.id !== actor.id)}
    />
  );
}
