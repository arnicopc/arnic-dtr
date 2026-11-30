import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { listNotices } from "@/server/services/admin";
import { PRIVACY_NOTICE_DRAFT } from "@/server/privacy-notice-draft";
import { PrivacyView } from "./privacy-view";

export const metadata: Metadata = { title: "Privacy notices" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Privacy notices"
        description="Publishing a new version asks every user to read and accept it before they next record attendance. Have your Data Protection Officer review it first."
      />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  await pageActor({ allow: (a) => canAnywhere(a.access, "privacy.manage") });
  const notices = await listNotices();
  return (
    <PrivacyView
      draft={notices[0]?.bodyMd ?? PRIVACY_NOTICE_DRAFT}
      notices={notices.map((n) => ({ version: n.version, publishedAt: n.publishedAt.toISOString(), bodyMd: n.bodyMd }))}
    />
  );
}
