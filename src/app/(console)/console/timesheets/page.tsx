import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canViewPage, pageScope, scopeIds } from "@/server/access";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { teamTimesheets } from "@/server/services/timesheets";
import { addDays, defaultCoverageFor, isLocalDate, localDateFor, previousCoverage } from "@/server/timesheets/dates";
import { workplaces } from "@/server/db/schema";
import { inArray, asc } from "drizzle-orm";
import { DEFAULT_TZ } from "@/lib/time";
import { TimesheetsView } from "./timesheets-view";

export const metadata: Metadata = { title: "Timesheets" };

export default function Page({ searchParams }: PageProps<"/console/timesheets">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Timesheets"
        description="Hours for each pay period, worked out from verified attendance, schedules, approved overtime, leave and holidays."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/console/timesheets">, "searchParams">) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "timesheets") });
  const now = await dbNow(db);
  const today = localDateFor(now, DEFAULT_TZ);
  const from = one(sp.from);
  const period = defaultCoverageFor(from && isLocalDate(from) ? from : today);
  const ids = await scopeIds(db, pageScope(actor.access, "timesheets"));
  const options = ids.length
    ? await db
        .select({ id: workplaces.id, name: workplaces.name })
        .from(workplaces)
        .where(inArray(workplaces.id, ids))
        .orderBy(asc(workplaces.name))
    : [];
  const workplaceId = options.some((w) => w.id === one(sp.workplace)) ? one(sp.workplace)! : null;
  const data = await teamTimesheets({ actor }, { ...period, workplaceId });
  return (
    <TimesheetsView
      period={period}
      previousFrom={previousCoverage(period).from}
      nextFrom={period.to < today ? defaultCoverageFor(addDays(period.to, 1)).from : null}
      workplaces={options}
      workplaceId={workplaceId}
      rows={data.rows.map((r) => ({
        id: r.id,
        name: r.name,
        username: r.username,
        workplaceName: r.workplaceName,
        scheduledDays: r.scheduledDays,
        totals: r.totals,
      }))}
    />
  );
}
