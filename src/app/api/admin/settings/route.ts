import { route } from "@/server/http";
import { db } from "@/server/db";
import { assertCan } from "@/server/access";
import { getSettings, isPayrollSetting, SETTING_DEFINITIONS } from "@/server/settings";

export const GET = route(async (_req, { actor }) => {
  await assertCan(db, actor.id, "settings.manage");
  const values = await getSettings(db);
  return {
    settings: Object.entries(SETTING_DEFINITIONS)
      .filter(([key]) => !isPayrollSetting(key))
      .map(([key, def]) => ({
        key,
        label: def.label,
        value: values[key as keyof typeof values],
        default: def.default,
      })),
  };
});
