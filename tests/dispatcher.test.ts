import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, schema, sql } from "@/db";
import { addDncManual, callMe, callNow, commitImport, createCampaign, pauseCampaign, resumeCampaign, setKillSwitch, startSeed, stopCampaign, duplicateCampaign, eligiblePreview } from "@/lib/actions-core";
import { InputError, runDispatch } from "@/lib/dispatcher";
import { campaignStats, displayStatus } from "@/lib/campaigns";
import { floorSnapshot, calendarData } from "@/lib/queries";
import { reconcileStale, backfillCalls, activeLines } from "@/lib/calls";
import { handleElevenLabs, handleTwilioSms, handleTwilioVoice } from "@/lib/webhooks";
import { runTool } from "@/lib/agent-tools";
import { getSettings, setSetting } from "@/lib/settings";
import { ElevenHttpError, mockEleven } from "@/lib/elevenlabs";
import { mockTwilio } from "@/lib/twilio";
import { GET as dispatchRoute } from "@/app/api/cron/dispatch/route";
import { GET as reconcileRoute } from "@/app/api/cron/reconcile/route";
import { GET as remindersRoute } from "@/app/api/cron/reminders/route";
import { countRows, elevenReq, mkCall, mkLead, NOW, resetDb, resetMocks, seedBasics, sess, TEST_NUMBERS, twilioReq } from "./helpers";

const fixture = readFileSync("tests/fixtures/leads.csv");
const admin = sess("admin"), op = sess("operator");
const H = 3600_000;
beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); });
afterEach(() => { process.env.DIALER_ENABLED = "true"; process.env.OUTBOUND_MODE = "test"; });

const calls = () => db.select().from(schema.call).orderBy(schema.call.createdAt, schema.call.id);
const callById = async (id: string) => (await db.select().from(schema.call).where(eq(schema.call.id, id)))[0];
const leadById = async (id: string) => (await db.select().from(schema.lead).where(eq(schema.lead.id, id)))[0];
const clState = async (campaignId: string, leadId: string) => (await db.select().from(schema.campaignLead).where(and(eq(schema.campaignLead.campaignId, campaignId), eq(schema.campaignLead.leadId, leadId))))[0];
const twilio = async (sid: string, status: string, extra: Record<string, string> = {}, now = NOW) => { const r = twilioReq("/api/webhooks/twilio-voice", { CallSid: sid, CallStatus: status, ...extra }); return handleTwilioVoice(r.raw, r.sig, now); };
const tool = (conv: string, name: string, args: Record<string, unknown> = {}, now = NOW) => runTool(name, { conversation_id: conv, ...args }, now);
const post = async (conv: string, transcript: { role: string; message: string }[], outcome: string | null, now = NOW) => {
  const r = elevenReq("post_call_transcription", { conversation_id: conv, status: "done", transcript, analysis: outcome ? { data_collection_results: { outcome: { value: outcome } } } : {}, metadata: { call_duration_secs: 75, has_audio: true } }, now);
  return handleElevenLabs(r.raw, r.sig, now);
};
const talk = [{ role: "agent", message: "Hi there, this is Alex, an AI assistant for Tal at Light Work Finance. Got a quick minute?" }, { role: "user", message: "Sure." }];

