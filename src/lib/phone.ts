import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";
import { env } from "./env";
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

/** Countries whose numbers may receive TEST-mode calls (team phones). LIVE stays US-only. Override with TEST_DIAL_COUNTRIES="US,VN,...". */
export const testDialCountries = (): CountryCode[] => (env("TEST_DIAL_COUNTRIES") ?? "US,VN").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean) as CountryCode[];
/**
 * Number typed by a tester or listed as a team test phone. A valid US number, or a valid number of an allowed test country
 * (typed with + and country code, or in that country's national format such as 0375... for Vietnam). Returns E.164 or null.
 */
export function toE164Test(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = String(input).trim();
  const us = toE164(s); if (us) return us;
  for (const c of testDialCountries()) {
    const p = parsePhoneNumberFromString(s, c);
    if (p?.isValid() && p.country && testDialCountries().includes(p.country)) return p.number;
  }
  return null;
}
export const isUsNumber = (e164: string) => toE164(e164) !== null;
