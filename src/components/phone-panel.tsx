"use client";

import { useCallback, useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/feedback";
import { TimeDisplay } from "@/components/time";
import { api, ApiError } from "@/lib/api-client";

/** Mirrors `phoneHistory()` in the device-registrations service. */
type PhoneHistory = {
  canManage: boolean;
  current: { description: string; registeredAt: string; source: "first_use" | "approved_request" } | null;
  registrations: {
    id: string;
    description: string;
    source: "first_use" | "approved_request";
    registeredAt: string;
    endedAt: string | null;
    endedReason: "replaced" | "removed" | null;
    endedByName: string | null;
    endedNote: string | null;
  }[];
  requests: {
    id: string;
    description: string;
    status: "pending" | "approved" | "rejected" | "cancelled";
    requestedAt: string;
    reason: string | null;
    decidedAt: string | null;
    deciderName: string | null;
    decisionReason: string | null;
  }[];
};

const SOURCE = { first_use: "registered on first use", approved_request: "approved by a manager" } as const;
const STATUS = { pending: "Waiting", approved: "Approved", rejected: "Rejected", cancelled: "Cancelled" } as const;

/** An employee's registered phone and its history, with "Remove registration" for people with `devices.approve`. */
export function PhonePanel({ userId, name, onChanged }: { userId: string; name: string; onChanged?: () => void }) {
  const [data, setData] = useState<PhoneHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let cancelled = false;
    api<{ phone: PhoneHistory }>(`/api/users/${userId}/device`).then(
      (res) => {
        if (cancelled) return;
        setData(res.phone);
        setError(null);
      },
      (err) =>
        !cancelled &&
        setError(
          err instanceof ApiError && err.code === "FORBIDDEN"
            ? "You need the “Approve phone changes” permission for this person's workplace to see their phone."
            : "Couldn't load phone details.",
        ),
    );
    return () => {
      cancelled = true;
    };
  }, [userId, version]);

  if (error) return <p className="text-sm text-muted-foreground">{error}</p>;
  if (!data) return <div className="h-24 animate-pulse rounded-xl bg-muted" aria-busy="true" />;

  return (
    <div className="grid gap-4 text-sm">
      <div className="grid gap-2 rounded-xl border p-3">
        <p className="flex items-center gap-2 font-medium">
          <Smartphone aria-hidden className="size-4" />
          {data.current ? data.current.description : "No registered phone"}
        </p>
        {data.current ? (
          <p className="text-muted-foreground">
            Since <TimeDisplay value={data.current.registeredAt} format="datetime" />, {SOURCE[data.current.source]}.
          </p>
        ) : (
          <p className="text-muted-foreground">The next phone they sign in or record attendance on is registered.</p>
        )}
        {data.current && data.canManage && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => setRemoving(true)}>
              Remove registration
            </Button>
          </div>
        )}
        {data.current && !data.canManage && (
          <p className="text-xs text-muted-foreground">Someone else must remove your own registered phone.</p>
        )}
      </div>

      {data.registrations.length > 0 && (
        <section className="grid gap-1.5">
          <h3 className="font-semibold">Registered phones</h3>
          <ul className="grid gap-1.5">
            {data.registrations.map((r) => (
              <li key={r.id} className="rounded-lg bg-muted px-3 py-2">
                {r.description} · <TimeDisplay value={r.registeredAt} format="date" />
                {r.endedAt ? (
                  <span className="block text-xs text-muted-foreground">
                    {r.endedReason === "replaced" ? "Replaced" : "Removed"}{" "}
                    <TimeDisplay value={r.endedAt} format="date" />
                    {r.endedByName && ` by ${r.endedByName}`}
                    {r.endedReason === "removed" && r.endedNote && `: ${r.endedNote}`}
                  </span>
                ) : (
                  <span className="block text-xs text-muted-foreground">Current</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.requests.length > 0 && (
        <section className="grid gap-1.5">
          <h3 className="font-semibold">Requests</h3>
          <ul className="grid gap-1.5">
            {data.requests.map((r) => (
              <li key={r.id} className="rounded-lg bg-muted px-3 py-2">
                {STATUS[r.status]}: {r.description} · <TimeDisplay value={r.requestedAt} format="date" />
                {r.reason && <span className="block text-xs text-muted-foreground">Reason: {r.reason}</span>}
                {r.deciderName && (
                  <span className="block text-xs text-muted-foreground">
                    {r.deciderName}
                    {r.decisionReason && `: ${r.decisionReason}`}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title={`Remove ${name}'s registered phone?`}
        consequence="The next phone they sign in or record attendance on becomes their registered phone. Use this for a lost or broken phone."
        confirmLabel="Remove registration"
        destructive
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/users/${userId}/device/remove`, { body: { reason } });
          toast.success("Registration removed.");
          load();
          onChanged?.();
        }}
      />
    </div>
  );
}
