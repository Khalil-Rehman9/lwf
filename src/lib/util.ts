import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { maskPhone } from "./mask";

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const hmacHex = (secret: string, data: string) => createHmac("sha256", secret).update(data).digest("hex");
/** Deterministic JSON (sorted keys) for idempotency hashes. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(",")}}`;
}
export function safeEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const ha = createHash("sha256").update(a).digest(); const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}
/** Stable small non-negative integer from a string. */
export function hashInt(s: string): number { return createHash("sha256").update(s).digest().readUInt32BE(0); }
const DIGIT_WORDS = "zero|oh|one|two|three|four|five|six|seven|eight|nine";
const SPOKEN_DIGITS = new RegExp(`\\b(?:(?:${DIGIT_WORDS})[\\s,.-]+){6,}(?:${DIGIT_WORDS})\\b`, "gi");
/** UUIDs are matched first only so their digit groups are left alone. */
const NUMBER_RUN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{3}\/\d{3}\/\d{4}|[+(]*\d[\d\s().-]{5,}\d/gi;
const DATE_LIKE = /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/;
/** Replace anything that looks like a phone number in free text: digit runs of 7 or more (any common separator), numbers read out as words, and country-aware masks. Under 10 digits nothing useful can be kept, so the run becomes "···". */
export function maskPhonesInText(t: string): string {
  return t.replace(SPOKEN_DIGITS, "···").replace(NUMBER_RUN, (m) => {
    if (m.includes("-") && /^[0-9a-f]{8}-/i.test(m) && m.length === 36) return m;
    const digits = m.replace(/\D/g, "").length;
    if (digits < 7 || DATE_LIKE.test(m)) return m;
    return digits >= 10 ? maskPhone(m) : "···";
  });
}
/** Mask phone-like strings anywhere inside a JSON value. */
export function maskDeep<T>(v: T): T { return v == null ? v : (JSON.parse(maskPhonesInText(JSON.stringify(v))) as T); }
/** Structured log line; never pass phone numbers or transcripts. Only ids and codes. */
export function log(event: string, data: Record<string, string | number | boolean | null | undefined> = {}) {
  if (process.env.NODE_ENV === "test") return;
  console.log(JSON.stringify({ event, ...data }));
}
export const nowUtc = () => new Date();