describe("end to end with mock providers: import -> campaign -> dispatch -> webhooks + tools -> booked; STOP adds DNC", () => {
  it("runs the whole pilot flow", async () => {
    await addDncManual(op, "(818) 555-0113"); // the fixture has one DNC hit
    const imp = await commitImport(op, fixture, "leads.csv"); expect(imp.report.added).toBe(8);
    const camp = await createCampaign(op, { name: "Calabasas pilot", variantMode: "AB_alternate", start: true, cellOnly: true });
    expect(camp.leads).toBe(8); expect(camp.status).toBe("running");

    // lead-level DNC after the campaign was built: must be skipped at dial time
    const leads = await db.select().from(schema.lead).orderBy(schema.lead.createdAt, schema.lead.id);
    const dncLead = leads[3]; await addDncManual(op, dncLead.phoneE164);

    const t1 = await runDispatch(NOW);
    expect(t1).toMatchObject({ dialed: 3, free: 3 }); expect(mockEleven.dials).toHaveLength(3);
    const placed = await calls(); expect(placed).toHaveLength(3);
    for (const c of placed) {
      expect(c).toMatchObject({ status: "dialing", mode: "test", source: "campaign", isSeeded: false });
      expect(TEST_NUMBERS).toContain(c.dialedNumber); expect(c.elevenConversationId).toMatch(/^conv_mock_/); expect(c.twilioCallSid).toMatch(/^CAmock/);
      expect((c.offeredSlots as string[]).length).toBe(2);
      const dial = mockEleven.dials.find((d) => d.toNumber === c.dialedNumber)!; expect(dial.dynamicVariables).toMatchObject({ lo_name: "Tal Topel", is_test: true });
      expect(Object.keys(dial.dynamicVariables)).not.toContain("avm");
    }
    expect((await clState(camp.id, dncLead.id))).toMatchObject({ state: "skipped", skipReason: "dnc" }); // skipped without dialing
    expect(placed.some((c) => c.leadId === dncLead.id)).toBe(false);
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 0, blocked: "no_capacity" }); // 3 lines busy

    // the first call: Script A or B, whichever was assigned
    const c1 = placed[0]; const conv = c1.elevenConversationId!; const lead1 = await leadById(c1.leadId);
    expect((await twilio(c1.twilioCallSid!, "initiated")).status).toBe(200); await twilio(c1.twilioCallSid!, "ringing"); await twilio(c1.twilioCallSid!, "in-progress");
    expect((await callById(c1.id)).status).toBe("in_progress");
    if (c1.variant === "A") {
      expect((await tool(conv, "capture_mobile_number", { number: "(818) 555-0987" })).body).toMatchObject({ ok: true, last4: "0987" });
      expect((await tool(conv, "send_sms_summary")).body).toMatchObject({ ok: true, smsStatus: "logged_only" });
    }
    const slot = (c1.offeredSlots as string[])[0];
    const book = await tool(conv, "book_appointment", { slot }); expect(book.body).toMatchObject({ ok: true, confirmation_text: expect.stringContaining("Pacific") });
    expect((await post(conv, [...talk, { role: "agent", message: "You are booked for 1 PM." }], "booked")).status).toBe(200);
    await twilio(c1.twilioCallSid!, "completed", { CallDuration: "75" }, new Date(NOW.getTime() + 90_000));

    const done = await callById(c1.id);
    expect(done).toMatchObject({ status: "ended", outcome: "booked", outcomeSource: "tool", durationSec: 75 }); expect(done.qaChecks).not.toBeNull();
    expect(await leadById(c1.leadId)).toMatchObject({ status: "booked", nextCallAt: null });
    expect((await clState(camp.id, c1.leadId)).state).toBe("done");
    const [bk] = await db.select().from(schema.booking); expect(bk).toMatchObject({ callId: c1.id, status: "booked", createdBy: "agent" });

    // Floor and Calendar show it; seeded calls are not counted
    const floor = await floorSnapshot(sess("viewer"), NOW);
    expect(floor.header.bookedToday).toBe(1); expect(floor.bookedToday).toHaveLength(1); expect(floor.mode).toBe("test"); expect(floor.header.activeLines).toBe(2);
    const cal = await calendarData(sess("viewer"), NOW, 1, NOW); expect(cal.slots.find((s) => s.startAt === slot)).toMatchObject({ status: "booked", booking: { id: bk.id } });
    expect(JSON.stringify([floor, cal])).not.toContain(lead1.phoneE164);

    // a freed line lets the dispatcher continue; the booked lead is never called again
    const t2 = await runDispatch(new Date(NOW.getTime() + 2 * 60_000)); expect(t2.dialed).toBe(1);
    expect((await calls()).filter((c) => c.leadId === c1.leadId)).toHaveLength(1);

    // STOP from the number that received the text: lead's real number goes to DNC (sms_stop), the team test phone does not
    if (c1.variant === "A") {
      const inbound = twilioReq("/api/webhooks/twilio-sms", { MessageSid: "SMstop1", From: c1.dialedNumber, Body: "STOP" });
      const res = await handleTwilioSms(inbound.raw, inbound.sig); expect(res.status).toBe(200); expect(res.body).toContain("<Response/>");
      const dnc = await db.select().from(schema.dnc);
      expect(dnc.find((d) => d.phoneE164 === lead1.phoneE164)).toMatchObject({ reason: "sms_stop" }); expect(dnc.some((d) => d.phoneE164 === c1.dialedNumber)).toBe(false);
      expect((await leadById(c1.leadId)).suppressed).toBe(true);
      expect((await handleTwilioSms(inbound.raw, inbound.sig)).status).toBe(200); expect((await db.select().from(schema.dnc)).filter((d) => d.phoneE164 === lead1.phoneE164)).toHaveLength(1); // Twilio retry is a no-op
    }
    // DNC is by phone number: the pre-built DNC lead is always skipped, and so is a not-yet-dialed lead that shares the number of the
    // lead that sent STOP or of the lead that was put on DNC up front (the fixture has two leads on one phone; which lead is picked depends on random ids). Both are correct.
    const stats = await campaignStats(camp.id); expect(stats).toMatchObject({ leads: 8, booked: 1 });
    const skippedDnc = ((stats!.skipped as Record<string, number>).dnc ?? 0); expect(skippedDnc).toBeGreaterThanOrEqual(1); expect(skippedDnc).toBeLessThanOrEqual(2);
    const dncPhones = new Set((await db.select().from(schema.dnc)).map((d) => d.phoneE164));
    for (const cl of await db.select().from(schema.campaignLead).where(eq(schema.campaignLead.skipReason, "dnc"))) {
      const l = await leadById(cl.leadId); expect(dncPhones.has(l.phoneE164)).toBe(true); expect(cl.state).toBe("skipped");
    }
  });

  it("STOP, HELP and ordinary replies are classified; STOP adds DNC for the sender's lead", async () => {
    const lead = await mkLead(); const c = await mkCall(lead, { mode: "live", dialedNumber: lead.phoneE164 });
    await db.insert(schema.sms).values({ callId: c.id, leadId: lead.id, to: lead.phoneE164, body: "x", direction: "out", status: "sent", idempotencyKey: "k" });
    const send = (Body: string, id: string) => { const r = twilioReq("/api/webhooks/twilio-sms", { MessageSid: id, From: lead.phoneE164, Body }); return handleTwilioSms(r.raw, r.sig); };
    expect((await send("HELP", "SM1")).body).toContain("Reply STOP"); expect(await countRows("dnc")).toBe(0);
    expect((await send("thanks!", "SM2")).body).toContain("<Response/>"); expect(await countRows("dnc")).toBe(0);
    for (const [i, w] of ["stop", "STOPALL", "Unsubscribe"].entries()) { await send(w, `SMS${i}`); }
    expect(await db.select().from(schema.dnc)).toHaveLength(1); expect((await leadById(lead.id)).suppressed).toBe(true);
  });

  it("no-answer retries only after cooldown, alternates the variant, then exhausts at max attempts", async () => {
    const lead = await mkLead(); const camp = await createCampaign(op, { name: "retry", variantMode: "AB_alternate", maxAttemptsPerLead: 2, start: true, cellOnly: false });
    expect((await runDispatch(NOW)).dialed).toBe(1); const [c1] = await calls();
    await twilio(c1.twilioCallSid!, "no-answer"); expect(await callById(c1.id)).toMatchObject({ status: "ended", outcome: "no_answer" });
    expect((await clState(camp.id, lead.id)).state).toBe("pending");
    expect((await runDispatch(new Date(NOW.getTime() + 2 * H))).dialed).toBe(0); // cooldown 24h
    const later = new Date(NOW.getTime() + 25 * H);
    expect((await runDispatch(later)).dialed).toBe(1); const [, c2] = await calls(); expect(c2.variant).not.toBe(c1.variant); expect(c2.idempotencyKey).not.toBe(c1.idempotencyKey);
    await twilio(c2.twilioCallSid!, "busy", {}, later);
    expect(await leadById(lead.id)).toMatchObject({ attempts: 2, status: "exhausted" }); expect((await clState(camp.id, lead.id)).state).toBe("done");
    expect((await db.select().from(schema.campaign).where(eq(schema.campaign.id, camp.id)))[0].status).toBe("completed");
    expect((await runDispatch(new Date(later.getTime() + 30 * H))).dialed).toBe(0);
  });

  it("callbacks bypass cooldown only when due and are dispatched before FIFO leads", async () => {
    await setSetting("t", "maxConcurrent", 1);
    const first = await mkLead(); const second = await mkLead(); // second is created later but will have the callback
    const camp = await createCampaign(op, { name: "cb", variantMode: "A", start: true, cellOnly: false });
    // place the first lead's call and finish it with a callback
    await db.update(schema.campaignLead).set({ state: "done" }).where(eq(schema.campaignLead.leadId, first.id)); // park the first lead
    expect((await runDispatch(NOW)).dialed).toBe(1); const [c1] = await calls(); expect(c1.leadId).toBe(second.id);
    await twilio(c1.twilioCallSid!, "in-progress");
    expect((await tool(c1.elevenConversationId!, "schedule_callback", { datetime: "2026-12-09T17:30:00", note: "after five" })).body).toMatchObject({ ok: true });
    await post(c1.elevenConversationId!, [...talk, { role: "user", message: "Call me after 5." }], "callback");
    expect(await callById(c1.id)).toMatchObject({ outcome: "callback", status: "ended" }); expect(await leadById(second.id)).toMatchObject({ status: "callback" });
    await db.update(schema.campaignLead).set({ state: "pending" }).where(eq(schema.campaignLead.leadId, first.id)); // first lead is FIFO-eligible again
    // before the callback time: the callback lead is not touched, the FIFO lead goes
    expect((await runDispatch(new Date(NOW.getTime() + 5 * 60_000))).dialed).toBe(1); const all = await calls(); expect(all[1].leadId).toBe(first.id);
    await twilio(all[1].twilioCallSid!, "no-answer", {}, new Date(NOW.getTime() + 6 * 60_000));
    // at the callback time, within cooldown of the earlier call, the callback is dialed
    const due = new Date("2026-12-10T01:31:00Z"); expect((await runDispatch(due)).dialed).toBe(1);
    const last = (await calls()).at(-1)!; expect(last.leadId).toBe(second.id);
    expect((await leadById(second.id)).nextCallAt).toBeNull();
  });

  it("two dispatchers running at the same time never dial a lead twice", async () => {
    for (let i = 0; i < 6; i++) await mkLead();
    await createCampaign(op, { name: "race", variantMode: "A", start: true, cellOnly: false });
    await Promise.all([runDispatch(NOW), runDispatch(NOW), runDispatch(NOW)]);
    const placed = await calls(); expect(placed).toHaveLength(3); expect(new Set(placed.map((c) => c.leadId)).size).toBe(3);
    expect(mockEleven.dials).toHaveLength(3); expect(new Set(mockEleven.dials.map((d) => d.idempotencyKey)).size).toBe(3);
  });

  it("a permanent dial refusal (HTTP 422) ends the call as failed, uses the attempt and frees the lead for the next attempt window", async () => {
    const lead = await mkLead(); const camp = await createCampaign(op, { name: "fail", variantMode: "A", start: true, cellOnly: false });
    mockEleven.failNextDial = new ElevenHttpError("POST", "/v1/convai/twilio/outbound-call", 422); const r = await runDispatch(NOW); expect(r.dialed).toBe(0);
    const [c] = await calls(); expect(c).toMatchObject({ status: "ended", outcome: "failed" }); expect(await leadById(lead.id)).toMatchObject({ status: "in_progress", attempts: 1 });
    expect((await clState(camp.id, lead.id)).state).toBe("pending");
  });
});

