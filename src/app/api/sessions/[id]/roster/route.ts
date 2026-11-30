import { route } from "@/server/http";
import { sessionRoster } from "@/server/services/views";

export const GET = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const since = new URL(req.url).searchParams.get("since");
  const sinceDate = since ? new Date(since) : undefined;
  return sessionRoster({ actor, meta }, params.id, sinceDate && !isNaN(sinceDate.getTime()) ? sinceDate : undefined);
});
