import { z } from "zod";
import { route, parseJson } from "@/server/http";
import { revealProtected } from "@/server/services/pay-records";
import { PROTECTED_FIELDS, type ProtectedField } from "@/lib/gov-ids";

const body = z.object({ field: z.enum(PROTECTED_FIELDS as [ProtectedField, ...ProtectedField[]]) });

export const POST = route<{ userId: string }>(async (req, { actor, meta, params }) => {
  const { field } = await parseJson(req, body);
  return revealProtected({ actor, meta }, params.userId, field);
});