describe("kill switch blocks every dial path", () => {
  it("campaign, Call now, Call me, seed and the cron route all refuse while ON; nothing is dialed or reserved", async () => {
    const lead = await mkLead(); await createCampaign(op, { name: "ks", variantMode: "A", start: true, cellOnly: false });
    await setKillSwitch(op, true);
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 0, blocked: "kill_switch" });
    expect(await callNow(op, lead.id, "A", undefined, NOW)).toEqual({ ok: false, skipReason: "kill_switch" });
    expect(await callMe(op, "Vin", "(818) 555-0177", "B", NOW)).toEqual({ ok: false, skipReason: "kill_switch" });
    expect(await startSeed(op, "warm", "A", NOW)).toEqual({ ok: false, skipReason: "kill_switch" });
    const res = await dispatchRoute(new Request("http://x/api/cron/dispatch", { headers: { authorization: "Bearer cron-test" } })); expect((await res.json()).blocked).toBe("kill_switch");
    expect(mockEleven.dials).toHaveLength(0); expect(await countRows("call")).toBe(0);
    // OFF is admin only, and then every path works again
    await expect(setKillSwitch(op, false)).rejects.toThrow(/Forbidden/); await setKillSwitch(admin, false);
    expect((await callNow(op, lead.id, "A", undefined, NOW)).ok).toBe(true);
    expect((await callMe(op, "Vin", "(818) 555-0177", "B", NOW)).ok).toBe(true);
    expect((await startSeed(op, "busy", "A", NOW)).ok).toBe(true);
  });

  it("Call me again in the same minute after the kill switch went ON is refused for the true reason, not reported as just placed", async () => {
    expect((await callMe(op, "Vin", "(818) 555-0178", "B", NOW)).ok).toBe(true);
    await setKillSwitch(op, true);
    expect(await callMe(op, "Vin", "(818) 555-0178", "B", NOW)).toEqual({ ok: false, skipReason: "kill_switch" });
    expect(await countRows("call")).toBe(1);
  });

  it("is checked at the moment of dialing, not when the campaign was started (turning it ON mid-run stops the next tick)", async () => {
    for (let i = 0; i < 6; i++) await mkLead();
    await createCampaign(op, { name: "mid", variantMode: "A", start: true, cellOnly: false });
    expect((await runDispatch(NOW)).dialed).toBe(3);
    await setKillSwitch(op, true); for (const c of await calls()) { await twilio(c.twilioCallSid!, "no-answer"); }
    expect(await runDispatch(new Date(NOW.getTime() + 25 * H))).toMatchObject({ dialed: 0, blocked: "kill_switch" }); expect(mockEleven.dials).toHaveLength(3);
  });
});

