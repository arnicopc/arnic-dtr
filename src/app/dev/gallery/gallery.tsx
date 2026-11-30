"use client";

import { useState } from "react";
import { Camera } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { STATUS, StatusBadge, type StatusKey } from "@/components/status-badge";
import { ConfirmDialog, OfflineBanner, SubmitButton } from "@/components/feedback";
import { EmptyState, ErrorState, PageHeader } from "@/components/states";
import { FormField } from "@/components/form-field";
import { ServerClock, TimeDisplay } from "@/components/time";
import { ThemeSegmented } from "@/components/theme-toggle";
import { DataTable, type DataColumn } from "@/components/data-table";
import { BrandMark } from "@/components/shell/mobile-shell";

type Demo = { id: string; name: string; status: StatusKey; at: string };
const rows: Demo[] = [
  { id: "1", name: "Ana Santos", status: "verified", at: "2026-11-03T00:02:00Z" },
  { id: "2", name: "Carlo Lim", status: "temporary", at: "2026-11-03T00:05:00Z" },
  { id: "3", name: "Bea Reyes", status: "unverified", at: "2026-11-03T09:40:00Z" },
];
const columns: DataColumn<Demo>[] = [
  { id: "name", header: "Name", cell: (r) => r.name, sortValue: (r) => r.name, searchText: (r) => r.name },
  { id: "status", header: "Status", cell: (r) => <StatusBadge status={r.status} /> },
  { id: "at", header: "Time", cell: (r) => <TimeDisplay value={r.at} />, sortValue: (r) => new Date(r.at) },
];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3 rounded-2xl border bg-card p-5">
      <h2 className="text-sm font-semibold tracking-wide text-muted-foreground uppercase">{title}</h2>
      {children}
    </section>
  );
}

/** Development-only page for reviewing every shared component and status in both themes. */
export function Gallery() {
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-4 py-8">
      <OfflineBanner />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <BrandMark className="text-lg" />
        <div className="w-80">
          <ThemeSegmented />
        </div>
      </div>
      <PageHeader
        title="Component gallery"
        description="Design tokens, status language and shared components in one place."
      />

      <Section title="Status badges">
        <div className="flex flex-wrap gap-2">
          {(Object.keys(STATUS) as StatusKey[]).map((k) => (
            <StatusBadge key={k} status={k} />
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {(["verified", "temporary", "unverified", "corrected", "flagged"] as StatusKey[]).map((k) => (
            <StatusBadge key={k} status={k} size="md" />
          ))}
        </div>
      </Section>

      <Section title="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          <Button>Primary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="link">Link</Button>
          <Button size="sm">Small</Button>
          <Button size="lg">Large</Button>
          <Button size="icon" aria-label="Camera">
            <Camera />
          </Button>
        </div>
        <SubmitButton
          size="xl"
          pending={pending}
          pendingLabel="Recording…"
          onClick={() => {
            setPending(true);
            setTimeout(() => setPending(false), 1500);
          }}
        >
          Confirm clock-in
        </SubmitButton>
      </Section>

      <Section title="Forms">
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id="g1" label="Employee number" required hint="As printed on your ID.">
            <Input id="g1" />
          </FormField>
          <FormField id="g2" label="Reason" required error="A reason is required.">
            <Textarea id="g2" aria-invalid />
          </FormField>
        </div>
      </Section>

      <Section title="Time">
        <p className="text-sm">
          Server clock: <ServerClock serverTime={new Date().toISOString()} seconds className="font-semibold" /> · Fixed:{" "}
          <TimeDisplay value="2026-11-03T00:30:00Z" format="datetime" showZone />
        </p>
      </Section>

      <Section title="States">
        <div className="grid gap-4 md:grid-cols-3">
          <EmptyState title="No scans yet" description="Ask employees to scan the code above." />
          <ErrorState title="This code has expired" description="Scan the code on the verifier's screen right now." />
          <div className="grid gap-2">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-10 w-1/2" />
          </div>
        </div>
      </Section>

      <Section title="Tabs and dialog">
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a">Verified (3)</TabsTrigger>
            <TabsTrigger value="b">Attention (1)</TabsTrigger>
          </TabsList>
          <TabsContent value="a" className="pt-2 text-sm">
            Verified list
          </TabsContent>
          <TabsContent value="b" className="pt-2 text-sm">
            Attention list
          </TabsContent>
        </Tabs>
        <Button variant="outline" className="w-fit" onClick={() => setOpen(true)}>
          Open confirm dialog
        </Button>
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="Revoke Carlo Lim's authority?"
          consequence="Their QR code stops working immediately. Attendance they already verified stays on record."
          confirmLabel="Revoke now"
          destructive
          requireReason
          onConfirm={async () => new Promise((r) => setTimeout(r, 800))}
        />
      </Section>

      <Section title="Data table">
        <DataTable
          data={rows}
          columns={columns}
          getRowId={(r) => r.id}
          searchPlaceholder="Search people"
          pageSize={2}
        />
      </Section>
    </main>
  );
}
