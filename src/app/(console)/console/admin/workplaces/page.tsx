import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { listWorkplaces } from "@/server/services/admin";
import { WorkplacesView } from "./workplaces-view";

export const metadata: Metadata = { title: "Workplaces" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await pageActor({ allow: (a) => canAnywhere(a.access, "workplaces.manage") });
  const rows = await listWorkplaces();
  return <WorkplacesView rows={rows.map((w) => ({ ...w, createdAt: w.createdAt.toISOString() }))} />;
}
