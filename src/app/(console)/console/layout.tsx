import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ConsoleShell } from "@/components/shell/console-shell";
import { pageActor } from "@/server/auth/page";
import { consoleNav } from "@/server/policies";

const ROLE_LABEL = { manager: "Manager", admin: "Administrator", employee: "Employee" } as const;

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<ConsoleSkeleton />}>
      <Gate>{children}</Gate>
    </Suspense>
  );
}

function ConsoleSkeleton() {
  return (
    <div className="flex min-h-screen">
      <div className="hidden w-64 border-r bg-sidebar p-4 lg:block">
        <Skeleton className="h-8 w-32" />
      </div>
      <div className="flex-1 p-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="mt-6 h-64 w-full" />
      </div>
    </div>
  );
}

async function Gate({ children }: { children: React.ReactNode }) {
  const actor = await pageActor({ allow: (a) => consoleNav(a.access).length > 0 });
  return (
    <ConsoleShell items={consoleNav(actor.access)} userName={actor.name} roleLabel={ROLE_LABEL[actor.role]}>
      {children}
    </ConsoleShell>
  );
}
