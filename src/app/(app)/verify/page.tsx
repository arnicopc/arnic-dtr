import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ShieldCheck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/states";
import { TimeDisplay } from "@/components/time";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { employeeStatus, verifierHome } from "@/server/services/views";
import { listActiveGrants, listPendingRequests } from "@/server/services/temp-authority";
import { openSessionsForGrants, startOptions } from "@/server/services/options";
import { getSettings } from "@/server/settings";
import { db } from "@/server/db";
import { DEFAULT_TZ } from "@/lib/time";
import { ActiveSession, StartSession } from "./session-panels";
import { TeamPanel } from "./team-panel";

export const metadata: Metadata = { title: "Verify attendance" };

export default function VerifyPage() {
  return (
    <Suspense
      fallback={
        <div className="grid gap-4" aria-busy="true" aria-label="Loading">
          <Skeleton className="mx-auto aspect-square w-full max-w-sm rounded-2xl" />
          <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
      }
    >
      <Content />
    </Suspense>
  );
}

async function Content() {
  const actor = await pageActor();
  const [home, status, options, s] = await Promise.all([
    verifierHome({ actor }),
    employeeStatus({ actor }),
    startOptions({ actor }),
    getSettings(db),
  ]);
  const canManageTemp = canAnywhere(actor.access, "temp.manage");
  const canDecide = status.isLeadOnDuty || canManageTemp;
  const [pending, grants] = canDecide
    ? await Promise.all([listPendingRequests({ actor }), listActiveGrants({ actor })])
    : [[], []];
  const grantSessions = await openSessionsForGrants(grants.map((g) => g.grant.id));
  const tz = home.active?.timezone ?? status.workplace?.timezone ?? DEFAULT_TZ;

  return (
    <div className="grid gap-5">
      {home.active ? (
        <ActiveSession
          session={home.active}
          approverName={home.tempGrant?.deciderName ?? null}
          pollS={s.roster_poll_s}
          serverTime={home.serverTime}
        />
      ) : options.length > 0 ? (
        <StartSession options={options} timeZone={tz} />
      ) : (
        <EmptyState
          icon={ShieldCheck}
          title="You can't verify attendance right now"
          description={
            home.upcomingDuties.length > 0 ? (
              <>
                Your next duty starts at <TimeDisplay value={home.upcomingDuties[0].startsAt} timeZone={tz} />. You can
                start {home.graceMin} minutes early.
              </>
            ) : (
              "Verifying is available to the Lead on Duty, approved temporary verifiers and managers."
            )
          }
          action={
            <Button asChild variant="outline">
              <Link href="/">Back to home</Link>
            </Button>
          }
        />
      )}

      {status.exceptionClockInAvailable && (
        <section className="grid gap-2 rounded-2xl border bg-card p-4 text-sm">
          <p className="font-medium">No one can verify your own clock-in</p>
          <p className="text-muted-foreground">Record it as an exception; a manager will review it.</p>
          <Button asChild variant="outline" className="w-fit">
            <Link href="/exception?action=clock_in">Exception clock-in</Link>
          </Button>
        </section>
      )}

      {canDecide && (
        <TeamPanel
          timeZone={tz}
          pollS={s.roster_poll_s}
          isManager={canManageTemp}
          maxMinutes={s.temp_max_min}
          defaultMinutes={s.temp_default_min}
          pending={pending.map((p) => ({
            id: p.grant.id,
            granteeId: p.grant.granteeId,
            granteeName: p.granteeName,
            workplaceName: p.workplaceName,
            reason: p.grant.requestReason ?? "",
            requestedAt: p.grant.requestedAt?.toISOString() ?? p.grant.createdAt.toISOString(),
          }))}
          grants={grants.map((g) => ({
            id: g.grant.id,
            granteeId: g.grant.granteeId,
            granteeName: g.granteeName,
            workplaceName: g.workplaceName,
            validUntil: g.grant.validUntil!.toISOString(),
            approverName: g.deciderName ?? "",
            sessionId: grantSessions.get(g.grant.id) ?? null,
          }))}
        />
      )}
    </div>
  );
}
