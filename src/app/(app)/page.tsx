import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, Camera, CircleAlert, Clock, Hourglass, ShieldCheck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { StatusBadge, verifierStatus } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import { EmptyState } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { employeeHistory, employeeStatus } from "@/server/services/views";
import { myTimesheet } from "@/server/services/timesheets";
import { minutesLabel, periodIssues } from "@/components/timesheet";
import { DEFAULT_TZ, durationLabel, formatDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { PhoneStatusBanner } from "@/components/phone-status";

export const metadata: Metadata = { title: "Home" };

export default function HomePage() {
  return (
    <Suspense fallback={<HomeSkeleton />}>
      <Home />
    </Suspense>
  );
}

function HomeSkeleton() {
  return (
    <div className="grid gap-4" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-40 w-full rounded-2xl" />
      <Skeleton className="h-24 w-full rounded-2xl" />
      <Skeleton className="h-48 w-full rounded-2xl" />
    </div>
  );
}

async function Home() {
  const actor = await pageActor();
  const status = await employeeStatus({ actor });
  const tz = status.workplace?.timezone ?? DEFAULT_TZ;
  const now = new Date(status.serverTime);
  const recent = await employeeHistory({ actor }, { from: new Date(now.getTime() - 7 * 86400 * 1000), to: now });
  const period = await myTimesheet({ actor });
  const isIn = status.state === "in";
  const last = status.lastEvent;
  const vStatus = verifierStatus(last?.verifierType);

  return (
    <div className="grid gap-4">
      <PhoneStatusBanner />
      <section
        aria-labelledby="status-title"
        className={cn(
          "rounded-2xl border p-5 shadow-sm",
          isIn ? "border-status-verified/30 bg-status-verified-soft" : "bg-card",
        )}
      >
        <p className="text-sm text-muted-foreground">Hi, {actor.name.split(" ")[0]}</p>
        <h1 id="status-title" className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <span
            aria-hidden
            className={cn("inline-block size-3 rounded-full", isIn ? "bg-status-verified" : "bg-muted-foreground/40")}
          />
          {isIn ? "Clocked in" : "Not clocked in"}
        </h1>
        {last && (
          <div className="mt-3 grid gap-2 text-sm">
            <p>
              {last.type === "clock_in" ? "Since" : "Last clocked out"}{" "}
              <TimeDisplay value={last.at} timeZone={tz} className="font-semibold" />
              {formatDate(last.at, tz) !== formatDate(now, tz) && <> on {formatDate(last.at, tz)}</>}
              {isIn && <span className="text-muted-foreground"> · {durationLabel(status.openHours * 3600)}</span>}
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {last.verificationStatus === "verified" && last.verifierName ? (
                <>
                  <span className="text-muted-foreground">Verified by {last.verifierName}</span>
                  {vStatus && <StatusBadge status={vStatus} />}
                </>
              ) : last.verificationStatus === "manager_corrected" ? (
                <StatusBadge status="corrected" />
              ) : (
                <StatusBadge status="unverified" label="Unverified, pending review" />
              )}
            </div>
          </div>
        )}
      </section>

      {status.longShift && (
        <section
          role="alert"
          className="flex gap-3 rounded-2xl border border-status-unverified/30 bg-status-unverified-soft p-4"
        >
          <Clock aria-hidden className="mt-0.5 size-5 shrink-0 text-status-unverified" />
          <div className="grid gap-2 text-sm">
            <p className="font-semibold text-status-unverified">
              Your shift has been open for {Math.floor(status.openHours)} hours
            </p>
            <p>
              If you forgot to clock out, request a correction so a manager can fix it. Nothing has been changed
              automatically.
            </p>
            <Button asChild variant="outline" size="sm" className="w-fit">
              <Link href="/corrections/new?kind=add_missing&type=clock_out">Request a correction</Link>
            </Button>
          </div>
        </section>
      )}

      <Link
        href="/timesheet"
        aria-labelledby="period-title"
        className="grid gap-2 rounded-2xl border bg-card p-4 transition-colors hover:bg-muted"
      >
        <span className="flex items-center justify-between gap-2">
          <span id="period-title" className="font-semibold">
            This pay period
          </span>
          <span className="flex items-center gap-1 text-sm font-medium text-primary">
            Timesheet <ArrowRight aria-hidden className="size-4" />
          </span>
        </span>
        <span className="grid grid-cols-3 gap-2 text-sm">
          <span>
            <span className="block text-xs text-muted-foreground">Days worked</span>
            <span className="font-semibold tabular">{period.totals.daysWorked}</span>
          </span>
          <span>
            <span className="block text-xs text-muted-foreground">Late</span>
            <span className="font-semibold tabular">
              {period.totals.lateCount
                ? `${period.totals.lateCount}× · ${minutesLabel(period.totals.lateMinutes)}`
                : "0"}
            </span>
          </span>
          <span>
            <span className="block text-xs text-muted-foreground">Overtime</span>
            <span className="font-semibold tabular">{minutesLabel(period.totals.overtimeMinutes)}</span>
          </span>
        </span>
        {periodIssues(period.totals).length > 0 && (
          <span className="flex items-center gap-1.5 text-sm text-status-unverified">
            <CircleAlert aria-hidden className="size-4" /> {periodIssues(period.totals)[0]}
          </span>
        )}
      </Link>

      <section className="flex items-center gap-4 rounded-2xl border bg-card p-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-accent text-accent-foreground">
          <Camera aria-hidden className="size-6" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">{isIn ? "Clocking out?" : "Clocking in?"}</p>
          <p className="text-sm text-muted-foreground">Point your phone camera at the verifier&apos;s QR code.</p>
        </div>
        <Button asChild variant="ghost" size="icon" aria-label="How scanning works">
          <Link href="/scan-help">
            <ArrowRight />
          </Link>
        </Button>
      </section>

      {status.exceptionAvailable && (
        <section className="grid gap-2 rounded-2xl border bg-card p-4">
          <p className="flex items-center gap-2 font-medium">
            <CircleAlert aria-hidden className="size-4 text-status-unverified" /> No verifier is active at{" "}
            {status.workplace?.name}
          </p>
          <p className="text-sm text-muted-foreground">
            You can still clock out. It will be marked unverified and a manager will review it.
          </p>
          <Button asChild variant="outline" className="w-fit">
            <Link href="/exception">Clock out without a verifier</Link>
          </Button>
        </section>
      )}

      {status.exceptionClockInAvailable && (
        <section className="grid gap-2 rounded-2xl border bg-card p-4">
          <p className="flex items-center gap-2 font-medium">
            <ShieldCheck aria-hidden className="size-4 text-primary" /> You&apos;re the Lead on Duty
          </p>
          <p className="text-sm text-muted-foreground">
            No other lead or manager is verifying here, so you can record your own clock-in as an exception for review.
          </p>
          <Button asChild variant="outline" className="w-fit">
            <Link href="/exception?action=clock_in">Record exception clock-in</Link>
          </Button>
        </section>
      )}

      {status.tempAuthority.active ? (
        <section className="flex items-center gap-3 rounded-2xl border border-status-temporary/30 bg-status-temporary-soft p-4">
          <Hourglass aria-hidden className="size-5 shrink-0 text-status-temporary" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold text-status-temporary">You&apos;re a temporary verifier</p>
            <p>
              Until <TimeDisplay value={status.tempAuthority.active.validUntil} timeZone={tz} />, approved by{" "}
              {status.tempAuthority.active.approverName}
            </p>
          </div>
          <Button asChild size="sm">
            <Link href="/verify">Open</Link>
          </Button>
        </section>
      ) : status.tempAuthority.pending ? (
        <section className="flex items-center gap-3 rounded-2xl border bg-card p-4 text-sm">
          <Hourglass aria-hidden className="size-5 text-muted-foreground" />
          <p className="flex-1">Your request to verify attendance is waiting for approval.</p>
          <Link href="/temp-authority" className="font-medium text-primary underline-offset-4 hover:underline">
            View
          </Link>
        </section>
      ) : (
        isIn &&
        actor.tempVerifierEligible &&
        !status.isLeadOnDuty && (
          <Link
            href="/temp-authority"
            className="px-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Lead unavailable? Request to verify attendance temporarily
          </Link>
        )
      )}

      <section aria-labelledby="recent-title" className="grid gap-2">
        <div className="flex items-center justify-between px-1">
          <h2 id="recent-title" className="font-semibold">
            This week
          </h2>
          <Link href="/history" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
            Full history
          </Link>
        </div>
        {recent.days.length === 0 ? (
          <EmptyState title="No attendance this week" description="Your clock-ins and clock-outs will appear here." />
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {recent.days.slice(0, 5).map((day) => (
              <li key={day.date} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="font-medium">{formatDate(day.events[0].at, tz)}</span>
                <span className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-muted-foreground">
                  {[...day.events]
                    .reverse()
                    .filter((e) => !e.voided)
                    .map((e) => (
                      <span key={e.id} className="tabular">
                        {e.type === "clock_in" ? "In" : "Out"}{" "}
                        <TimeDisplay value={e.at} timeZone={tz} className="text-foreground" />
                      </span>
                    ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
