import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Payslip } from "@/components/payslip";
import { PrintButton } from "@/components/print-button";
import { pageActor } from "@/server/auth/page";
import { AppError } from "@/server/errors";
import { getPayslip } from "@/server/services/payslips";

export const metadata: Metadata = { title: "Payslip" };

export default function Page(props: PageProps<"/payslips/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-[32rem] w-full rounded-2xl" />}>
      <Content {...props} />
    </Suspense>
  );
}

async function Content({ params }: PageProps<"/payslips/[id]">) {
  const { id } = await params;
  const actor = await pageActor();
  const slip = await getPayslip({ actor }, id).catch((err) => {
    if (err instanceof AppError && err.code === "NOT_FOUND") notFound();
    throw err;
  });
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button asChild variant="ghost" size="sm">
          <Link href="/payslips">
            <ArrowLeft /> My payslips
          </Link>
        </Button>
        <PrintButton />
      </div>
      <Payslip slip={slip} />
    </div>
  );
}
