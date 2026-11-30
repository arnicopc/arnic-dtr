import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/states";
import { TimesheetDay, TotalsGrid, dateLabel, periodIssues } from "@/components/timesheet";
import { pageActor } from "@/server/auth/page";
import { canViewPage } from "@/server/access";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { employeeTimesheet } from "@/server/services/timesheets";
import { addDays, defaultCoverageFor, isLocalDate, localDateFor, previousCoverage } from "@/server/timesheets/dates";
import { DEFAULT_TZ } from "@/lib/time";

export const metadata: Metadata = { title: "Timesheet" };

export default function Page(props: PageProps<"/console/timesheets/[userId]">) {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params, searchParams }: PageProps<"/console/timesheets/[userId]">) {
  const { userId } = await params;
  const sp = await searchParams;
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "timesheets") });
  const now = await dbNow(db);
  const today = localDateFor(now, DEFAULT_TZ);
  const from = typeof sp.from === "string" && isLocalDate(sp.from) ? sp.from : today;
  const period = defaultCoverageFor(from);
  const sheet = await employeeTimesheet({ actor }, userId, period);
  const prev = previousCoverage(period);
  const next = defaultCoverageFor(addDays(period.to, 1));
  const issues = periodIssues(sheet.totals);

  return (
    <div className="grid gap-6">
      <Button asChild variant="ghost" size="sm" className="w-fit">
        <Link href={`/console/timesheets?from=${period.from}`}>
          <ArrowLeft /> All timesheets
        </Link>
      </Button>
      <PageHeader
        title={sheet.name}
        description={`${dateLabel(period.from, { month: "long", day: "numeric" })} – ${dateLabel(period.to, { month: "long", day: "numeric", year: "numeric" })}. Provisional until payroll is released.`}
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href={`/console/timesheets/${userId}?from=${prev.from}`}>
                <ChevronLeft /> Previous
              </Link>
            </Button>
            {next.from <= today && (
              <Button asChild variant="outline" size="sm">
                <Link href={`/console/timesheets/${userId}?from=${next.from}`}>
                  Next <ChevronRight />
                </Link>
              </Button>
            )}
          </>
        }
      />
      <section aria-label="Totals" className="grid gap-3 rounded-2xl border bg-card p-4">
        <TotalsGrid totals={sheet.totals} />
        {issues.length > 0 && (
          <ul className="list-disc pl-5 text-sm text-status-unverified">
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label="Days" className="divide-y rounded-2xl border bg-card">
        {sheet.days
          .filter((d) => !d.upcoming || d.shifts.length)
          .map((d) => (
            <TimesheetDay key={d.date} day={d} timeZone={sheet.timeZone} />
          ))}
      </section>
    </div>
  );
}
