import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight, Clock, Flag, Hourglass, PencilLine } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { consoleHome } from "@/server/policies";
import { redirect } from "next/navigation";
import { listCorrections, listFlags, listLongOpenShifts } from "@/server/services/review";
import { listActiveGrants, listPendingRequests } from "@/server/services/temp-authority";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Overview" };

export default function OverviewPage() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Overview" description="What needs your attention in your workplaces." />
      <Suspense
        fallback={
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-32 rounded-2xl" />
            ))}
          </div>
        }
      >
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  const actor = await pageActor({ allow: (a) => consoleHome(a.access) !== null });
  if (consoleHome(actor.access) !== "/console") redirect(consoleHome(actor.access)!);
  const ctx = { actor };
  const [flags, corrections, shifts, requests, grants] = await Promise.all([
    listFlags(ctx, { status: "open", limit: 1 }),
    listCorrections(ctx, "pending"),
    listLongOpenShifts(ctx),
    listPendingRequests(ctx),
    listActiveGrants(ctx),
  ]);
  const tiles = [
    { href: "/console/flags", label: "Open flags", value: flags.total, icon: Flag, urgent: flags.total > 0 },
    {
      href: "/console/corrections",
      label: "Pending corrections",
      value: corrections.length,
      icon: PencilLine,
      urgent: corrections.length > 0,
    },
    {
      href: "/console/open-shifts",
      label: "Long open shifts",
      value: shifts.length,
      icon: Clock,
      urgent: shifts.length > 0,
    },
    {
      href: "/console/temp-authority",
      label: "Temporary verifiers",
      value: grants.length,
      sub: requests.length
        ? `${requests.length} request${requests.length > 1 ? "s" : ""} waiting`
        : "No requests waiting",
      icon: Hourglass,
      urgent: requests.length > 0,
    },
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={cn(
            "group grid gap-3 rounded-2xl border bg-card p-5 transition-colors hover:border-primary/40",
            t.urgent && "border-status-flagged/30",
          )}
        >
          <div className="flex items-center justify-between">
            <span
              className={cn(
                "grid size-9 place-items-center rounded-lg bg-accent text-accent-foreground",
                t.urgent && "bg-status-flagged-soft text-status-flagged",
              )}
            >
              <t.icon aria-hidden className="size-4.5" />
            </span>
            <ArrowRight
              aria-hidden
              className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            />
          </div>
          <div>
            <p className="text-3xl font-semibold tabular">{t.value}</p>
            <p className="text-sm text-muted-foreground">{t.label}</p>
            {t.sub && (
              <p className={cn("mt-1 text-xs", t.urgent ? "font-medium text-status-flagged" : "text-muted-foreground")}>
                {t.sub}
              </p>
            )}
          </div>
        </Link>
      ))}
    </div>
  );
}
