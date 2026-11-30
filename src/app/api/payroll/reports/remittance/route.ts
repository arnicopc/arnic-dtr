import { route } from "@/server/http";
import { csvResponse } from "@/server/csv-response";
import { pesos, remittanceReport, toCsv } from "@/server/services/payroll-reports";

export const GET = route(async (req, { actor, meta }) => {
  const sp = new URL(req.url).searchParams;
  const csv = sp.get("format") === "csv";
  const report = await remittanceReport({ actor, meta }, sp.get("month") ?? "", { fullNumbers: csv });
  if (!csv) return report;
  return csvResponse(
    `contributions-${report.month}.csv`,
    toCsv(
      [
        "EmployeeCode",
        "Name",
        "SSSNumber",
        "SSSEmployee",
        "SSSEmployer",
        "SSSEC",
        "PhilHealthNumber",
        "PhilHealthEmployee",
        "PhilHealthEmployer",
        "PagIBIGNumber",
        "PagIBIGEmployee",
        "PagIBIGEmployer",
        "Compensation",
      ],
      report.rows.map((r) => [
        r.employeeCode,
        r.fullName,
        r.numbers?.sss ?? "",
        pesos(r.sssEe),
        pesos(r.sssEr),
        pesos(r.sssEc),
        r.numbers?.philhealth ?? "",
        pesos(r.philhealthEe),
        pesos(r.philhealthEr),
        r.numbers?.pagibig ?? "",
        pesos(r.pagibigEe),
        pesos(r.pagibigEr),
        pesos(r.compensationCentavos),
      ]),
    ),
  );
});
