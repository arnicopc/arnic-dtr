import { route, parseJson } from "@/server/http";
import { z } from "zod";
import { cancelDutyAssignment } from "@/server/services/duty";

const body = z.object({ reason: z.string() });

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { reason } = await parseJson(req, body);
  return { assignment: await cancelDutyAssignment({ actor, meta }, params.id, reason) };
});