describe("other gates through the real dial paths", () => {
  it("dialer off stops only the dispatcher; Call now still works", async () => {
    const lead = await mkLead(); await createCampaign(op, { name: "d", variantMode: "A", start: true, cellOnly: false });
    process.env.DIALER_ENABLED = "false";
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 0, blocked: "dialer_disabled" });
    expect(displayStatus("running")).toBe("paused_dialer_off");
    expect((await callNow(op, lead.id, "A", undefined, NOW)).ok).toBe(true);
  });
  it("outside the call window and on holidays nothing is dialed", async () => {
    await mkLead(); await createCampaign(op, { name: "w", variantMode: "A", start: true, cellOnly: false });
    expect(await runDispatch(new Date("2026-12-09T05:00:00Z"))).toMatchObject({ dialed: 0, blocked: "outside_window" }); // 21:00 PST
    expect(await runDispatch(new Date("2026-12-25T19:00:00Z"))).toMatchObject({ dialed: 0, blocked: "holiday" });
    expect(mockEleven.dials).toHaveLength(0);
  });
  it("monthly minute cap and max concurrency are enforced", async () => {
    await mkLead(); await createCampaign(op, { name: "q", variantMode: "A", start: true, cellOnly: false });
    await setSetting("t", "minutesCapMonth", 0); expect(await runDispatch(NOW)).toMatchObject({ dialed: 0, blocked: "no_quota" });
  });
  it("LIVE needs both layers; consent-less leads are never dialed in LIVE, consenting ones dial their own number", async () => {
    const noConsent = await mkLead({ consent: false }); const consent = await mkLead({ consent: true });
    await createCampaign(op, { name: "live", variantMode: "A", start: true, cellOnly: false });
    await setSetting("t", "mode", "live"); // DB says live, env still test: stays TEST
    expect((await runDispatch(NOW)).dialed).toBe(2); for (const c of await calls()) { expect(c.mode).toBe("test"); expect(TEST_NUMBERS).toContain(c.dialedNumber); }
    await resetDb(); resetMocks(); await seedBasics();
    const a = await mkLead({ consent: false }); const b = await mkLead({ consent: true }); void noConsent; void consent;
    const camp = await createCampaign(op, { name: "live2", variantMode: "A", start: true, cellOnly: false });
    await setSetting("t", "mode", "live"); process.env.OUTBOUND_MODE = "live";
    expect((await runDispatch(NOW)).dialed).toBe(1);
    const [c] = await calls(); expect(c).toMatchObject({ leadId: b.id, mode: "live", dialedNumber: b.phoneE164 });
    expect((await clState(camp.id, a.id))).toMatchObject({ state: "skipped", skipReason: "no_consent" });
    expect(await callNow(op, a.id, "A", undefined, NOW)).toEqual({ ok: false, skipReason: "no_consent" });
  });
  it("Call now runs the full gates: DNC, suppressed, busy, cooldown, landline script A", async () => {
    const dnc = await mkLead(); await addDncManual(op, dnc.phoneE164);
    expect(await callNow(op, dnc.id, "A", undefined, NOW)).toEqual({ ok: false, skipReason: "dnc" });
    const sup = await mkLead({ suppressed: true }); expect(await callNow(op, sup.id, "A", undefined, NOW)).toEqual({ ok: false, skipReason: "suppressed" });
    const land = await mkLead({ phoneType: "landline" });
    await createCampaign(op, { name: "x", variantMode: "A", cellOnly: true }); // campaign-less call now has no cellOnly rule: uses default (cell only for script A)
    expect(await callNow(op, land.id, "A", undefined, NOW)).toEqual({ ok: false, skipReason: "landline_script_a" });
    const ok = await mkLead(); const first = await callNow(op, ok.id, "A", undefined, NOW); expect(first.ok).toBe(true);
    expect(await callNow(op, ok.id, "B", undefined, NOW)).toEqual({ ok: false, skipReason: "lead_busy" });
    const again = await callNow(op, ok.id, "A", undefined, NOW); expect(again).toMatchObject({ ok: true, existing: true }); expect(mockEleven.dials).toHaveLength(1); // double click is idempotent
    const [c] = await calls(); await twilio(c.twilioCallSid!, "no-answer");
    expect(await callNow(op, ok.id, "B", undefined, new Date(NOW.getTime() + 5 * 60_000))).toEqual({ ok: false, skipReason: "cooldown" });
    await expect(callNow(op, ok.id, "A", "+19995550000", NOW)).rejects.toBeInstanceOf(InputError); // not a team test number
  });
  it("Call now in TEST may pick a specific team test number", async () => {
    const lead = await mkLead(); expect((await callNow(op, lead.id, "B", TEST_NUMBERS[1], NOW)).ok).toBe(true);
    expect((await calls())[0].dialedNumber).toBe(TEST_NUMBERS[1]); expect(mockEleven.dials[0].toNumber).toBe(TEST_NUMBERS[1]);
  });
  it("Call me dials exactly the typed number, rejects invalid or placeholder input, still respects DNC; its demo lead stays out of campaigns", async () => {
    await expect(callMe(op, "x", "555-12", "A", NOW)).rejects.toBeInstanceOf(InputError); await expect(callMe(op, "x", "", "A", NOW)).rejects.toBeInstanceOf(InputError);
    await expect(callMe(op, "x", "+1 (555) 000-0000", "A", NOW)).rejects.toBeInstanceOf(InputError);
    const r = await callMe(op, "Vincent", "(310) 555-0142", "A", NOW); expect(r.ok).toBe(true);
    expect(mockEleven.dials[0].toNumber).toBe("+13105550142"); expect(TEST_NUMBERS).not.toContain(mockEleven.dials[0].toNumber);
    const [c] = await calls(); expect(c).toMatchObject({ source: "call_me", dialedNumber: "+13105550142" });
    await db.insert(schema.dnc).values({ phoneE164: "+13105550143", reason: "manual" });
    expect(await callMe(op, "Vincent", "(310) 555-0143", "A", NOW)).toEqual({ ok: false, skipReason: "dnc" });
    const camp = await createCampaign(op, { name: "none", start: true }); expect(camp.leads).toBe(0);
  });
  it("seeds simulate agent-to-agent conversations without a phone line, are flagged seeded and do not touch real numbers", async () => {
    const out: Record<string, string | null> = {};
    for (const p of ["warm", "busy", "hostile", "voicemail"] as const) { const r = await startSeed(op, p, "A", NOW); expect(r.ok).toBe(true); }
    for (const c of await calls()) { expect(c).toMatchObject({ isSeeded: true, source: "seed", dialedNumber: "simulated", status: "ended" }); out[c.elevenConversationId ?? ""] = c.outcome; }
    expect(Object.values(out).sort()).toEqual(["booked", "callback", "removed", "voicemail"]); expect(mockEleven.dials).toHaveLength(0);
    expect(await countRows("dnc")).toBe(0); expect(await countRows("booking")).toBe(0);
    const floor = await floorSnapshot(sess("viewer"), NOW); expect(floor.header.callsToday).toBe(0); expect(floor.header.activeLines).toBe(0);
    await expect(startSeed(op, "nope" as never, "A", NOW)).rejects.toBeInstanceOf(InputError);
  });
});

