import { route } from "@/server/http";
import { csvResponse } from "@/server/csv-response";
import { payrollRegister, pesos, toCsv } from "@/server/services/payroll-reports";

export const GET = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const reg = await payrollRegister({ actor, meta }, params.id);
  if (new URL(req.url).searchParams.get("format") !== "csv") return reg;
  const header = [
    "EmployeeCode",
    "Name",
    "Department",
    "DaysWorked",
    "OvertimeHours",
    ...reg.columns.map((c) => c.label),
    "Gross",
    "TotalDeductions",
    "Net",
    "EmployerSSS",
    "EmployerPhilHealth",
    "EmployerPagIBIG",
  ];
  const line = (
    r:
      | (typeof reg.rows)[number]
      | (typeof reg.totals & { employeeCode: string; fullName: string; departmentName: string }),
  ) => [
    r.employeeCode,
    r.fullName,
    r.departmentName ?? "",
    r.daysWorked,
    r.overtimeHours,
    ...reg.columns.map((c) => pesos(r.amounts[c.key])),
    pesos(r.grossCentavos),
    pesos(r.deductionsCentavos),
    pesos(r.netCentavos),
    pesos(r.employerSss),
    pesos(r.employerPhilhealth),
    pesos(r.employerPagibig),
  ];
  const csv = toCsv(header, [
    ...reg.rows.map(line),
    line({ ...reg.totals, employeeCode: "TOTAL", fullName: "", departmentName: "" }),
  ]);
  return csvResponse(`payroll-register-${reg.run.startsOn}-to-${reg.run.endsOn}.csv`, csv);
});
