import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { employeeHistory, employeeStatus } from "@/server/services/views";
import { DEFAULT_TZ } from "@/lib/time";
import { CorrectionForm } from "./correction-form";

export const metadata: Metadata = { title: "Request a correction" };

export default function Page({ searchParams }: PageProps<"/corrections/new">) {
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Request a correction"
        description="A manager reviews every request. Your original record is kept; approved changes are added alongside it."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/corrections/new">, "searchParams">) {
  const sp = await searchParams;
  const actor = await pageActor();
  const status = await employeeStatus({ actor });
  const now = new Date(status.serverTime);
  const history = await employeeHistory({ actor }, { from: new Date(now.getTime() - 31 * 86400 * 1000), to: now });
  const events = history.days.flatMap((d) => d.events).filter((e) => !e.voided);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const kind = one(sp.kind);
  const type = one(sp.type);
  return (
    <CorrectionForm
      timeZone={status.workplace?.timezone ?? DEFAULT_TZ}
      workplaceId={status.workplace?.id ?? null}
      serverTime={status.serverTime}
      events={events.map((e) => ({ id: e.id, type: e.type as "clock_in" | "clock_out", at: e.at }))}
      initial={{
        eventId: one(sp.event) ?? null,
        kind: kind === "add_missing" || kind === "void" || kind === "change_time" ? kind : null,
        type: type === "clock_in" || type === "clock_out" ? type : null,
      }}
    />
  );
}
