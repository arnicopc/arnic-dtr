import type { Metadata } from "next";
import { Suspense } from "react";
import { asc, eq, inArray, and } from "drizzle-orm";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere, scopeIds, scopeOf } from "@/server/access";
import { db } from "@/server/db";
import { workplaces } from "@/server/db/schema";
import { listStoreDevices } from "@/server/services/store-devices";
import { StoreDevicesView } from "./store-devices-view";

export const metadata: Metadata = { title: "Store devices" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Store devices"
        description="For stores with only one person on shift. A computer in the store shows the QR code, and the employee scans it with their own phone. Records are labelled “Verified by store device”. Leads and managers can still verify there as usual."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor({ allow: (a) => canAnywhere(a.access, "store_devices.manage") });
  const ids = await scopeIds(db, scopeOf(actor.access, ["store_devices.manage"]));
  const places = ids.length
    ? await db
        .select({ id: workplaces.id, name: workplaces.name })
        .from(workplaces)
        .where(and(eq(workplaces.active, true), inArray(workplaces.id, ids)))
        .orderBy(asc(workplaces.name))
    : [];
  return <StoreDevicesView devices={await listStoreDevices({ actor })} workplaces={places} />;
}
