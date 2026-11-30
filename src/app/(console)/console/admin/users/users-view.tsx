"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { KeyRound, Plus, Upload } from "lucide-react";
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
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { DataTable, type DataColumn } from "@/components/data-table";
import { SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { PageHeader } from "@/components/states";
import { StatusBadge } from "@/components/status-badge";
import { PersonAvatar } from "@/components/person-avatar";
import { api, ApiError } from "@/lib/api-client";
import { AccessPanel } from "./access-panel";
import { PhonePanel } from "@/components/phone-panel";

type Role = "employee" | "manager" | "admin";
type UserRow = {
  id: string;
  username: string | null;
  name: string;
  email: string;
  role: Role;
  isSuperuser: boolean;
  isLeadEligible: boolean;
  tempVerifierEligible: boolean;
  homeWorkplaceId: string | null;
  active: boolean;
  twoFactorEnabled: boolean;
  activeGrants: number;
  createdAt: string;
};
type Workplace = { id: string; name: string };

const ROLE_LABEL: Record<Role, string> = { employee: "Employee", manager: "Manager", admin: "Administrator" };

export function UsersView({
  users,
  workplaces,
  currentUserId,
}: {
  users: UserRow[];
  workplaces: Workplace[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const wpName = (id: string | null) => workplaces.find((w) => w.id === id)?.name ?? "–";

  const columns: DataColumn<UserRow>[] = [
    {
      id: "name",
      header: "Name",
      cell: (u) => (
        <span className="flex items-center gap-2">
          <PersonAvatar userId={u.id} name={u.name} className="size-8" />
          <span>
            <span className="font-medium">{u.name}</span>
            <span className="block text-xs text-muted-foreground">{u.username}</span>
          </span>
        </span>
      ),
      sortValue: (u) => u.name,
      searchText: (u) => `${u.name} ${u.username ?? ""}`,
    },
    {
      id: "role",
      header: "Title",
      cell: (u) => (
        <span className="flex flex-wrap gap-1">
          {ROLE_LABEL[u.role]}
          {u.isLeadEligible && <StatusBadge status="lead" label="Lead" />}
        </span>
      ),
      sortValue: (u) => u.role,
      searchText: (u) => ROLE_LABEL[u.role],
    },
    {
      id: "access",
      header: "Access",
      cell: (u) =>
        u.isSuperuser ? (
          <StatusBadge status="corrected" label="Superuser" />
        ) : u.activeGrants > 0 ? (
          <span>
            {u.activeGrants} permission{u.activeGrants === 1 ? "" : "s"}
          </span>
        ) : (
          <span className="text-muted-foreground">Own attendance only</span>
        ),
      sortValue: (u) => (u.isSuperuser ? 1000 : u.activeGrants),
    },
    {
      id: "workplace",
      header: "Home workplace",
      cell: (u) => wpName(u.homeWorkplaceId),
      sortValue: (u) => wpName(u.homeWorkplaceId),
    },
    {
      id: "security",
      header: "Two-factor",
      cell: (u) =>
        u.twoFactorEnabled ? (
          <StatusBadge status="verified" label="On" />
        ) : u.isSuperuser || u.activeGrants > 0 || u.isLeadEligible || u.role !== "employee" ? (
          <StatusBadge status="unverified" label="Required, not set up" />
        ) : (
          <span className="text-muted-foreground">Optional</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      cell: (u) =>
        u.active ? (
          <StatusBadge status="approved" label="Active" />
        ) : (
          <StatusBadge status="voided" label="Deactivated" />
        ),
      sortValue: (u) => (u.active ? 1 : 0),
    },
  ];

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Users"
        description="Accounts and what each person can do. Users are deactivated, never deleted, so their history stays intact."
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/console/admin/access">
                <KeyRound /> Who has access
              </Link>
            </Button>
            <Button onClick={() => setCreating(true)}>
              <Plus /> New user
            </Button>
          </>
        }
      />
      <DataTable
        data={users}
        columns={columns}
        getRowId={(u) => u.id}
        onRowClick={setEditing}
        searchPlaceholder="Search name, number or title"
        initialSort={{ id: "name", desc: false }}
      />
      <CreateUser open={creating} onOpenChange={setCreating} workplaces={workplaces} onDone={() => router.refresh()} />
      <Sheet open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          {editing && (
            <>
              <SheetHeader>
                <SheetTitle>{editing.name}</SheetTitle>
                <SheetDescription>{editing.username}</SheetDescription>
              </SheetHeader>
              <Tabs defaultValue="profile" className="px-4 pb-6">
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="profile">Profile</TabsTrigger>
                  <TabsTrigger value="access">Access</TabsTrigger>
                  <TabsTrigger value="phone">Phone</TabsTrigger>
                </TabsList>
                <TabsContent value="profile" className="pt-4">
                  <EditUser
                    key={editing.id}
                    user={editing}
                    workplaces={workplaces}
                    isSelf={editing.id === currentUserId}
                    onDone={() => {
                      setEditing(null);
                      router.refresh();
                    }}
                  />
                </TabsContent>
                <TabsContent value="access" className="pt-4">
                  <AccessPanel
                    key={editing.id}
                    userId={editing.id}
                    workplaces={workplaces}
                    onChanged={() => router.refresh()}
                  />
                </TabsContent>
                <TabsContent value="phone" className="pt-4">
                  <PhonePanel key={editing.id} userId={editing.id} name={editing.name} />
                </TabsContent>
              </Tabs>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function ProfileFields({
  role,
  setRole,
  lead,
  setLead,
  temp,
  setTemp,
  home,
  setHome,
  workplaces,
}: {
  role: Role;
  setRole: (r: Role) => void;
  lead: boolean;
  setLead: (v: boolean) => void;
  temp: boolean;
  setTemp: (v: boolean) => void;
  home: string;
  setHome: (v: string) => void;
  workplaces: Workplace[];
}) {
  return (
    <>
      <FormField id="role" label="Title" hint="Shown next to their name. What they can do is set on the Access tab.">
        <Select value={role} onValueChange={(v) => setRole(v as Role)}>
          <SelectTrigger id="role" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
              <SelectItem key={r} value={r}>
                {ROLE_LABEL[r]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <FormField id="home" label="Home workplace">
        <Select value={home || "none"} onValueChange={(v) => setHome(v === "none" ? "" : v)}>
          <SelectTrigger id="home" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">None</SelectItem>
            {workplaces.map((w) => (
              <SelectItem key={w.id} value={w.id}>
                {w.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      {role !== "admin" && (
        <Label className="flex items-center justify-between gap-3 rounded-lg border p-3 font-normal">
          <span>
            Can be Lead on Duty
            <span className="block text-xs text-muted-foreground">Requires two-factor sign-in.</span>
          </span>
          <Switch checked={lead} onCheckedChange={setLead} />
        </Label>
      )}
      <Label className="flex items-center justify-between gap-3 rounded-lg border p-3 font-normal">
        <span>
          Can be a temporary verifier
          <span className="block text-xs text-muted-foreground">Only after approval by a lead or manager.</span>
        </span>
        <Switch checked={temp} onCheckedChange={setTemp} />
      </Label>
    </>
  );
}

function CreateUser({
  open,
  onOpenChange,
  workplaces,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  workplaces: Workplace[];
  onDone: () => void;
}) {
  const [role, setRole] = useState<Role>("employee");
  const [lead, setLead] = useState(false);
  const [temp, setTemp] = useState(true);
  const [home, setHome] = useState(workplaces[0]?.id ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setPending(true);
    setErrors({});
    try {
      await api("/api/admin/users", {
        body: {
          username: String(f.get("username") ?? "").trim(),
          name: String(f.get("name") ?? "").trim(),
          email: String(f.get("email") ?? "").trim() || undefined,
          password: String(f.get("password") ?? ""),
          role,
          isLeadEligible: role !== "admin" && lead,
          tempVerifierEligible: temp,
          homeWorkplaceId: home || null,
        },
      });
      toast.success("User created. Open them to give access if needed.");
      onOpenChange(false);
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>New user</DialogTitle>
            <DialogDescription>
              Share the temporary password privately. Give managers and executives their permissions on the Access tab
              afterwards.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="username" label="Employee number" required error={errors.username}>
              <Input id="username" name="username" autoCapitalize="none" aria-invalid={!!errors.username} />
            </FormField>
            <FormField id="name" label="Full name" required error={errors.name}>
              <Input id="name" name="name" aria-invalid={!!errors.name} />
            </FormField>
          </div>
          <FormField id="email" label="Email" hint="Optional." error={errors.email}>
            <Input id="email" name="email" type="email" aria-invalid={!!errors.email} />
          </FormField>
          <FormField
            id="password"
            label="Temporary password"
            required
            hint="At least 10 characters."
            error={errors.password}
          >
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              aria-invalid={!!errors.password}
            />
          </FormField>
          <ProfileFields {...{ role, setRole, lead, setLead, temp, setTemp, home, setHome, workplaces }} />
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
              Create user
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditUser({
  user,
  workplaces,
  isSelf,
  onDone,
}: {
  user: UserRow;
  workplaces: Workplace[];
  isSelf: boolean;
  onDone: () => void;
}) {
  const [name, setName] = useState(user.name);
  const [role, setRole] = useState<Role>(user.role);
  const [lead, setLead] = useState(user.isLeadEligible);
  const [temp, setTemp] = useState(user.tempVerifierEligible);
  const [home, setHome] = useState(user.homeWorkplaceId ?? "");
  const [active, setActive] = useState(user.active);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [uploading, setUploading] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setErrors({ reason: "A reason is required." });
      return;
    }
    setPending(true);
    try {
      await api(`/api/admin/users/${user.id}`, {
        method: "PATCH",
        body: {
          name,
          role,
          isLeadEligible: role !== "admin" && lead,
          tempVerifierEligible: temp,
          homeWorkplaceId: home || null,
          active,
          reason: reason.trim(),
        },
      });
      toast.success(active ? "Saved." : "User deactivated and signed out.");
      onDone();
    } catch (err) {
      setPending(false);
      setErrors(
        err instanceof ApiError ? { ...err.fieldErrors(), form: err.message } : { form: "Something went wrong." },
      );
    }
  }

  async function upload(file: File) {
    setUploading(true);
    const form = new FormData();
    form.set("photo", file);
    const res = await fetch(`/api/admin/users/${user.id}/photo`, { method: "PUT", body: form });
    setUploading(false);
    if (res.ok) toast.success("Photo updated.");
    else toast.error(((await res.json()) as { error?: { message?: string } }).error?.message ?? "Upload failed.");
  }

  return (
    <form onSubmit={save} className="grid gap-4" noValidate>
      <div className="flex items-center gap-3">
        <PersonAvatar userId={user.id} name={user.name} className="size-14" />
        <Label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium hover:bg-muted">
          <Upload aria-hidden className="size-4" />
          {uploading ? "Uploading…" : "Upload photo"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])}
          />
        </Label>
        <span className="text-xs text-muted-foreground">JPEG/PNG, up to 200 KB</span>
      </div>
      <FormField id="edit-name" label="Full name" required error={errors.name}>
        <Input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} />
      </FormField>
      <ProfileFields {...{ role, setRole, lead, setLead, temp, setTemp, home, setHome, workplaces }} />
      <Label className="flex items-center justify-between gap-3 rounded-lg border p-3 font-normal">
        <span>
          Active
          <span className="block text-xs text-muted-foreground">
            Deactivating signs them out immediately. History is kept.
          </span>
        </span>
        <Switch checked={active} onCheckedChange={setActive} disabled={isSelf} />
      </Label>
      <FormField id="edit-reason" label="Reason for change" required error={errors.reason}>
        <Textarea
          id="edit-reason"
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
      <SubmitButton type="submit" pending={pending}>
        Save changes
      </SubmitButton>
    </form>
  );
}
