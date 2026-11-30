import { route } from "@/server/http";
import { csvResponse } from "@/server/csv-response";
import { pesos, taxReport, toCsv } from "@/server/services/payroll-reports";

export const GET = route(async (req, { actor, meta }) => {
  const sp = new URL(req.url).searchParams;
  const csv = sp.get("format") === "csv";
  const report = await taxReport({ actor, meta }, sp.get("month") ?? "", { fullNumbers: csv });
  if (!csv) return report;
  return csvResponse(
    `withholding-tax-${report.month}.csv`,
    toCsv(
      ["EmployeeCode", "Name", "TIN", "Gross", "Taxable", "TaxWithheld", "TaxableYearToDate", "TaxWithheldYearToDate"],
      report.rows.map((r) => [
        r.employeeCode,
        r.fullName,
        r.tin ?? "",
        pesos(r.grossCentavos),
        pesos(r.taxableCentavos),
        pesos(r.taxCentavos),
        pesos(r.ytdTaxableCentavos),
        pesos(r.ytdTaxCentavos),
      ]),
    ),
  );
});
