import { route, parseJson } from "@/server/http";
import { z } from "zod";
import { decideGrant } from "@/server/services/temp-authority";

const body = z.object({ reason: z.string() });

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { reason } = await parseJson(req, body);
  return { grant: await decideGrant({ actor, meta }, params.id, { decision: "reject", reason }) };
});
