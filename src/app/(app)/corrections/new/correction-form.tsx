"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormField, describedBy } from "@/components/form-field";
import { SubmitButton } from "@/components/feedback";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime, toZonedInputValue, tzAbbrev, zonedWallTimeToUtc } from "@/lib/time";

type Kind = "add_missing" | "change_time" | "void";
type Ev = { id: string; type: "clock_in" | "clock_out"; at: string };

const KINDS: { value: Kind; label: string; hint: string }[] = [
  {
    value: "add_missing",
    label: "Add a missing clock-in or clock-out",
    hint: "You forgot to scan, or your phone was off.",
  },
  { value: "change_time", label: "Change the time of an entry", hint: "You scanned late or the time is wrong." },
  { value: "void", label: "Remove an entry", hint: "An entry was recorded by mistake." },
];

export function CorrectionForm({
  timeZone,
  workplaceId,
  serverTime,
  events,
  initial,
}: {
  timeZone: string;
  workplaceId: string | null;
  serverTime: string;
  events: Ev[];
  initial: { eventId: string | null; kind: Kind | null; type: "clock_in" | "clock_out" | null };
}) {
  const router = useRouter();
  const [kind, setKind] = useState<Kind>(initial.kind ?? (initial.eventId ? "change_time" : "add_missing"));
  const [eventId, setEventId] = useState<string>(initial.eventId ?? "");
  const [type, setType] = useState<"clock_in" | "clock_out">(initial.type ?? "clock_out");
  const eventTime = (id: string) => events.find((e) => e.id === id)?.at;
  // Changing an entry starts from the time it was recorded; adding a missing one starts from now.
  const [time, setTime] = useState(() =>
    toZonedInputValue(new Date(eventTime(initial.eventId ?? "") ?? serverTime), timeZone),
  );
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (kind !== "add_missing" && !eventId) local.targetEventId = "Choose the entry to correct.";
    if (kind !== "void" && !time) local.effectiveAt = "Enter the correct time.";
    if (reason.trim().length < 5) local.reason = "Please explain what needs correcting.";
    setErrors(local);
    if (Object.keys(local).length) return;
    setPending(true);
    try {
      await api("/api/corrections", {
        body: {
          kind,
          targetEventId: kind === "add_missing" ? undefined : eventId,
          eventType: kind === "add_missing" ? type : undefined,
          effectiveAt: kind === "void" ? undefined : zonedWallTimeToUtc(time, timeZone).toISOString(),
          workplaceId: workplaceId ?? undefined,
          reason: reason.trim(),
        },
      });
      toast.success("Correction requested. A manager will review it.");
      router.push("/history");
      router.refresh();
    } catch (err) {
      setPending(false);
      if (err instanceof ApiError) {
        const fields = err.fieldErrors();
        setErrors(Object.keys(fields).length ? fields : { form: err.message });
      } else setErrors({ form: "Something went wrong. Your entries are kept; please try again." });
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-5 rounded-2xl border bg-card p-4" noValidate>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-medium">What needs correcting?</legend>
        <RadioGroup value={kind} onValueChange={(v) => setKind(v as Kind)} className="grid gap-2">
          {KINDS.map((k) => (
            <Label
              key={k.value}
              htmlFor={`kind-${k.value}`}
              className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 font-normal has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent"
            >
              <RadioGroupItem id={`kind-${k.value}`} value={k.value} className="mt-0.5" />
              <span>
                <span className="block font-medium">{k.label}</span>
                <span className="block text-sm text-muted-foreground">{k.hint}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
      </fieldset>

      {kind !== "add_missing" && (
        <FormField id="event" label="Entry" required error={errors.targetEventId}>
          <Select
            value={eventId}
            onValueChange={(id) => {
              setEventId(id);
              const at = eventTime(id);
              if (at) setTime(toZonedInputValue(new Date(at), timeZone));
            }}
          >
            <SelectTrigger
              id="event"
              className="w-full"
              aria-invalid={!!errors.targetEventId}
              aria-describedby={describedBy("event", errors.targetEventId)}
            >
              <SelectValue placeholder="Choose an entry" />
            </SelectTrigger>
            <SelectContent>
              {events.map((ev) => (
                <SelectItem key={ev.id} value={ev.id}>
                  {ev.type === "clock_in" ? "In" : "Out"} · {formatDateTime(ev.at, timeZone)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
      )}

      {kind === "add_missing" && (
        <FormField id="type" label="Missing entry" required>
          <Select value={type} onValueChange={(v) => setType(v as "clock_in" | "clock_out")}>
            <SelectTrigger id="type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="clock_in">Clock-in</SelectItem>
              <SelectItem value="clock_out">Clock-out</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
      )}

      {kind !== "void" && (
        <FormField id="time" label={`Correct time (${tzAbbrev(timeZone)})`} required error={errors.effectiveAt}>
          <Input
            id="time"
            type="datetime-local"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            max={toZonedInputValue(new Date(serverTime), timeZone)}
            aria-invalid={!!errors.effectiveAt}
            aria-describedby={describedBy("time", errors.effectiveAt)}
          />
        </FormField>
      )}

      <FormField
        id="reason"
        label="Reason"
        required
        error={errors.reason}
        hint="For example: “Phone battery died at 5 pm; left at 5:05.”"
      >
        <Textarea
          id="reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          aria-invalid={!!errors.reason}
          aria-describedby={describedBy("reason", errors.reason, true)}
        />
      </FormField>

      {errors.form && (
        <p role="alert" className="rounded-lg bg-status-flagged-soft px-3 py-2 text-sm text-status-flagged">
          {errors.form}
        </p>
      )}
      <SubmitButton type="submit" size="lg" pending={pending} pendingLabel="Sending…">
        Send request
      </SubmitButton>
    </form>
  );
}
