import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { can, canAnywhere, canViewPage } from "@/server/access";
import { db } from "@/server/db";
import { dbNow } from "@/server/clock";
import { listHolidays } from "@/server/services/schedules";
import { scopedWorkplaces } from "@/server/services/options";
import { HolidaysView } from "./holidays-view";

export const metadata: Metadata = { title: "Holidays" };

export default function Page({ searchParams }: PageProps<"/console/holidays">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Holidays"
        description="Regular holidays, special non-working days and special working days. Pay for each day follows its type."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/console/holidays">, "searchParams">) {
  const sp = await searchParams;
  const actor = await pageActor({
    allow: (a) => canViewPage(a.access, "schedules") || canAnywhere(a.access, "payroll.configure"),
  });
  const thisYear = (await dbNow(db)).getUTCFullYear();
  const requested = Number(Array.isArray(sp.year) ? sp.year[0] : sp.year);
  const year = requested >= 2000 && requested <= 2100 ? requested : thisYear;
  const [holidays, workplaces] = await Promise.all([
    listHolidays({ actor }, year),
    scopedWorkplaces({ actor }, "schedules.manage"),
  ]);
  return (
    <HolidaysView
      year={year}
      holidays={holidays}
      canAddNational={can(actor.access, "payroll.configure")}
      workplaces={workplaces.map((w) => ({ id: w.id, name: w.name }))}
    />
  );
}
