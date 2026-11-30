import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { employeeStatus } from "@/server/services/views";
import { ExceptionForm } from "./exception-form";

export const metadata: Metadata = { title: "Clock out without a verifier" };

export default function Page({ searchParams }: PageProps<"/exception">) {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/exception">, "searchParams">) {
  const sp = await searchParams;
  const actor = await pageActor();
  const status = await employeeStatus({ actor });
  const wantsIn = sp.action === "clock_in";
  const action = wantsIn ? "clock_in" : "clock_out";
  const available = wantsIn ? status.exceptionClockInAvailable : status.exceptionAvailable;

  return (
    <div className="grid gap-5">
      <PageHeader
        title={wantsIn ? "Exception clock-in" : "Clock out without a verifier"}
        description={
          wantsIn
            ? "For the Lead on Duty when no other lead or manager is here to verify you."
            : "Use this only when no verifier is active at your workplace."
        }
      />
      {available ? (
        <ExceptionForm action={action} workplaceName={status.workplace?.name ?? ""} />
      ) : (
        <EmptyState
          title={wantsIn ? "Exception clock-in isn't available" : "A verifier is available"}
          description={
            wantsIn
              ? "Another verifier is active here, or you aren't on duty. Ask them to verify your clock-in."
              : status.state === "in"
                ? "Someone is verifying attendance at your workplace right now. Please scan their QR code."
                : "You aren't clocked in."
          }
          action={
            <Button asChild variant="outline">
              <Link href="/">Back to home</Link>
            </Button>
          }
        />
      )}
    </div>
  );
}
