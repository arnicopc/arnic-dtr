import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronLeft, ChevronRight, CircleAlert } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/states";
import { TimesheetDay, TotalsGrid, dateLabel, periodIssues } from "@/components/timesheet";
import { pageActor } from "@/server/auth/page";
import { myTimesheet } from "@/server/services/timesheets";
import { addDays, defaultCoverageFor, isLocalDate, localDateFor, previousCoverage } from "@/server/timesheets/dates";

export const metadata: Metadata = { title: "My timesheet" };

export default function Page({ searchParams }: PageProps<"/timesheet">) {
  return (
    <div className="grid gap-5">
      <PageHeader
        title="My timesheet"
        description="Your hours for each pay period, worked out from your verified scans and your schedule."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/timesheet">, "searchParams">) {
  const sp = await searchParams;
  const actor = await pageActor();
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const from = one(sp.from);
  const requested = from && isLocalDate(from) ? defaultCoverageFor(from) : undefined;
  const sheet = await myTimesheet({ actor }, requested);
  const today = localDateFor(new Date(sheet.serverTime), sheet.timeZone);
  const isCurrent = today >= sheet.from && today <= sheet.to;
  const prev = previousCoverage(sheet);
  const next = defaultCoverageFor(addDays(sheet.to, 1));
  const days = sheet.days.filter((d) => !d.upcoming || d.shifts.length).reverse();
  const issues = periodIssues(sheet.totals);

  return (
    <>
      <nav aria-label="Pay period" className="flex items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link href={`/timesheet?from=${prev.from}`} aria-label="Previous period">
            <ChevronLeft /> Previous
          </Link>
        </Button>
        <p className="text-center text-sm font-semibold">
          {dateLabel(sheet.from, { month: "short", day: "numeric" })} –{" "}
          {dateLabel(sheet.to, { month: "short", day: "numeric", year: "numeric" })}
        </p>
        {next.from <= today ? (
          <Button asChild variant="ghost" size="sm">
            <Link href={`/timesheet?from=${next.from}`} aria-label="Next period">
              Next <ChevronRight />
            </Link>
          </Button>
        ) : (
          <span className="w-20" />
        )}
      </nav>

      <section aria-label="Period totals" className="grid gap-3 rounded-2xl border bg-card p-4">
        <TotalsGrid totals={sheet.totals} />
        <p className="text-xs text-muted-foreground">
          {isCurrent ? "So far this period. " : ""}Provisional until payroll is released.
        </p>
      </section>

      {issues.length > 0 && (
        <section
          role="status"
          className="flex gap-3 rounded-2xl border border-status-unverified/30 bg-status-unverified-soft p-4 text-sm"
        >
          <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-status-unverified" />
          <div className="grid gap-1">
            <p className="font-semibold text-status-unverified">Check these before the cutoff</p>
            <ul className="list-disc pl-4">
              {issues.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {days.length === 0 ? (
        <EmptyState title="Nothing yet" description="Days appear here once they start." />
      ) : (
        <section aria-label="Days" className="divide-y rounded-2xl border bg-card">
          {days.map((d) => (
            <TimesheetDay key={d.date} day={d} timeZone={sheet.timeZone} actions />
          ))}
        </section>
      )}
    </>
  );
}
