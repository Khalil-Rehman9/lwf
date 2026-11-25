import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { callMe, callNow, createCampaign, pauseCampaign, stopCampaign } from "@/lib/actions-core";
import { runDispatch } from "@/lib/dispatcher";
import { reconcileStale } from "@/lib/calls";
import { handleElevenLabs, handleTwilioSms } from "@/lib/webhooks";
import { runTool } from "@/lib/agent-tools";
import { classifyInbound } from "@/lib/sms";
import { ElevenHttpError, mockEleven } from "@/lib/elevenlabs";
import { setSetting } from "@/lib/settings";
import { holidayRows } from "@/lib/holidays";
import { countRows, elevenReq, mkCall, mkLead, NOW, resetDb, resetMocks, seedBasics, sess, twilioReq } from "./helpers";

const op = sess("operator");
const H = 3600_000;
beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); });

const leadById = async (id: string) => (await db.select().from(schema.lead).where(eq(schema.lead.id, id)))[0];
const callById = async (id: string) => (await db.select().from(schema.call).where(eq(schema.call.id, id)))[0];
const allCalls = () => db.select().from(schema.call);
const clRow = async (campaignId: string, leadId: string) => (await db.select().from(schema.campaignLead).where(and(eq(schema.campaignLead.campaignId, campaignId), eq(schema.campaignLead.leadId, leadId))))[0];
const tool = (conv: string, name: string, args: Record<string, unknown> = {}, now = NOW) => runTool(name, { conversation_id: conv, ...args }, now);
const post = (conv: string, outcome: string | null, extra: Record<string, unknown> = {}, now = NOW) => {
  const r = elevenReq("post_call_transcription", {
    conversation_id: conv, status: "done", transcript: [{ role: "agent", message: "Hi, this is Reconnect, an AI assistant for Tal at Light Work Finance." }, { role: "user", message: "Hello." }],
    analysis: outcome ? { data_collection_results: { outcome: { value: outcome } } } : {}, metadata: { call_duration_secs: 40, has_audio: false }, ...extra,
  }, now);
  return handleElevenLabs(r.raw, r.sig, now);
};
const endCall = (callId: string) => db.update(schema.call).set({ status: "ended", endedAt: NOW }).where(eq(schema.call.id, callId));
const campaignOf = (name: string) => createCampaign(op, { name, variantMode: "A", start: true, cellOnly: false });

describe("take me off the list reaches DNC even when the add_to_dnc tool never ran", () => {
  it("analysis 'removed' adds DNC (agent_request) and skips pending rows in every campaign", async () => {
    const lead = await mkLead(); const c1 = await campaignOf("a"); const c2 = await campaignOf("b");
    const call = await mkCall(lead, { campaignId: c1.id });
    await db.update(schema.campaignLead).set({ state: "dialing" }).where(eq(schema.campaignLead.campaignId, c1.id));
    expect((await post(call.elevenConversationId!, "removed")).status).toBe(200);
    const dnc = await db.select().from(schema.dnc);
    expect(dnc, "number is on DNC").toHaveLength(1); expect(dnc[0]).toMatchObject({ phoneE164: lead.phoneE164, reason: "agent_request", callId: call.id });
    expect(await leadById(lead.id)).toMatchObject({ status: "removed", suppressed: true });
    expect(await clRow(c2.id, lead.id), "pending row of the other campaign is skipped").toMatchObject({ state: "skipped", skipReason: "dnc" });
    expect((await runDispatch(new Date(NOW.getTime() + 30 * H))).dialed, "never dialed again").toBe(0);
  });

  it("is idempotent with the tool in either order: one DNC row, one audit entry", async () => {
    const a = await mkLead(); const ca = await mkCall(a);
    await tool(ca.elevenConversationId!, "add_to_dnc"); await post(ca.elevenConversationId!, "removed"); await post(ca.elevenConversationId!, "removed");
    const b = await mkLead(); const cb = await mkCall(b);
    await post(cb.elevenConversationId!, "removed"); await tool(cb.elevenConversationId!, "add_to_dnc");
    expect(await db.select().from(schema.dnc)).toHaveLength(2);
    expect((await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "dnc.add")))).toHaveLength(2);
  });

  it("a Call me demo lead never puts the typed number on DNC", async () => {
    const lead = await mkLead({ sourceFile: "call_me" }); const call = await mkCall(lead, { source: "call_me" });
    await post(call.elevenConversationId!, "removed");
    expect(await countRows("dnc")).toBe(0);
  });
});

