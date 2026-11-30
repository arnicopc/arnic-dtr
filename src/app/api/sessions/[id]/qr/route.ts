import { route } from "@/server/http";
import { issueQrToken } from "@/server/services/sessions";

export const GET = route<{ id: string }>(async (_req, { actor, meta, params }) =>
  issueQrToken({ actor, meta }, params.id),
);