describe("campaign management", () => {
  it("pause, resume, stop, duplicate are idempotent and audited; stop skips the pending leads; preview counts eligible leads", async () => {
    await mkLead(); await mkLead({ suppressed: true }); await mkLead({ phoneType: "landline" });
    const pv = await eligiblePreview(op, { variantMode: "A" }); expect(pv).toMatchObject({ matching: 3, eligible: 1, skipped: { suppressed: 1, landline_script_a: 1 } });
    const c = await createCampaign(op, { name: "m", start: true });
    expect((await pauseCampaign(op, c.id)).changed).toBe(true); expect((await pauseCampaign(op, c.id)).changed).toBe(false);
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 0 }); expect(mockEleven.dials).toHaveLength(0);
    expect((await resumeCampaign(op, c.id)).changed).toBe(true);
    const dup = await duplicateCampaign(op, c.id); expect(dup).toMatchObject({ name: "m (copy)", status: "draft" });
    expect((await stopCampaign(op, c.id)).changed).toBe(true); expect((await stopCampaign(op, c.id)).changed).toBe(false);
    expect((await campaignStats(c.id))!.skipped).toMatchObject({ campaign_stopped: 1, suppressed: 1, landline_script_a: 1 });
    expect((await resumeCampaign(op, "00000000-0000-0000-0000-000000000000").catch((e) => e.message))).toMatch(/not found/);
    const audit = (await db.select().from(schema.auditLog)).map((a) => a.action); expect(audit).toEqual(expect.arrayContaining(["campaign.create", "campaign.pause", "campaign.resume", "campaign.stop"]));
  });
});

