"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Crown, LoaderCircle, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { ErrorState } from "@/components/states";
import { TimeDisplay } from "@/components/time";
import { api, ApiError } from "@/lib/api-client";
import {
  PERMISSIONS,
  PERMISSION_GROUPS,
  PERMISSION_KEYS,
  PRESETS,
  type Permission,
  type PresetKey,
} from "@/lib/permissions-catalogue";

type GrantView = {
  id: string;
  permission: Permission;
  workplaceId: string | null;
  workplaceName: string;
  grantedBy: string;
  grantedAt: string;
  reason: string;
  revokedBy: string | null;
  revokedAt: string | null;
  revokeReason: string | null;
};
type AccessData = {
  user: { id: string; name: string; isSuperuser: boolean; active: boolean; twoFactorEnabled: boolean };
  active: GrantView[];
  history: GrantView[];
  canEdit: boolean;
  isSelf: boolean;
};

/** One person's access: superuser status, active permissions with scope, granting, revoking and history. */
export function AccessPanel({
  userId,
  workplaces,
  onChanged,
}: {
  userId: string;
  workplaces: { id: string; name: string }[];
  onChanged: () => void;
}) {
  const [data, setData] = useState<AccessData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<Permission>>(new Set());
  const [scopeMode, setScopeMode] = useState<"all" | "some">("some");
  const [scopeIds, setScopeIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [revoking, setRevoking] = useState<GrantView | null>(null);
  const [superuserTarget, setSuperuserTarget] = useState<boolean | null>(null);

  const [version, setVersion] = useState(0);
  const load = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let cancelled = false;
    api<AccessData>(`/api/admin/access/${userId}`).then(
      (d) => {
        if (cancelled) return;
        setData(d);
        setError(null);
      },
      (err) => !cancelled && setError(err instanceof ApiError ? err.message : "Couldn't load access."),
    );
    return () => {
      cancelled = true;
    };
  }, [userId, version]);

  function applyPreset(key: PresetKey) {
    setSelected(new Set(PRESETS[key].permissions));
    if (key !== "manager") setScopeMode("all");
  }

  function toggle(p: Permission, on: boolean) {
    setSelected((cur) => {
      const next = new Set(cur);
      if (on) next.add(p);
      else next.delete(p);
      return next;
    });
  }

  async function grant(e: React.FormEvent) {
    e.preventDefault();
    if (!selected.size) return setFormError("Choose at least one permission.");
    if (scopeMode === "some" && !scopeIds.length)
      return setFormError("Choose at least one workplace, or All workplaces.");
    const orgWide = [...selected].filter((p) => PERMISSIONS[p].orgWide);
    if (scopeMode === "some" && orgWide.length) {
      return setFormError(
        `${orgWide.map((p) => PERMISSIONS[p].label).join(", ")} can only be given for all workplaces.`,
      );
    }
    if (reason.trim().length < 3) return setFormError("A reason is required.");
    setFormError(null);
    setPending(true);
    try {
      const res = await api<{ created: number }>(`/api/admin/access/${userId}`, {
        body: { permissions: [...selected], scope: scopeMode === "all" ? "all" : scopeIds, reason: reason.trim() },
      });
      toast.success(
        res.created
          ? `Granted ${res.created} permission${res.created === 1 ? "" : "s"}.`
          : "They already had those permissions.",
      );
      setSelected(new Set());
      setReason("");
      load();
      onChanged();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "Something went wrong.");
    } finally {
      setPending(false);
    }
  }

  if (error) return <ErrorState title="Couldn't load access" description={error} />;
  if (!data)
    return <LoaderCircle aria-label="Loading access" className="mx-auto size-6 animate-spin text-muted-foreground" />;

  const { user, active, history, canEdit } = data;
  const holdsSomething = user.isSuperuser || active.length > 0;

  return (
    <div className="grid gap-6">
      <section aria-labelledby="su-title" className="grid gap-2 rounded-xl border p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p id="su-title" className="flex items-center gap-2 font-semibold">
              <Crown aria-hidden className="size-4" /> Superuser
            </p>
            <p className="text-sm text-muted-foreground">
              Every permission at every workplace, including managing access. They still can&apos;t verify or approve
              their own attendance.
            </p>
          </div>
          <Switch
            checked={user.isSuperuser}
            disabled={!canEdit}
            aria-labelledby="su-title"
            onCheckedChange={(v) => setSuperuserTarget(v)}
          />
        </div>
      </section>

      {holdsSomething && !user.twoFactorEnabled && (
        <p className="flex gap-2 rounded-xl bg-status-unverified-soft p-3 text-sm text-status-unverified">
          <ShieldAlert aria-hidden className="size-4 shrink-0" />
          They&apos;ll be asked to set up two-factor sign-in the next time they sign in.
        </p>
      )}

      {!canEdit && (
        <p className="rounded-xl bg-muted p-3 text-sm">
          {data.isSelf
            ? "Nobody can change their own access. Ask another superuser."
            : "Only a superuser can change access."}
        </p>
      )}

      <section aria-labelledby="active-title" className="grid gap-2">
        <h3 id="active-title" className="font-semibold">
          Current permissions
        </h3>
        {user.isSuperuser ? (
          <p className="text-sm text-muted-foreground">As a superuser they have all permissions everywhere.</p>
        ) : active.length === 0 ? (
          <p className="text-sm text-muted-foreground">None. They can record and view their own attendance only.</p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {active.map((g) => (
              <li key={g.id} className="flex items-start justify-between gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">
                    {PERMISSIONS[g.permission].label}{" "}
                    <span className="font-normal text-muted-foreground">· {g.workplaceName}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    By {g.grantedBy}, <TimeDisplay value={g.grantedAt} format="date" />: {g.reason}
                  </p>
                </div>
                {canEdit && (
                  <Button size="sm" variant="ghost" onClick={() => setRevoking(g)}>
                    Revoke
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {canEdit && !user.isSuperuser && (
        <form onSubmit={grant} className="grid gap-4 rounded-xl border p-4" noValidate>
          <h3 className="font-semibold">Give permissions</h3>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Presets">
            {(Object.keys(PRESETS) as PresetKey[]).map((k) => (
              <Button
                key={k}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => applyPreset(k)}
                title={PRESETS[k].help}
              >
                {PRESETS[k].label} preset
              </Button>
            ))}
          </div>
          {PERMISSION_GROUPS.map((group) => (
            <fieldset key={group} className="grid gap-2">
              <legend className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                {group}
              </legend>
              {PERMISSION_KEYS.filter((p) => PERMISSIONS[p].group === group).map((p) => (
                <Label key={p} className="flex items-start gap-2 font-normal">
                  <Checkbox
                    checked={selected.has(p)}
                    onCheckedChange={(c) => toggle(p, c === true)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">{PERMISSIONS[p].label}</span>
                    {PERMISSIONS[p].orgWide && (
                      <span className="text-xs text-muted-foreground"> (all workplaces only)</span>
                    )}
                    <span className="block text-xs text-muted-foreground">{PERMISSIONS[p].help}</span>
                  </span>
                </Label>
              ))}
            </fieldset>
          ))}
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Where</legend>
            <RadioGroup
              value={scopeMode}
              onValueChange={(v) => setScopeMode(v as "all" | "some")}
              className="grid gap-2"
            >
              <Label className="flex items-center gap-2 font-normal">
                <RadioGroupItem value="all" /> All workplaces
              </Label>
              <Label className="flex items-center gap-2 font-normal">
                <RadioGroupItem value="some" /> Only these workplaces
              </Label>
            </RadioGroup>
            {scopeMode === "some" && (
              <div className="grid gap-1.5 pl-6">
                {workplaces.map((w) => (
                  <Label key={w.id} className="flex items-center gap-2 font-normal">
                    <Checkbox
                      checked={scopeIds.includes(w.id)}
                      onCheckedChange={(c) =>
                        setScopeIds((cur) => (c === true ? [...cur, w.id] : cur.filter((x) => x !== w.id)))
                      }
                    />
                    {w.name}
                  </Label>
                ))}
              </div>
            )}
          </fieldset>
          <FormField id="grant-reason" label="Reason" required>
            <Textarea id="grant-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          </FormField>
          {formError && (
            <p role="alert" className="text-sm text-status-flagged">
              {formError}
            </p>
          )}
          <SubmitButton type="submit" pending={pending}>
            Give selected permissions
          </SubmitButton>
        </form>
      )}

      {history.length > 0 && (
        <section aria-labelledby="history-title" className="grid gap-2">
          <h3 id="history-title" className="font-semibold">
            Revoked
          </h3>
          <ul className="divide-y rounded-xl border text-sm">
            {history.map((g) => (
              <li key={g.id} className="px-3 py-2.5">
                <p className="text-muted-foreground line-through">
                  {PERMISSIONS[g.permission].label} · {g.workplaceName}
                </p>
                <p className="text-xs text-muted-foreground">
                  Revoked by {g.revokedBy}, <TimeDisplay value={g.revokedAt!} format="date" />: {g.revokeReason}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(null)}
        title={`Revoke "${revoking ? PERMISSIONS[revoking.permission].label : ""}"?`}
        consequence="It stops working on their very next action. The grant stays in the history."
        confirmLabel="Revoke"
        destructive
        requireReason
        onConfirm={async (r) => {
          await api(`/api/admin/access/${userId}/revoke`, { body: { grantId: revoking!.id, reason: r } });
          toast.success("Permission revoked.");
          load();
          onChanged();
        }}
      />
      <ConfirmDialog
        open={superuserTarget !== null}
        onOpenChange={(o) => !o && setSuperuserTarget(null)}
        title={superuserTarget ? `Make ${user.name} a superuser?` : `Remove ${user.name}'s superuser status?`}
        consequence={
          superuserTarget
            ? "They will be able to do everything, everywhere, including changing other people's access."
            : "They keep only the individual permissions listed here."
        }
        confirmLabel={superuserTarget ? "Make superuser" : "Remove superuser"}
        destructive={!superuserTarget}
        requireReason
        onConfirm={async (r) => {
          await api(`/api/admin/access/${userId}/superuser`, { body: { value: superuserTarget, reason: r } });
          toast.success(superuserTarget ? "Superuser added." : "Superuser removed.");
          load();
          onChanged();
        }}
      />
    </div>
  );
}
