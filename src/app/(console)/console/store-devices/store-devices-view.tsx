"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MonitorCheck, Plus } from "lucide-react";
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
import { DataTable, type DataColumn } from "@/components/data-table";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { TimeDisplay } from "@/components/time";
import { api, ApiError } from "@/lib/api-client";
import { requestLocation } from "@/lib/geolocation";

type Device = {
  id: string;
  name: string;
  workplaceId: string;
  workplaceName: string;
  active: boolean;
  pairing: {
    pairedAt: string;
    pairedByName: string;
    computer: string;
    geoStatus: "inside" | "outside" | "unavailable";
  } | null;
  lastSession: { startedAt: string; geoStatus: "inside" | "outside" | "unavailable"; running: boolean } | null;
};

const GEO = { inside: "inside the store", outside: "outside the store", unavailable: "without a location" } as const;

type Action = { device: Device; kind: "setup" | "unpair" | "disable" | "enable" | "rename" };

export function StoreDevicesView({
  devices,
  workplaces,
}: {
  devices: Device[];
  workplaces: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [action, setAction] = useState<Action | null>(null);
  const [newName, setNewName] = useState("");

  const columns: DataColumn<Device>[] = [
    {
      id: "device",
      header: "Store device",
      cell: (d) => (
        <span>
          <span className="font-medium">{d.name}</span>
          <span className="block text-xs text-muted-foreground">{d.workplaceName}</span>
        </span>
      ),
      sortValue: (d) => `${d.workplaceName} ${d.name}`,
      searchText: (d) => `${d.name} ${d.workplaceName}`,
    },
    {
      id: "status",
      header: "Status",
      cell: (d) =>
        !d.active ? (
          <span className="text-sm text-status-flagged">Disabled</span>
        ) : d.pairing ? (
          <span className="text-sm">
            Set up on {d.pairing.computer}
            <span className="block text-xs text-muted-foreground">
              <TimeDisplay value={d.pairing.pairedAt} format="date" /> by {d.pairing.pairedByName},{" "}
              {GEO[d.pairing.geoStatus]}
            </span>
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">Not set up yet</span>
        ),
    },
    {
      id: "session",
      header: "QR code",
      cell: (d) =>
        d.lastSession ? (
          <span className="text-sm">
            {d.lastSession.running ? "Running" : "Stopped"}
            <span className="block text-xs text-muted-foreground">
              Last started <TimeDisplay value={d.lastSession.startedAt} format="datetime" />,{" "}
              {GEO[d.lastSession.geoStatus]}
            </span>
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">Never started</span>
        ),
    },
    {
      id: "actions",
      header: "Actions",
      hideLabelOnCard: true,
      className: "text-right",
      cell: (d) => (
        <span className="flex flex-wrap justify-end gap-1">
          {d.active && (
            <Button size="sm" onClick={() => setAction({ device: d, kind: "setup" })}>
              <MonitorCheck /> Set up this computer
            </Button>
          )}
          {d.active && d.pairing && (
            <Button size="sm" variant="outline" onClick={() => setAction({ device: d, kind: "unpair" })}>
              Unpair
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setNewName(d.name);
              setAction({ device: d, kind: "rename" });
            }}
          >
            Rename
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAction({ device: d, kind: d.active ? "disable" : "enable" })}
          >
            {d.active ? "Disable" : "Enable"}
          </Button>
        </span>
      ),
    },
  ];

  const a = action;
  const copy: Record<Action["kind"], { title: string; consequence: string; confirm: string }> = {
    setup: {
      title: `Set up this computer as “${a?.device.name ?? ""}”?`,
      consequence:
        "Do this on the store's own computer, in the store. This browser will show the store QR code from now on, and you will be signed out here. Any other computer set up for this device stops working.",
      confirm: "Set up this computer",
    },
    unpair: {
      title: `Unpair “${a?.device.name ?? ""}”?`,
      consequence: "Its computer stops showing the QR code straight away. You can set up a computer again later.",
      confirm: "Unpair",
    },
    disable: {
      title: `Disable “${a?.device.name ?? ""}”?`,
      consequence:
        "Its QR code stops straight away and it can't be set up until enabled again. Use this for a lost or stolen computer.",
      confirm: "Disable",
    },
    enable: {
      title: `Enable “${a?.device.name ?? ""}”?`,
      consequence: "You will then need to set up the store's computer again.",
      confirm: "Enable",
    },
    rename: {
      title: "Rename store device",
      consequence: "Records keep showing the device by its name.",
      confirm: "Save",
    },
  };

  return (
    <>
      <div className="flex justify-end">
        <Button onClick={() => setCreating(true)} disabled={!workplaces.length}>
          <Plus /> New store device
        </Button>
      </div>
      <DataTable
        data={devices}
        columns={columns}
        getRowId={(d) => d.id}
        searchPlaceholder="Search device or workplace"
        emptyTitle="No store devices"
        emptyDescription="Create one for a store where only one person works at a time."
        initialSort={{ id: "device", desc: false }}
      />
      <CreateDevice
        open={creating}
        onOpenChange={setCreating}
        workplaces={workplaces}
        onDone={() => {
          setCreating(false);
          router.refresh();
        }}
      />
      {a && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setAction(null)}
          title={copy[a.kind].title}
          consequence={copy[a.kind].consequence}
          confirmLabel={copy[a.kind].confirm}
          destructive={a.kind === "disable" || a.kind === "unpair"}
          requireReason={a.kind === "unpair" || a.kind === "disable" || a.kind === "enable"}
          onConfirm={async (reason) => {
            const id = a.device.id;
            if (a.kind === "setup") {
              const loc = await requestLocation(8000);
              const res = await api<{ next: string }>(`/api/store-devices/${id}/pair`, {
                body: { location: loc.status === "ok" ? loc.location : null },
              });
              window.location.href = res.next;
              return;
            }
            if (a.kind === "rename") {
              await api(`/api/store-devices/${id}/rename`, { body: { name: newName } });
              toast.success("Renamed.");
            } else {
              await api(`/api/store-devices/${id}/${a.kind}`, { body: { reason } });
              toast.success(
                a.kind === "unpair"
                  ? "Unpaired."
                  : a.kind === "disable"
                    ? "Store device disabled."
                    : "Store device enabled.",
              );
            }
            setAction(null);
            router.refresh();
          }}
        >
          {a.kind === "rename" && (
            <FormField id="store-device-name" label="Name" required>
              <Input
                id="store-device-name"
                value={newName}
                maxLength={80}
                onChange={(e) => setNewName(e.target.value)}
              />
            </FormField>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

function CreateDevice({
  open,
  onOpenChange,
  workplaces,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workplaces: { id: string; name: string }[];
  onDone: () => void;
}) {
  const [workplaceId, setWorkplaceId] = useState(workplaces[0]?.id ?? "");
  const [name, setName] = useState("Store laptop");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api("/api/store-devices", { body: { workplaceId, name } });
      toast.success("Store device created. Now set up the store's computer.");
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't create the store device.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>New store device</DialogTitle>
            <DialogDescription>
              Then sign in on the store&apos;s computer, in the store, and choose <strong>Set up this computer</strong>.
            </DialogDescription>
          </DialogHeader>
          <FormField id="new-store-workplace" label="Workplace" required>
            <Select value={workplaceId} onValueChange={setWorkplaceId}>
              <SelectTrigger id="new-store-workplace" className="w-full">
                <SelectValue placeholder="Choose a workplace" />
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
          <FormField id="new-store-name" label="Name" required>
            <Input id="new-store-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </FormField>
          {error && (
            <p role="alert" className="text-sm text-status-flagged">
              {error}
            </p>
          )}
          <DialogFooter>
            <SubmitButton type="submit" pending={pending} disabled={!workplaceId || name.trim().length < 2}>
              Create
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
