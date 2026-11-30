import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { payrollOverview } from "@/server/services/payroll-runs";
import { RunsView } from "./runs-view";

export const metadata: Metadata = { title: "Payroll runs" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Payroll runs"
        description="One run per pay period: compute, check, submit, then someone else approves and releases it. Released payslips never change."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor({
    allow: (a) => canAnywhere(a.access, "payroll.prepare") || canAnywhere(a.access, "payroll.approve"),
  });
  return <RunsView data={await payrollOverview({ actor })} />;
}
