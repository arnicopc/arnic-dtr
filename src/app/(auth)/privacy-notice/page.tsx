import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { Markdown } from "@/components/markdown";
import { BrandMark } from "@/components/shell/mobile-shell";
import { pageActor } from "@/server/auth/page";
import { currentNotice } from "@/server/services/admin";
import { hasAcceptedCurrentNotice } from "@/server/auth/actor";
import { db } from "@/server/db";
import { AcceptNotice } from "./accept";

export const metadata: Metadata = { title: "Privacy notice" };

export default function Page() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <BrandMark className="mb-6" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Content />
      </Suspense>
    </main>
  );
}

async function Content() {
  const actor = await pageActor({ skipNotice: true });
  const notice = await currentNotice();
  if (!notice) redirect("/");
  const accepted = await hasAcceptedCurrentNotice(db, actor.id);
  return (
    <article className="rounded-2xl border bg-card p-5 sm:p-8">
      <p className="mb-4 text-xs text-muted-foreground">Version {notice.version}</p>
      <Markdown source={notice.bodyMd} />
      <div className="mt-8 border-t pt-6">
        {accepted ? (
          <p className="text-sm text-muted-foreground">You accepted this version.</p>
        ) : (
          <AcceptNotice version={notice.version} />
        )}
      </div>
    </article>
  );
}