describe("booked and removed leads are never dialed, whatever campaign they sit in", () => {
  it("a lead booked through campaign A is skipped (already_booked) in campaign B and by Call now", async () => {
    const lead = await mkLead(); const a = await campaignOf("a"); const b = await campaignOf("b");
    await db.update(schema.campaignLead).set({ state: "done" }).where(eq(schema.campaignLead.campaignId, a.id));
    await db.update(schema.lead).set({ status: "booked" }).where(eq(schema.lead.id, lead.id));
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 0 }); expect(mockEleven.dials).toHaveLength(0);
    expect(await clRow(b.id, lead.id), "second campaign row is skipped for good").toMatchObject({ state: "skipped", skipReason: "already_booked" });
    expect(await callNow(op, lead.id, "A", undefined, NOW)).toEqual({ ok: false, skipReason: "already_booked" });
  });

  it("a removed lead without a DNC row is still blocked (lead_removed)", async () => {
    const lead = await mkLead(); const camp = await campaignOf("a");
    await db.update(schema.lead).set({ status: "removed" }).where(eq(schema.lead.id, lead.id));
    expect((await runDispatch(NOW)).dialed).toBe(0);
    expect(await clRow(camp.id, lead.id)).toMatchObject({ state: "skipped", skipReason: "lead_removed" });
  });
});

describe("schedule_callback cannot undo a booking or a removal made in the same call", () => {
  it("after book_appointment the lead stays booked and gets no callback", async () => {
    const lead = await mkLead(); const camp = await campaignOf("a"); const call = await mkCall(lead, { campaignId: camp.id });
    const slot = (call.offeredSlots as string[])[0];
    expect((await tool(call.elevenConversationId!, "book_appointment", { slot })).body).toMatchObject({ ok: true });
    const r = await tool(call.elevenConversationId!, "schedule_callback", { datetime: "2026-12-09T17:30:00", note: "later" });
    expect(r.body).toMatchObject({ ok: false, error: "not_allowed" });
    expect(await leadById(lead.id)).toMatchObject({ status: "booked", nextCallAt: null });
    expect((await callById(call.id)).outcome).toBe("booked");
  });
  it("a Call me test lead booked in an earlier test call still gets its callback", async () => {
    const lead = await mkLead(); await db.update(schema.lead).set({ status: "booked" }).where(eq(schema.lead.id, lead.id));
    const call = await mkCall(lead, { source: "call_me" });
    const r = await tool(call.elevenConversationId!, "schedule_callback", { datetime: "2026-12-09T17:30:00", note: "later" });
    expect(r.body, "an old booking on a reusable test lead must not block a callback test").toMatchObject({ ok: true });
    expect(await leadById(lead.id)).toMatchObject({ status: "callback" });
  });
  it("a Call me test lead booked in this very call still gets no callback", async () => {
    const lead = await mkLead(); const call = await mkCall(lead, { source: "call_me" });
    expect((await tool(call.elevenConversationId!, "book_appointment", { slot: (call.offeredSlots as string[])[0] })).body).toMatchObject({ ok: true });
    const r = await tool(call.elevenConversationId!, "schedule_callback", { datetime: "2026-12-09T17:30:00" });
    expect(r.body, "a booking made in this call must not be undone").toMatchObject({ ok: false, error: "not_allowed" });
  });
  it("after add_to_dnc the lead stays removed and is not put back in the queue", async () => {
    const lead = await mkLead(); const camp = await campaignOf("a"); const call = await mkCall(lead, { campaignId: camp.id });
    await tool(call.elevenConversationId!, "add_to_dnc");
    const r = await tool(call.elevenConversationId!, "schedule_callback", { datetime: "2026-12-09T17:30:00" });
    expect(r.body).toMatchObject({ ok: false, error: "not_allowed" });
    expect(await leadById(lead.id)).toMatchObject({ status: "removed", suppressed: true, nextCallAt: null });
    expect((await clRow(camp.id, lead.id)).state).toBe("skipped");
  });
});

