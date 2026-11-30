import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { listOpenings, OPENING_FIELDS } from "@/server/services/opening-balances";
import { OpeningBalancesView } from "./opening-balances-view";

export const metadata: Metadata = { title: "Totals before go-live" };

export default function Page({ searchParams }: PageProps<"/console/payroll/opening-balances">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Totals before go-live"
        description="What the old system paid this year before go-live. From go-live, year-to-date figures add up automatically from released payslips."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/console/payroll/opening-balances">, "searchParams">) {
  const sp = await searchParams;
  const actor = await pageActor({ allow: (a) => canAnywhere(a.access, "payroll.employees") });
  const thisYear = (await dbNow(db)).getUTCFullYear();
  const requested = Number(Array.isArray(sp.year) ? sp.year[0] : sp.year);
  const year = requested >= 2000 && requested <= 2100 ? requested : thisYear;
  const rows = await listOpenings({ actor }, year);
  return (
    <OpeningBalancesView
      year={year}
      fields={OPENING_FIELDS.map(([key, label]) => ({ key, label }))}
      rows={rows.map((r) => ({
        userId: r.userId,
        employeeCode: r.employeeCode,
        fullName: r.fullName,
        isSelf: r.isSelf,
        versions: r.versions,
        current: r.current
          ? {
              throughDate: r.current.throughDate,
              reason: r.current.reason,
              enteredAt: r.current.enteredAt,
              amounts: Object.fromEntries(OPENING_FIELDS.map(([k]) => [k, r.current![k]])),
            }
          : null,
      }))}
    />
  );
}
