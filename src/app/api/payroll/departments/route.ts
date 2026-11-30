import { route, parseJson } from "@/server/http";
import { createDepartment, departmentSchema, listDepartments } from "@/server/services/pay-records";

export const GET = route(async () => ({ departments: await listDepartments() }));

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { department: await createDepartment({ actor, meta }, await parseJson(req, departmentSchema)) },
    { status: 201 },
  ),
);
