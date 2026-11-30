import { route } from "@/server/http";
import { endSession } from "@/server/services/sessions";

export const POST = route<{ id: string }>(async (_req, { actor, meta, params }) => {
  const row = await endSession({ actor, meta }, params.id);
  return { endedAt: row.endedAt };
});
