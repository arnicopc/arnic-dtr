import { route } from "@/server/http";
import { employeeStatus } from "@/server/services/views";

export const GET = route(async (_req, { actor, meta }) => employeeStatus({ actor, meta }));
