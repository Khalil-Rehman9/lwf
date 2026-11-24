import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { handleElevenLabs, handleTwilioVoice, handleTwilioSms, handleTwilioSmsStatus, verifyElevenSignature, signEleven, claimEvent } from "@/lib/webhooks";
import { signTwilio, validateTwilioSignature } from "@/lib/twilio";
import { POST as voiceRoute } from "@/app/api/webhooks/twilio-voice/route";
import { POST as elevenRoute } from "@/app/api/webhooks/elevenlabs/route";
import { POST as smsRoute } from "@/app/api/webhooks/twilio-sms/route";
import { countRows, elevenReq, form, mkCall, mkLead, NOW, resetDb, resetMocks, seedBasics, twilioReq } from "./helpers";

const VOICE = "/api/webhooks/twilio-voice";
beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); });
const callOf = async (id: string) => (await db.select().from(schema.call).where(eq(schema.call.id, id)))[0];

describe("Twilio signature (X-Twilio-Signature on the exact public URL)", () => {
  it("accepts a correctly signed request and rejects tampering, a missing header and a signature for another URL", async () => {
    const lead = await mkLead(); const call = await mkCall(lead, { status: "dialing" });
    const params = { CallSid: call.twilioCallSid!, CallStatus: "ringing" };
    const ok = twilioReq(VOICE, params);
    expect(validateTwilioSignature(VOICE, params, ok.sig)).toBe(true);
    expect(validateTwilioSignature(VOICE, { ...params, CallStatus: "completed" }, ok.sig)).toBe(false);
    expect(validateTwilioSignature(VOICE, params, null)).toBe(false);
    expect(validateTwilioSignature(VOICE, params, signTwilio("/api/webhooks/twilio-sms", params))).toBe(false);
    expect((await handleTwilioVoice(ok.raw, ok.sig, NOW)).status).toBe(200);
    expect((await callOf(call.id)).status).toBe("ringing");
    expect((await handleTwilioVoice(ok.raw.replace("ringing", "completed"), ok.sig, NOW)).status).toBe(403);
    expect((await handleTwilioVoice(ok.raw, null, NOW)).status).toBe(403);
    expect((await handleTwilioVoice(ok.raw, "AAAA", NOW)).status).toBe(403);
    expect((await callOf(call.id)).status).toBe("ringing");
  });

  it("goes through the real route handler with the raw body", async () => {
    const lead = await mkLead(); const call = await mkCall(lead, { status: "dialing" });
    const r = twilioReq(VOICE, { CallSid: call.twilioCallSid!, CallStatus: "in-progress" });
    const res = await voiceRoute(new Request("http://localhost/api/webhooks/twilio-voice", { method: "POST", body: r.raw, headers: { "x-twilio-signature": r.sig, "content-type": "application/x-www-form-urlencoded" } }));
    expect(res.status).toBe(200); expect((await callOf(call.id)).status).toBe("in_progress");
    const bad = await voiceRoute(new Request("http://localhost/api/webhooks/twilio-voice", { method: "POST", body: r.raw, headers: { "x-twilio-signature": "bad" } }));
    expect(bad.status).toBe(403);
  });

  it("maps initiated, ringing, answered, completed forward only and never backwards", async () => {
    const lead = await mkLead(); const call = await mkCall(lead, { status: "queued", answeredAt: null, startedAt: null, twilioCallSid: "CAflow" });
    const send = async (CallStatus: string, extra: Record<string, string> = {}) => { const r = twilioReq(VOICE, { CallSid: "CAflow", CallStatus, ...extra }); return handleTwilioVoice(r.raw, r.sig, NOW); };
    await send("initiated"); expect((await callOf(call.id)).status).toBe("dialing");
    await send("ringing"); expect((await callOf(call.id)).status).toBe("ringing");
    await send("in-progress"); const a = await callOf(call.id); expect(a.status).toBe("in_progress"); expect(a.answeredAt).not.toBeNull();
    await send("ringing", { SequenceNumber: "9" }); expect((await callOf(call.id)).status).toBe("in_progress"); // late event ignored
    await send("completed", { CallDuration: "42" });
    const e = await callOf(call.id); expect(e.status).toBe("ended"); expect(e.durationSec).toBe(42); expect(e.endedAt).not.toBeNull();
    await send("in-progress", { SequenceNumber: "10" }); expect((await callOf(call.id)).status).toBe("ended");
  });

  it("derives no_answer, busy, failed and voicemail (AnsweredBy machine)", async () => {
    const cases: [string, Record<string, string>, string][] = [["no-answer", {}, "no_answer"], ["busy", {}, "busy"], ["failed", {}, "failed"], ["completed", { AnsweredBy: "machine_start" }, "voicemail"]];
    for (const [status, extra, outcome] of cases) {
      const lead = await mkLead(); const c = await mkCall(lead, { status: "ringing", twilioCallSid: `CA_${outcome}` });
      const r = twilioReq(VOICE, { CallSid: c.twilioCallSid!, CallStatus: status, ...extra }); await handleTwilioVoice(r.raw, r.sig, NOW);
      const row = await callOf(c.id); expect(row).toMatchObject({ status: "ended", outcome, outcomeSource: "twilio" });
    }
  });

  it("is idempotent: the same event twice changes nothing the second time", async () => {
    const lead = await mkLead(); const call = await mkCall(lead, { status: "dialing" });
    const r = twilioReq(VOICE, { CallSid: call.twilioCallSid!, CallStatus: "ringing" });
    expect((await handleTwilioVoice(r.raw, r.sig, NOW)).body).toBe("");
    expect((await handleTwilioVoice(r.raw, r.sig, NOW)).body).toBe("duplicate");
    expect(await countRows("webhook_event")).toBe(1);
    expect(await claimEvent("twilio-voice", `${call.twilioCallSid}:ringing:`)).toBe(false);
  });

  it("unknown call sid and malformed bodies are handled without throwing", async () => {
    const r = twilioReq(VOICE, { CallSid: "CAunknown", CallStatus: "completed" });
    expect((await handleTwilioVoice(r.raw, r.sig, NOW)).status).toBe(200);
    const bad = twilioReq(VOICE, { Foo: "bar" }); expect((await handleTwilioVoice(bad.raw, bad.sig, NOW)).status).toBe(400);
  });

  it("SMS inbound and status webhooks verify the signature too", async () => {
    const inbound = twilioReq("/api/webhooks/twilio-sms", { MessageSid: "SM1", From: "+13105550142", Body: "hello" });
    expect((await handleTwilioSms(inbound.raw, "bad")).status).toBe(403);
    expect((await handleTwilioSms(inbound.raw, inbound.sig)).status).toBe(200);
    const st = twilioReq("/api/webhooks/twilio-sms-status", { MessageSid: "SM9", MessageStatus: "delivered" });
    expect((await handleTwilioSmsStatus(st.raw, "bad")).status).toBe(403); expect((await handleTwilioSmsStatus(st.raw, st.sig)).status).toBe(200);
    const res = await smsRoute(new Request("http://localhost/x", { method: "POST", body: inbound.raw, headers: { "x-twilio-signature": "nope" } })); expect(res.status).toBe(403);
  });
});

