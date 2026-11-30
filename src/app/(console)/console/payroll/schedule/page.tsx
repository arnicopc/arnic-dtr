import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { payScheduleOverview } from "@/server/services/pay-schedule";
import { localDateFor } from "@/server/timesheets/dates";
import { DEFAULT_TZ } from "@/lib/time";
import { ScheduleView } from "./schedule-view";

export const metadata: Metadata = { title: "Pay schedule" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Pay schedule"
        description="Which days each payroll covers and when it's paid. A change applies from a date you choose; periods that already have a payroll run never change."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor({
    allow: (a) =>
      canAnywhere(a.access, "payroll.configure") ||
      canAnywhere(a.access, "payroll.prepare") ||
      canAnywhere(a.access, "payroll.approve"),
  });
  const today = localDateFor(await dbNow(db), DEFAULT_TZ);
  return <ScheduleView today={today} data={JSON.parse(JSON.stringify(await payScheduleOverview({ actor }, today)))} />;
}
