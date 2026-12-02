import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { reconcileStale, ingestConversation } from "@/lib/calls";
import { campaignStats } from "@/lib/campaigns";
import { callMe, callNow, createCampaign } from "@/lib/actions-core";
import { runDispatch } from "@/lib/dispatcher";
import { runTool } from "@/lib/agent-tools";
import { floorSnapshot, healthView } from "@/lib/queries";
import { claimEvent, handleTwilioSms } from "@/lib/webhooks";
import { setSetting } from "@/lib/settings";
import { mockEleven, RealEleven, ElevenHttpError, buildAgentPayload, type ConversationData } from "@/lib/elevenlabs";
import { mockTwilio } from "@/lib/twilio";
import { env } from "@/lib/env";
import { DATA_COLLECTION, loadScript, syncAgents, toolSpecs } from "@/agents/sync";
import { buildDynamicVariables } from "@/agents/variables";
import { runQa } from "@/lib/qa";
import { findBannedWord } from "@/agents/banned-words";
import { mkCall, mkLead, NOW, resetDb, resetMocks, seedBasics, sess, TEST_NUMBERS, twilioReq } from "./helpers";

const op = sess("operator"), admin = sess("admin");
const MIN = 60_000;
const saved: Record<string, string | undefined> = {};
const ENV_KEYS = ["ELEVENLABS_AGENT_ID_A", "ELEVENLABS_AGENT_ID_B", "ELEVENLABS_PHONE_NUMBER_ID", "MOCK_PROVIDERS", "OUTBOUND_MODE", "DIALER_ENABLED"];
beforeEach(async () => { for (const k of ENV_KEYS) saved[k] = process.env[k]; await resetDb(); resetMocks(); await seedBasics(); });
afterEach(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } vi.unstubAllGlobals(); });
const callOf = async (id: string) => (await db.select().from(schema.call).where(eq(schema.call.id, id)))[0];
const leadOf = async (id: string) => (await db.select().from(schema.lead).where(eq(schema.lead.id, id)))[0];
const conv = (id: string, over: Partial<ConversationData> = {}): ConversationData => ({ conversationId: id, status: "in_progress", transcript: [], analysis: {}, durationSec: null, startedAtUnix: null, hasAudio: false, ...over });