describe("analysis cannot claim a booking that does not exist", () => {
  it("'booked' without a Booking row does not set outcome booked or lock the lead; it is flagged", async () => {
    const lead = await mkLead(); const camp = await campaignOf("a"); const call = await mkCall(lead, { campaignId: camp.id });
    await post(call.elevenConversationId!, "booked");
    const c = await callById(call.id);
    expect(c.outcome, "no booking means not booked").not.toBe("booked");
    expect(c.analysis).toMatchObject({ outcome_unverified: "booked" });
    expect((await leadById(lead.id)).status).not.toBe("booked");
    expect(await countRows("booking")).toBe(0);
  });
  it("'booked' with a Booking row is accepted", async () => {
    const lead = await mkLead(); const call = await mkCall(lead);
    await tool(call.elevenConversationId!, "book_appointment", { slot: (call.offeredSlots as string[])[0] });
    await post(call.elevenConversationId!, "booked");
    expect(await callById(call.id)).toMatchObject({ outcome: "booked" }); expect((await leadById(lead.id)).status).toBe("booked");
  });
});

describe("provider trouble when placing a call", () => {
  const http = (status: number) => new ElevenHttpError("POST", "/v1/convai/twilio/outbound-call", status);
  it.each([429, 500, 503])("HTTP %i gives the attempt back, stops the tick and the next tick dials normally", async (status) => {
    const leads = [await mkLead(), await mkLead(), await mkLead()]; const camp = await campaignOf("a");
    mockEleven.failNextDial = http(status);
    const r = await runDispatch(NOW);
    expect(r).toMatchObject({ dialed: 0, blocked: "provider_unavailable" }); expect(mockEleven.dials, "no second dial in the same tick").toHaveLength(0);
    expect(await countRows("call"), "no failed call row").toBe(0);
    for (const l of leads) expect(await leadById(l.id), "attempt and cooldown untouched").toMatchObject({ attempts: 0, lastCalledAt: null, status: "new" });
    expect((await clRow(camp.id, leads[0].id)).state).toBe("pending");
    expect((await runDispatch(new Date(NOW.getTime() + 60_000))).dialed).toBe(3);
  });
  it("Call now on a provider error reports provider_unavailable and keeps the lead's attempts", async () => {
    const lead = await mkLead(); mockEleven.failNextDial = http(429);
    expect(await callNow(op, lead.id, "A", undefined, NOW)).toEqual({ ok: false, skipReason: "provider_unavailable" });
    expect(await leadById(lead.id)).toMatchObject({ attempts: 0, lastCalledAt: null });
  });
  it("a permanent refusal (422) still ends the call as failed and uses the attempt", async () => {
    const lead = await mkLead(); await campaignOf("a"); mockEleven.failNextDial = http(422);
    expect((await runDispatch(NOW)).dialed).toBe(0);
    expect(await allCalls()).toMatchObject([{ status: "ended", outcome: "failed" }]); expect(await leadById(lead.id)).toMatchObject({ attempts: 1 });
  });
  it("a timeout may have started the call: the call stays open (no orphan) and the post-call webhook adopts it by reference", async () => {
    const lead = await mkLead(); await campaignOf("a"); mockEleven.failNextDial = new DOMException("The operation timed out", "TimeoutError");
    expect((await runDispatch(NOW)).dialed, "the line is held").toBe(1);
    const [c] = await allCalls();
    expect(c).toMatchObject({ status: "dialing", outcome: null, elevenConversationId: null }); expect(await leadById(lead.id)).toMatchObject({ attempts: 1 });
    expect((await runDispatch(NOW)).dialed, "no second call to the same lead").toBe(0);
    await post("conv_late_1", "declined", { conversation_initiation_client_data: { dynamic_variables: { call_ref: c.id } } });
    expect(await callById(c.id)).toMatchObject({ elevenConversationId: "conv_late_1", status: "ended", outcome: "declined" });
  });
  it("a timeout call nobody claims is closed by the reconciler as failed", async () => {
    await mkLead(); await campaignOf("a"); mockEleven.failNextDial = new DOMException("The operation timed out", "TimeoutError");
    await runDispatch(NOW); const [c] = await allCalls();
    await reconcileStale(new Date(NOW.getTime() + 30 * 60_000));
    expect(await callById(c.id)).toMatchObject({ status: "ended", outcome: "failed" });
  });
  it("a webhook with an unknown reference does not adopt another call", async () => {
    const lead = await mkLead(); const open = await mkCall(lead, { elevenConversationId: null, status: "dialing" });
    await post("conv_other", "declined", { conversation_initiation_client_data: { dynamic_variables: { call_ref: "not-a-call" } } });
    expect((await callById(open.id)).elevenConversationId).toBeNull();
  });
});

