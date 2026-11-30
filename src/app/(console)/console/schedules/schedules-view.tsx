"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarCog, Plus } from "lucide-react";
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
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { EmptyState } from "@/components/states";
import { StatusBadge } from "@/components/status-badge";
import { clockLabel, dateLabel } from "@/components/timesheet";
import { api, ApiError } from "@/lib/api-client";

type TemplateDay = {
  weekday: number;
  isRestDay: boolean;
  startTime: string | null;
  endTime: string | null;
  breakMinutes: number;
  breakStart: string | null;
};
type Template = { id: string; name: string; active: boolean; days: TemplateDay[] };
type Person = {
  id: string;
  name: string;
  username: string | null;
  workplaceName: string | null;
  canManage: boolean;
  assignments: { id: string; scheduleId: string; scheduleName: string; effectiveFrom: string; reason: string }[];
  overrides: {
    id: string;
    workDate: string;
    isRestDay: boolean;
    startTime: string | null;
    endTime: string | null;
    breakMinutes: number;
    reason: string;
  }[];
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function current(p: Person, today: string) {
  return [...p.assignments].filter((a) => a.effectiveFrom <= today).at(-1) ?? null;
}
function upcoming(p: Person, today: string) {
  return p.assignments.find((a) => a.effectiveFrom > today) ?? null;
}

function dayText(d: { isRestDay: boolean; startTime: string | null; endTime: string | null }) {
  return d.isRestDay || !d.startTime || !d.endTime ? "Rest" : `${clockLabel(d.startTime)}–${clockLabel(d.endTime)}`;
}

export function SchedulesView({
  today,
  templates,
  people,
  canCreateTemplates,
}: {
  today: string;
  templates: Template[];
  people: Person[];
  canCreateTemplates: boolean;
}) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = people.find((p) => p.id === selectedId) ?? null;
  const [assigning, setAssigning] = useState<Person | null>(null);
  const [overriding, setOverriding] = useState<Person | null>(null);
  const [creating, setCreating] = useState<Template | "blank" | null>(null);
  const [toggling, setToggling] = useState<Template | null>(null);
  const [cancelling, setCancelling] = useState<{ kind: "assignment" | "override"; id: string; label: string } | null>(
    null,
  );
  const active = templates.filter((t) => t.active);

  const columns: DataColumn<Person>[] = [
    {
      id: "name",
      header: "Employee",
      cell: (p) => (
        <span>
          <span className="font-medium">{p.name}</span>
          <span className="block text-xs text-muted-foreground">
            {p.username}
            {p.workplaceName && ` · ${p.workplaceName}`}
          </span>
        </span>
      ),
      sortValue: (p) => p.name,
      searchText: (p) => `${p.name} ${p.username ?? ""} ${p.workplaceName ?? ""}`,
    },
    {
      id: "current",
      header: "Schedule",
      cell: (p) => {
        const c = current(p, today);
        return c ? (
          <span>
            {c.scheduleName}
            <span className="block text-xs text-muted-foreground">since {dateLabel(c.effectiveFrom)}</span>
          </span>
        ) : (
          <StatusBadge status="unverified" label="No schedule" />
        );
      },
      sortValue: (p) => current(p, today)?.scheduleName ?? "",
    },
    {
      id: "next",
      header: "Next change",
      cell: (p) => {
        const n = upcoming(p, today);
        const o = p.overrides.filter((x) => x.workDate >= today).length;
        return (
          <span className="text-sm">
            {n ? `${n.scheduleName} from ${dateLabel(n.effectiveFrom)}` : "–"}
            {o > 0 && (
              <span className="block text-xs text-muted-foreground">
                {o} one-day change{o === 1 ? "" : "s"} ahead
              </span>
            )}
          </span>
        );
      },
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (p) =>
        p.canManage ? (
          <span className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            <Button size="sm" variant="ghost" onClick={() => setAssigning(p)} disabled={!active.length}>
              Assign
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOverriding(p)}>
              Change a day
            </Button>
          </span>
        ) : null,
    },
  ];

  return (
    <>
      <Tabs defaultValue="people">
        <TabsList>
          <TabsTrigger value="people">People</TabsTrigger>
          <TabsTrigger value="templates">Schedule templates</TabsTrigger>
        </TabsList>
        <TabsContent value="people" className="mt-4">
          {!active.length && (
            <p role="note" className="mb-4 rounded-xl border bg-muted px-4 py-3 text-sm">
              Create a schedule template first, then assign it to people.
            </p>
          )}
          <DataTable
            data={people}
            columns={columns}
            getRowId={(p) => p.id}
            onRowClick={(p) => setSelectedId(p.id)}
            searchPlaceholder="Search employee"
            emptyTitle="No employees"
            emptyDescription="No active employees are based at the workplaces you can see."
            initialSort={{ id: "name", desc: false }}
          />
        </TabsContent>
        <TabsContent value="templates" className="mt-4 grid gap-4">
          {canCreateTemplates && (
            <div className="flex justify-end">
              <Button onClick={() => setCreating("blank")}>
                <Plus /> New schedule
              </Button>
            </div>
          )}
          {templates.length === 0 ? (
            <EmptyState
              icon={CalendarCog}
              title="No schedules yet"
              description="A schedule sets the working hours for each day of the week."
            />
          ) : (
            <div className="grid gap-3">
              {templates.map((t) => (
                <article key={t.id} className="grid gap-3 rounded-2xl border bg-card p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-semibold">
                      {t.name} {!t.active && <StatusBadge status="voided" label="Retired" className="ml-1" />}
                    </h3>
                    {canCreateTemplates && (
                      <div className="flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setCreating(t)}>
                          Copy
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setToggling(t)}>
                          {t.active ? "Retire" : "Reactivate"}
                        </Button>
                      </div>
                    )}
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-7">
                    {[1, 2, 3, 4, 5, 6, 0].map((w) => {
                      const d = t.days[w];
                      return (
                        <div key={w} className="rounded-lg bg-muted px-2 py-1.5">
                          <dt className="text-xs text-muted-foreground">{WEEKDAYS[w]}</dt>
                          <dd className="font-medium">{dayText(d)}</dd>
                          {!d.isRestDay && d.breakMinutes > 0 && (
                            <dd className="text-xs text-muted-foreground">
                              {d.breakMinutes} min break{d.breakStart ? ` at ${clockLabel(d.breakStart)}` : ""}
                            </dd>
                          )}
                        </div>
                      );
                    })}
                  </dl>
                </article>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Schedules can&apos;t be edited after they&apos;re created, so past timesheets never change. To change hours,
            copy a schedule, adjust it, assign the new one from a date, and retire the old one.
          </p>
        </TabsContent>
      </Tabs>

      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelectedId(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-lg">
          {selected && (
            <div className="grid gap-5 p-4">
              <SheetHeader className="p-0">
                <SheetTitle>{selected.name}</SheetTitle>
                <SheetDescription>{selected.workplaceName ?? "No home workplace"}</SheetDescription>
              </SheetHeader>
              {selected.canManage && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => setAssigning(selected)} disabled={!active.length}>
                    Assign schedule
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setOverriding(selected)}>
                    Change a day
                  </Button>
                </div>
              )}
              <section className="grid gap-2">
                <h3 className="text-sm font-semibold">Schedule history</h3>
                {selected.assignments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No schedule assigned.</p>
                ) : (
                  <ul className="divide-y rounded-xl border">
                    {[...selected.assignments].reverse().map((a) => (
                      <li key={a.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                        <span>
                          <span className="font-medium">{a.scheduleName}</span> from {dateLabel(a.effectiveFrom)}
                          <span className="block text-xs text-muted-foreground">{a.reason}</span>
                        </span>
                        {selected.canManage && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setCancelling({
                                kind: "assignment",
                                id: a.id,
                                label: `${a.scheduleName} from ${dateLabel(a.effectiveFrom)}`,
                              })
                            }
                          >
                            Cancel
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="grid gap-2">
                <h3 className="text-sm font-semibold">One-day changes</h3>
                {selected.overrides.length === 0 ? (
                  <p className="text-sm text-muted-foreground">None in the last month or the next three months.</p>
                ) : (
                  <ul className="divide-y rounded-xl border">
                    {selected.overrides.map((o) => (
                      <li key={o.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                        <span>
                          <span className="font-medium">{dateLabel(o.workDate)}</span> · {dayText(o)}
                          <span className="block text-xs text-muted-foreground">{o.reason}</span>
                        </span>
                        {selected.canManage && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setCancelling({ kind: "override", id: o.id, label: dateLabel(o.workDate) })}
                          >
                            Cancel
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {assigning && (
        <AssignDialog
          person={assigning}
          templates={active}
          today={today}
          onClose={() => setAssigning(null)}
          onDone={() => router.refresh()}
        />
      )}
      {overriding && (
        <OverrideDialog
          person={overriding}
          today={today}
          onClose={() => setOverriding(null)}
          onDone={() => router.refresh()}
        />
      )}
      {creating && (
        <TemplateDialog
          from={creating === "blank" ? null : creating}
          onClose={() => setCreating(null)}
          onDone={() => router.refresh()}
        />
      )}
      <ConfirmDialog
        open={!!toggling}
        onOpenChange={(o) => !o && setToggling(null)}
        title={`${toggling?.active ? "Retire" : "Reactivate"} ${toggling?.name ?? ""}?`}
        consequence={
          toggling?.active
            ? "People already on this schedule keep it. It can't be assigned again until reactivated."
            : "It can be assigned to people again."
        }
        confirmLabel={toggling?.active ? "Retire" : "Reactivate"}
        requireReason
        onConfirm={async (reason) => {
          await api(`/api/schedules/templates/${toggling!.id}/active`, { body: { active: !toggling!.active, reason } });
          toast.success(toggling!.active ? "Schedule retired." : "Schedule reactivated.");
          router.refresh();
        }}
      />
      <ConfirmDialog
        open={!!cancelling}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={`Cancel ${cancelling?.label ?? ""}?`}
        consequence="Timesheets for those days are worked out again from the schedule that applies without it."
        confirmLabel="Cancel it"
        destructive
        requireReason
        onConfirm={async (reason) => {
          await api(
            `/api/schedules/${cancelling!.kind === "assignment" ? "assignments" : "overrides"}/${cancelling!.id}/cancel`,
            {
              body: { reason },
            },
          );
          toast.success("Cancelled.");
          router.refresh();
        }}
      />
    </>
  );
}

function useSubmit(onClose: () => void, onDone: () => void) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  async function run(url: string, body: unknown, success: string) {
    setPending(true);
    try {
      await api(url, { body });
      toast.success(success);
      onClose();
      onDone();
    } catch (err) {
      setErrors(
        err instanceof ApiError ? { ...err.fieldErrors(), form: err.message } : { form: "Something went wrong." },
      );
    } finally {
      setPending(false);
    }
  }
  return { errors, setErrors, pending, run };
}

function FormError({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="text-sm text-status-flagged">
      {message}
    </p>
  ) : null;
}

function AssignDialog({
  person,
  templates,
  today,
  onClose,
  onDone,
}: {
  person: Person;
  templates: Template[];
  today: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [scheduleId, setScheduleId] = useState(templates[0]?.id ?? "");
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [reason, setReason] = useState("");
  const { errors, setErrors, pending, run } = useSubmit(onClose, onDone);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length < 3) return setErrors({ reason: "A reason is required." });
            run(
              "/api/schedules/assignments",
              { userId: person.id, scheduleId, effectiveFrom, reason: reason.trim() },
              "Schedule assigned.",
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Assign a schedule to {person.name}</DialogTitle>
            <DialogDescription>It applies from the chosen date until another schedule starts.</DialogDescription>
          </DialogHeader>
          <FormField id="schedule" label="Schedule" required>
            <Select value={scheduleId} onValueChange={setScheduleId}>
              <SelectTrigger id="schedule" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {templates.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField id="from" label="Starts on" required error={errors.effectiveFrom}>
            <Input id="from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </FormField>
          <FormField id="reason" label="Reason" required error={errors.reason}>
            <Textarea
              id="reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={!!errors.reason}
            />
          </FormField>
          <FormError message={errors.form} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton type="submit" pending={pending}>
              Assign
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function OverrideDialog({
  person,
  today,
  onClose,
  onDone,
}: {
  person: Person;
  today: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [workDate, setWorkDate] = useState(today);
  const [isRestDay, setIsRestDay] = useState(false);
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("17:00");
  const [breakMinutes, setBreakMinutes] = useState("60");
  const [reason, setReason] = useState("");
  const { errors, setErrors, pending, run } = useSubmit(onClose, onDone);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim().length < 3) return setErrors({ reason: "A reason is required." });
            run(
              "/api/schedules/overrides",
              {
                userId: person.id,
                workDate,
                isRestDay,
                startTime: isRestDay ? null : startTime,
                endTime: isRestDay ? null : endTime,
                breakMinutes: isRestDay ? 0 : Number(breakMinutes),
                reason: reason.trim(),
              },
              "Day changed.",
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Change one day for {person.name}</DialogTitle>
            <DialogDescription>For example, swapping a rest day or a different shift for one day.</DialogDescription>
          </DialogHeader>
          <FormField id="date" label="Date" required error={errors.workDate}>
            <Input id="date" type="date" value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
          </FormField>
          <Label className="flex items-center gap-2 font-normal">
            <Checkbox checked={isRestDay} onCheckedChange={(c) => setIsRestDay(c === true)} /> Make it a rest day
          </Label>
          {!isRestDay && (
            <div className="grid grid-cols-3 gap-3">
              <FormField id="ostart" label="Start" required error={errors.startTime}>
                <Input id="ostart" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
              </FormField>
              <FormField id="oend" label="End" required>
                <Input id="oend" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
              </FormField>
              <FormField id="obreak" label="Break (min)">
                <Input
                  id="obreak"
                  type="number"
                  min={0}
                  max={240}
                  value={breakMinutes}
                  onChange={(e) => setBreakMinutes(e.target.value)}
                />
              </FormField>
            </div>
          )}
          <FormField id="oreason" label="Reason" required error={errors.reason}>
            <Textarea
              id="oreason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={!!errors.reason}
            />
          </FormField>
          <FormError message={errors.form} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton type="submit" pending={pending}>
              Save change
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const BLANK_DAYS: TemplateDay[] = Array.from({ length: 7 }, (_, weekday) => ({
  weekday,
  isRestDay: weekday === 0,
  startTime: weekday === 0 ? null : "08:00",
  endTime: weekday === 0 ? null : "17:00",
  breakMinutes: weekday === 0 ? 0 : 60,
  breakStart: null,
}));

function TemplateDialog({ from, onClose, onDone }: { from: Template | null; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(from ? `${from.name} (copy)` : "");
  const initial = useMemo(() => (from ? from.days : BLANK_DAYS).map((d) => ({ ...d })), [from]);
  const [days, setDays] = useState<TemplateDay[]>(initial);
  const { errors, setErrors, pending, run } = useSubmit(onClose, onDone);
  const update = (weekday: number, patch: Partial<TemplateDay>) =>
    setDays((all) => all.map((d) => (d.weekday === weekday ? { ...d, ...patch } : d)));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim().length < 2) return setErrors({ name: "Give the schedule a name." });
            const bad = days.find((d) => !d.isRestDay && (!d.startTime || !d.endTime || d.startTime === d.endTime));
            if (bad) return setErrors({ form: `${WEEKDAYS[bad.weekday]} needs a start and an end time.` });
            run(
              "/api/schedules/templates",
              {
                name: name.trim(),
                days: days.map((d) => ({
                  weekday: d.weekday,
                  isRestDay: d.isRestDay,
                  startTime: d.isRestDay ? null : d.startTime,
                  endTime: d.isRestDay ? null : d.endTime,
                  breakMinutes: d.isRestDay ? 0 : d.breakMinutes,
                  breakStart: d.isRestDay || !d.breakStart ? null : d.breakStart,
                })),
              },
              "Schedule created.",
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{from ? `Copy ${from.name}` : "New schedule"}</DialogTitle>
            <DialogDescription>
              An end time earlier than the start means the shift ends the next day. Leave the break time empty if people
              can take their break at any time.
            </DialogDescription>
          </DialogHeader>
          <FormField id="tname" label="Name" required error={errors.name}>
            <Input
              id="tname"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Store day shift"
            />
          </FormField>
          <div className="grid gap-2">
            <div
              aria-hidden
              className="hidden grid-cols-[3rem_6rem_1fr] gap-2 px-2 text-xs font-medium text-muted-foreground sm:grid"
            >
              <span />
              <span />
              <span className="grid grid-cols-[1fr_1fr_5rem_1fr] gap-2">
                <span>Start</span>
                <span>End</span>
                <span>Break (min)</span>
                <span>Break starts (optional)</span>
              </span>
            </div>
            {[1, 2, 3, 4, 5, 6, 0].map((w) => {
              const d = days[w];
              return (
                <fieldset
                  key={w}
                  className="grid grid-cols-[3rem_1fr] items-center gap-2 rounded-xl border p-2 sm:grid-cols-[3rem_6rem_1fr]"
                >
                  <legend className="sr-only">{WEEKDAYS[w]}</legend>
                  <span className="font-medium">{WEEKDAYS[w]}</span>
                  <Label className="flex items-center gap-2 font-normal">
                    <Checkbox
                      checked={!d.isRestDay}
                      onCheckedChange={(c) =>
                        update(w, {
                          isRestDay: c !== true,
                          startTime: d.startTime ?? "08:00",
                          endTime: d.endTime ?? "17:00",
                          breakMinutes: d.breakMinutes || 60,
                        })
                      }
                    />
                    Work day
                  </Label>
                  {!d.isRestDay && (
                    <div className="col-span-2 grid grid-cols-2 gap-2 sm:col-span-1 sm:grid-cols-[1fr_1fr_5rem_1fr]">
                      <Input
                        aria-label={`${WEEKDAYS[w]} start`}
                        type="time"
                        value={d.startTime ?? ""}
                        onChange={(e) => update(w, { startTime: e.target.value })}
                      />
                      <Input
                        aria-label={`${WEEKDAYS[w]} end`}
                        type="time"
                        value={d.endTime ?? ""}
                        onChange={(e) => update(w, { endTime: e.target.value })}
                      />
                      <Input
                        aria-label={`${WEEKDAYS[w]} break minutes`}
                        type="number"
                        min={0}
                        max={240}
                        value={d.breakMinutes}
                        onChange={(e) => update(w, { breakMinutes: Number(e.target.value) })}
                      />
                      <Input
                        aria-label={`${WEEKDAYS[w]} break starts (optional)`}
                        type="time"
                        value={d.breakStart ?? ""}
                        onChange={(e) => update(w, { breakStart: e.target.value || null })}
                      />
                    </div>
                  )}
                </fieldset>
              );
            })}
          </div>
          <FormError message={errors.form} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <SubmitButton type="submit" pending={pending}>
              Create schedule
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
