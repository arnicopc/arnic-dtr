import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canViewPage } from "@/server/access";
import { temporaryVerifierReport } from "@/server/services/review";
import { dbNow } from "@/server/clock";
import { db } from "@/server/db";
import { ReportView } from "./report-view";

export const metadata: Metadata = { title: "Temporary verifier report" };

export default function Page({ searchParams }: PageProps<"/console/reports/temporary">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Temporary verifier report"
        description="Every clock-in and clock-out verified under temporary authority, with who approved it."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/console/reports/temporary">, "searchParams">) {
  const sp = await searchParams;
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "report") });
  const now = await dbNow(db);
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const days = Math.min(90, Math.max(1, Number(one(sp.days) ?? 7) || 7));
  const rows = await temporaryVerifierReport(
    { actor },
    { from: new Date(now.getTime() - days * 86400 * 1000), to: now },
  );
  return (
    <ReportView
      days={days}
      rows={rows.map((r) => ({
        id: r.event.id,
        type: r.event.eventType,
        at: r.event.recordedAt.toISOString(),
        employeeName: r.employeeName,
        verifierName: r.verifierName ?? "",
        approverName: r.approverName ?? "",
        originalLeadName: r.originalLeadName,
        workplaceName: r.workplaceName,
        timezone: r.timezone,
        authorityStartsAt: r.event.authorityStartsAt?.toISOString() ?? null,
        authorityEndsAt: r.event.authorityEndsAt?.toISOString() ?? null,
      }))}
    />
  );
}
