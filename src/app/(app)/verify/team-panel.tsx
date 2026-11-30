"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Hourglass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { ConfirmDialog } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { PersonAvatar } from "@/components/person-avatar";
import { TimeDisplay } from "@/components/time";
import { api } from "@/lib/api-client";
import { Roster } from "./roster";

type Pending = {
  id: string;
  granteeId: string;
  granteeName: string;
  workplaceName: string;
  reason: string;
  requestedAt: string;
};
type Grant = {
  id: string;
  granteeId: string;
  granteeName: string;
  workplaceName: string;
  validUntil: string;
  approverName: string;
  sessionId: string | null;
};

/** Lead-on-duty and manager oversight of temporary verifiers: decide requests, revoke, view their scans. */
export function TeamPanel({
  pending,
  grants,
  timeZone,
  pollS,
  isManager,
  maxMinutes,
  defaultMinutes,
}: {
  pending: Pending[];
  grants: Grant[];
  timeZone: string;
  pollS: number;
  isManager: boolean;
  maxMinutes: number;
  defaultMinutes: number;
}) {
  const router = useRouter();
  const [approve, setApprove] = useState<Pending | null>(null);
  const [reject, setReject] = useState<Pending | null>(null);
  const [revoke, setRevoke] = useState<Grant | null>(null);
  const [rosterFor, setRosterFor] = useState<Grant | null>(null);
  const [minutes, setMinutes] = useState(defaultMinutes);

  if (pending.length === 0 && grants.length === 0) return null;

  return (
    <section aria-labelledby="team-title" className="grid gap-3">
      <h2 id="team-title" className="flex items-center gap-2 px-1 font-semibold">
        <Hourglass aria-hidden className="size-4" /> Temporary verifiers
      </h2>

      {pending.map((p) => (
        <article
          key={p.id}
          className="grid gap-3 rounded-2xl border border-status-temporary/30 bg-status-temporary-soft p-4"
        >
          <div className="flex items-center gap-3">
            <PersonAvatar userId={p.granteeId} name={p.granteeName} />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{p.granteeName} asks to verify attendance</p>
              <p className="text-sm text-muted-foreground">
                {p.workplaceName} · <TimeDisplay value={p.requestedAt} timeZone={timeZone} />
              </p>
            </div>
          </div>
          <p className="text-sm">“{p.reason}”</p>
          <div className="flex gap-2">
            <Button
              onClick={() => {
                setMinutes(defaultMinutes);
                setApprove(p);
              }}
            >
              Approve
            </Button>
            <Button variant="outline" onClick={() => setReject(p)}>
              Reject
            </Button>
          </div>
        </article>
      ))}

      {grants.map((g) => (
        <article key={g.id} className="flex items-center gap-3 rounded-2xl border bg-card p-4">
          <PersonAvatar userId={g.granteeId} name={g.granteeName} />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium">{g.granteeName}</p>
            <p className="text-muted-foreground">
              Until <TimeDisplay value={g.validUntil} timeZone={timeZone} /> · approved by {g.approverName}
            </p>
          </div>
          <div className="flex flex-col gap-1.5 sm:flex-row">
            <Button size="sm" variant="outline" onClick={() => setRosterFor(g)}>
              Scans
            </Button>
            <Button size="sm" variant="destructive" onClick={() => setRevoke(g)}>
              Revoke
            </Button>
          </div>
        </article>
      ))}

      <ConfirmDialog
        open={!!approve}
        onOpenChange={(o) => !o && setApprove(null)}
        title={`Approve ${approve?.granteeName ?? ""}?`}
        consequence={`${approve?.granteeName ?? "They"} will be able to verify other employees' attendance for ${isManager ? minutes : defaultMinutes} minutes. You can revoke this at any time.`}
        confirmLabel="Approve"
        onConfirm={async () => {
          await api(`/api/temp-authority/requests/${approve!.id}/approve`, {
            body: isManager ? { durationMinutes: minutes } : {},
          });
          toast.success("Approved.");
          router.refresh();
        }}
      >
        {isManager && (
          <FormField id="duration" label="Duration (minutes)" hint={`Up to ${maxMinutes} minutes.`}>
            <Input
              id="duration"
              type="number"
              min={5}
              max={maxMinutes}
              step={5}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
            />
          </FormField>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!reject}
        onOpenChange={(o) => !o && setReject(null)}
        title={`Reject ${reject?.granteeName ?? ""}'s request?`}
        consequence="They will be told the request was rejected, with your reason."
        confirmLabel="Reject"
        destructive
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/temp-authority/requests/${reject!.id}/reject`, { body: { reason } });
          toast.success("Request rejected.");
          router.refresh();
        }}
      />

      <ConfirmDialog
        open={!!revoke}
        onOpenChange={(o) => !o && setRevoke(null)}
        title={`Revoke ${revoke?.granteeName ?? ""}'s authority?`}
        consequence="Their QR code stops working immediately. Attendance they already verified stays on record."
        confirmLabel="Revoke now"
        destructive
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/temp-authority/grants/${revoke!.id}/revoke`, { body: { reason } });
          toast.success("Authority revoked.");
          router.refresh();
        }}
      />

      <Sheet open={!!rosterFor} onOpenChange={(o) => !o && setRosterFor(null)}>
        <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto">
          <SheetHeader>
            <SheetTitle>{rosterFor?.granteeName}&apos;s scans</SheetTitle>
            <SheetDescription>
              Attendance verified under temporary authority. You can flag anything that looks wrong.
            </SheetDescription>
          </SheetHeader>
          <div className="p-4 pt-0">
            {rosterFor?.sessionId ? (
              <Roster sessionId={rosterFor.sessionId} timeZone={timeZone} pollS={pollS} canFlag />
            ) : (
              <p className="text-sm text-muted-foreground">They haven&apos;t started showing a code yet.</p>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </section>
  );
}
