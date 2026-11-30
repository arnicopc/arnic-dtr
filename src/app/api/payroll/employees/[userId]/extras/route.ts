import { route } from "@/server/http";
import { payExtrasFor } from "@/server/services/pay-deductions";

export const GET = route<{ userId: string }>(async (_req, { actor, meta, params }) =>
  payExtrasFor({ actor, meta }, params.userId),
);
