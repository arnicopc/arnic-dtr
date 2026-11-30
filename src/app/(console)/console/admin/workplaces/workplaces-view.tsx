"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LocateFixed, Plus } from "lucide-react";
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
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { PageHeader } from "@/components/states";
import { StatusBadge } from "@/components/status-badge";
import { api, ApiError } from "@/lib/api-client";
import { requestLocation } from "@/lib/geolocation";

type Row = {
  id: string;
  name: string;
  timezone: string;
  latitude: number;
  longitude: number;
  geofenceRadiusM: number;
  active: boolean;
};

export function WorkplacesView({ rows }: { rows: Row[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Row | "new" | null>(null);

  const columns: DataColumn<Row>[] = [
    {
      id: "name",
      header: "Name",
      cell: (w) => <span className="font-medium">{w.name}</span>,
      sortValue: (w) => w.name,
      searchText: (w) => w.name,
    },
    { id: "tz", header: "Timezone", cell: (w) => w.timezone, sortValue: (w) => w.timezone },
    {
      id: "loc",
      header: "Location",
      cell: (w) => (
        <span className="font-mono text-xs">
          {w.latitude.toFixed(5)}, {w.longitude.toFixed(5)}
        </span>
      ),
    },
    { id: "radius", header: "Geofence", cell: (w) => `${w.geofenceRadiusM} m`, sortValue: (w) => w.geofenceRadiusM },
    {
      id: "status",
      header: "Status",
      cell: (w) =>
        w.active ? <StatusBadge status="approved" label="Active" /> : <StatusBadge status="voided" label="Inactive" />,
    },
  ];

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Workplaces"
        description="Each workplace has a location and geofence. Being outside it never blocks attendance; it flags it for review."
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus /> New workplace
          </Button>
        }
      />
      <DataTable
        data={rows}
        columns={columns}
        getRowId={(w) => w.id}
        onRowClick={setEditing}
        searchPlaceholder="Search workplaces"
        initialSort={{ id: "name", desc: false }}
      />
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-md">
          {editing && (
            <WorkplaceForm
              key={editing === "new" ? "new" : editing.id}
              row={editing === "new" ? null : editing}
              onDone={() => {
                setEditing(null);
                router.refresh();
              }}
              onCancel={() => setEditing(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function WorkplaceForm({ row, onDone, onCancel }: { row: Row | null; onDone: () => void; onCancel: () => void }) {
  const zones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);
  const [name, setName] = useState(row?.name ?? "");
  const [timezone, setTimezone] = useState(row?.timezone ?? "Asia/Manila");
  const [lat, setLat] = useState(row ? String(row.latitude) : "");
  const [lng, setLng] = useState(row ? String(row.longitude) : "");
  const [radius, setRadius] = useState(String(row?.geofenceRadiusM ?? 100));
  const [active, setActive] = useState(row?.active ?? true);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function fillFromDevice() {
    const res = await requestLocation(10000);
    if (res.status === "ok") {
      setLat(res.location.lat.toFixed(6));
      setLng(res.location.lng.toFixed(6));
      toast.info(`Location set (accuracy about ${res.location.accuracy} m).`);
    } else toast.error("Couldn't read this device's location.");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (name.trim().length < 2) local.name = "Enter a name.";
    if (!Number.isFinite(Number(lat)) || lat === "") local.latitude = "Enter a latitude.";
    if (!Number.isFinite(Number(lng)) || lng === "") local.longitude = "Enter a longitude.";
    if (row && reason.trim().length < 3) local.reason = "A reason is required.";
    setErrors(local);
    if (Object.keys(local).length) return;
    setPending(true);
    const body = {
      name: name.trim(),
      timezone,
      latitude: Number(lat),
      longitude: Number(lng),
      geofenceRadiusM: Number(radius),
      active,
    };
    try {
      if (row)
        await api(`/api/admin/workplaces/${row.id}`, { method: "PATCH", body: { ...body, reason: reason.trim() } });
      else await api("/api/admin/workplaces", { body });
      toast.success("Workplace saved.");
      onDone();
    } catch (err) {
      setPending(false);
      setErrors(
        err instanceof ApiError ? { ...err.fieldErrors(), form: err.message } : { form: "Something went wrong." },
      );
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>{row ? "Edit workplace" : "New workplace"}</DialogTitle>
        <DialogDescription>
          Stand at the workplace and use “This device’s location” for the most accurate point.
        </DialogDescription>
      </DialogHeader>
      <FormField id="wp-name" label="Name" required error={errors.name}>
        <Input id="wp-name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name} />
      </FormField>
      <FormField id="wp-tz" label="Timezone" required>
        <Select value={timezone} onValueChange={setTimezone}>
          <SelectTrigger id="wp-tz" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            {zones.map((z) => (
              <SelectItem key={z} value={z}>
                {z}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="wp-lat" label="Latitude" required error={errors.latitude}>
          <Input
            id="wp-lat"
            inputMode="decimal"
            value={lat}
            onChange={(e) => setLat(e.target.value)}
            aria-invalid={!!errors.latitude}
          />
        </FormField>
        <FormField id="wp-lng" label="Longitude" required error={errors.longitude}>
          <Input
            id="wp-lng"
            inputMode="decimal"
            value={lng}
            onChange={(e) => setLng(e.target.value)}
            aria-invalid={!!errors.longitude}
          />
        </FormField>
      </div>
      <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => void fillFromDevice()}>
        <LocateFixed /> This device&apos;s location
      </Button>
      <FormField
        id="wp-radius"
        label="Geofence radius (metres)"
        required
        hint="Default 100 m. Indoors, GPS can drift; tune during the pilot."
      >
        <Input
          id="wp-radius"
          type="number"
          min={10}
          max={5000}
          step={10}
          value={radius}
          onChange={(e) => setRadius(e.target.value)}
        />
      </FormField>
      <Label className="flex items-center justify-between gap-3 rounded-lg border p-3 font-normal">
        Active
        <Switch checked={active} onCheckedChange={setActive} />
      </Label>
      {row && (
        <FormField id="wp-reason" label="Reason for change" required error={errors.reason}>
          <Textarea
            id="wp-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-invalid={!!errors.reason}
          />
        </FormField>
      )}
      {errors.form && (
        <p role="alert" className="text-sm text-status-flagged">
          {errors.form}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <SubmitButton type="submit" pending={pending}>
          Save
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}
