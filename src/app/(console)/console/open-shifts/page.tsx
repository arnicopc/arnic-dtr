import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canViewPage } from "@/server/access";
import { listLongOpenShifts } from "@/server/services/review";
import { getSettings } from "@/server/settings";
import { db } from "@/server/db";
import { OpenShiftsTable } from "./table";

export const metadata: Metadata = { title: "Long open shifts" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const actor = await pageActor({ allow: (a) => canViewPage(a.access, "shifts") });
  const [rows, s] = await Promise.all([listLongOpenShifts({ actor }), getSettings(db)]);
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Long open shifts"
        description={`Employees clocked in for more than ${s.max_open_shift_h} hours. Nothing is closed automatically; the employee is prompted to request a correction.`}
      />
      <OpenShiftsTable
        rows={rows.map((r) => ({
          id: r.event_id,
          employeeName: r.employee_name,
          employeeNo: r.employee_no,
          workplaceName: r.workplace_name,
          timezone: r.timezone,
          since: r.effective_at.toISOString(),
          hours: r.open_hours,
        }))}
      />
    </div>
  );
}
