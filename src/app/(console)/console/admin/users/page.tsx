import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { listUsers, listWorkplaces } from "@/server/services/admin";
import { UsersView } from "./users-view";

export const metadata: Metadata = { title: "Users" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  const actor = await pageActor({ allow: (a) => canAnywhere(a.access, "users.manage") });
  const [users, workplaces] = await Promise.all([listUsers({ actor }), listWorkplaces()]);
  return (
    <UsersView
      currentUserId={actor.id}
      workplaces={workplaces.map((w) => ({ id: w.id, name: w.name }))}
      users={users.map((u) => ({ ...u, createdAt: u.createdAt.toISOString() }))}
    />
  );
}