describe("reconciler never kills a call a provider still reports as running", () => {
  const T = new Date(NOW.getTime() + 10 * MIN);
  const stale = (lead: { id: string }, over = {}) => mkCall(lead, { status: "dialing", createdAt: NOW, updatedAt: NOW, answeredAt: null, startedAt: NOW, ...over });

  it("Twilio in-progress: moves to in_progress with answeredAt, no outcome, survives repeated runs", async () => {
    const c = await stale(await mkLead()); mockTwilio.calls.set(c.twilioCallSid!, { status: "in-progress", durationSec: null });
    expect(await reconcileStale(T)).toMatchObject({ checked: 1, live: 1, timedOut: 0 });
    expect(await callOf(c.id)).toMatchObject({ status: "in_progress", outcome: null, endedAt: null }); expect((await callOf(c.id)).answeredAt).not.toBeNull();
    await reconcileStale(new Date(T.getTime() + 1 * MIN)); expect((await callOf(c.id)).status).toBe("in_progress");
  });
  it("Twilio ringing or queued: advances to ringing at most and is not timed out", async () => {
    const c = await stale(await mkLead()); mockTwilio.calls.set(c.twilioCallSid!, { status: "queued", durationSec: null });
    expect(await reconcileStale(T)).toMatchObject({ live: 1, timedOut: 0 });
    expect(await callOf(c.id)).toMatchObject({ status: "ringing", outcome: null, answeredAt: null });
  });
  it.each(["in_progress", "processing"] as const)("ElevenLabs %s: same, answeredAt from conversation metadata", async (status) => {
    const c = await stale(await mkLead()); const started = Math.floor(NOW.getTime() / 1000) + 5;
    mockEleven.conversations.set(c.elevenConversationId!, conv(c.elevenConversationId!, { status, startedAtUnix: started }));
    expect(await reconcileStale(T)).toMatchObject({ live: 1, timedOut: 0 });
    const row = await callOf(c.id); expect(row).toMatchObject({ status: "in_progress", outcome: null }); expect(row.answeredAt?.getTime()).toBe(started * 1000);
  });
  it("neither provider can resolve it: timed_out; a finished provider state wins over live signals", async () => {
    const a = await stale(await mkLead()); const b = await stale(await mkLead());
    mockTwilio.calls.set(b.twilioCallSid!, { status: "completed", durationSec: 9 }); mockEleven.conversations.set(b.elevenConversationId!, conv(b.elevenConversationId!)); // twilio done beats a lagging in_progress
    expect(await reconcileStale(T)).toMatchObject({ checked: 2, synced: 1, timedOut: 1, live: 0 });
    expect(await callOf(a.id)).toMatchObject({ status: "ended", outcome: "timed_out" }); expect((await callOf(b.id)).status).toBe("ended"); expect((await callOf(b.id)).outcome).not.toBe("timed_out");
  });
  it("post-call ingestion sets answeredAt and startedAt from metadata so campaign answered and the timer work", async () => {
    const lead = await mkLead(); const camp = await createCampaign(op, { name: "ans", variantMode: "A", cellOnly: false });
    const c = await mkCall(lead, { status: "dialing", campaignId: camp.id, startedAt: null, answeredAt: null });
    const started = Math.floor(NOW.getTime() / 1000);
    await ingestConversation(c.id, conv(c.elevenConversationId!, { status: "done", durationSec: 40, startedAtUnix: started, transcript: [{ role: "agent", message: "Hi, this is Alex, an AI assistant." }, { role: "user", message: "No thanks." }] }), NOW);
    expect(await callOf(c.id)).toMatchObject({ status: "ended" }); expect((await callOf(c.id)).answeredAt?.getTime()).toBe(started * 1000); expect((await callOf(c.id)).startedAt?.getTime()).toBe(started * 1000);
    expect((await campaignStats(camp.id))!.answered).toBe(1);
    const silent = await mkCall(await mkLead(), { status: "dialing", startedAt: null, answeredAt: null });
    await ingestConversation(silent.id, conv(silent.elevenConversationId!, { status: "failed", durationSec: 0 }), NOW); expect((await callOf(silent.id)).answeredAt).toBeNull(); // never connected
  });
});

describe("recording notice and greeting", () => {
  it("first spoken line of both scripts keeps the AI disclosure and adds the recording notice, QA and banned words stay clean", () => {
    for (const v of ["A", "B"] as const) {
      const { firstMessage, prompt } = loadScript(v);
      expect(firstMessage).toMatch(/I'm an AI assistant and this call may be recorded/);
      expect(prompt).toMatch(/may be recorded/); expect(findBannedWord(prompt.replace(/^- Banned phrases.*$/m, "") + firstMessage)).toBeNull();
      const vars = buildDynamicVariables({ ownerNames: "Family Trust", city: "Calabasas", variant: v, slots: [], callbackNumber: "+18185550100", isTest: false });
      const spoken = firstMessage.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k]));
      expect(spoken).toMatch(/^Hi there, this is Jessica, I'm calling for Tal at Light Work Finance\. Full disclosure, I'm an AI assistant/); expect(spoken).not.toMatch(/Hi ,/);
      const qa = runQa([{ role: "agent", message: spoken }]); expect(qa?.identified_as_ai.pass).toBe(true); expect(qa?.banned_words_absent.pass).toBe(true);
    }
  });
});

