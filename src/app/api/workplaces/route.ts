import { route } from "@/server/http";
import { listWorkplaces } from "@/server/services/admin";

export const GET = route(async () => ({
  workplaces: (await listWorkplaces())
    .filter((w) => w.active)
    .map((w) => ({ id: w.id, name: w.name, timezone: w.timezone })),
}));
