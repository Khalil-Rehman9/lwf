import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { runTool, parseCallbackTime } from "@/lib/agent-tools";
import { POST as toolRoute } from "@/app/api/agent-tools/[tool]/route";
import { mockTwilio } from "@/lib/twilio";
import { setSetting } from "@/lib/settings";
import { countRows, mkCall, mkLead, NOW, resetDb, resetMocks, seedBasics, TEST_NUMBERS } from "./helpers";

beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); });
const T = (name: string, conv: string, args: Record<string, unknown> = {}) => runTool(name, { conversation_id: conv, ...args }, NOW);
const callOf = async (id: string) => (await db.select().from(schema.call).where(eq(schema.call.id, id)))[0];
const leadOf = async (id: string) => (await db.select().from(schema.lead).where(eq(schema.lead.id, id)))[0];

describe("tool endpoint: secret, routing, validation", () => {
  const call = (tool: string, secret: string | null, body: unknown) => toolRoute(new Request("http://x", { method: "POST", headers: { ...(secret ? { "x-agent-tool-secret": secret } : {}), "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ tool }) });
  it("requires the shared secret header", async () => {
    expect((await call("end_call", null, {})).status).toBe(401);
    expect((await call("end_call", "wrong", {})).status).toBe(401);
    expect((await call("end_call", "tools-test", { conversation_id: "nope" })).status).toBe(404);
  });
  it("unknown tool, missing conversation and bad args", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    expect((await T("nuke", c.elevenConversationId!)).status).toBe(404);
    expect((await runTool("end_call", {})).status).toBe(400);
    expect((await T("capture_mobile_number", c.elevenConversationId!, {})).body).toMatchObject({ ok: false, error: "invalid_args" });
    expect(await countRows("tool_call")).toBe(0);
  });
});

describe("capture_mobile_number", () => {
  it("validates 10 US digits, stores the number, returns only the last four, never stores the full number in the tool log", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    expect((await T("capture_mobile_number", c.elevenConversationId!, { number: "818-555" })).body).toMatchObject({ ok: false, error: "invalid_number" });
    const r = await T("capture_mobile_number", c.elevenConversationId!, { number: "(818) 555-0987" });
    expect(r.body).toMatchObject({ ok: true, last4: "0987" }); expect(JSON.stringify(r.body)).not.toContain("5550987");
    expect((await leadOf(lead.id)).mobileCaptured).toBe("+18185550987");
    const [log] = await db.select().from(schema.toolCall).where(eq(schema.toolCall.name, "capture_mobile_number")); expect(JSON.stringify(log.args)).not.toContain("5550987");
  });
  it("refuses a number on the DNC list", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    await db.insert(schema.dnc).values({ phoneE164: "+18185550988", reason: "manual" });
    expect((await T("capture_mobile_number", c.elevenConversationId!, { number: "818 555 0988" })).body).toMatchObject({ ok: false, error: "do_not_contact" });
  });
  it("number \"called\" saves the number being called with no read-out; refuses a landline", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    const r = await T("capture_mobile_number", c.elevenConversationId!, { number: "called" });
    expect(r.body).toMatchObject({ ok: true, usedCalledNumber: true }); expect(JSON.stringify(r.body)).not.toContain(lead.phoneE164);
    expect((await leadOf(lead.id)).mobileCaptured).toBe(lead.phoneE164);
    const land = await mkLead({ phoneType: "landline" }); const c2 = await mkCall(land);
    expect((await T("capture_mobile_number", c2.elevenConversationId!, { number: "called" })).body).toMatchObject({ ok: false, error: "not_mobile" });
    expect((await leadOf(land.id)).mobileCaptured).toBeFalsy();
  });
});

