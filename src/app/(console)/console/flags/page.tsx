import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canViewPage, scopeForClient, scopeOf } from "@/server/access";
import { listFlags } from "@/server/services/review";
import { FlagsView } from "./flags-view";

export const metadata: Metadata = { title: "Flags" };

export default function FlagsPage({ searchParams }: PageProps<"/console/flags">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Flags"
        description="Attendance that a verifier or the system marked for review. Decisions never edit the original record."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/console/flags">, "searchParams">) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const status = (one(sp.status) ?? "open") as "open" | "upheld" | "dismissed" | "all";
  const type = one(sp.type) || undefined;
  const includeInformational = one(sp.info) === "1";
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "flags") });
  const { rows } = await listFlags({ actor }, { status, type, includeInformational, limit: 200 });
  return (
    <FlagsView
      decideScope={scopeForClient(scopeOf(actor.access, ["flags.decide"]))}
      evidenceScope={scopeForClient(scopeOf(actor.access, ["evidence.view"]))}
      filters={{ status, type: type ?? "", info: includeInformational }}
      rows={rows.map((r) => ({
        id: r.flag.id,
        type: r.flag.type,
        status: r.flag.status,
        informational: r.flag.informational,
        origin: r.flag.origin,
        note: r.flag.note,
        createdAt: r.flag.createdAt.toISOString(),
        resolutionReason: r.flag.resolutionReason,
        employeeId: r.flag.employeeId,
        employeeName: r.employeeName,
        employeeNo: r.employeeNo,
        workplaceId: r.flag.workplaceId,
        workplaceName: r.workplaceName,
        timezone: r.timezone,
        event: r.event
          ? {
              id: r.event.id,
              type: r.event.eventType,
              at: r.event.effectiveAt.toISOString(),
              verificationStatus: r.event.verificationStatus,
              verifierType: r.event.verifierType,
              geoStatus: r.event.geoStatus,
              distanceBand: r.event.distanceBand,
              exceptionReason: r.event.exceptionReason,
            }
          : null,
        isSelf: r.flag.employeeId === actor.id || r.flag.raisedBy === actor.id,
      }))}
    />
  );
}
