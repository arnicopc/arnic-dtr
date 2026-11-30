import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { StatusBadge } from "@/components/status-badge";
import { dateLabel, scheduleLabel } from "@/components/timesheet";
import { pageActor } from "@/server/auth/page";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { homeTimeZone, timesheetFor } from "@/server/services/timesheets";
import { myLeave } from "@/server/services/leave";
import { addDays, localDateFor } from "@/server/timesheets/dates";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "My schedule" };

export default function Page() {
  return (
    <div className="grid gap-5">
      <PageHeader title="My schedule" description="Your work days, rest days and holidays for the next two weeks." />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor();
  const now = await dbNow(db);
  const today = localDateFor(now, await homeTimeZone(db, actor.homeWorkplaceId));
  const sheet = await timesheetFor(db, actor.id, { from: today, to: addDays(today, 13) }, now);
  const leave = await myLeave({ actor }, Number(today.slice(0, 4)));
  const noSchedule = sheet.days.every((d) => d.schedule.kind === "none");

  return (
    <>
      {noSchedule ? (
        <p role="note" className="rounded-2xl border bg-muted px-4 py-3 text-sm">
          You don&apos;t have a work schedule yet. Ask your manager to assign one; until then, time you work isn&apos;t
          paid automatically.
        </p>
      ) : (
        <ul aria-label="Next two weeks" className="divide-y rounded-2xl border bg-card">
          {sheet.days.map((d) => (
            <li
              key={d.date}
              className={cn("flex items-center justify-between gap-3 px-4 py-3", d.date === today && "bg-accent/40")}
            >
              <div className="min-w-0">
                <p className="font-medium">
                  {dateLabel(d.date)}
                  {d.date === today && <span className="text-muted-foreground"> · Today</span>}
                </p>
                <p className="text-sm text-muted-foreground">
                  {scheduleLabel(d)}
                  {d.schedule.kind === "work" &&
                    d.schedule.breakMinutes > 0 &&
                    ` · ${d.schedule.breakMinutes} min break`}
                </p>
              </div>
              <div className="flex flex-wrap justify-end gap-1.5">
                {d.holidayNames.length > 0 && <StatusBadge status="holiday" label={d.holidayNames.join(", ")} />}
                {d.leave && <StatusBadge status="leave" label={d.leave.label} />}
                {d.schedule.kind !== "none" && "overridden" in d.schedule && d.schedule.overridden && (
                  <StatusBadge status="corrected" label="Changed for this day" />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <section aria-labelledby="leave-title" className="grid gap-2">
        <h2 id="leave-title" className="px-1 font-semibold">
          Leave this year
        </h2>
        <dl className="grid grid-cols-3 gap-3 rounded-2xl border bg-card p-4">
          {leave.balances.map((b) => (
            <div key={b.type} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{b.label}</dt>
              <dd className="font-semibold tabular">{b.remaining === null ? "Not set" : `${b.remaining} left`}</dd>
              {b.credit !== null && <dd className="text-xs text-muted-foreground">of {b.credit}</dd>}
            </div>
          ))}
        </dl>
        <p className="px-1 text-xs text-muted-foreground">
          Leave is recorded by your manager or HR. See your hours on{" "}
          <Link href="/timesheet" className="font-medium text-primary underline-offset-4 hover:underline">
            My timesheet
          </Link>
          .
        </p>
      </section>
    </>
  );
}