describe("a callback the homeowner asked for is honoured without a running campaign", () => {
  const due = new Date(NOW.getTime() - 60_000);
  it("a lead with no campaign row is called when the callback is due, not before", async () => {
    const lead = await mkLead({ status: "callback", nextCallAt: new Date(NOW.getTime() + 2 * H) });
    expect((await runDispatch(NOW)).dialed).toBe(0);
    await db.update(schema.lead).set({ nextCallAt: due }).where(eq(schema.lead.id, lead.id));
    expect((await runDispatch(NOW)).dialed).toBe(1);
    expect((await allCalls())[0]).toMatchObject({ leadId: lead.id, source: "campaign" }); expect(await leadById(lead.id)).toMatchObject({ status: "in_progress", nextCallAt: null });
    expect((await runDispatch(NOW)).dialed, "called once").toBe(0);
  });
  it("a paused or stopped campaign does not hold back a due callback", async () => {
    const a = await mkLead(); const b = await mkLead(); const camp = await campaignOf("a");
    await pauseCampaign(op, camp.id);
    await db.update(schema.lead).set({ status: "callback", nextCallAt: due }).where(eq(schema.lead.id, a.id));
    expect((await runDispatch(NOW)).dialed).toBe(1); expect((await allCalls())[0].leadId).toBe(a.id);
    const camp2 = await campaignOf("b"); await stopCampaign(op, camp2.id);
    await db.update(schema.lead).set({ status: "callback", nextCallAt: due }).where(eq(schema.lead.id, b.id));
    expect((await runDispatch(NOW)).dialed).toBe(1); expect((await allCalls()).some((c) => c.leadId === b.id)).toBe(true);
  });
  it("still goes through every gate: DNC, suppressed, kill switch, window", async () => {
    const dnc = await mkLead({ status: "callback", nextCallAt: due }); await db.insert(schema.dnc).values({ phoneE164: dnc.phoneE164, reason: "manual" });
    await mkLead({ status: "callback", nextCallAt: due, suppressed: true });
    expect((await runDispatch(NOW)).dialed).toBe(0);
    expect(await leadById(dnc.id), "a callback that can never be made leaves the queue").toMatchObject({ status: "exhausted", nextCallAt: null });
    await mkLead({ status: "callback", nextCallAt: due });
    expect((await runDispatch(new Date("2026-12-09T05:00:00Z"))).dialed, "outside calling hours").toBe(0);
    await setSetting("t", "killSwitch", true); expect((await runDispatch(NOW)).blocked).toBe("kill_switch");
    expect(mockEleven.dials).toHaveLength(0);
  });
  it("a Call me demo lead with a callback is not dialed by the dispatcher", async () => {
    await mkLead({ sourceFile: "call_me", status: "callback", nextCallAt: due });
    expect((await runDispatch(NOW)).dialed).toBe(0);
  });
  it("a lead with a pending row in a running campaign is dialed once, not twice", async () => {
    const lead = await mkLead(); await campaignOf("a");
    await db.update(schema.lead).set({ status: "callback", nextCallAt: due }).where(eq(schema.lead.id, lead.id));
    expect((await runDispatch(NOW)).dialed).toBe(1); expect(await allCalls()).toHaveLength(1);
  });
});

