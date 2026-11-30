"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api } from "@/lib/api-client";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConfirmDialog, SubmitButton } from "@/components/feedback";
import { FormField } from "@/components/form-field";
import { Markdown } from "@/components/markdown";
import { TimeDisplay } from "@/components/time";
import { EmptyState } from "@/components/states";

type Notice = { version: string; publishedAt: string; bodyMd: string };

export function PrivacyView({ notices, draft }: { notices: Notice[]; draft: string }) {
  const router = useRouter();
  const [version, setVersion] = useState("");
  const [body, setBody] = useState(draft);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <form
        className="grid gap-4 rounded-2xl border bg-card p-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const local: Record<string, string> = {};
          if (!/^[A-Za-z0-9._-]{1,32}$/.test(version)) local.version = "Use a short label such as 2026-11 or v2.";
          if (body.trim().length < 50) local.bodyMd = "The notice is too short.";
          if (notices.some((n) => n.version === version)) local.version = "That version already exists.";
          setErrors(local);
          if (!Object.keys(local).length) setConfirm(true);
        }}
      >
        <h2 className="font-semibold">Publish a new version</h2>
        <FormField id="version" label="Version label" required error={errors.version}>
          <Input
            id="version"
            value={version}
            onChange={(e) => setVersion(e.target.value)}
            placeholder="2026-11"
            aria-invalid={!!errors.version}
          />
        </FormField>
        <Tabs defaultValue="edit">
          <TabsList>
            <TabsTrigger value="edit">Edit</TabsTrigger>
            <TabsTrigger value="preview">Preview</TabsTrigger>
          </TabsList>
          <TabsContent value="edit">
            <FormField
              id="bodyMd"
              label="Notice text"
              required
              error={errors.bodyMd}
              hint="Supports headings (#, ##), bullet lists (- ) and **bold**."
            >
              <Textarea
                id="bodyMd"
                rows={18}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="font-mono text-xs"
                aria-invalid={!!errors.bodyMd}
              />
            </FormField>
          </TabsContent>
          <TabsContent value="preview" className="rounded-xl border p-4">
            <Markdown source={body} />
          </TabsContent>
        </Tabs>
        <SubmitButton type="submit">Publish</SubmitButton>
      </form>

      <section aria-labelledby="versions" className="grid content-start gap-3">
        <h2 id="versions" className="font-semibold">
          Published versions
        </h2>
        {notices.length === 0 ? (
          <EmptyState
            title="None published yet"
            description="Until a notice is published, users aren't asked to accept one."
          />
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {notices.map((n, i) => (
              <li key={n.version} className="flex items-center justify-between px-4 py-3 text-sm">
                <span className="font-medium">
                  {n.version} {i === 0 && <span className="text-xs text-status-verified">(current)</span>}
                </span>
                <TimeDisplay value={n.publishedAt} format="date" className="text-muted-foreground" />
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Publish version ${version}?`}
        consequence="Every user will be asked to accept it before their next action. Published versions can't be edited."
        confirmLabel="Publish"
        onConfirm={async () => {
          await api("/api/admin/privacy-notices", { body: { version, bodyMd: body } });
          toast.success("Notice published.");
          router.refresh();
        }}
      />
    </div>
  );
}
