"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useLocalPreference } from "@/lib/use-local-preference";
import { LogOut, Menu, PanelLeftClose, PanelLeftOpen, Smartphone } from "lucide-react";
import type { NavItem } from "@/server/policies";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { OfflineBanner } from "@/components/feedback";
import { ThemeToggle } from "@/components/theme-toggle";
import { authClient } from "@/lib/auth-client";
import { reloadTo } from "@/lib/safe-next";
import { BrandMark } from "./mobile-shell";
import { NavIcon } from "./nav-icon";
import { cn } from "@/lib/utils";

const COLLAPSE_KEY = "dtr.console.collapsed";

function NavList({ items, collapsed, onNavigate }: { items: NavItem[]; collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const sections = [...new Set(items.map((i) => i.section ?? ""))];
  return (
    <nav aria-label="Back office" className="grid gap-5">
      {sections.map((section) => (
        <div key={section} className="grid gap-1">
          {section && !collapsed && (
            <p className="px-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{section}</p>
          )}
          {items
            .filter((i) => (i.section ?? "") === section)
            .map((item) => {
              const active = item.href === "/console" ? pathname === "/console" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  title={collapsed ? item.label : undefined}
                  className={cn(
                    "flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-accent",
                    active && "bg-sidebar-accent text-sidebar-accent-foreground",
                    collapsed && "justify-center px-0",
                  )}
                >
                  <NavIcon name={item.icon} className="size-4.5 shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </Link>
              );
            })}
        </div>
      ))}
    </nav>
  );
}

function SignOutButton({ compact }: { compact?: boolean }) {
  return (
    <Button
      variant="ghost"
      size={compact ? "icon" : "default"}
      aria-label="Sign out"
      onClick={async () => {
        await authClient.signOut();
        reloadTo("/sign-in");
      }}
    >
      <LogOut />
      {!compact && "Sign out"}
    </Button>
  );
}

export function ConsoleShell({
  items,
  userName,
  roleLabel,
  children,
}: {
  items: NavItem[];
  userName: string;
  roleLabel: string;
  children: React.ReactNode;
}) {
  const [collapsedPref, setCollapsedPref] = useLocalPreference(COLLAPSE_KEY, "0");
  const collapsed = collapsedPref === "1";
  const [open, setOpen] = useState(false);

  function toggle() {
    setCollapsedPref(collapsed ? "0" : "1");
  }

  return (
    <div className="flex min-h-screen bg-background">
      <aside
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 flex-col border-r bg-sidebar p-3 transition-[width] lg:flex print:hidden",
          collapsed ? "w-16" : "w-64",
        )}
      >
        <div className={cn("mb-6 flex items-center", collapsed ? "justify-center" : "justify-between px-1")}>
          {!collapsed && (
            <Link href="/console" className="rounded-md">
              <BrandMark />
            </Link>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={toggle}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto">
          <NavList items={items} collapsed={collapsed} />
        </div>
        <div className={cn("mt-4 grid gap-1 border-t pt-3", collapsed && "justify-items-center")}>
          <Link
            href="/"
            className={cn(
              "flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium text-sidebar-foreground hover:bg-sidebar-accent",
              collapsed && "justify-center px-0",
            )}
            title="Open mobile app"
          >
            <Smartphone aria-hidden className="size-4.5" />
            {!collapsed && "My attendance"}
          </Link>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b bg-background/90 backdrop-blur print:hidden">
          <OfflineBanner />
          <div className="flex h-14 items-center gap-3 px-4 lg:px-6">
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu">
                  <Menu />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-72 p-4">
                <SheetHeader className="p-0 pb-4">
                  <SheetTitle>
                    <BrandMark />
                  </SheetTitle>
                </SheetHeader>
                <NavList items={items} onNavigate={() => setOpen(false)} />
                <Link
                  href="/"
                  className="mt-6 flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-muted"
                >
                  <Smartphone aria-hidden className="size-4.5" /> My attendance
                </Link>
              </SheetContent>
            </Sheet>
            <div className="lg:hidden">
              <BrandMark />
            </div>
            <div className="ml-auto flex items-center gap-2">
              <div className="hidden text-right leading-tight sm:block">
                <p className="text-sm font-medium">{userName}</p>
                <p className="text-xs text-muted-foreground">{roleLabel}</p>
              </div>
              <ThemeToggle />
              <SignOutButton compact />
            </div>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 lg:px-6">
          {children}
        </main>
      </div>
    </div>
  );
}
