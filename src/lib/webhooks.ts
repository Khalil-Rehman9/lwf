/* eslint-disable @typescript-eslint/no-explicit-any -- untyped third-party JSON payloads are narrowed field by field */
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { hmacHex, safeEqual, log } from "./util";
import { env } from "./env";
import { validateTwilioSignature } from "./twilio";
import { applyTwilioStatus, ingestConversation, advanceStatus, setOutcome, finalizeCall } from "./calls";
import { normalizeConversation } from "./elevenlabs";
import { handleInboundSms, applySmsStatus } from "./sms";

export const TOLERANCE_SEC = 30 * 60;

/** Record the event; false when it was already seen (idempotent). */
export async function claimEvent(provider: string, eventKey: string): Promise<boolean> {
  const r = await db.insert(schema.webhookEvent).values({ provider, eventKey }).onConflictDoNothing().returning({ k: schema.webhookEvent.eventKey });
  return r.length > 0;
}
const releaseEvent = (provider: string, eventKey: string) => db.delete(schema.webhookEvent).where(and(eq(schema.webhookEvent.provider, provider), eq(schema.webhookEvent.eventKey, eventKey)));

export type WebhookReply = { status: number; body: string; contentType?: string };
const ok = (body = ""): WebhookReply => ({ status: 200, body });

/** Run handler once per event key; on failure release the key so the provider's retry is processed. */
async function once(provider: string, key: string, fn: () => Promise<void>): Promise<WebhookReply> {
  if (!(await claimEvent(provider, key))) return ok("duplicate");
  try { await fn(); return ok(); } catch (e) { await releaseEvent(provider, key); log("webhook.error", { provider, err: (e as Error).message.slice(0, 100) }); return { status: 500, body: "error" }; }
}
const formParams = (raw: string) => Object.fromEntries(new URLSearchParams(raw)) as Record<string, string>;

// ---------- Twilio voice status ----------
export async function handleTwilioVoice(raw: string, signature: string | null, now = new Date()): Promise<WebhookReply> {
  const params = formParams(raw);
  if (!validateTwilioSignature("/api/webhooks/twilio-voice", params, signature)) return { status: 403, body: "invalid signature" };
  const sid = params.CallSid; const status = params.CallStatus;
  if (!sid || !status) return { status: 400, body: "bad request" };
  return once("twilio-voice", `${sid}:${status}:${params.SequenceNumber ?? ""}`, async () => {
    await applyTwilioStatus({ callSid: sid, callStatus: status, answeredBy: params.AnsweredBy ?? null, durationSec: params.CallDuration ? Number(params.CallDuration) : null }, now);
  });
}

// ---------- Twilio SMS ----------
export async function handleTwilioSms(raw: string, signature: string | null): Promise<WebhookReply> {
  const params = formParams(raw);
  if (!validateTwilioSignature("/api/webhooks/twilio-sms", params, signature)) return { status: 403, body: "invalid signature" };
  const sid = params.MessageSid;
  if (!sid || !params.From) return { status: 400, body: "bad request" };
  let twiml = "<Response/>";
  const r = await once("twilio-sms", sid, async () => { twiml = (await handleInboundSms({ from: params.From, body: params.Body ?? "", messageSid: sid })).twiml; });
  if (r.status !== 200) return r;
  return { status: 200, body: `<?xml version="1.0" encoding="UTF-8"?>${twiml}`, contentType: "text/xml" };
}
export async function handleTwilioSmsStatus(raw: string, signature: string | null): Promise<WebhookReply> {
  const params = formParams(raw);
  if (!validateTwilioSignature("/api/webhooks/twilio-sms-status", params, signature)) return { status: 403, body: "invalid signature" };
  const sid = params.MessageSid ?? params.SmsSid; const st = params.MessageStatus ?? params.SmsStatus;
  if (!sid || !st) return { status: 400, body: "bad request" };
  return once("twilio-sms-status", `${sid}:${st}`, async () => { await applySmsStatus(sid, st); });
}

// ---------- ElevenLabs ----------
/** Header `ElevenLabs-Signature: t=<unix>,v0=<hmac sha256 hex of "t.rawBody">`. Constant-time compare, timestamp tolerance. */
export function verifyElevenSignature(raw: string, header: string | null, nowMs = Date.now(), secret = env("ELEVENLABS_WEBHOOK_SECRET")): boolean {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => { const i = p.indexOf("="); return [p.slice(0, i).trim(), p.slice(i + 1).trim()]; }));
  const t = Number(parts.t); const v = parts.v0;
  if (!Number.isFinite(t) || !v) return false;
  if (Math.abs(nowMs / 1000 - t) > TOLERANCE_SEC) return false;
  return safeEqual(hmacHex(secret, `${parts.t}.${raw}`), v);
}
export const signEleven = (raw: string, t: number, secret = env("ELEVENLABS_WEBHOOK_SECRET") ?? "") => `t=${t},v0=${hmacHex(secret, `${t}.${raw}`)}`;

export async function handleElevenLabs(raw: string, header: string | null, now = new Date()): Promise<WebhookReply> {
  if (!verifyElevenSignature(raw, header, now.getTime())) return { status: 401, body: "invalid signature" };
  let evt: { type?: string; data?: Record<string, any> };
  try { evt = JSON.parse(raw); } catch { return { status: 400, body: "bad json" }; }
  const data = evt.data ?? {}; const convId = typeof data.conversation_id === "string" ? data.conversation_id : null;
  if (!evt.type || !convId) return { status: 400, body: "bad event" };
  return once("elevenlabs", `${evt.type}:${convId}`, async () => {
    let [call] = await db.select({ id: schema.call.id, outcome: schema.call.outcome }).from(schema.call).where(eq(schema.call.elevenConversationId, convId)).limit(1);
    // A dial that timed out has no conversation id yet; the call_ref we sent as a dynamic variable comes back in the payload.
    const ref = data.conversation_initiation_client_data?.dynamic_variables?.call_ref;
    if (!call && typeof ref === "string") [call] = await db.update(schema.call).set({ elevenConversationId: convId }).where(and(eq(schema.call.id, ref), isNull(schema.call.elevenConversationId))).returning({ id: schema.call.id, outcome: schema.call.outcome });
    if (!call) { log("webhook.unmatched", { provider: "elevenlabs", type: evt.type }); return; } // reconciler/backfill recover it
    if (evt.type === "post_call_transcription") {
      const conv = normalizeConversation({ ...data, status: data.status === "failed" ? "failed" : "done", has_audio: data.has_audio ?? data.metadata?.has_audio });
      await ingestConversation(call.id, conv, now);
    } else if (evt.type === "call_initiation_failure") {
      const reason = String(data.failure_reason ?? data.metadata?.body?.CallStatus ?? "").toLowerCase();
      await advanceStatus(call.id, "ended", { endedAt: now, endedBy: "network" }, db, now);
      await setOutcome(call.id, reason.includes("busy") ? "busy" : reason.includes("no-answer") || reason.includes("no_answer") ? "no_answer" : "failed", "twilio", now);
      await finalizeCall(call.id, now);
    } else if (evt.type === "post_call_audio") {
      await db.update(schema.call).set({ recordingUrl: `/api/calls/${call.id}/recording`, updatedAt: now }).where(eq(schema.call.id, call.id));
    }
  });
}
