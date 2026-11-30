"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard } from "lucide-react";
import type { NavItem } from "@/server/policies";
import { ServerClock } from "@/components/time";
import { OfflineBanner } from "@/components/feedback";
import { NavIcon } from "./nav-icon";
import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <span
        aria-hidden
        className="grid size-7 place-items-center rounded-lg bg-primary text-xs font-bold text-primary-foreground"
      >
        DTR
      </span>
      <span>Arnic DTR</span>
    </span>
  );
}

export function MobileTopBar({
  workplaceName,
  timeZone,
  serverTime,
  consoleHref,
}: {
  workplaceName: string | null;
  timeZone: string;
  serverTime: string;
  consoleHref: string | null;
}) {
  return (
    <header className="sticky top-0 z-40 border-b print:hidden bg-background/90 backdrop-blur supports-[backdrop-filter]:bg-background/75">
      <OfflineBanner />
      <div className="mx-auto flex h-14 max-w-[480px] items-center justify-between gap-3 px-4">
        <Link href="/" className="rounded-md">
          <BrandMark />
        </Link>
        <div className="flex items-center gap-3 text-right">
          <div className="leading-tight">
            {workplaceName && <p className="max-w-[9rem] truncate text-xs text-muted-foreground">{workplaceName}</p>}
            <ServerClock serverTime={serverTime} timeZone={timeZone} className="text-sm font-semibold" />
          </div>
          {consoleHref && (
            <Link
              href={consoleHref}
              className="grid size-10 place-items-center rounded-lg border text-muted-foreground hover:bg-muted"
              aria-label="Open back office"
            >
              <LayoutDashboard aria-hidden className="size-5" />
            </Link>
          )}
        </div>
      </div>
    </header>
  );
}

export function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 border-t print:hidden bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur supports-[backdrop-filter]:bg-background/80"
    >
      <ul
        className="mx-auto grid max-w-[480px]"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((item) => {
          const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted-foreground transition-colors",
                  active && "text-primary",
                )}
              >
                <NavIcon name={item.icon} className={cn("size-5", active && "stroke-[2.25]")} />
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
