import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { myOvertime } from "@/server/services/overtime";
import { homeTimeZone } from "@/server/services/timesheets";
import { isLocalDate, localDateFor } from "@/server/timesheets/dates";
import { OvertimeView } from "./overtime-view";

export const metadata: Metadata = { title: "Overtime" };

export default function Page({ searchParams }: PageProps<"/overtime">) {
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Overtime"
        description="Ask before working extra time or on a rest day. Only approved time is paid."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/overtime">, "searchParams">) {
  const sp = await searchParams;
  const actor = await pageActor();
  const timeZone = await homeTimeZone(db, actor.homeWorkplaceId);
  const now = await dbNow(db);
  const date = typeof sp.date === "string" && isLocalDate(sp.date) ? sp.date : localDateFor(now, timeZone);
  const requests = await myOvertime({ actor });
  return (
    <OvertimeView timeZone={timeZone} initialDate={date} hasWorkplace={!!actor.homeWorkplaceId} requests={requests} />
  );
}