describe("agents:sync configures analysis and the post-call webhook", () => {
  it("sends data_collection for the six fields and attaches the workspace webhook; unchanged on re-run; script change makes a new version", async () => {
    const out = await syncAgents("test");
    expect(out.map((x) => [x.variant, x.version, x.changed])).toEqual([["A", "v1", true], ["B", "v1", true]]);
    expect(mockEleven.webhookSetups).toEqual(["https://alex.test/api/webhooks/elevenlabs"]);
    for (const spec of mockEleven.agents.values()) {
      expect(spec.postCallWebhookId).toBe("wh_mock"); expect(Object.keys(spec.dataCollection!).sort()).toEqual(["callback_note", "mobile_number", "objection", "outcome", "summary_line", "use_case"]);
      expect(spec.firstMessage).toMatch(/this call may be recorded/i);
    }
    expect((await syncAgents("test")).every((x) => !x.changed)).toBe(true);
    const [row] = await db.select().from(schema.agentVersion).where(eq(schema.agentVersion.variant, "A")); expect(row.promptHash).toBeTruthy();
  });
  it("API body: data_collection items and webhook override (post_call_webhook_id), never a null override", () => {
    const base = { name: "Alex A", variant: "A" as const, prompt: "p", firstMessage: "f", tools: [], webhookUrl: "https://alex.test/api/webhooks/elevenlabs" };
    const withHook = buildAgentPayload({ ...base, postCallWebhookId: "wh_1", dataCollection: DATA_COLLECTION });
    expect(withHook.platform_settings).toMatchObject({ data_collection: { outcome: { type: "string" }, mobile_number: { type: "string" } }, workspace_overrides: { webhooks: { post_call_webhook_id: "wh_1", events: ["transcript", "call_initiation_failure"] } } });
    for (const item of Object.values(DATA_COLLECTION)) expect(item.description.length).toBeGreaterThan(10);
    const without = buildAgentPayload({ ...base, postCallWebhookId: null, dataCollection: DATA_COLLECTION });
    expect(without.platform_settings).not.toHaveProperty("workspace_overrides"); // would otherwise switch the dashboard webhook off
  });
  it("API body: built-in end_call system tool is always attached, so the agent can hang up (goodbye loop)", () => {
    const b = buildAgentPayload({ name: "Reconnect A", variant: "A", prompt: "p", firstMessage: "f", tools: [], webhookUrl: "https://x.test/w" });
    expect(b.conversation_config.agent.prompt.built_in_tools.end_call).toMatchObject({ type: "system", name: "end_call", params: { system_tool_type: "end_call" } });
    expect(b.conversation_config.agent.prompt.tools.map((t) => t.name)).not.toContain("end_call");
  });
  it("API body: realism and latency settings go with every sync; voice_id and llm only when set, so an empty env never resets the dashboard choice", () => {
    const base = { name: "Reconnect A", variant: "A" as const, prompt: "p", firstMessage: "f", tools: [], webhookUrl: "https://x.test/w" };
    const c = buildAgentPayload({ ...base, voiceId: "voice_123", llm: "gpt-6-luna" }).conversation_config;
    expect(c.tts).toMatchObject({ voice_id: "voice_123", model_id: "eleven_v4_turbo", expressive_mode: true, text_normalisation_type: "elevenlabs" });
    expect(c.turn).toMatchObject({ speculative_turn: true, turn_eagerness: "patient", soft_timeout_config: { timeout_seconds: 3, use_llm_generated_message: false } });
    expect(c.conversation.background_sound).toMatchObject({ source_type: "preset", source_id: "office2", crossfade_loop: true }); expect(c.conversation.background_sound.volume).toBeLessThanOrEqual(0.15);
    expect(c.agent.prompt).toMatchObject({ llm: "gpt-6-luna", temperature: 0.4 });
    expect(buildAgentPayload({ ...base, voiceId: null }).conversation_config.tts).not.toHaveProperty("voice_id");
    expect(buildAgentPayload(base).conversation_config.tts).not.toHaveProperty("voice_id"); expect(buildAgentPayload(base).conversation_config.agent.prompt).not.toHaveProperty("llm");
  });
  it("voice: empty env = Hope, a female voice name maps to its id, anything else is a raw voice_id", async () => {
    const { resolveVoiceId, FEMALE_VOICES } = await import("@/agents/sync");
    expect(resolveVoiceId("")).toBe("tnSpp4vdxKPjI9w0GnoV");
    expect(resolveVoiceId(undefined)).toBe(FEMALE_VOICES.hope);
    expect(resolveVoiceId(" Matilda ")).toBe(FEMALE_VOICES.matilda);
    expect(resolveVoiceId("customVoiceId123")).toBe("customVoiceId123");
  });
  it("scripts: agent is Jessica for the client company (no Reconnect, no Alex), one goodbye then end_call; custom tool renamed to log_call_end", () => {
    for (const v of ["A", "B"] as const) {
      const { firstMessage, prompt } = loadScript(v);
      expect(firstMessage).toMatch(/this is Jessica, I'm calling for \{\{lo_first_name\}\} at \{\{company\}\}/); expect(firstMessage + prompt).not.toMatch(/Reconnect/); expect(firstMessage + prompt).not.toMatch(/Alex/);
      expect(prompt).toContain("Never say goodbye twice"); expect(prompt).toContain("log_call_end and end_call");
      expect(toolSpecs(v, "s").map((t) => t.name)).toContain("log_call_end"); expect(toolSpecs(v, "s").map((t) => t.name)).not.toContain("end_call");
    }
  });
  it("real client: finds or creates the HMAC workspace webhook, and falls back to a manual step when the API refuses", async () => {
    const url = "https://alex.test/api/webhooks/elevenlabs"; const calls: { method: string; path: string; body: unknown }[] = [];
    const respond = (handler: (m: string, p: string) => Response) => vi.stubGlobal("fetch", async (u: string, init: RequestInit) => { calls.push({ method: init.method!, path: u.replace("https://api.elevenlabs.io", ""), body: init.body ? JSON.parse(String(init.body)) : undefined }); return handler(init.method!, u); });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    const c = new RealEleven("k");
    respond((m) => (m === "GET" ? json({ webhooks: [{ webhook_id: "wh_exist", webhook_url: url, is_disabled: false }] }) : json({}, 500)));
    expect(await c.ensurePostCallWebhook(url)).toMatchObject({ webhookId: "wh_exist", created: false }); expect(calls.map((x) => x.method)).toEqual(["GET"]);
    calls.length = 0; respond((m) => (m === "GET" ? json({ webhooks: [] }) : json({ webhook_id: "wh_new", webhook_secret: "wsec_do_not_store" })));
    const made = await c.ensurePostCallWebhook(url);
    expect(made).toMatchObject({ webhookId: "wh_new", created: true }); expect(JSON.stringify(made)).not.toContain("wsec_do_not_store");
    expect(calls[1]).toMatchObject({ method: "POST", path: "/v1/workspace/webhooks", body: { settings: { auth_type: "hmac", webhook_url: url } } });
    respond(() => json({ detail: "forbidden" }, 403));
    const manual = await c.ensurePostCallWebhook(url); expect(manual.webhookId).toBeNull(); expect(manual.manualStep).toMatch(/dashboard/); expect(manual.manualStep).toContain(url);
    expect((await c.ensurePostCallWebhook("http://insecure.local/x")).manualStep).toMatch(/https/);
  });
  it("outbound call body matches the current docs: agent_id, agent_phone_number_id, to_number, dynamic_variables", async () => {
    let sent: Record<string, unknown> = {};
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return new Response(JSON.stringify({ success: true, message: "ok", conversation_id: "conv_1", callSid: "CA1" })); });
    const r = await new RealEleven("k").outboundCall({ agentId: "ag", phoneNumberId: "ph", toNumber: "+12025550101", dynamicVariables: { homeowner_first_name: "there" }, idempotencyKey: "k" });
    expect(sent).toEqual({ agent_id: "ag", agent_phone_number_id: "ph", to_number: "+12025550101", conversation_initiation_client_data: { dynamic_variables: { homeowner_first_name: "there" } } });
    expect(r).toEqual({ conversationId: "conv_1", callSid: "CA1" });
  });
  it("health alert when calls exist but no ElevenLabs post-call webhook ever arrived", async () => {
    await mkCall(await mkLead(), { status: "ended", createdAt: new Date(NOW.getTime() - 30 * MIN), outcome: "declined" });
    expect((await healthView(admin, NOW)).alerts.map((a) => a.code)).toContain("no_elevenlabs_webhook");
    await claimEvent("elevenlabs", "post_call_transcription:x");
    expect((await healthView(admin, NOW)).alerts.map((a) => a.code)).not.toContain("no_elevenlabs_webhook");
  });
});

