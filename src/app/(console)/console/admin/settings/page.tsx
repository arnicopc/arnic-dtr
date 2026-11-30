import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/states";
import { pageActor } from "@/server/auth/page";
import { canAnywhere } from "@/server/access";
import { db } from "@/server/db";
import { getSettings, isPayrollSetting, SETTING_DEFINITIONS, type SettingKey } from "@/server/settings";
import { SettingsView } from "./settings-view";

export const metadata: Metadata = { title: "Settings" };

export default function Page() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Settings" description="Every change needs a reason and is recorded in the audit log." />
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
        <Content />
      </Suspense>
    </div>
  );
}

async function Content() {
  await pageActor({ allow: (a) => canAnywhere(a.access, "settings.manage") });
  const values = await getSettings(db);
  return (
    <SettingsView
      settings={(Object.keys(SETTING_DEFINITIONS) as SettingKey[])
        .filter((key) => !isPayrollSetting(key))
        .map((key) => ({
          key,
          label: SETTING_DEFINITIONS[key].label,
          value: values[key],
          defaultValue: SETTING_DEFINITIONS[key].default,
        }))}
    />
  );
}
