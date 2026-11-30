"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api } from "@/lib/api-client";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/feedback";
import { FormField } from "@/components/form-field";

type Setting = { key: string; label: string; value: number | null; defaultValue: number | null };

export function SettingsView({ settings }: { settings: Setting[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Setting | null>(null);
  const [value, setValue] = useState("");

  return (
    <>
      <ul className="divide-y rounded-2xl border bg-card">
        {settings.map((s) => (
          <li key={s.key} className="flex items-center gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{s.label}</p>
              <p className="text-xs text-muted-foreground">
                {s.key} · default {s.defaultValue ?? "not set"}
              </p>
            </div>
            <span className="text-lg font-semibold tabular">{s.value ?? "–"}</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Change ${s.label}`}
              onClick={() => {
                setValue(s.value == null ? "" : String(s.value));
                setEditing(s);
              }}
            >
              <Pencil />
            </Button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        title={`Change ${editing?.label ?? ""}`}
        consequence="Takes effect for new actions straight away. Existing records are not changed."
        confirmLabel="Save setting"
        requireReason
        onConfirm={async (reason) => {
          const parsed = value.trim() === "" ? null : Number(value);
          await api(`/api/admin/settings/${editing!.key}`, { method: "PUT", body: { value: parsed, reason } });
          toast.success("Setting saved.");
          router.refresh();
        }}
      >
        <FormField id="setting-value" label="New value">
          <Input id="setting-value" type="number" value={value} onChange={(e) => setValue(e.target.value)} />
        </FormField>
      </ConfirmDialog>
    </>
  );
}