describe("ElevenLabs post-call webhook (HMAC over t.rawBody)", () => {
  const transcript = [
    { role: "agent", message: "Hi Dana, this is Alex, an AI assistant for Tal at Light Work Finance. Do you have a minute?", time_in_call_secs: 0 },
    { role: "user", message: "Sure.", time_in_call_secs: 5 },
  ];
  const data = (conv: string) => ({ conversation_id: conv, status: "done", transcript, analysis: { transcript_summary: "ok", data_collection_results: { outcome: { value: "declined" } } }, metadata: { call_duration_secs: 33, has_audio: true } });

  it("verifies signature, timestamp tolerance and body integrity", () => {
    const raw = JSON.stringify({ type: "post_call_transcription", data: {} }); const t = Math.floor(NOW.getTime() / 1000);
    expect(verifyElevenSignature(raw, signEleven(raw, t), NOW.getTime())).toBe(true);
    expect(verifyElevenSignature(raw + " ", signEleven(raw, t), NOW.getTime())).toBe(false); // exact bytes
    expect(verifyElevenSignature(raw, signEleven(raw, t, "wrong-secret"), NOW.getTime())).toBe(false);
    expect(verifyElevenSignature(raw, signEleven(raw, t - 3600), NOW.getTime())).toBe(false); // replay outside tolerance
    expect(verifyElevenSignature(raw, signEleven(raw, t + 3600), NOW.getTime())).toBe(false);
    expect(verifyElevenSignature(raw, null, NOW.getTime())).toBe(false);
    expect(verifyElevenSignature(raw, "t=abc,v0=00", NOW.getTime())).toBe(false);
    expect(verifyElevenSignature(raw, `t=${t}`, NOW.getTime())).toBe(false);
  });

  it("ingests transcript, analysis, recording reference, duration, QA and outcome; ends the call and releases the lead", async () => {
    const lead = await mkLead(); const call = await mkCall(lead, { status: "in_progress" });
    const r = elevenReq("post_call_transcription", data(call.elevenConversationId!));
    expect((await handleElevenLabs(r.raw, r.sig, NOW)).status).toBe(200);
    const row = await callOf(call.id);
    expect(row).toMatchObject({ status: "ended", outcome: "declined", outcomeSource: "analysis", durationSec: 33, recordingUrl: `/api/calls/${call.id}/recording` });
    expect((row.transcript as unknown[]).length).toBe(2);
    expect((row.qaChecks as Record<string, { pass: boolean }>).identified_as_ai.pass).toBe(true);
    expect((row.analysis as Record<string, unknown>).summary).toBe("ok");
    expect((await db.select().from(schema.lead).where(eq(schema.lead.id, lead.id)))[0].status).toBe("declined");
  });

  it("rejects invalid signatures with 401 and writes nothing; duplicate event is a no-op", async () => {
    const lead = await mkLead(); const call = await mkCall(lead);
    const r = elevenReq("post_call_transcription", data(call.elevenConversationId!));
    expect((await handleElevenLabs(r.raw, "t=1,v0=bad", NOW)).status).toBe(401);
    expect((await handleElevenLabs(r.raw.replace("33", "34"), r.sig, NOW)).status).toBe(401);
    expect((await callOf(call.id)).status).toBe("in_progress"); expect(await countRows("webhook_event")).toBe(0);
    expect((await handleElevenLabs(r.raw, r.sig, NOW)).body).toBe(""); expect((await handleElevenLabs(r.raw, r.sig, NOW)).body).toBe("duplicate");
  });

  it("goes through the route with the raw body and returns 401 on a bad signature", async () => {
    const lead = await mkLead(); const call = await mkCall(lead);
    const r = elevenReq("post_call_transcription", data(call.elevenConversationId!), new Date()); // the route uses the real clock
    expect((await elevenRoute(new Request("http://localhost/x", { method: "POST", body: r.raw, headers: { "elevenlabs-signature": r.sig } }))).status).toBe(200);
    expect((await elevenRoute(new Request("http://localhost/x", { method: "POST", body: r.raw, headers: { "elevenlabs-signature": "t=1,v0=00" } }))).status).toBe(401);
  });

  it("a tool outcome beats a later analysis outcome", async () => {
    const lead = await mkLead(); const call = await mkCall(lead, { outcome: "booked", outcomeSource: "tool" });
    const r = elevenReq("post_call_transcription", data(call.elevenConversationId!)); await handleElevenLabs(r.raw, r.sig, NOW);
    expect(await callOf(call.id)).toMatchObject({ outcome: "booked", outcomeSource: "tool", status: "ended" });
  });

  it("call_initiation_failure ends the call as failed or busy, and an unknown conversation does not error", async () => {
    const lead = await mkLead(); const call = await mkCall(lead, { status: "ringing" });
    const f = elevenReq("call_initiation_failure", { conversation_id: call.elevenConversationId, failure_reason: "busy" }); await handleElevenLabs(f.raw, f.sig, NOW);
    expect(await callOf(call.id)).toMatchObject({ status: "ended", outcome: "busy" });
    const u = elevenReq("post_call_transcription", data("conv_unknown")); expect((await handleElevenLabs(u.raw, u.sig, NOW)).status).toBe(200);
    const bad = elevenReq("post_call_transcription", {}); expect((await handleElevenLabs(bad.raw, bad.sig, NOW)).status).toBe(400);
  });

  it("form helper sanity", () => { expect(form({ a: "1 2" })).toBe("a=1+2"); });
});