describe("empty env vars count as unset", () => {
  it("env() trims and treats blank as undefined", () => {
    process.env.X_TEST = ""; expect(env("X_TEST")).toBeUndefined(); process.env.X_TEST = "  "; expect(env("X_TEST")).toBeUndefined(); process.env.X_TEST = " v "; expect(env("X_TEST")).toBe("v"); delete process.env.X_TEST; expect(env("X_TEST")).toBeUndefined();
  });
  it("with MOCK_PROVIDERS and blank agent / phone ids the dial still works and nothing is burned", async () => {
    process.env.ELEVENLABS_AGENT_ID_A = ""; process.env.ELEVENLABS_PHONE_NUMBER_ID = "   ";
    const lead = await mkLead(); await createCampaign(op, { name: "blank", variantMode: "A", start: true, cellOnly: false });
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 1 }); expect(mockEleven.dials).toHaveLength(1); expect(mockEleven.dials[0]).toMatchObject({ agentId: "mock_agent_A", phoneNumberId: "mock_phone" });
    expect(await leadOf(lead.id)).toMatchObject({ attempts: 1, status: "in_progress" });
  });
  it("missing provider configuration does not use an attempt or cooldown, stops the tick, and the next tick dials once it is fixed", async () => {
    process.env.MOCK_PROVIDERS = "false"; delete process.env.ELEVENLABS_AGENT_ID_A; process.env.ELEVENLABS_PHONE_NUMBER_ID = "";
    const l1 = await mkLead(); const l2 = await mkLead(); const camp = await createCampaign(op, { name: "noconf", variantMode: "A", start: true, cellOnly: false });
    const r = await runDispatch(NOW); expect(r).toMatchObject({ dialed: 0, blocked: "provider_not_configured" });
    expect(await db.select().from(schema.call)).toHaveLength(0); // rolled back, the idempotency key is free again
    for (const l of [l1, l2]) expect(await leadOf(l.id)).toMatchObject({ attempts: 0, lastCalledAt: null, status: "new" });
    const cls = await db.select().from(schema.campaignLead).where(eq(schema.campaignLead.campaignId, camp.id)); expect(cls.every((x) => x.state === "pending" && x.attemptNo === 0)).toBe(true);
    process.env.MOCK_PROVIDERS = "true"; process.env.ELEVENLABS_AGENT_ID_A = "agent_x"; process.env.ELEVENLABS_PHONE_NUMBER_ID = "ph_x";
    expect(await runDispatch(new Date(NOW.getTime() + MIN))).toMatchObject({ dialed: 2 });
    expect(mockEleven.dials.map((d) => d.agentId)).toEqual(["agent_x", "agent_x"]);
  });
  it("Call now with missing configuration reports provider_not_configured and keeps the lead untouched", async () => {
    process.env.MOCK_PROVIDERS = "false"; delete process.env.ELEVENLABS_AGENT_ID_B; delete process.env.ELEVENLABS_PHONE_NUMBER_ID;
    const lead = await mkLead();
    expect(await callNow(op, lead.id, "B", undefined, NOW)).toEqual({ ok: false, skipReason: "provider_not_configured" });
    expect(await leadOf(lead.id)).toMatchObject({ attempts: 0, lastCalledAt: null }); expect(await db.select().from(schema.call)).toHaveLength(0);
  });
});

