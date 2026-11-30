"use client";

import { useCallback, useEffect, useState } from "react";
import { Smartphone, SmartphoneNfc } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/feedback";
import { TimeDisplay } from "@/components/time";
import { api } from "@/lib/api-client";
import { cn } from "@/lib/utils";

/** Mirrors `myPhoneStatus()` in the device-registrations service. */
export type MyPhone = {
  status: "registered" | "unknown" | "other_employee" | "none";
  registered: { description: string; registeredAt: string } | null;
  pending: { id: string; description: string; requestedAt: string; reason: string | null; isThisPhone: boolean } | null;
  lastDecision: {
    status: "approved" | "rejected";
    decidedAt: string;
    reason: string | null;
    description: string;
  } | null;
};

function useMyPhone() {
  const [phone, setPhone] = useState<MyPhone | null>(null);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useEffect(() => {
    let cancelled = false;
    api<{ phone: MyPhone }>("/api/devices/me").then(
      (res) => {
        if (cancelled) return;
        setPhone(res.phone);
        setError(false);
      },
      () => !cancelled && setError(true),
    );
    return () => {
      cancelled = true;
    };
  }, [version]);
  return { phone, error, reload };
}

/** Asks for this phone to become the registered phone, with an optional reason. */
function RequestThisPhone({ onDone, label = "Use this phone instead" }: { onDone: () => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <SmartphoneNfc /> {label}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setReason("");
        }}
        title="Use this phone instead?"
        consequence="A manager will be asked to approve it. Once approved, this phone becomes your registered phone and your old one stops being registered."
        confirmLabel="Send request"
        onConfirm={async () => {
          const res = await api<{ registered: boolean }>("/api/devices/requests", {
            body: { reason: reason.trim() || undefined },
          });
          toast.success(res.registered ? "This phone is now your registered phone." : "Request sent to your manager.");
          onDone();
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="phone-reason">Reason (optional)</Label>
          <Textarea
            id="phone-reason"
            value={reason}
            maxLength={500}
            placeholder="For example: my old phone broke"
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
      </ConfirmDialog>
    </>
  );
}

/** Shown on home and scan when this phone isn't the employee's registered phone. Never blocks anything. */
export function PhoneStatusBanner({ className }: { className?: string }) {
  const { phone, reload } = useMyPhone();
  if (!phone || (phone.status !== "unknown" && phone.status !== "other_employee")) return null;
  const waiting = phone.pending?.isThisPhone;
  return (
    <div
      role="status"
      className={cn(
        "grid gap-2 rounded-2xl border border-status-unverified/30 bg-status-unverified-soft p-4 text-sm",
        className,
      )}
    >
      <p className="flex items-start gap-2 font-medium text-status-unverified">
        <Smartphone aria-hidden className="mt-0.5 size-4 shrink-0" />
        This isn&apos;t your registered phone. Attendance recorded here will be flagged for review.
      </p>
      {phone.status === "other_employee" ? (
        <p className="text-muted-foreground">
          This phone is registered to another employee. Use your own phone, or ask your manager for help.
        </p>
      ) : waiting ? (
        <p className="text-muted-foreground">You asked to use this phone. Waiting for a manager to approve it.</p>
      ) : (
        <div>
          <RequestThisPhone onDone={reload} />
        </div>
      )}
    </div>
  );
}

/** The "Your phone" card on the profile page. */
export function MyPhoneCard() {
  const { phone, error, reload } = useMyPhone();
  const [cancelOpen, setCancelOpen] = useState(false);

  if (error) {
    return (
      <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">
        Couldn&apos;t load your phone details. Pull down to refresh.
      </p>
    );
  }
  if (!phone) return <div className="h-24 animate-pulse rounded-2xl border bg-card" aria-busy="true" />;

  const headline =
    phone.status === "registered"
      ? "This is your registered phone"
      : phone.status === "none"
        ? "No registered phone yet"
        : "This isn't your registered phone";

  return (
    <div className="grid gap-3 rounded-2xl border bg-card p-4 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <Smartphone aria-hidden className="size-4" /> {headline}
      </p>
      {phone.registered ? (
        <p className="text-muted-foreground">
          Registered phone: {phone.registered.description}, since{" "}
          <TimeDisplay value={phone.registered.registeredAt} format="datetime" />.
        </p>
      ) : (
        <p className="text-muted-foreground">The next phone you record attendance on becomes your registered phone.</p>
      )}
      <p className="text-muted-foreground">
        Use the same browser on the same phone. Another browser, a private window or clearing browser data counts as a
        different phone.
      </p>

      {phone.pending && (
        <div className="grid gap-2 rounded-xl bg-muted p-3">
          <p>
            Waiting for approval: {phone.pending.description}
            {phone.pending.isThisPhone && " (this phone)"}, requested{" "}
            <TimeDisplay value={phone.pending.requestedAt} format="datetime" />.
          </p>
          <div>
            <Button type="button" variant="ghost" size="sm" onClick={() => setCancelOpen(true)}>
              Cancel request
            </Button>
          </div>
          <ConfirmDialog
            open={cancelOpen}
            onOpenChange={setCancelOpen}
            title="Cancel your request?"
            consequence="Your registered phone stays the same."
            confirmLabel="Cancel request"
            onConfirm={async () => {
              try {
                await api(`/api/devices/requests/${phone.pending!.id}/cancel`, { method: "POST" });
                toast.success("Request cancelled.");
              } finally {
                reload();
              }
            }}
          />
        </div>
      )}

      {phone.lastDecision && !phone.pending && (
        <p className="text-muted-foreground">
          Your last request ({phone.lastDecision.description}) was {phone.lastDecision.status}
          {phone.lastDecision.reason ? `: ${phone.lastDecision.reason}` : "."}
        </p>
      )}

      {phone.status === "unknown" && !phone.pending?.isThisPhone && (
        <div>
          <RequestThisPhone onDone={reload} />
        </div>
      )}
    </div>
  );
}
