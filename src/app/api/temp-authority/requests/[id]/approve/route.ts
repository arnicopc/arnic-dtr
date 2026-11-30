import { route, parseJson } from "@/server/http";
import { z } from "zod";
import { decideGrant } from "@/server/services/temp-authority";

const body = z.object({ durationMinutes: z.number().int().positive().optional() });

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { durationMinutes } = await parseJson(req, body);
  return { grant: await decideGrant({ actor, meta }, params.id, { decision: "approve", durationMinutes }) };
});
