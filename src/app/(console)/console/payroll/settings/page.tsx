import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { listPayTables } from "@/server/services/pay-tables";
import { DAY_TYPE_LABELS, DAY_TYPES } from "@/server/payroll/statutory";
import { localDateFor } from "@/server/timesheets/dates";
import { DEFAULT_TZ } from "@/lib/time";
import { PayrollSettingsView } from "./payroll-settings-view";

export const metadata: Metadata = { title: "Payroll settings" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Payroll settings"
        description="Pay settings, premium pay rules, and contribution and tax tables. Rules and tables are versioned: a change is a new version from a date, and payroll uses the version in force on each period's end date."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor({
    allow: (a) =>
      canAnywhere(a.access, "payroll.configure") ||
      canAnywhere(a.access, "payroll.prepare") ||
      canAnywhere(a.access, "payroll.approve"),
  });
  const today = localDateFor(await dbNow(db), DEFAULT_TZ);
  const data = await listPayTables({ actor }, today);
  return (
    <PayrollSettingsView
      today={today}
      data={JSON.parse(JSON.stringify(data))}
      dayTypes={DAY_TYPES.map((d) => ({ key: d, label: DAY_TYPE_LABELS[d] }))}
    />
  );
}
