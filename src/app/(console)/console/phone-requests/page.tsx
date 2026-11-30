import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { listPhoneRequests, listRegisteredPhones } from "@/server/services/device-registrations";
import { PhoneRequestQueue, RegisteredPhones } from "./phone-request-queue";

export const metadata: Metadata = { title: "Phone requests" };

export default function Page({ searchParams }: PageProps<"/console/phone-requests">) {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Phone requests"
        description="Employees asking to use a new phone. Approving makes it their registered phone and their old phone stops being registered. Rejecting needs a reason, and nobody decides their own."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Content({ searchParams }: Pick<PageProps<"/console/phone-requests">, "searchParams">) {
  const view = (await searchParams).view === "phones" ? "phones" : "requests";
  const actor = await pageActor({ allow: (a) => canAnywhere(a.access, "devices.approve") });
  return view === "phones" ? (
    <RegisteredPhones rows={await listRegisteredPhones({ actor })} />
  ) : (
    <PhoneRequestQueue rows={await listPhoneRequests({ actor })} />
  );
}