describe("STOP from a team test number", () => {
  const stop = (from: string, sid: string) => { const r = twilioReq("/api/webhooks/twilio-sms", { MessageSid: sid, From: from, Body: "STOP" }); return handleTwilioSms(r.raw, r.sig); };
  it("TEST mode: STOP from a Call me number does not block that phone; Call me keeps working", async () => {
    const t0 = new Date(NOW.getTime()); const first = await callMe(op, "Tester", TEST_NUMBERS[0], "A", t0); expect(first.ok).toBe(true);
    await db.update(schema.call).set({ status: "ended", outcome: "declined" }).where(eq(schema.call.leadId, (await db.select().from(schema.lead))[0].id));
    expect((await stop(TEST_NUMBERS[0], "SMstop_t1")).status).toBe(200);
    expect((await db.select().from(schema.dnc)).filter((d) => d.phoneE164 === TEST_NUMBERS[0])).toHaveLength(0);
    const again = await callMe(op, "Tester", TEST_NUMBERS[0], "A", new Date(NOW.getTime() + 5 * MIN)); expect(again.ok).toBe(true); expect(mockEleven.dials).toHaveLength(2);
  });
  it("a real lead's own number sending STOP still goes to DNC (sms_stop) and suppresses the lead; Call me to it is refused", async () => {
    const lead = await mkLead({ phoneE164: "+13105550177" });
    expect((await stop("+13105550177", "SMstop_real")).status).toBe(200);
    expect((await db.select().from(schema.dnc)).find((d) => d.phoneE164 === "+13105550177")).toMatchObject({ reason: "sms_stop" }); expect((await leadOf(lead.id)).suppressed).toBe(true);
    expect(await callMe(op, "Real", "(310) 555-0177", "A", NOW)).toEqual({ ok: false, skipReason: "dnc" });
  });
  it("LIVE mode honours STOP even from a number that is on the team list", async () => {
    process.env.OUTBOUND_MODE = "live"; await setSetting("t", "mode", "live");
    await stop(TEST_NUMBERS[1], "SMstop_live");
    expect((await db.select().from(schema.dnc)).some((d) => d.phoneE164 === TEST_NUMBERS[1])).toBe(true);
  });
});

