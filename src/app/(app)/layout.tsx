import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { BottomNav, MobileTopBar } from "@/components/shell/mobile-shell";
import { pageActor } from "@/server/auth/page";
import { consoleHome, mobileNav } from "@/server/policies";
import { employeeStatus } from "@/server/services/views";
import { DEFAULT_TZ } from "@/lib/time";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <Suspense fallback={<ChromeSkeleton />}>
        <Chrome />
      </Suspense>
      <main id="main" className="mx-auto max-w-[480px] px-4 pt-4 pb-28">
        {children}
      </main>
    </div>
  );
}

function ChromeSkeleton() {
  return (
    <div className="sticky top-0 z-40 border-b bg-background">
      <div className="mx-auto flex h-14 max-w-[480px] items-center justify-between px-4">
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-8 w-20" />
      </div>
    </div>
  );
}

async function Chrome() {
  const actor = await pageActor();
  const status = await employeeStatus({ actor });
  const canVerifyNow = !!status.tempAuthority.active || status.isLeadOnDuty;
  return (
    <>
      <MobileTopBar
        workplaceName={status.workplace?.name ?? null}
        timeZone={status.workplace?.timezone ?? DEFAULT_TZ}
        serverTime={status.serverTime}
        consoleHref={consoleHome(actor.access)}
      />
      <BottomNav items={mobileNav(actor, canVerifyNow, actor.access)} />
    </>
  );
}
