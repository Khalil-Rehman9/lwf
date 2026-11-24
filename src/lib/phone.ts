import { parsePhoneNumberFromString } from "libphonenumber-js";
export function toE164(input: string | null | undefined, country: "US" = "US"): string | null {
  if (!input) return null;
  const p = parsePhoneNumberFromString(String(input), country);
  if (!p || !p.isValid() || p.country !== "US") return null;
  return p.number;
}
/** Exactly 10 US digits (agent tool capture). */
export function normalizeUsTen(input: string): string | null {
  const d = input.replace(/\D/g, "");
  const ten = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  return ten.length === 10 ? toE164(ten) : null;
}
