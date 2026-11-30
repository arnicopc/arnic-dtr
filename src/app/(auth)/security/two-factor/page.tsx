import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard } from "@/components/auth-card";
import { Skeleton } from "@/components/ui/skeleton";
import { pageActor } from "@/server/auth/page";
import { EnrolTwoFactor } from "./enrol";

export const metadata: Metadata = { title: "Set up two-factor sign-in" };

export default function Page() {
  return (
    <AuthCard
      title="Set up two-factor sign-in"
      description="Leads, managers and administrators need a second step when signing in. It takes about a minute."
    >
      <Suspense fallback={<Skeleton className="h-40 w-full" />}>
        <Content />
      </Suspense>
    </AuthCard>
  );
}

async function Content() {
  const actor = await pageActor({ skipTwoFactor: true, skipNotice: true });
  return <EnrolTwoFactor alreadyEnabled={actor.twoFactorEnabled} />;
}
