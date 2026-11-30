"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { FormField, describedBy } from "@/components/form-field";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { api, ApiError } from "@/lib/api-client";

export function RequestForm({ workplaceId, workplaceName }: { workplaceId: string; workplaceName: string }) {
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <form
      className="grid gap-4 rounded-2xl border bg-card p-4"
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (reason.trim().length < 3) {
          setError("Please give a reason.");
          return;
        }
        setPending(true);
        setError(null);
        try {
          await api("/api/temp-authority/requests", { body: { workplaceId, reason: reason.trim() } });
          toast.success("Request sent for approval.");
          router.refresh();
        } catch (err) {
          setPending(false);
          setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
        }
      }}
    >
      <p className="text-sm">
        Workplace: <strong>{workplaceName}</strong>
      </p>
      <FormField
        id="reason"
        label="Why is this needed?"
        required
        error={error ?? undefined}
        hint="For example: “Lead left at 4 pm; 6 people still need to clock out.”"
      >
        <Textarea
          id="reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          aria-invalid={!!error}
          aria-describedby={describedBy("reason", error ?? undefined, true)}
        />
      </FormField>
      <SubmitButton type="submit" size="lg" pending={pending}>
        Request approval
      </SubmitButton>
    </form>
  );
}

export function CancelRequest({ id }: { id: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="w-fit" onClick={() => setOpen(true)}>
        Cancel request
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Cancel your request?"
        consequence="Approvers will no longer see it. You can send a new request later."
        confirmLabel="Cancel request"
        destructive
        onConfirm={async () => {
          await api(`/api/temp-authority/requests/${id}/cancel`, { method: "POST" });
          router.refresh();
        }}
      />
    </>
  );
}