describe("capture_mobile_number refuses anything that is not exactly 10 US digits, with a message that helps Alex ask again", () => {
  it.each(["12345", "818555098", "81855509871", "212 555 01234", "000 000 0000", "+84 375 123 456", "eight one eight"])("%s", async (number) => {
    const lead = await mkLead(); const c = await mkCall(lead);
    const r = await T("capture_mobile_number", c.elevenConversationId!, { number });
    expect(r.body, number).toMatchObject({ ok: false, error: "invalid_number" }); expect(String(r.body.message)).toMatch(/10 digit/); expect(String(r.body.message)).toMatch(/ask the homeowner to say the whole number again/i);
    expect((await leadOf(lead.id)).mobileCaptured, "nothing is stored for a bad number").toBeNull();
  });
  it("an 11 digit number with a leading 1 is accepted as 10 digits", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    expect((await T("capture_mobile_number", c.elevenConversationId!, { number: "1 (818) 555-0987" })).body).toMatchObject({ ok: true, last4: "0987" });
  });
});

describe("idempotency by conversation + tool + args", () => {
  it("repeating a tool returns the stored result and does not repeat the effect", async () => {
    const lead = await mkLead(); const c = await mkCall(lead); const conv = c.elevenConversationId!;
    const a = await T("capture_mobile_number", conv, { number: "818-555-0987" }); const b = await T("capture_mobile_number", conv, { number: "818-555-0987" });
    expect(a.body.ok).toBe(true); expect(b.body).toMatchObject({ ok: true, last4: "0987", repeated: true });
    expect(await countRows("tool_call")).toBe(1);
    const s1 = await T("send_sms_summary", conv); const s2 = await T("send_sms_summary", conv);
    expect(s2.body).toMatchObject({ ok: true, repeated: true }); expect(s1.body.smsStatus).toBe(s2.body.smsStatus); expect(await countRows("sms")).toBe(1);
    const slot = (c.offeredSlots as string[])[0];
    const k1 = await T("book_appointment", conv, { slot }); const k2 = await T("book_appointment", conv, { slot });
    expect(k1.body.ok).toBe(true); expect(k2.body).toMatchObject({ ok: true, repeated: true }); expect(await countRows("booking")).toBe(1);
  });
  it("20 parallel identical calls run the effect once", async () => {
    const lead = await mkLead(); const c = await mkCall(lead); const slot = (c.offeredSlots as string[])[0];
    const rs = await Promise.all(Array.from({ length: 20 }, () => T("book_appointment", c.elevenConversationId!, { slot })));
    expect(rs.filter((r) => r.status === 200 && r.body.ok === true && r.body.repeated !== true)).toHaveLength(1);
    expect(await countRows("booking")).toBe(1); expect(await countRows("tool_call")).toBe(1);
  });
  it("different args are different calls; a second slot for the same call returns the existing booking", async () => {
    const lead = await mkLead(); const c = await mkCall(lead); const slots = c.offeredSlots as string[];
    await T("book_appointment", c.elevenConversationId!, { slot: slots[0] });
    const second = await T("book_appointment", c.elevenConversationId!, { slot: slots[1] });
    expect(second.body).toMatchObject({ ok: true }); expect(await countRows("booking")).toBe(1); expect(await countRows("tool_call")).toBe(2);
  });
  it("a refused tool (ok false) can be retried with the same args once it becomes possible", async () => {
    const lead = await mkLead(); const c = await mkCall(lead); const conv = c.elevenConversationId!;
    expect((await T("send_sms_summary", conv)).body).toMatchObject({ ok: false, error: "no_mobile" });
    await T("capture_mobile_number", conv, { number: "818-555-0987" });
    expect((await T("send_sms_summary", conv)).body).toMatchObject({ ok: true });
    expect(await countRows("tool_call")).toBe(2); expect(await countRows("sms")).toBe(1);
  });
});

