"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { EmptyState, PageHeader, ViewOnlyNotice } from "@/components/states";
import { inScope, isEmptyScope, type ClientScope } from "@/lib/scope";
import { TimeDisplay } from "@/components/time";
import { api, ApiError } from "@/lib/api-client";

type Pending = {
  id: string;
  workplaceId: string;
  granteeName: string;
  workplaceName: string;
  timezone: string;
  reason: string;
  at: string;
};
type Grant = {
  id: string;
  workplaceId: string;
  granteeName: string;
  workplaceName: string;
  timezone: string;
  validFrom: string;
  validUntil: string;
  approverName: string;
};
type Person = { id: string; name: string; username: string | null; homeWorkplaceId: string | null };

export function TempAuthorityView({
  pending,
  grants,
  people,
  workplaces,
  defaultMinutes,
  maxMinutes,
  decideScope,
}: {
  pending: Pending[];
  grants: Grant[];
  people: Person[];
  workplaces: { id: string; name: string }[];
  defaultMinutes: number;
  maxMinutes: number;
  decideScope: ClientScope;
}) {
  const router = useRouter();
  const [approve, setApprove] = useState<Pending | null>(null);
  const [minutes, setMinutes] = useState(defaultMinutes);
  const [reject, setReject] = useState<Pending | null>(null);
  const [revoke, setRevoke] = useState<Grant | null>(null);
  const [granting, setGranting] = useState(false);

  const columns: DataColumn<Grant>[] = [
    {
      id: "who",
      header: "Temporary verifier",
      cell: (g) => <span className="font-medium">{g.granteeName}</span>,
      sortValue: (g) => g.granteeName,
      searchText: (g) => g.granteeName,
    },
    { id: "where", header: "Workplace", cell: (g) => g.workplaceName, sortValue: (g) => g.workplaceName },
    {
      id: "until",
      header: "Until",
      cell: (g) => <TimeDisplay value={g.validUntil} timeZone={g.timezone} />,
      sortValue: (g) => new Date(g.validUntil),
    },
    { id: "by", header: "Approved by", cell: (g) => g.approverName, sortValue: (g) => g.approverName },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (g) =>
        !inScope(decideScope, g.workplaceId) ? null : (
          <Button size="sm" variant="destructive" onClick={() => setRevoke(g)}>
            Revoke
          </Button>
        ),
    },
  ];

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Temporary authority"
        description="Let an on-site employee verify attendance for a short time when the Lead on Duty is unavailable. Authority expires automatically."
        actions={
          isEmptyScope(decideScope) ? undefined : (
            <Button onClick={() => setGranting(true)} disabled={workplaces.length === 0}>
              <Plus /> Grant authority
            </Button>
          )
        }
      />
      {isEmptyScope(decideScope) && <ViewOnlyNotice />}

      <section aria-labelledby="requests" className="grid gap-3">
        <h2 id="requests" className="font-semibold">
          Requests waiting ({pending.length})
        </h2>
        {pending.length === 0 ? (
          <EmptyState title="No requests waiting" className="py-6" />
        ) : (
          <ul className="grid gap-3 md:grid-cols-2">
            {pending.map((p) => (
              <li
                key={p.id}
                className="grid gap-2 rounded-2xl border border-status-temporary/30 bg-status-temporary-soft p-4"
              >
                <p className="font-medium">{p.granteeName}</p>
                <p className="text-sm text-muted-foreground">
                  {p.workplaceName} · <TimeDisplay value={p.at} timeZone={p.timezone} format="datetime" />
                </p>
                <p className="text-sm">“{p.reason}”</p>
                {inScope(decideScope, p.workplaceId) && (
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        setMinutes(defaultMinutes);
                        setApprove(p);
                      }}
                    >
                      Approve
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setReject(p)}>
                      Reject
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="active" className="grid gap-3">
        <h2 id="active" className="font-semibold">
          Active now
        </h2>
        <DataTable
          data={grants}
          columns={columns}
          getRowId={(g) => g.id}
          emptyTitle="No temporary verifiers right now"
          initialSort={{ id: "until", desc: false }}
        />
      </section>

      <ConfirmDialog
        open={!!approve}
        onOpenChange={(o) => !o && setApprove(null)}
        title={`Approve ${approve?.granteeName ?? ""}?`}
        consequence={`They can verify others' attendance for ${minutes} minutes, starting now.`}
        confirmLabel="Approve"
        onConfirm={async () => {
          await api(`/api/temp-authority/requests/${approve!.id}/approve`, { body: { durationMinutes: minutes } });
          toast.success("Approved.");
          router.refresh();
        }}
      >
        <FormField id="minutes" label="Duration (minutes)" hint={`Up to ${maxMinutes} minutes.`}>
          <Input
            id="minutes"
            type="number"
            min={5}
            max={maxMinutes}
            step={5}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
          />
        </FormField>
      </ConfirmDialog>
      <ConfirmDialog
        open={!!reject}
        onOpenChange={(o) => !o && setReject(null)}
        title={`Reject ${reject?.granteeName ?? ""}'s request?`}
        consequence="They will see your reason."
        confirmLabel="Reject"
        destructive
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/temp-authority/requests/${reject!.id}/reject`, { body: { reason } });
          toast.success("Rejected.");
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
          toast.success("Revoked.");
          router.refresh();
        }}
      />
      <GrantDialog
        open={granting}
        onOpenChange={setGranting}
        people={people}
        workplaces={workplaces}
        defaultMinutes={defaultMinutes}
        maxMinutes={maxMinutes}
        onDone={() => router.refresh()}
      />
    </div>
  );
}

function GrantDialog({
  open,
  onOpenChange,
  people,
  workplaces,
  defaultMinutes,
  maxMinutes,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  people: Person[];
  workplaces: { id: string; name: string }[];
  defaultMinutes: number;
  maxMinutes: number;
  onDone: () => void;
}) {
  const [workplaceId, setWorkplaceId] = useState(workplaces[0]?.id ?? "");
  const [granteeId, setGranteeId] = useState("");
  const [minutes, setMinutes] = useState(defaultMinutes);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const candidates = people.filter((p) => !p.homeWorkplaceId || p.homeWorkplaceId === workplaceId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!granteeId) local.granteeId = "Choose an employee.";
    if (!minutes || minutes < 5 || minutes > maxMinutes) local.durationMinutes = `Between 5 and ${maxMinutes} minutes.`;
    if (reason.trim().length < 3) local.reason = "A reason is required.";
    setErrors(local);
    if (Object.keys(local).length) return;
    setPending(true);
    try {
      await api("/api/temp-authority/grants", {
        body: { granteeId, workplaceId, durationMinutes: minutes, reason: reason.trim() },
      });
      toast.success("Authority granted.");
      onOpenChange(false);
      setGranteeId("");
      setReason("");
      onDone();
    } catch (err) {
      setErrors(
        err instanceof ApiError ? { ...err.fieldErrors(), form: err.message } : { form: "Something went wrong." },
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Grant temporary authority</DialogTitle>
            <DialogDescription>
              The employee must be clocked in at the workplace. They can&apos;t verify themselves or approve anything.
            </DialogDescription>
          </DialogHeader>
          <FormField id="g-workplace" label="Workplace" required>
            <Select value={workplaceId} onValueChange={setWorkplaceId}>
              <SelectTrigger id="g-workplace" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {workplaces.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField id="g-person" label="Employee" required error={errors.granteeId}>
            <Select value={granteeId} onValueChange={setGranteeId}>
              <SelectTrigger id="g-person" className="w-full" aria-invalid={!!errors.granteeId}>
                <SelectValue placeholder="Choose an employee" />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name} ({p.username})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField
            id="g-minutes"
            label="Duration (minutes)"
            required
            error={errors.durationMinutes}
            hint={`Up to ${maxMinutes} minutes.`}
          >
            <Input
              id="g-minutes"
              type="number"
              min={5}
              max={maxMinutes}
              step={5}
              value={minutes}
              onChange={(e) => setMinutes(Number(e.target.value))}
            />
          </FormField>
          <FormField id="g-reason" label="Reason" required error={errors.reason}>
            <Textarea
              id="g-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={!!errors.reason}
            />
          </FormField>
          {errors.form && (
            <p role="alert" className="text-sm text-status-flagged">
              {errors.form}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <SubmitButton type="submit" pending={pending}>
              Grant
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
