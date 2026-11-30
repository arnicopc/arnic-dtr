import { z } from "zod";
import { route, parseJson } from "@/server/http";
import { setTemplateActive } from "@/server/services/schedules";

const body = z.object({ active: z.boolean(), reason: z.string() });

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { active, reason } = await parseJson(req, body);
  return { template: await setTemplateActive({ actor, meta }, params.id, active, reason) };
});
