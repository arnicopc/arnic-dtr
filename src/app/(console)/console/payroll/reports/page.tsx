import type { Metadata } from "next";
import { Suspense } from "react";
import { desc, ne } from "drizzle-orm";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { payrollRuns } from "@/server/db/schema";
import { localDateFor } from "@/server/timesheets/dates";
import { DEFAULT_TZ } from "@/lib/time";
import { ReportsView } from "./reports-view";

export const metadata: Metadata = { title: "Payroll reports" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Payroll reports"
        description="The payroll register for each run, and monthly contribution and withholding-tax figures from released payslips. Downloads with full government numbers are recorded."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  await pageActor({
    allow: (a) =>
      canAnywhere(a.access, "payroll.prepare") ||
      canAnywhere(a.access, "payroll.approve") ||
      canAnywhere(a.access, "payroll.configure"),
  });
  const runs = await db
    .select({
      id: payrollRuns.id,
      kind: payrollRuns.kind,
      startsOn: payrollRuns.startsOn,
      endsOn: payrollRuns.endsOn,
      status: payrollRuns.status,
    })
    .from(payrollRuns)
    .where(ne(payrollRuns.status, "cancelled"))
    .orderBy(desc(payrollRuns.startsOn))
    .limit(60);
  const today = localDateFor(await dbNow(db), DEFAULT_TZ);
  return <ReportsView runs={runs} thisMonth={today.slice(0, 7)} />;
}