describe("text_sent only when a text was really handed to the provider", () => {
  const tool = (name: string, c: string) => runTool(name, { conversation_id: c }, NOW);
  it("logged_only (SMS off or kill switch on) keeps the Sms row, sets no outcome and does not advance the Floor step; sent texts do", async () => {
    const lead = await mkLead(); const c = await mkCall(lead); const cid = c.elevenConversationId!;
    await runTool("capture_mobile_number", { conversation_id: cid, number: "818-555-0987" }, NOW);
    const r = await tool("send_sms_summary", cid);
    expect(r.body).toMatchObject({ ok: true, textSent: false, smsStatus: "logged_only" }); expect(String(r.body.message)).toMatch(/Do not say it was sent/); expect(String(r.body.message)).not.toMatch(/shortly|team will/);
    expect((await db.select().from(schema.sms))[0].status).toBe("logged_only"); expect((await callOf(c.id)).outcome).toBeNull();
    expect((await floorSnapshot(op, NOW)).liveCalls[0].progressStep).toBe(2); // number captured, text NOT sent
    await setSetting("t", "smsEnabled", true);
    const lead2 = await mkLead(); const c2 = await mkCall(lead2); await runTool("capture_mobile_number", { conversation_id: c2.elevenConversationId!, number: "818-555-0986" }, NOW);
    expect((await tool("send_sms_summary", c2.elevenConversationId!)).body).toMatchObject({ ok: true, textSent: true, smsStatus: "queued" });
    expect((await callOf(c2.id)).outcome).toBe("text_sent"); expect(mockTwilio.sent).toHaveLength(1);
    expect((await floorSnapshot(op, NOW)).liveCalls.find((x) => x.id === c2.id)!.progressStep).toBe(3);
  });
  it("kill switch ON also only logs", async () => {
    await setSetting("t", "smsEnabled", true); await setSetting("t", "killSwitch", true);
    const lead = await mkLead(); const c = await mkCall(lead); await runTool("capture_mobile_number", { conversation_id: c.elevenConversationId!, number: "818-555-0985" }, NOW);
    expect((await tool("send_sms_summary", c.elevenConversationId!)).body).toMatchObject({ ok: true, textSent: false }); expect((await callOf(c.id)).outcome).toBeNull(); expect(mockTwilio.sent).toHaveLength(0);
  });
  it("refuses when the info or booking link is empty: no Sms row, no outcome", async () => {
    for (const key of ["infoLink", "bookingLink"] as const) {
      await resetDb(); await seedBasics(); await setSetting("t", "smsEnabled", true); await setSetting("t", key, "  ");
      const c = await mkCall(await mkLead()); await runTool("capture_mobile_number", { conversation_id: c.elevenConversationId!, number: "818-555-0984" }, NOW);
      expect((await tool("send_sms_summary", c.elevenConversationId!)).body).toMatchObject({ ok: false, error: "links_not_configured" });
      expect(await db.select().from(schema.sms)).toHaveLength(0); expect(mockTwilio.sent).toHaveLength(0); expect((await callOf(c.id)).outcome).toBeNull();
    }
  });
});

