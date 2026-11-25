/* eslint-disable @typescript-eslint/no-explicit-any -- untyped third-party JSON payloads are narrowed field by field */
import twilio from "twilio";
import { sha256 } from "./util";
import { env } from "./env";

/** Twilio access behind one interface. MOCK_PROVIDERS=true returns a deterministic fake (signature validation stays real). */
export type CallInfo = { status: string; durationSec: number | null; answeredBy?: string | null };
export type SmsSendResult = { sid: string; status: "queued" | "sent" };
export interface TwilioClient {
  fetchCall(sid: string): Promise<CallInfo | null>;
  sendSms(r: { to: string; body: string; statusCallback: string; idempotencyKey: string }): Promise<SmsSendResult>;
  lookupLineType(e164: string): Promise<"cell" | "landline" | "unknown">;
  /** Hang up a live call (Floor "End"). Twilio sends the usual status callback afterwards. */
  endCall(sid: string): Promise<void>;
}
const authToken = () => env("TWILIO_AUTH_TOKEN") ?? "";

export const publicUrl = (path: string) => `${(env("APP_BASE_URL") ?? "").replace(/\/$/, "")}${path}`;

/** Validate X-Twilio-Signature against the exact public URL (APP_BASE_URL, not the request host). Fails closed. */
export function validateTwilioSignature(path: string, params: Record<string, string>, signature: string | null): boolean {
  const token = authToken();
  if (!token || !signature || !env("APP_BASE_URL")) return false;
  try { return twilio.validateRequest(token, signature, publicUrl(path), params); } catch { return false; }
}
export const signTwilio = (path: string, params: Record<string, string>) => twilio.getExpectedTwilioSignature(authToken(), publicUrl(path), params);

class RealTwilio implements TwilioClient {
  private c = twilio(env("TWILIO_ACCOUNT_SID")!, env("TWILIO_AUTH_TOKEN")!);
  async fetchCall(sid: string) {
    try { const c = await this.c.calls(sid).fetch(); return { status: c.status, durationSec: c.duration ? Number(c.duration) : null, answeredBy: (c as unknown as { answeredBy?: string }).answeredBy ?? null }; } catch { return null; }
  }
  async sendSms(r: { to: string; body: string; statusCallback: string }) {
    const sid = env("TWILIO_MESSAGING_SERVICE_SID");
    if (!sid) throw new Error("TWILIO_MESSAGING_SERVICE_SID missing");
    const m = await this.c.messages.create({ to: r.to, body: r.body, messagingServiceSid: sid, statusCallback: r.statusCallback });
    return { sid: m.sid, status: m.status === "sent" ? ("sent" as const) : ("queued" as const) };
  }
  async lookupLineType(e164: string) {
    try { const r = await this.c.lookups.v2.phoneNumbers(e164).fetch({ fields: "line_type_intelligence" }); const t = (r.lineTypeIntelligence as { type?: string } | null)?.type; return t === "mobile" ? "cell" : t === "landline" ? "landline" : "unknown"; } catch { return "unknown"; }
  }
  async endCall(sid: string) { await this.c.calls(sid).update({ status: "completed" }); }
}
export class MockTwilio implements TwilioClient {
  calls = new Map<string, CallInfo>(); sent: { to: string; body: string; sid: string }[] = []; ended: string[] = [];
  reset() { this.calls.clear(); this.sent = []; this.ended = []; }
  async fetchCall(sid: string) { return this.calls.get(sid) ?? null; }
  async sendSms(r: { to: string; body: string; idempotencyKey: string }): Promise<SmsSendResult> { const sid = `SMmock${sha256(r.idempotencyKey).slice(0, 16)}`; this.sent.push({ to: r.to, body: r.body, sid }); return { sid, status: "queued" }; }
  async lookupLineType(e164: string) { return Number(e164.slice(-1)) % 2 === 0 ? "cell" as const : "landline" as const; }
  /** Records the hang-up; the reconciler then sees the call as completed (no webhook in mock mode). */
  async endCall(sid: string) { this.ended.push(sid); this.calls.set(sid, { status: "completed", durationSec: this.calls.get(sid)?.durationSec ?? null }); }
}
export const mockTwilio = ((globalThis as any).__mockTwilio ??= new MockTwilio()) as MockTwilio;
export function getTwilio(): TwilioClient {
  if (process.env.MOCK_PROVIDERS === "true") return mockTwilio;
  if (!env("TWILIO_ACCOUNT_SID") || !env("TWILIO_AUTH_TOKEN")) throw new Error("Twilio credentials missing");
  return new RealTwilio();
}
