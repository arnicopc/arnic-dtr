"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { PageHeader, ViewOnlyNotice } from "@/components/states";
import { inScope, isEmptyScope, type ClientScope } from "@/lib/scope";
import { StatusBadge } from "@/components/status-badge";
import { TimeDisplay } from "@/components/time";
import { api, ApiError } from "@/lib/api-client";
import { toZonedInputValue, tzAbbrev, zonedWallTimeToUtc } from "@/lib/time";

type Row = {
  id: string;
  workplaceId: string;
  leadName: string;
  workplaceName: string;
  timezone: string;
  startsAt: string;
  endsAt: string;
  isException: boolean;
  exceptionReason: string | null;
  cancelled: boolean;
  cancelReason: string | null;
};
type Workplace = { id: string; name: string; timezone: string };
type Lead = { id: string; name: string; username: string | null };

export function DutyView({
  rows,
  workplaces,
  leads,
  graceMin,
  serverTime,
  currentUserId,
  decideScope,
}: {
  rows: Row[];
  workplaces: Workplace[];
  leads: Lead[];
  graceMin: number;
  serverTime: string;
  currentUserId: string;
  decideScope: ClientScope;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [cancelling, setCancelling] = useState<Row | null>(null);

  const columns: DataColumn<Row>[] = [
    {
      id: "lead",
      header: "Lead",
      cell: (r) => <span className="font-medium">{r.leadName}</span>,
      sortValue: (r) => r.leadName,
      searchText: (r) => r.leadName,
    },
    {
      id: "workplace",
      header: "Workplace",
      cell: (r) => r.workplaceName,
      sortValue: (r) => r.workplaceName,
      searchText: (r) => r.workplaceName,
    },
    {
      id: "start",
      header: "Starts",
      cell: (r) => <TimeDisplay value={r.startsAt} timeZone={r.timezone} format="datetime" />,
      sortValue: (r) => new Date(r.startsAt),
    },
    {
      id: "end",
      header: "Ends",
      cell: (r) => <TimeDisplay value={r.endsAt} timeZone={r.timezone} format="datetime" />,
      sortValue: (r) => new Date(r.endsAt),
    },
    {
      id: "kind",
      header: "Status",
      cell: (r) =>
        r.cancelled ? (
          <StatusBadge status="voided" label="Cancelled" />
        ) : r.isException ? (
          <StatusBadge status="unverified" label="Exception" />
        ) : (
          <StatusBadge status="verified" label="Scheduled" />
        ),
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (r) =>
        inScope(decideScope, r.workplaceId) && !r.cancelled && new Date(r.endsAt) > new Date(serverTime) ? (
          <Button size="sm" variant="ghost" onClick={() => setCancelling(r)}>
            Cancel
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Duty schedule"
        description={`Leads can start verifying ${graceMin} minutes before their duty and are stopped automatically when it ends.`}
        actions={
          isEmptyScope(decideScope) ? undefined : (
            <Button onClick={() => setCreating(true)} disabled={workplaces.length === 0}>
              <Plus /> New assignment
            </Button>
          )
        }
      />
      {isEmptyScope(decideScope) && <ViewOnlyNotice />}
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(r) => r.id}
        searchPlaceholder="Search lead or workplace"
        emptyTitle="No duty assignments"
        emptyDescription="Assign a Lead on Duty so attendance can be verified."
        initialSort={{ id: "start", desc: false }}
      />
      <CreateDuty
        open={creating}
        onOpenChange={setCreating}
        workplaces={workplaces}
        leads={leads}
        serverTime={serverTime}
        currentUserId={currentUserId}
        onCreated={() => router.refresh()}
      />
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Cancel ${cancelling?.leadName ?? ""}'s duty?`}
        consequence="Their authority to verify attendance for this assignment ends immediately, including any running session."
        confirmLabel="Cancel assignment"
        destructive
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/manager/duty-assignments/${cancelling!.id}/cancel`, { body: { reason } });
          toast.success("Duty cancelled.");
          router.refresh();
        }}
      />
    </div>
  );
}

function CreateDuty({
  open,
  onOpenChange,
  workplaces,
  leads,
  serverTime,
  currentUserId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  workplaces: Workplace[];
  leads: Lead[];
  serverTime: string;
  currentUserId: string;
  onCreated: () => void;
}) {
  const [workplaceId, setWorkplaceId] = useState(workplaces[0]?.id ?? "");
  const [leadId, setLeadId] = useState("");
  const tz = workplaces.find((w) => w.id === workplaceId)?.timezone ?? "Asia/Manila";
  const base = new Date(serverTime);
  const [start, setStart] = useState(() =>
    toZonedInputValue(new Date(Math.ceil(base.getTime() / 3600000) * 3600000), tz),
  );
  const [end, setEnd] = useState(() =>
    toZonedInputValue(new Date(Math.ceil(base.getTime() / 3600000) * 3600000 + 9 * 3600000), tz),
  );
  const [isException, setIsException] = useState(false);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!leadId) local.leadId = "Choose a lead.";
    if (!start) local.startsAt = "Enter a start time.";
    if (!end || end <= start) local.endsAt = "End must be after start.";
    if (isException && reason.trim().length < 3) local.exceptionReason = "A reason is required for an exception.";
    if (isException && leadId === currentUserId)
      local.leadId = "You can't create an exception assignment for yourself.";
    setErrors(local);
    if (Object.keys(local).length) return;
    setPending(true);
    try {
      await api("/api/manager/duty-assignments", {
        body: {
          leadId,
          workplaceId,
          startsAt: zonedWallTimeToUtc(start, tz).toISOString(),
          endsAt: zonedWallTimeToUtc(end, tz).toISOString(),
          isException,
          exceptionReason: isException ? reason.trim() : undefined,
        },
      });
      toast.success("Duty assigned.");
      onOpenChange(false);
      setLeadId("");
      setReason("");
      setIsException(false);
      onCreated();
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
            <DialogTitle>New duty assignment</DialogTitle>
            <DialogDescription>Times are in the workplace&apos;s timezone ({tzAbbrev(tz)}).</DialogDescription>
          </DialogHeader>
          <FormField id="workplace" label="Workplace" required>
            <Select value={workplaceId} onValueChange={setWorkplaceId}>
              <SelectTrigger id="workplace" className="w-full">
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
          <FormField id="lead" label="Lead" required error={errors.leadId}>
            <Select value={leadId} onValueChange={setLeadId}>
              <SelectTrigger id="lead" className="w-full" aria-invalid={!!errors.leadId}>
                <SelectValue placeholder="Choose a lead" />
              </SelectTrigger>
              <SelectContent>
                {leads.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name} <span className="text-muted-foreground">({l.username})</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="start" label="Starts" required error={errors.startsAt}>
              <Input
                id="start"
                type="datetime-local"
                value={start}
                onChange={(e) => setStart(e.target.value)}
                aria-invalid={!!errors.startsAt}
              />
            </FormField>
            <FormField id="end" label="Ends" required error={errors.endsAt}>
              <Input
                id="end"
                type="datetime-local"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
                aria-invalid={!!errors.endsAt}
              />
            </FormField>
          </div>
          <Label className="flex items-start gap-2 font-normal">
            <Checkbox checked={isException} onCheckedChange={(c) => setIsException(c === true)} className="mt-0.5" />
            <span>
              Exception assignment
              <span className="block text-xs text-muted-foreground">
                Outside the normal schedule. Events under it are flagged for review.
              </span>
            </span>
          </Label>
          {isException && (
            <FormField id="exceptionReason" label="Reason" required error={errors.exceptionReason}>
              <Textarea
                id="exceptionReason"
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                aria-invalid={!!errors.exceptionReason}
              />
            </FormField>
          )}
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
              Assign duty
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
