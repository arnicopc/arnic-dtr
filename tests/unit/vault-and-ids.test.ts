import { describe, expect, it } from "vitest";
import { open, parseDataKeys, seal, sealedKeyId } from "@/server/payroll/vault";
import { formatProtected, maskProtected, parsePesos, parseProtected, peso } from "@/lib/gov-ids";

const K1 = "p1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
const K2 = "p2:ZmVkY2JhOTg3NjU0MzIxMGZlZGNiYTk4NzY1NDMyMTA=";

describe("payroll data encryption", () => {
  it("round-trips, and never produces the same bytes twice", () => {
    const keys = parseDataKeys(K1);
    const a = seal(keys, "3412345678", "sss:user-1");
    const b = seal(keys, "3412345678", "sss:user-1");
    expect(a.equals(b)).toBe(false);
    expect(a.toString("latin1")).not.toContain("3412345678");
    expect(open(keys, a, "sss:user-1")).toBe("3412345678");
  });

  it("rotates: the first key encrypts, older keys still decrypt", () => {
    const old = seal(parseDataKeys(K1), "123456789012", "tin:u");
    const rotated = parseDataKeys(`${K2},${K1}`);
    expect(open(rotated, old, "tin:u")).toBe("123456789012");
    const fresh = seal(rotated, "123456789012", "tin:u");
    expect(sealedKeyId(fresh)).toBe("p2");
    expect(() => open(parseDataKeys(K1), fresh, "tin:u")).toThrow(/no longer configured/);
  });

  it("detects tampering and values moved to another person or field", () => {
    const keys = parseDataKeys(K1);
    const sealed = seal(keys, "3412345678", "sss:user-1");
    const flipped = Buffer.from(sealed);
    flipped[flipped.length - 1] ^= 1;
    expect(() => open(keys, flipped, "sss:user-1")).toThrow(/integrity/);
    expect(() => open(keys, sealed, "sss:user-2")).toThrow(/integrity/);
    expect(() => open(keys, sealed, "philhealth:user-1")).toThrow(/integrity/);
  });

  it("rejects malformed key lists", () => {
    expect(() => parseDataKeys("p1:short")).toThrow();
    expect(() => parseDataKeys("")).toThrow();
    expect(() => parseDataKeys("bad id:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=")).toThrow();
  });
});

describe("government numbers", () => {
  it("validates and formats each number type (spec scenarios)", () => {
    expect(parseProtected("philhealth", "01-234567890-1")).toEqual({ ok: true, digits: "012345678901" });
    expect(formatProtected("philhealth", "012345678901")).toBe("01-234567890-1");
    expect(parseProtected("sss", "34-1234567-8")).toEqual({ ok: true, digits: "3412345678" });
    expect(formatProtected("sss", "3412345678")).toBe("34-1234567-8");
    expect(parseProtected("sss", "341234567")).toEqual({ ok: false, message: "Use the format 34-1234567-8." });
    expect(parseProtected("pagibig", "1234 5678 9012")).toEqual({ ok: true, digits: "123456789012" });
    expect(parseProtected("pagibig", "12345678901").ok).toBe(false);
    expect(formatProtected("tin", "123456789")).toBe("123-456-789");
    expect(formatProtected("tin", "123456789000")).toBe("123-456-789-000");
    expect(parseProtected("tin", "123-456-78A").ok).toBe(false);
    expect(parseProtected("bank_account", "0012-3456-78")).toEqual({ ok: true, digits: "0012345678" });
    expect(parseProtected("bank_account", "123").ok).toBe(false);
  });

  it("keeps leading zeros and shows only the last four", () => {
    expect(parseProtected("philhealth", "012345678901")).toMatchObject({ digits: "012345678901" });
    expect(maskProtected("012345678901")).toBe("•••• 8901");
    expect(maskProtected(null)).toBeNull();
  });
});

describe("pesos", () => {
  it("parses and formats amounts in centavos", () => {
    expect(parsePesos("₱1,250.50")).toBe(125050);
    expect(parsePesos("695")).toBe(69500);
    expect(parsePesos("695.5")).toBe(69550);
    expect(parsePesos(720)).toBe(72000);
    expect(parsePesos("12.345")).toBeNull();
    expect(parsePesos("-5")).toBeNull();
    expect(peso(125050)).toBe("₱1,250.50");
    expect(peso(-3185)).toBe("−₱31.85");
  });
});
