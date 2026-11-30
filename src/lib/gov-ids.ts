/** Government and bank numbers: validated as digits, stored as digits, displayed in their official format. */
export const GOV_ID_FIELDS = {
  sss: { label: "SSS number", groups: [[10, [2, 7, 1]]], example: "34-1234567-8" },
  philhealth: { label: "PhilHealth number", groups: [[12, [2, 9, 1]]], example: "01-234567890-1" },
  pagibig: { label: "Pag-IBIG (HDMF) number", groups: [[12, [4, 4, 4]]], example: "1234-5678-9012" },
  tin: {
    label: "TIN",
    groups: [
      [9, [3, 3, 3]],
      [12, [3, 3, 3, 3]],
    ],
    example: "123-456-789-000",
  },
} as const satisfies Record<
  string,
  { label: string; groups: readonly (readonly [number, readonly number[]])[]; example: string }
>;

export type GovIdField = keyof typeof GOV_ID_FIELDS;
export type ProtectedField = GovIdField | "bank_account";
export const PROTECTED_FIELDS: ProtectedField[] = ["sss", "philhealth", "pagibig", "tin", "bank_account"];

export const PROTECTED_LABELS: Record<ProtectedField, string> = {
  sss: GOV_ID_FIELDS.sss.label,
  philhealth: GOV_ID_FIELDS.philhealth.label,
  pagibig: GOV_ID_FIELDS.pagibig.label,
  tin: GOV_ID_FIELDS.tin.label,
  bank_account: "Bank account number",
};

export const digitsOnly = (value: string) => value.replace(/\D/g, "");

/** Digits for a valid number, or an error message naming the expected format. */
export function parseProtected(
  field: ProtectedField,
  raw: string,
): { ok: true; digits: string } | { ok: false; message: string } {
  const digits = digitsOnly(raw);
  if (field === "bank_account") {
    return digits.length >= 6 && digits.length <= 20 && /^[\d\s-]+$/.test(raw.trim())
      ? { ok: true, digits }
      : { ok: false, message: "Use 6 to 20 digits." };
  }
  const def = GOV_ID_FIELDS[field];
  if (/[^\d\s-]/.test(raw.trim()) || !def.groups.some(([len]) => len === digits.length)) {
    return { ok: false, message: `Use the format ${def.example}.` };
  }
  return { ok: true, digits };
}

export function formatProtected(field: ProtectedField, digits: string): string {
  if (field === "bank_account") return digits;
  const group = GOV_ID_FIELDS[field].groups.find(([len]) => len === digits.length);
  if (!group) return digits;
  const out: string[] = [];
  let at = 0;
  for (const size of group[1]) {
    out.push(digits.slice(at, at + size));
    at += size;
  }
  return out.join("-");
}

/** Only the last four characters, the rest as dots: "••••-4567-8" style. */
export function maskProtected(digits: string | null | undefined): string | null {
  if (!digits) return null;
  return `•••• ${digits.slice(-4)}`;
}

/** ₱1,234.50 from centavos. */
export function peso(centavos: number): string {
  const sign = centavos < 0 ? "−" : "";
  const abs = Math.abs(centavos);
  return `${sign}₱${Math.floor(abs / 100).toLocaleString("en-PH")}.${String(abs % 100).padStart(2, "0")}`;
}

/** "1,250.50", "₱695", "695.5" → centavos; null if not a valid amount. */
export function parsePesos(raw: string | number): number | null {
  const text = String(raw)
    .replace(/[₱,\s]/g, "")
    .replace(/^PHP/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}
