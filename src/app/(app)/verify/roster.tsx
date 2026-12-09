"use client";

import { useEffect, useRef, useState } from "react";
import { Flag } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/feedback";
import { EmptyState } from "@/components/states";
import { PersonAvatar } from "@/components/person-avatar";
import { FLAG_LABELS, SCAN_RESULT_LABELS, StatusBadge, type StatusKey } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import { api } from "@/lib/api-client";

type RosterData = {
  serverTime: string;
  active: boolean;
  events: {
    id: string;
    employee: { id: string; name: string; employeeNo: string | null; hasPhoto: boolean };
    type: "clock_in" | "clock_out";
    at: string;
    geoStatus: "inside" | "outside" | "unavailable" | null;
    flags: { type: string; informational: boolean }[];
  }[];
  attention: { id: string; employeeName: string; kind: "rejected" | "flagged"; reason: string; at: string }[];
  pollS: number;
};

/** Live list of a session's scans. Polls; never shows coordinates, only inside/outside. */
export function Roster({
  sessionId,
  timeZone,
  pollS,
  canFlag,
  endpoint,
}: {
  sessionId: string;
  timeZone: string;
  pollS: number;
  canFlag?: boolean;
  /** Where to load the roster from; the store device page uses its own route (D-41). */
  endpoint?: string;
}) {
  const [data, setData] = useState<RosterData | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [flagTarget, setFlagTarget] = useState<RosterData["events"][number] | null>(null);
  const known = useRef<Set<string> | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const res = await api<RosterData>(endpoint ?? `/api/sessions/${sessionId}/roster`);
        if (cancelled) return;
        if (known.current) {
          const fresh = res.events.filter((e) => !known.current!.has(e.id));
          if (fresh.length) {
            setAnnouncement(
              fresh.map((e) => `${e.employee.name} ${e.type === "clock_in" ? "clocked in" : "clocked out"}`).join(". "),
            );
          }
        }
        known.current = new Set(res.events.map((e) => e.id));
        setData(res);
      } catch {
        // Keep the last good roster; the next poll retries.
      }
      if (!cancelled && document.visibilityState === "visible") timer = setTimeout(load, pollS * 1000);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(timer);
        void load();
      }
    };
    void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sessionId, pollS, endpoint]);

  if (!data) return <Skeleton className="h-40 w-full rounded-2xl" />;

  return (
    <section aria-label="Scans this session" className="rounded-2xl border bg-card p-3">
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <Tabs defaultValue="verified">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="verified">Verified ({data.events.length})</TabsTrigger>
          <TabsTrigger value="attention">Attention ({data.attention.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="verified" className="mt-3">
          {data.events.length === 0 ? (
            <EmptyState
              title="No scans yet"
              description="Ask employees to scan the code above with their phone camera."
              className="py-6"
            />
          ) : (
            <ul className="divide-y">
              {data.events.map((e) => {
                const reviewFlags = e.flags.filter(
                  (f) => !f.informational && f.type !== "outside_geofence" && f.type !== "gps_unavailable",
                );
                return (
                  <li key={e.id} className="flex items-center gap-3 py-2.5">
                    <PersonAvatar userId={e.employee.id} name={e.employee.name} hasPhoto={e.employee.hasPhoto} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{e.employee.name}</p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm">
                        <span className="font-semibold">{e.type === "clock_in" ? "IN" : "OUT"}</span>
                        <TimeDisplay value={e.at} timeZone={timeZone} className="text-muted-foreground" />
                        {e.geoStatus && <StatusBadge status={e.geoStatus as StatusKey} />}
                        {reviewFlags.map((f) => (
                          <StatusBadge key={f.type} status="flagged" label={FLAG_LABELS[f.type]} />
                        ))}
                      </div>
                    </div>
                    {canFlag && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Flag ${e.employee.name}'s attendance`}
                        onClick={() => setFlagTarget(e)}
                      >
                        <Flag />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </TabsContent>
        <TabsContent value="attention" className="mt-3">
          {data.attention.length === 0 ? (
            <EmptyState title="Nothing needs attention" className="py-6" />
          ) : (
            <ul className="divide-y">
              {data.attention.map((a) => (
                <li key={a.kind + a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{a.employeeName}</p>
                    <p className="text-muted-foreground">
                      {a.kind === "rejected"
                        ? (SCAN_RESULT_LABELS[a.reason] ?? a.reason)
                        : a.reason
                            .split(", ")
                            .map((r) => FLAG_LABELS[r] ?? r)
                            .join(", ")}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusBadge
                      status={a.kind === "rejected" ? "rejected" : "flagged"}
                      label={a.kind === "rejected" ? "Rejected" : "Flagged"}
                    />
                    <TimeDisplay value={a.at} timeZone={timeZone} className="text-muted-foreground" />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
      </Tabs>
      <ConfirmDialog
        open={!!flagTarget}
        onOpenChange={(o) => !o && setFlagTarget(null)}
        title={`Flag ${flagTarget?.employee.name ?? ""}'s attendance?`}
        consequence="A manager will review it. The attendance record itself is not changed."
        confirmLabel="Flag for review"
        requireReason
        reasonLabel="What's the concern?"
        onConfirm={async (reason) => {
          await api("/api/flags", { body: { eventId: flagTarget!.id, note: reason } });
          toast.success("Flagged for manager review.");
        }}
      />
    </section>
  );
}
