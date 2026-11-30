import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { AppError } from "@/server/errors";
import { getRun } from "@/server/services/payroll-runs";
import { RunView } from "./run-view";

export const metadata: Metadata = { title: "Payroll run" };

export default function Page(props: PageProps<"/console/payroll/runs/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/console/payroll/runs/[id]">) {
  const { id } = await params;
  const actor = await pageActor({
    allow: (a) => canAnywhere(a.access, "payroll.prepare") || canAnywhere(a.access, "payroll.approve"),
  });
  const data = await getRun({ actor }, id).catch((err) => {
    if (err instanceof AppError && err.code === "NOT_FOUND") notFound();
    throw err;
  });
  return <RunView data={JSON.parse(JSON.stringify(data))} />;
}
