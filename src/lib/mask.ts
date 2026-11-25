/** Calling codes seen for team phones; anything else falls back to the first two digits. */
const INTL_CC = ["84", "44", "61", "81", "82", "86", "65", "49", "33", "91", "52", "55"];
/** (310) ···-42 style masking; accepts E.164 or any US number. */
export function maskPhone(p: string | null | undefined): string {
  // Non-US E.164 (a TEST-mode team phone abroad): keep the country code and last four, e.g. +84 ···-5678.
  const raw = (p ?? "").trim(); const intl = (raw.startsWith("+") ? `+${raw.replace(/\D/g, "")}` : raw).match(/^\+(?!1\d{10}$)(\d{8,15})$/);
  if (intl) { const cc = INTL_CC.find((c) => intl[1].startsWith(c)) ?? intl[1].slice(0, 2); return `+${cc} ···-${intl[1].slice(-4)}`; }
  const d = (p ?? "").replace(/\D/g, "").slice(-10);
  if (d.length < 10) return "···";
  return `(${d.slice(0, 3)}) ···-${d.slice(6)}`;
}
export const last4 = (p: string) => p.replace(/\D/g, "").slice(-4);
