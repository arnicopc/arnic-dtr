import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { ImportView } from "./import-view";

export const metadata: Metadata = { title: "Import pay records" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Import from the old system"
        description="Upload the employee export (CSV). You'll see what will happen to each row before anything is saved."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Gate />
      </Suspense>
    </div>
  );
}

async function Gate() {
  await pageActor({ allow: (a) => canAnywhere(a.access, "payroll.employees") });
  return <ImportView />;
}