describe("LIVE dial needs the voicemail callback number", () => {
  it("LIVE with an empty callback number is refused without reserving anything; TEST mode and a set number are fine", async () => {
    process.env.OUTBOUND_MODE = "live"; await setSetting("t", "mode", "live"); await setSetting("t", "callbackNumber", "");
    const lead = await mkLead();
    expect(await callNow(op, lead.id, "A", undefined, NOW)).toEqual({ ok: false, skipReason: "no_callback_number" });
    expect(await db.select().from(schema.call)).toHaveLength(0); expect(await leadOf(lead.id)).toMatchObject({ attempts: 0, lastCalledAt: null }); expect(mockEleven.dials).toHaveLength(0);
    await setSetting("t", "callbackNumber", "+18185550100");
    expect((await callNow(op, lead.id, "A", undefined, NOW)).ok).toBe(true); expect(mockEleven.dials[0].dynamicVariables.callback_number).toBe("+18185550100");
    process.env.OUTBOUND_MODE = "test"; await setSetting("t", "callbackNumber", "");
    const l2 = await mkLead(); expect((await callNow(op, l2.id, "A", undefined, new Date(NOW.getTime() + 5 * MIN))).ok).toBe(true);
  });
  it("the dispatcher stops the tick with no_callback_number in LIVE", async () => {
    process.env.OUTBOUND_MODE = "live"; await setSetting("t", "mode", "live"); await setSetting("t", "callbackNumber", "");
    await mkLead(); await createCampaign(op, { name: "live-empty", variantMode: "A", start: true, cellOnly: false });
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 0, blocked: "no_callback_number" }); expect(mockEleven.dials).toHaveLength(0);
  });
});

