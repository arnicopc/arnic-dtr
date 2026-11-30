import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Hourglass } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/states";
import { TimeDisplay } from "@/components/time";
import { pageActor } from "@/server/auth/page";
import { employeeStatus } from "@/server/services/views";
import { DEFAULT_TZ } from "@/lib/time";
import { CancelRequest, RequestForm } from "./request-form";

export const metadata: Metadata = { title: "Temporary verifier" };

export default function Page() {
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Verify attendance temporarily"
        description="When the Lead on Duty is unavailable, an eligible employee can verify others for a short time, once approved by the lead or a manager."
      />
      <Suspense fallback={<Skeleton className="h-64 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor();
  const status = await employeeStatus({ actor });
  const tz = status.workplace?.timezone ?? DEFAULT_TZ;
  const { active, pending } = status.tempAuthority;

  if (active) {
    return (
      <section className="grid gap-3 rounded-2xl border border-status-temporary/30 bg-status-temporary-soft p-5">
        <p className="flex items-center gap-2 font-semibold text-status-temporary">
          <Hourglass aria-hidden className="size-5" /> You&apos;re a temporary verifier
        </p>
        <p className="text-sm">
          At {active.workplaceName} until{" "}
          <TimeDisplay value={active.validUntil} timeZone={tz} className="font-semibold" />, approved by{" "}
          {active.approverName}. You can verify others&apos; clock-ins and clock-outs, but not your own.
        </p>
        <Button asChild size="lg">
          <Link href="/verify">Show my QR code</Link>
        </Button>
      </section>
    );
  }
  if (pending) {
    return (
      <section className="grid gap-3 rounded-2xl border bg-card p-5">
        <p className="font-semibold">Waiting for approval</p>
        <p className="text-sm text-muted-foreground">
          Your request for {pending.workplaceName} has been sent to the Lead on Duty and managers. This page updates
          when you reload it.
        </p>
        <CancelRequest id={pending.id} />
      </section>
    );
  }
  if (!actor.tempVerifierEligible) {
    return (
      <EmptyState
        title="Not available for your account"
        description="Ask your manager if you should be able to verify attendance."
      />
    );
  }
  if (status.state !== "in" || !status.workplace) {
    return (
      <EmptyState
        title="Clock in first"
        description="You need to be clocked in at the workplace where you'll verify others."
      />
    );
  }
  return <RequestForm workplaceId={status.workplace.id} workplaceName={status.workplace.name} />;
}
