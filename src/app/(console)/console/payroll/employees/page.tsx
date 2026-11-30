import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Upload } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { env } from "@/server/env";
import { listDepartments, listPayRecords } from "@/server/services/pay-records";
import { PayRecordsView } from "./pay-records-view";

export const metadata: Metadata = { title: "Pay records" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Pay records"
        description="Employment details, daily rates and government numbers. Numbers are encrypted and shown masked; every reveal is recorded."
        actions={
          <Button asChild variant="outline">
            <Link href="/console/payroll/import">
              <Upload /> Import from old system
            </Link>
          </Button>
        }
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor({ allow: (a) => canAnywhere(a.access, "payroll.employees") });
  const [rows, departments] = await Promise.all([listPayRecords({ actor }), listDepartments()]);
  return (
    <PayRecordsView
      rows={rows}
      departments={departments.map((d) => ({ id: d.id, name: d.name, active: d.active }))}
      keysConfigured={!!env().PAYROLL_DATA_KEYS}
    />
  );
}