describe("seed simulation on the current ElevenLabs API", () => {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
  const VARS = { homeowner_first_name: "Sam", is_test: true };
  const setup = (handler: (m: string, p: string, body: any) => Response) => {
    const calls: { method: string; path: string; body: any }[] = [];
    vi.stubGlobal("fetch", async (u: string, init: RequestInit) => {
      const c = { method: init.method!, path: u.replace("https://api.elevenlabs.io", ""), body: init.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(c); return handler(c.method, c.path, c.body);
    });
    return calls;
  };
  const run = (status: string, extra: Record<string, unknown> = {}) => json({ id: "inv1", test_runs: [{ test_run_id: "trun_1", test_id: "t1", status, condition_result: { result: status === "passed" ? "success" : "failure", rationale: { summary: "ok" } },
    agent_responses: [{ role: "agent", message: "Hi Sam", time_in_call_secs: 1 }, { role: "user", message: "Hello", time_in_call_secs: 6 }], ...extra }] });
  const fast = { pollIntervalMs: 1, simTimeoutMs: 500 };

  it("creates the test once, runs it, polls until done and maps the run", async () => {
    let polls = 0;
    const calls = setup((m, p) => {
      if (m === "GET" && p.startsWith("/v1/convai/agent-testing?")) return json({ tests: [], has_more: false });
      if (m === "POST" && p === "/v1/convai/agent-testing/create") return json({ id: "t1" });
      if (m === "POST" && p.endsWith("/run-tests")) return json({ id: "inv1", test_runs: [] });
      return run(++polls < 2 ? "pending" : "passed");
    });
    const r = await new RealEleven("k", fast).simulateConversation("agent_1", "busy", VARS);
    expect(calls.map((c) => `${c.method} ${c.path.split("?")[0]}`)).toEqual(["GET /v1/convai/agent-testing", "POST /v1/convai/agent-testing/create", "POST /v1/convai/agents/agent_1/run-tests", "GET /v1/convai/test-invocations/inv1", "GET /v1/convai/test-invocations/inv1"]);
    expect(calls[0].path).toContain("search=reconnect-seed-busy");
    expect(calls[1].body).toMatchObject({ name: "reconnect-seed-busy", type: "simulation", dynamic_variables: VARS, tool_mock_config: { mocking_strategy: "all" } });
    expect(calls[1].body.success_conditions).toHaveLength(1); expect(calls[1].body.simulation_scenario).toMatch(/after 5/);
    expect(calls[2].body).toEqual({ tests: [{ test_id: "t1" }], name: "reconnect-seed-busy" });
    expect(r).toMatchObject({ conversationId: "sim_trun_1", status: "done", durationSec: 6, analysis: { call_successful: "success", data_collection_results: { outcome: { value: "callback" } } } });
    expect(r.transcript.map((t) => t.role)).toEqual(["agent", "user"]);
  });
  it("reuses an existing test by name (update, no second create) and gives no outcome when the evaluation fails", async () => {
    const calls = setup((m, p) => {
      if (m === "GET" && p.startsWith("/v1/convai/agent-testing?")) return json({ tests: [{ id: "t1", name: "reconnect-seed-warm", type: "simulation" }, { id: "x", name: "reconnect-seed-warm-old", type: "simulation" }] });
      if (m === "PUT") return json({ id: "t1" });
      if (m === "POST") return json({ id: "inv1", test_runs: [] });
      return run("failed");
    });
    const r = await new RealEleven("k", fast).simulateConversation("agent_1", "warm", VARS);
    expect(calls.map((c) => `${c.method} ${c.path.split("?")[0]}`).slice(0, 3)).toEqual(["GET /v1/convai/agent-testing", "PUT /v1/convai/agent-testing/t1", "POST /v1/convai/agents/agent_1/run-tests"]);
    expect(calls.some((c) => c.path.endsWith("/create"))).toBe(false);
    expect(r.analysis).toMatchObject({ call_successful: "failure" }); expect(r.analysis).not.toHaveProperty("data_collection_results");
  });
  it("times out when the run stays pending", async () => {
    setup((m, p) => (m === "GET" && p.startsWith("/v1/convai/agent-testing?") ? json({ tests: [{ id: "t1", name: "reconnect-seed-warm" }] }) : m === "GET" ? run("pending") : json({ id: "inv1" })));
    await expect(new RealEleven("k", { pollIntervalMs: 5, simTimeoutMs: 30 }).simulateConversation("agent_1", "warm", VARS)).rejects.toThrow(/timed out/);
  });
  it("a 4xx is final: 410 on run-tests and 404 while polling are not retried, with a short message", async () => {
    let n = 0;
    setup((m, p) => { n++; return m === "GET" && p.startsWith("/v1/convai/agent-testing?") ? json({ tests: [{ id: "t1", name: "reconnect-seed-warm" }] }) : m === "PUT" ? json({}) : json({ detail: { code: "endpoint_sunset", message: "secret-ish text" } }, 410); });
    const err = await new RealEleven("k", fast).simulateConversation("agent_1", "warm", VARS).catch((e) => e);
    expect(err).toBeInstanceOf(ElevenHttpError); expect(err.status).toBe(410); expect(err.message).toMatch(/410 \(endpoint removed\)/); expect(err.message).not.toContain("secret-ish"); expect(n).toBe(3);
    n = 0;
    setup((m, p) => { n++; return m === "GET" && p.startsWith("/v1/convai/agent-testing?") ? json({ tests: [{ id: "t1", name: "reconnect-seed-warm" }] }) : m === "POST" ? json({ id: "inv1" }) : m === "PUT" ? json({}) : json({}, 404); });
    await expect(new RealEleven("k", fast).simulateConversation("agent_1", "warm", VARS)).rejects.toThrow(/404/); expect(n).toBe(4);
  });
  it("keeps polling through a transient 5xx", async () => {
    let g = 0;
    setup((m, p) => (m === "GET" && p.startsWith("/v1/convai/agent-testing?") ? json({ tests: [{ id: "t1", name: "reconnect-seed-warm" }] }) : m === "PUT" ? json({}) : m === "POST" ? json({ id: "inv1" }) : ++g === 1 ? json({}, 503) : run("passed")));
    expect((await new RealEleven("k", fast).simulateConversation("agent_1", "warm", VARS)).status).toBe("done");
  });
  it("mock mimics the flow: one reusable test per persona", async () => {
    mockEleven.reset();
    await mockEleven.simulateConversation("a", "warm", {}); await mockEleven.simulateConversation("a", "warm", {});
    expect([...mockEleven.simTests]).toEqual(["reconnect-seed-warm"]); expect(mockEleven.simRuns).toBe(2);
  });
});
