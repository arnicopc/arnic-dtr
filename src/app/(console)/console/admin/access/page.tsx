import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { listWhoHasAccess } from "@/server/services/access";
import { AccessTable } from "./access-table";

export const metadata: Metadata = { title: "Who has access" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Who has access"
        description="Everyone who can do more than record their own attendance. Review this regularly; change access from each person's Access tab on the Users page."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor({ allow: (a) => a.access.superuser || canAnywhere(a.access, "users.manage") });
  return <AccessTable people={await listWhoHasAccess({ actor })} />;
}
