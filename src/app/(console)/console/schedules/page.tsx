import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere, canViewPage } from "@/server/access";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { listTemplates, scheduleBoard } from "@/server/services/schedules";
import { addDays, localDateFor } from "@/server/timesheets/dates";
import { DEFAULT_TZ } from "@/lib/time";
import { SchedulesView } from "./schedules-view";

export const metadata: Metadata = { title: "Work schedules" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Work schedules"
        description="When each person is expected to work. Timesheets and pay follow these, so changes need a reason and are recorded."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "schedules") });
  const today = localDateFor(await dbNow(db), DEFAULT_TZ);
  const [templates, board] = await Promise.all([
    listTemplates(),
    scheduleBoard({ actor }, { from: addDays(today, -31), to: addDays(today, 90) }),
  ]);
  return (
    <SchedulesView
      today={today}
      templates={templates}
      people={board.people}
      canCreateTemplates={canAnywhere(actor.access, "schedules.manage")}
    />
  );
}
