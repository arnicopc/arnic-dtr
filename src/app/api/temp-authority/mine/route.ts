import { route } from "@/server/http";
import { myTempAuthority } from "@/server/services/temp-authority";

export const GET = route(async (_req, { actor, meta }) => {
  const { pending, active } = await myTempAuthority({ actor, meta });
  return { pending, active };
});
