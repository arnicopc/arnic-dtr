import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canViewPage, scopeForClient, scopeOf } from "@/server/access";
import { listCorrections } from "@/server/services/review";
import { CorrectionsView } from "./corrections-view";

export const metadata: Metadata = { title: "Corrections" };

export default function CorrectionsPage({ searchParams }: PageProps<"/console/corrections">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Correction requests"
        description="Approving adds new, linked records. The original entry is always kept. You can't decide your own requests."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/console/corrections">, "searchParams">) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.status) ? sp.status[0] : sp.status;
  const status = (["pending", "approved", "rejected", "withdrawn", "all"].includes(raw ?? "") ? raw : "pending") as
    "pending" | "approved" | "rejected" | "withdrawn" | "all";
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "corrections") });
  const rows = await listCorrections({ actor }, status);
  return (
    <CorrectionsView
      decideScope={scopeForClient(scopeOf(actor.access, ["corrections.decide"]))}
      status={status}
      rows={rows.map((r) => ({
        id: r.request.id,
        kind: r.request.kind,
        status: r.request.status,
        reason: r.request.reason,
        decisionReason: r.request.decisionReason,
        requestedType: r.request.requestedEventType,
        requestedAt: r.request.requestedEffectiveAt?.toISOString() ?? null,
        submittedAt: r.request.createdAt.toISOString(),
        employeeName: r.employeeName,
        employeeNo: r.employeeNo,
        workplaceId: r.request.workplaceId,
        workplaceName: r.workplaceName,
        timezone: r.timezone,
        target: r.target ? { type: r.target.eventType, at: r.target.effectiveAt.toISOString() } : null,
        isSelf: r.request.employeeId === actor.id,
      }))}
    />
  );
}
