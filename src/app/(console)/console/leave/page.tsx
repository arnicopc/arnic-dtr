import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canViewPage } from "@/server/access";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { leaveOverview } from "@/server/services/leave";
import { localDateFor } from "@/server/timesheets/dates";
import { DEFAULT_TZ } from "@/lib/time";
import { LeaveView } from "./leave-view";

export const metadata: Metadata = { title: "Leave" };

export default function Page({ searchParams }: PageProps<"/console/leave">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Leave"
        description="Paid leave counts as a paid day on the timesheet. Leave on a rest day or holiday isn't taken from the balance."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/console/leave">, "searchParams">) {
  const sp = await searchParams;
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "leave") });
  const today = localDateFor(await dbNow(db), DEFAULT_TZ);
  const requested = Number(Array.isArray(sp.year) ? sp.year[0] : sp.year);
  const year = requested >= 2000 && requested <= 2100 ? requested : Number(today.slice(0, 4));
  const data = await leaveOverview({ actor }, year);
  return (
    <LeaveView
      year={year}
      today={today}
      people={data.people}
      types={data.types.map((t) => ({
        code: t.code,
        label: t.label,
        paid: t.paid,
        countsAgainstBalance: t.countsAgainstBalance,
      }))}
      silDaysPerYear={data.silDaysPerYear}
    />
  );
}
