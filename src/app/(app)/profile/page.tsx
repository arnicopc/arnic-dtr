import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  AlarmClockPlus,
  CalendarDays,
  ClipboardClock,
  Download,
  LayoutDashboard,
  ReceiptText,
  ShieldCheck,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ThemeSegmented } from "@/components/theme-toggle";
import { PersonAvatar } from "@/components/person-avatar";
import { pageActor } from "@/server/auth/page";
import { consoleHome } from "@/server/policies";
import { MyPhoneCard } from "@/components/phone-status";
import { SignOut } from "./sign-out";

export const metadata: Metadata = { title: "Profile" };

const ROLE_LABEL = { employee: "Employee", manager: "Manager", admin: "Administrator" } as const;

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const actor = await pageActor();
  return (
    <div className="grid gap-5">
      <section className="flex items-center gap-4 rounded-2xl border bg-card p-4">
        <PersonAvatar userId={actor.id} name={actor.name} className="size-14" />
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold">{actor.name}</h1>
          <p className="text-sm text-muted-foreground">
            {actor.username} · {ROLE_LABEL[actor.role]}
            {actor.isLeadEligible && " · Lead"}
          </p>
        </div>
      </section>

      {consoleHome(actor.access) && (
        <Button asChild variant="outline" size="lg" className="justify-start">
          <Link href={consoleHome(actor.access)!}>
            <LayoutDashboard /> Open back office
          </Link>
        </Button>
      )}

      <section aria-labelledby="work" className="grid gap-2">
        <h2 id="work" className="px-1 text-sm font-semibold">
          Work
        </h2>
        <div className="grid divide-y rounded-2xl border bg-card">
          <Link href="/timesheet" className="flex min-h-12 items-center gap-3 px-4 text-sm font-medium hover:bg-muted">
            <ClipboardClock aria-hidden className="size-4" /> My timesheet
          </Link>
          <Link href="/schedule" className="flex min-h-12 items-center gap-3 px-4 text-sm font-medium hover:bg-muted">
            <CalendarDays aria-hidden className="size-4" /> My schedule and leave
          </Link>
          <Link href="/overtime" className="flex min-h-12 items-center gap-3 px-4 text-sm font-medium hover:bg-muted">
            <AlarmClockPlus aria-hidden className="size-4" /> Overtime requests
          </Link>
          <Link href="/payslips" className="flex min-h-12 items-center gap-3 px-4 text-sm font-medium hover:bg-muted">
            <ReceiptText aria-hidden className="size-4" /> My payslips
          </Link>
        </div>
      </section>

      <section aria-labelledby="my-phone" className="grid gap-2">
        <h2 id="my-phone" className="px-1 text-sm font-semibold">
          Your phone
        </h2>
        <MyPhoneCard />
      </section>

      <section aria-labelledby="appearance" className="grid gap-2">
        <h2 id="appearance" className="px-1 text-sm font-semibold">
          Appearance
        </h2>
        <ThemeSegmented />
      </section>

      <section aria-labelledby="privacy" className="grid gap-2">
        <h2 id="privacy" className="px-1 text-sm font-semibold">
          Privacy &amp; security
        </h2>
        <div className="grid divide-y rounded-2xl border bg-card">
          <a
            href="/api/privacy/my-data"
            className="flex min-h-12 items-center gap-3 px-4 text-sm font-medium hover:bg-muted"
          >
            <Download aria-hidden className="size-4" /> Download my data
          </a>
          <Link
            href="/privacy-notice"
            className="flex min-h-12 items-center gap-3 px-4 text-sm font-medium hover:bg-muted"
          >
            <ShieldCheck aria-hidden className="size-4" /> Privacy notice
          </Link>
          <Link
            href="/security/two-factor"
            className="flex min-h-12 items-center justify-between gap-3 px-4 text-sm font-medium hover:bg-muted"
          >
            <span className="flex items-center gap-3">
              <ShieldCheck aria-hidden className="size-4" /> Two-factor sign-in
            </span>
            <span className="text-muted-foreground">{actor.twoFactorEnabled ? "On" : "Off"}</span>
          </Link>
        </div>
      </section>

      <SignOut />
    </div>
  );
}
