import { z } from "zod";
import { route, parseJson } from "@/server/http";
import { cancelLeave } from "@/server/services/leave";

const body = z.object({ reason: z.string() });

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { reason } = await parseJson(req, body);
  return { leave: await cancelLeave({ actor, meta }, params.id, reason) };
});