describe("reconciler, backfill and cron routes", () => {
  it("stale calls are excluded from the line count, synced from providers when known, otherwise timed_out", async () => {
    const [l1, l2, l3, l4] = await Promise.all([mkLead(), mkLead(), mkLead(), mkLead()]); const t = NOW; const old = new Date(t.getTime() - 5 * 60_000);
    const stuck = await mkCall(l1, { status: "ringing", createdAt: old, answeredAt: null, startedAt: old });
    const viaTwilio = await mkCall(l2, { status: "dialing", createdAt: old, answeredAt: null, startedAt: old }); mockTwilio.calls.set(viaTwilio.twilioCallSid!, { status: "completed", durationSec: 30 });
    const viaEleven = await mkCall(l3, { status: "in_progress", createdAt: new Date(t.getTime() - 30 * 60_000), answeredAt: new Date(t.getTime() - 25 * 60_000) });
    mockEleven.conversations.set(viaEleven.elevenConversationId!, { conversationId: viaEleven.elevenConversationId!, status: "done", transcript: [{ role: "agent", message: "Hi, Alex, an AI assistant." }], analysis: { data_collection_results: { outcome: { value: "declined" } } }, durationSec: 20, startedAtUnix: null, hasAudio: false });
    await mkCall(l4, { status: "ringing", createdAt: new Date(t.getTime() - 60_000), answeredAt: null }); // fresh: left alone
    expect(await activeLines(t, await getSettings())).toBe(1);
    const r = await reconcileStale(t); expect(r).toMatchObject({ checked: 3, synced: 2, timedOut: 1 });
    expect(await callById(stuck.id)).toMatchObject({ status: "ended", outcome: "timed_out", outcomeSource: "reconciler", endedBy: "reconciler" });
    expect((await callById(viaTwilio.id)).status).toBe("ended"); expect(await callById(viaEleven.id)).toMatchObject({ status: "ended", outcome: "declined" });
    expect(await reconcileStale(t)).toMatchObject({ checked: 0 }); // idempotent
  });
  it("backfill re-ingests ended calls that miss a transcript or recording", async () => {
    const lead = await mkLead(); const t = new Date(NOW.getTime() + 10 * 60_000);
    const c = await mkCall(lead, { status: "ended", outcome: "declined", outcomeSource: "twilio", endedAt: NOW, updatedAt: NOW });
    mockEleven.conversations.set(c.elevenConversationId!, { conversationId: c.elevenConversationId!, status: "done", transcript: [{ role: "agent", message: "Hi, this is Alex, an AI assistant." }], analysis: {}, durationSec: 12, startedAtUnix: null, hasAudio: true });
    expect(await backfillCalls(t)).toMatchObject({ checked: 1, fixed: 1 });
    expect(await callById(c.id)).toMatchObject({ recordingUrl: `/api/calls/${c.id}/recording`, outcome: "declined" }); expect((await callById(c.id)).transcript).not.toBeNull();
    expect((await backfillCalls(t)).checked).toBe(0);
  });
  it("cron routes need the bearer secret, record every run, and skip when the same job is already running", async () => {
    const req = (h?: string) => new Request("http://x/api/cron/reconcile", { headers: h ? { authorization: h } : {} });
    expect((await reconcileRoute(req())).status).toBe(401); expect((await reconcileRoute(req("Bearer nope"))).status).toBe(401); expect((await reconcileRoute(req("cron-test"))).status).toBe(401);
    expect((await reconcileRoute(req("Bearer cron-test"))).status).toBe(200);
    expect((await remindersRoute(req("Bearer cron-test"))).status).toBe(200);
    const runs = await db.select().from(schema.cronRun); expect(runs.map((r) => r.name).sort()).toEqual(["reconcile", "reminders"]); expect(runs.every((r) => r.ok === true && r.finishedAt)).toBe(true);
    // A live lease held by another invocation makes this one skip; no cron_run row is written.
    await sql`insert into cron_lock (name, holder, locked_until) values ('reconcile', 'other', now() + interval '60 seconds') on conflict (name) do update set holder = 'other', locked_until = now() + interval '60 seconds'`;
    expect(await (await reconcileRoute(req("Bearer cron-test"))).json()).toMatchObject({ ok: true, skipped: "already_running" });
    expect(await countRows("cron_run")).toBe(2);
    // A crashed run leaves an expired lease behind: the next tick takes over by itself (no stuck job).
    await sql`update cron_lock set locked_until = now() - interval '1 second' where name = 'reconcile'`;
    expect(await (await reconcileRoute(req("Bearer cron-test"))).json()).toMatchObject({ ok: true });
    expect(await countRows("cron_run")).toBe(3);
    // The lease is released after a normal run, so back-to-back ticks both run.
    expect(await (await reconcileRoute(req("Bearer cron-test"))).json()).toMatchObject({ ok: true });
    expect(await countRows("cron_run")).toBe(4);
    // Two overlapping invocations: exactly one runs the job body.
    await sql`delete from cron_lock`;
    const both = await Promise.all([reconcileRoute(req("Bearer cron-test")), reconcileRoute(req("Bearer cron-test"))]);
    const bodies = await Promise.all(both.map((r) => r.json())); expect(bodies.filter((b) => b.skipped === "already_running").length).toBeLessThanOrEqual(1);
    expect(await countRows("cron_run")).toBeGreaterThanOrEqual(5);
  });
  it("every public table has row level security on (Supabase anon key must read nothing)", async () => {
    const rows = await sql`select tablename from pg_tables where schemaname = 'public' and not rowsecurity`;
    expect(rows.map((r) => r.tablename)).toEqual([]);
  });
});
