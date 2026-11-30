import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronRight, ReceiptText } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, PageHeader } from "@/components/states";
import { dateLabel } from "@/components/timesheet";
import { pageActor } from "@/server/auth/page";
import { myPayslips } from "@/server/services/payslips";
import { peso } from "@/lib/gov-ids";

export const metadata: Metadata = { title: "My payslips" };

export default function Page() {
  return (
    <div className="grid gap-5">
      <PageHeader title="My payslips" description="Your payslips appear here once payroll releases them." />
      <Suspense fallback={<Skeleton className="h-64 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor();
  const slips = await myPayslips({ actor });
  if (!slips.length)
    return <EmptyState icon={ReceiptText} title="No payslips yet" description="Check back after the next pay date." />;
  return (
    <ul className="divide-y rounded-2xl border bg-card">
      {slips.map((s) => (
        <li key={s.id}>
          <Link href={`/payslips/${s.id}`} className="flex min-h-14 items-center gap-3 px-4 py-3 hover:bg-muted">
            <span className="min-w-0 flex-1">
              <span className="block font-medium">
                {s.kind === "thirteenth_month"
                  ? `13th-month pay ${s.startsOn.slice(0, 4)}`
                  : `${dateLabel(s.startsOn, { month: "short", day: "numeric" })} – ${dateLabel(s.endsOn, { month: "short", day: "numeric", year: "numeric" })}`}
              </span>
              <span className="block text-sm text-muted-foreground">
                Paid {dateLabel(s.payDate, { month: "short", day: "numeric", year: "numeric" })}
              </span>
            </span>
            <span className="font-semibold tabular">{peso(s.netCentavos)}</span>
            <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
