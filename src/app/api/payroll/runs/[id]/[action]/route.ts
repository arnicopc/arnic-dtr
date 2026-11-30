import { z } from "zod";
import { route, parseJson } from "@/server/http";
import { fail } from "@/server/errors";
import { approveRun, cancelRun, computeRun, releaseRun, returnRun, submitRun } from "@/server/services/payroll-runs";

const reason = z.object({ reason: z.string() });

export const POST = route<{ id: string; action: string }>(async (req, { actor, meta, params }) => {
  const c = { actor, meta };
  switch (params.action) {
    case "compute":
      return { run: await computeRun(c, params.id) };
    case "submit":
      return { run: await submitRun(c, params.id) };
    case "approve":
      return { run: await approveRun(c, params.id) };
    case "release":
      return { run: await releaseRun(c, params.id) };
    case "return":
      return { run: await returnRun(c, params.id, await parseJson(req, reason)) };
    case "cancel":
      return { run: await cancelRun(c, params.id, await parseJson(req, reason)) };
    default:
      fail("NOT_FOUND", "Unknown action.");
  }
});
