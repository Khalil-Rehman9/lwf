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
/** Replace anything that looks like a phone number in free text. */
export function maskPhonesInText(t: string): string { return t.replace(/\+?\d[\d\s().-]{8,}\d/g, (m) => (m.replace(/\D/g, "").length >= 10 ? maskPhone(m) : m)); }
/** Mask phone-like strings anywhere inside a JSON value. */
export function maskDeep<T>(v: T): T { return v == null ? v : (JSON.parse(maskPhonesInText(JSON.stringify(v))) as T); }
/** Structured log line; never pass phone numbers or transcripts. Only ids and codes. */
export function log(event: string, data: Record<string, string | number | boolean | null | undefined> = {}) {
  if (process.env.NODE_ENV === "test") return;
  console.log(JSON.stringify({ event, ...data }));
}
export const nowUtc = () => new Date();