describe("book_appointment", () => {
  it("books an offered slot, sets outcome booked from tool, returns the Pacific confirmation text", async () => {
    const lead = await mkLead(); const c = await mkCall(lead); const slot = (c.offeredSlots as string[])[0];
    const r = await T("book_appointment", c.elevenConversationId!, { slot });
    expect(r.body).toMatchObject({ ok: true, confirmation_text: "Tuesday, December 8 at 1:00 PM Pacific" });
    expect(await callOf(c.id)).toMatchObject({ outcome: "booked", outcomeSource: "tool" });
    expect((await leadOf(lead.id)).status).toBe("booked");
    const [b] = await db.select().from(schema.booking); expect(b).toMatchObject({ callId: c.id, leadId: lead.id, createdBy: "agent", durationMin: 10, tz: "America/Los_Angeles" });
  });
  it("refuses a slot that was not offered and answers with the next two", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    const r = await T("book_appointment", c.elevenConversationId!, { slot: "2026-12-09T18:00:00Z" });
    expect(r.body).toMatchObject({ ok: false, error: "slot_not_offered" }); expect(String(r.body.offered_slots)).toContain("Option 1"); expect(await countRows("booking")).toBe(0);
    expect((await T("book_appointment", c.elevenConversationId!, { slot: "not a date at all" })).body).toMatchObject({ ok: false, error: "invalid_slot" });
  });
  it("when another call took the slot, the second caller gets alternatives", async () => {
    const l1 = await mkLead(); const l2 = await mkLead(); const c1 = await mkCall(l1); const c2 = await mkCall(l2); const slot = (c1.offeredSlots as string[])[0];
    expect((await T("book_appointment", c1.elevenConversationId!, { slot })).body.ok).toBe(true);
    const r = await T("book_appointment", c2.elevenConversationId!, { slot });
    expect(r.body).toMatchObject({ ok: false, error: "slot_taken" }); expect(String(r.body.offered_slots)).not.toContain(slot);
    expect(await countRows("booking")).toBe(1);
  });
});

