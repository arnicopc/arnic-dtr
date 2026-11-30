import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PencilLine } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/states";
import { FLAG_LABELS, StatusBadge, verifierStatus, type StatusKey } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import { pageActor } from "@/server/auth/page";
import { employeeHistory, employeeStatus } from "@/server/services/views";
import { myCorrections } from "@/server/services/review";
import { DEFAULT_TZ, formatDate } from "@/lib/time";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "History" };

export default function HistoryPage({ searchParams }: PageProps<"/history">) {
  return (
    <div className="grid gap-5">
      <PageHeader
        title="History"
        description="Your clock-ins and clock-outs, newest first."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/corrections/new">
              <PencilLine /> Request a correction
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const CORRECTION_LABELS = {
  add_missing: "Add missing entry",
  void: "Remove entry",
  change_time: "Change time",
} as const;

async function Content({ searchParams }: Pick<PageProps<"/history">, "searchParams">) {
  const sp = await searchParams;
  const days = sp.days === "90" ? 90 : 31;
  const actor = await pageActor();
  const status = await employeeStatus({ actor });
  const tz = status.workplace?.timezone ?? DEFAULT_TZ;
  const now = new Date(status.serverTime);
  const history = await employeeHistory({ actor }, { from: new Date(now.getTime() - days * 86400 * 1000), to: now });
  const corrections = await myCorrections({ actor });

  return (
    <>
      {corrections.length > 0 && (
        <section aria-labelledby="corrections-title" className="grid gap-2">
          <h2 id="corrections-title" className="px-1 font-semibold">
            Correction requests
          </h2>
          <ul className="divide-y rounded-2xl border bg-card">
            {corrections.slice(0, 5).map(({ request: r, reviewerName }) => (
              <li key={r.id} className="grid gap-1 px-4 py-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{CORRECTION_LABELS[r.kind]}</span>
                  <StatusBadge status={r.status as StatusKey} />
                </div>
                <p className="text-muted-foreground">{r.reason}</p>
                {r.decisionReason && (
                  <p>
                    <span className="text-muted-foreground">{reviewerName}:</span> {r.decisionReason}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {history.days.length === 0 ? (
        <EmptyState title="No attendance yet" description={`Nothing recorded in the last ${days} days.`} />
      ) : (
        <section aria-label="Attendance by day" className="grid gap-3">
          {history.days.map((day) => (
            <article key={day.date} className="rounded-2xl border bg-card">
              <h3 className="border-b px-4 py-2.5 text-sm font-semibold">{formatDate(day.events[0].at, tz)}</h3>
              <ul className="divide-y">
                {day.events.map((e) => {
                  const v = verifierStatus(e.verifierType);
                  const reviewFlags = e.flags.filter((f) => !f.informational);
                  return (
                    <li key={e.id} className={cn("grid gap-1.5 px-4 py-3", e.voided && "opacity-60")}>
                      <div className="flex items-center justify-between gap-3">
                        <p className={cn("font-medium", e.voided && "line-through")}>
                          {e.type === "clock_in" ? "In" : "Out"} <TimeDisplay value={e.at} timeZone={tz} />
                        </p>
                        {!e.voided && (
                          <Link
                            href={`/corrections/new?event=${e.id}`}
                            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                            aria-label={`Request a correction for ${e.type === "clock_in" ? "clock-in" : "clock-out"} at ${formatDate(e.at, tz)}`}
                          >
                            Correct
                          </Link>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-sm">
                        {e.voided ? (
                          <StatusBadge status="voided" />
                        ) : e.verificationStatus === "manager_corrected" ? (
                          <StatusBadge status="corrected" />
                        ) : e.verificationStatus === "unverified" ? (
                          <StatusBadge status="unverified" />
                        ) : (
                          <StatusBadge status="verified" />
                        )}
                        {v && e.verifierName && (
                          <span className="text-muted-foreground">
                            by {e.verifierName}{" "}
                            {v === "temporary" && <StatusBadge status="temporary" className="ml-1" />}
                          </span>
                        )}
                        {reviewFlags.map((f) => (
                          <StatusBadge
                            key={f.type}
                            status={f.status === "open" ? "flagged" : (f.status as StatusKey)}
                            label={FLAG_LABELS[f.type]}
                          />
                        ))}
                      </div>
                      {e.exceptionReason && (
                        <p className="text-sm text-muted-foreground">Reason: {e.exceptionReason}</p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </article>
          ))}
        </section>
      )}
      {days === 31 && (
        <Button asChild variant="ghost">
          <Link href="/history?days=90">Show the last 90 days</Link>
        </Button>
      )}
    </>
  );
}