describe("opt-out replies", () => {
  it.each(["STOP", "stopall", " Unsubscribe ", "cancel.", "END!", "Quit", "REVOKE", "optout", "Opt-out", "OPT OUT", "please stop", "Stop texting me", "please stop texting me!", "don't text me again", "Do not call me", "stop sending me messages", "remove me from your list", "Take me off the list", "I revoke consent"])("%j is an opt-out", (body) => {
    expect(classifyInbound(body)).toBe("stop");
  });
  it.each(["thanks!", "yes", "Stop by tomorrow at 3", "when does the offer end", "I can't talk now, call me back", "what is the rate", "cancel my 3pm call? no keep it", "Please send the link"])("%j is not an opt-out", (body) => {
    expect(classifyInbound(body)).not.toBe("stop");
  });
  it("HELP and INFO still reply", () => { expect(classifyInbound("help")).toBe("help"); expect(classifyInbound("Info.")).toBe("help"); });
  it("a free-text opt-out puts the sender on DNC and does not store the message text", async () => {
    const lead = await mkLead(); const c = await mkCall(lead, { mode: "live", dialedNumber: lead.phoneE164 });
    await db.insert(schema.sms).values({ callId: c.id, leadId: lead.id, to: lead.phoneE164, body: "x", direction: "out", status: "sent", idempotencyKey: "k" });
    const r = twilioReq("/api/webhooks/twilio-sms", { MessageSid: "SMfree1", From: lead.phoneE164, Body: "Please stop texting me, my number is 818-555-9999" });
    expect((await handleTwilioSms(r.raw, r.sig)).status).toBe(200);
    expect(await db.select().from(schema.dnc)).toMatchObject([{ phoneE164: lead.phoneE164, reason: "sms_stop" }]); expect((await leadById(lead.id)).suppressed).toBe(true);
    const inbound = (await db.select().from(schema.sms).where(eq(schema.sms.direction, "in")))[0]; expect(inbound.body).not.toContain("9999");
  });
});

describe("Call me demo lead", () => {
  it("uses a real service area as city, not 'Test'", async () => {
    expect((await callMe(op, "Vin", "(818) 555-0177", "A", NOW)).ok).toBe(true);
    const [l] = await db.select().from(schema.lead).where(eq(schema.lead.sourceFile, "call_me"));
    expect(l.city).toBe("Calabasas");
    expect(mockEleven.dials[0].dynamicVariables.city, "Alex says this city to the homeowner").toBe("Calabasas");
    await db.update(schema.lead).set({ city: "Test" }).where(eq(schema.lead.id, l.id)); // a row created before the fix
    await callMe(op, "Vin", "(818) 555-0177", "A", new Date(NOW.getTime() + 5 * 60_000));
    expect((await db.select().from(schema.lead).where(eq(schema.lead.id, l.id)))[0].city).toBe("Calabasas");
  });
});

describe("federal holidays come from the rule, not from a yearly seed", () => {
  it("2028 and later are known with an empty holiday table, including the observed New Year's Day on Dec 31, 2027", async () => {
    const d = (await holidayRows("2028-01-01", "2028-12-31")).map((h) => h.date);
    expect(d).toEqual(expect.arrayContaining(["2028-01-17", "2028-07-04", "2028-11-23", "2028-12-25"])); expect(d, "ten: Jan 1, 2028 is observed on Dec 31, 2027").toHaveLength(10);
    expect((await holidayRows("2027-12-30", "2028-01-02")).map((h) => h.date)).toEqual(["2027-12-31"]);
    expect((await holidayRows("2031-11-27", "2031-11-27"))[0]).toMatchObject({ name: "Thanksgiving" });
    expect((await holidayRows("2028-12-26", "2028-12-26"))).toEqual([]);
  });
  it("a row in the holiday table still works and wins on the same date", async () => {
    await db.insert(schema.holiday).values([{ date: "2028-03-01", name: "Office closed" }, { date: "2028-12-25", name: "Xmas" }]);
    const rows = await holidayRows("2028-01-01", "2028-12-31");
    expect(rows.find((h) => h.date === "2028-03-01")).toMatchObject({ name: "Office closed" }); expect(rows.find((h) => h.date === "2028-12-25")?.name).toBe("Xmas");
  });
  it("the dispatcher does not dial on a 2028 holiday but dials the next day", async () => {
    await mkLead(); await campaignOf("a");
    expect(await runDispatch(new Date("2028-12-25T19:00:00Z"))).toMatchObject({ dialed: 0, blocked: "holiday" });
    expect((await runDispatch(new Date("2028-12-27T19:00:00Z"))).dialed).toBe(1);
  });
});