describe("send_sms_summary", () => {
  it("TEST mode: text goes to the call's team test number, logged only while SMS sending is off; Script A only", async () => {
    const lead = await mkLead(); const c = await mkCall(lead); const conv = c.elevenConversationId!;
    expect((await T("send_sms_summary", conv)).body).toMatchObject({ ok: false, error: "no_mobile" });
    await T("capture_mobile_number", conv, { number: "818-555-0987" });
    const r = await T("send_sms_summary", conv); expect(r.body).toMatchObject({ ok: true, smsStatus: "logged_only", textSent: false }); expect(String(r.body.message)).toMatch(/Say only: Okay, I'll skip the text for now/); expect(String(r.body.message), "no promise of a text or contact").not.toMatch(/shortly|team will|follow up/i); expect(String(r.body.message)).not.toMatch(/queued/i);
    const [sms] = await db.select().from(schema.sms); expect(sms.to).toBe(TEST_NUMBERS[0]); expect(sms.body).toContain("Reply STOP"); expect(sms.body).toContain("https://lwf.example/book");
    expect(sms.status).toBe("logged_only"); expect(mockTwilio.sent).toHaveLength(0); expect(await callOf(c.id)).toMatchObject({ outcome: null, outcomeSource: null }); // nothing was sent: no text_sent
    const lb = await mkLead(); const cb = await mkCall(lb, { variant: "B" });
    expect((await T("send_sms_summary", cb.elevenConversationId!)).body).toMatchObject({ ok: false, error: "not_available" });
  });
  it("sends through the provider only when enabled and the kill switch is off, to the SAME test number that was dialed", async () => {
    await setSetting("t", "smsEnabled", true);
    const lead = await mkLead(); const c = await mkCall(lead, { dialedNumber: TEST_NUMBERS[1] }); const conv = c.elevenConversationId!;
    await T("capture_mobile_number", conv, { number: "818-555-0987" });
    const r = await T("send_sms_summary", conv); expect(r.body).toMatchObject({ ok: true, smsStatus: "queued", textSent: true }); expect(await callOf(c.id)).toMatchObject({ outcome: "text_sent", outcomeSource: "tool" });
    expect(mockTwilio.sent).toHaveLength(1); expect(mockTwilio.sent[0].to).toBe(TEST_NUMBERS[1]);
    await setSetting("t", "killSwitch", true);
    const l2 = await mkLead(); const c2 = await mkCall(l2); await T("capture_mobile_number", c2.elevenConversationId!, { number: "818-555-0986" });
    expect((await T("send_sms_summary", c2.elevenConversationId!)).body).toMatchObject({ ok: true, smsStatus: "logged_only" }); expect(mockTwilio.sent).toHaveLength(1);
  });
  it("never texts a number on the DNC list", async () => {
    await setSetting("t", "smsEnabled", true);
    const lead = await mkLead(); const c = await mkCall(lead, { mode: "live", dialedNumber: lead.phoneE164 }); await T("capture_mobile_number", c.elevenConversationId!, { number: "818-555-0985" });
    await db.insert(schema.dnc).values({ phoneE164: lead.phoneE164, reason: "manual" });
    expect((await T("send_sms_summary", c.elevenConversationId!)).body).toMatchObject({ ok: false, error: "dnc" }); expect(mockTwilio.sent).toHaveLength(0);
  });
});

describe("book_appointment re-checks lead time and horizon when the booking is created", () => {
  it("refuses a slot under 2 hours away or more than 7 days away even when the call has no stored offer", async () => {
    const lead = await mkLead(); const c = await mkCall(lead, { offeredSlots: null }); const conv = c.elevenConversationId!;
    for (const [slot, why] of [["2026-12-08T20:00:00.000Z", "1 hour away"], ["2030-01-08T18:00:00.000Z", "year 2030"], ["2026-12-16T18:00:00.000Z", "8 days away"]] as const) {
      expect((await T("book_appointment", conv, { slot })).body, why).toMatchObject({ ok: false, error: "slot_not_open" });
    }
    expect(await countRows("booking")).toBe(0); expect((await leadOf(lead.id)).status).toBe("new");
    expect((await T("book_appointment", conv, { slot: "2026-12-09T18:00:00.000Z" })).body, "tomorrow 10:00 PST is fine").toMatchObject({ ok: true });
  });
});

describe("schedule_callback, add_to_dnc, end_call", () => {
  it("callback: parses Pacific time, sets nextCallAt and status, outcome callback; rejects the past and far future", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    const r = await T("schedule_callback", c.elevenConversationId!, { datetime: "2026-12-09T17:30:00", note: "after 5" });
    expect(r.body).toMatchObject({ ok: true, callbackAt: "2026-12-10T01:30:00.000Z" });
    expect(await leadOf(lead.id)).toMatchObject({ status: "callback", nextCallAt: new Date("2026-12-10T01:30:00Z") });
    expect(await callOf(c.id)).toMatchObject({ outcome: "callback", outcomeSource: "tool" });
    expect((await T("schedule_callback", c.elevenConversationId!, { datetime: "2026-12-08T10:00:00" })).body).toMatchObject({ ok: false, error: "invalid_time" });
    expect((await T("schedule_callback", c.elevenConversationId!, { datetime: "2027-12-08T10:00:00" })).body).toMatchObject({ ok: false, error: "invalid_time" });
    expect(parseCallbackTime("2026-12-09T17:30:00-08:00")?.toISOString()).toBe("2026-12-10T01:30:00.000Z"); expect(parseCallbackTime("nonsense")).toBeNull();
  });
  it("callback without a zone is Pacific, also across the DST change (March 8 2026) and a repeated hour in November", () => {
    expect(parseCallbackTime("2026-03-07T12:00:00")?.toISOString(), "PST before the change").toBe("2026-03-07T20:00:00.000Z");
    expect(parseCallbackTime("2026-03-08T12:00:00")?.toISOString(), "PDT after the change").toBe("2026-03-08T19:00:00.000Z");
    expect(parseCallbackTime("2026-11-01T12:00:00")?.toISOString(), "PST after the November change").toBe("2026-11-01T20:00:00.000Z");
    expect(parseCallbackTime("2026-12-09 17:30")?.toISOString(), "space instead of T").toBe("2026-12-10T01:30:00.000Z");
    expect(parseCallbackTime("2026-12-09T17:30:00Z")?.toISOString(), "an explicit zone is honoured").toBe("2026-12-09T17:30:00.000Z");
  });
  it("callback outside 9:00 to 20:00 Pacific or on a holiday is refused with a message Alex can act on; the edges work", async () => {
    const lead = await mkLead(); const c = await mkCall(lead); const conv = c.elevenConversationId!;
    for (const [dt, why] of [["2026-12-09T03:00:00", "3 AM"], ["2026-12-09T08:59:00", "before 9"], ["2026-12-09T20:00:00", "20:00 sharp"], ["2026-12-09T22:00:00", "10 PM"], ["2026-12-25T12:00:00", "Christmas"], ["2027-01-01T12:00:00", "New Year"]] as const) {
      const r = await T("schedule_callback", conv, { datetime: dt }); expect(r.body, why).toMatchObject({ ok: false, error: "invalid_time" }); expect(String(r.body.message), why).toMatch(/9 AM to 8 PM Pacific|holiday/);
    }
    expect((await leadOf(lead.id)).status, "a refused callback changes nothing").toBe("new");
    await setSetting("t", "windowStartHour", 10); await setSetting("t", "windowEndHour", 18);
    expect(String((await T("schedule_callback", conv, { datetime: "2026-12-09T09:30:00" })).body.message), "the message follows the Settings window, not a fixed one").toMatch(/10 AM to 6 PM Pacific/);
    expect((await T("schedule_callback", conv, { datetime: "2026-12-09T18:30:00" })).body).toMatchObject({ ok: false, error: "invalid_time" });
    await setSetting("t", "windowStartHour", 9); await setSetting("t", "windowEndHour", 20);
    expect((await T("schedule_callback", conv, { datetime: "2026-12-09T09:00:00" })).body, "9:00 is inside").toMatchObject({ ok: true });
    expect((await T("schedule_callback", conv, { datetime: "2026-12-09T19:59:00" })).body, "19:59 is inside").toMatchObject({ ok: true });
  });
  it("add_to_dnc: DNC row (agent_request), lead suppressed and removed, outcome removed; idempotent", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    expect((await T("add_to_dnc", c.elevenConversationId!)).body.ok).toBe(true); await T("add_to_dnc", c.elevenConversationId!);
    const d = await db.select().from(schema.dnc); expect(d).toHaveLength(1); expect(d[0]).toMatchObject({ phoneE164: lead.phoneE164, reason: "agent_request", callId: c.id });
    expect(await leadOf(lead.id)).toMatchObject({ suppressed: true, status: "removed" }); expect(await callOf(c.id)).toMatchObject({ outcome: "removed", outcomeSource: "tool" });
  });
  it("add_to_dnc on a Call me or seed call never blocks the tester's own phone", async () => {
    const lead = await mkLead(); const c = await mkCall(lead, { source: "call_me" });
    await T("add_to_dnc", c.elevenConversationId!); expect(await countRows("dnc")).toBe(0); expect((await leadOf(lead.id)).suppressed).toBe(true);
  });
  it("log_call_end records the reason and who ended it", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    await T("log_call_end", c.elevenConversationId!, { reason: "booked" });
    const row = await callOf(c.id); expect(row.endedBy).toBe("agent"); expect((row.analysis as Record<string, string>).end_reason).toBe("booked");
  });
  it("end_call (old name, agents synced before the rename) still records the reason", async () => {
    const lead = await mkLead(); const c = await mkCall(lead);
    await T("end_call", c.elevenConversationId!, { reason: "not interested" });
    const row = await callOf(c.id); expect(row.endedBy).toBe("agent"); expect((row.analysis as Record<string, string>).end_reason).toBe("not interested");
  });
});
