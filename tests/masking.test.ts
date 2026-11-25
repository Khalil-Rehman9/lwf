import { beforeEach, describe, expect, it } from "vitest";
import { db, schema } from "@/db";
import { listLeads, getLeadDetail, listCalls, getCallDetail, callsCsv, listDnc, floorSnapshot, calendarData, settingsView, leadOnDnc, listAvailabilityRules, listCampaignsView, healthView, qaDashboard, auditLogView } from "@/lib/queries";
import { showNumber, addDncManual } from "@/lib/actions-core";
import { maskPhonesInText } from "@/lib/util";
import { maskPhone } from "@/lib/mask";
import { mkCall, mkLead, NOW, resetDb, seedBasics, sess, TEST_NUMBERS } from "./helpers";

const op = sess("operator");
beforeEach(async () => { await resetDb(); await seedBasics(); });

describe("DNC flag and filter", () => {
  it("only DNC'd leads report dnc=true and the filter returns only them", async () => {
    const a = await mkLead(); const b = await mkLead(); const c = await mkLead();
    await addDncManual(op, a.phoneE164);
    const all = await listLeads(op); const flag = Object.fromEntries(all.rows.map((r) => [r.id, r.dnc]));
    expect(flag).toEqual({ [a.id]: true, [b.id]: false, [c.id]: false });
    expect((await listLeads(op, { dnc: true })).rows.map((r) => r.id)).toEqual([a.id]);
    expect((await listLeads(op, { dnc: false })).rows.map((r) => r.id).sort()).toEqual([b.id, c.id].sort());
    expect(await leadOnDnc(op, a.id)).toBe(true); expect(await leadOnDnc(op, b.id)).toBe(false);
  });
  it("read helpers", async () => {
    expect((await listAvailabilityRules(op)).length).toBe(5); expect(await listCampaignsView(op)).toEqual([]);
  });
});

describe("masking: no full phone number leaves queries.ts", () => {
  it("every read model is masked", async () => {
    const lead = await mkLead({ altPhones: ["+18185550777"], mobileCaptured: "+18185550987" });
    const call = await mkCall(lead, { transcript: [{ role: "user", message: "call me on 818 555 0987 please" }], analysis: { summary: "number 818-555-0987" }, recordingUrl: "x" });
    await db.insert(schema.sms).values({ callId: call.id, leadId: lead.id, to: TEST_NUMBERS[0], body: "hi", direction: "out", status: "sent" });
    await addDncManual(op, lead.phoneE164); await showNumber(op, lead.id);
    const s = sess("admin");
    const out = JSON.stringify([
      await listLeads(op), await getLeadDetail(op, lead.id), await listCalls(op), await getCallDetail(op, call.id), await callsCsv(op), await listDnc(op),
      await floorSnapshot(op, NOW), await calendarData(op, NOW, 3, NOW), await settingsView(s), await healthView(s, NOW), await qaDashboard(s), await auditLogView(s),
    ]);
    for (const n of [lead.phoneE164, "8185550777", "8185550987", "5550987", "555-0987", ...TEST_NUMBERS, "2025550101", "8185550100"]) expect(out, n).not.toContain(n.replace("+1", ""));
    expect(out).not.toMatch(/\+1\d{10}/);
    const stripped = out.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "").replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "");
    expect(stripped).not.toMatch(/\d{3}\D{0,3}\d{3}\D{0,2}\d{4}/);
  });
  it("showNumber is the only way to the full number and is audited without storing it", async () => {
    const lead = await mkLead(); const r = await showNumber(op, lead.id); expect(r.phoneE164).toBe(lead.phoneE164);
    const a = (await db.select().from(schema.auditLog)).find((x) => x.action === "lead.show_number")!; expect(a.action).toBe("lead.show_number"); expect(JSON.stringify(a)).not.toContain(lead.phoneE164.slice(2));
  });
});

describe("health and QA views", () => {
  it("health: webhook recency, stale calls, cron, alert when webhooks go silent during active calls", async () => {
    const lead = await mkLead(); await mkCall(lead, { status: "in_progress" });
    const s = sess("admin"); const h0 = await healthView(s, NOW);
    expect(h0.calls.active).toBe(1); expect(h0.alerts.map((a) => a.code)).toContain("webhook_silent"); expect(h0.webhooks.every((w) => w.lastAt === null)).toBe(true);
    await db.insert(schema.webhookEvent).values({ provider: "elevenlabs", eventKey: "e1", receivedAt: new Date(NOW.getTime() - 60_000) });
    const h1 = await healthView(s, NOW); expect(h1.alerts.map((a) => a.code)).not.toContain("webhook_silent"); expect(h1.webhooks.find((w) => w.provider === "elevenlabs")?.ageMin).toBe(1);
    await db.insert(schema.cronRun).values({ name: "dispatch", ok: false, error: "boom" });
    const h2 = await healthView(s, new Date()); expect(h2.alerts.map((a) => a.code)).toContain("cron_failed"); expect(h2.errors24h.cronFailed).toBe(1);
  });
  it("QA dashboard: pass rate per guardrail by variant and agent version, failures with evidence", async () => {
    const [v] = await db.insert(schema.agentVersion).values({ variant: "A", version: "v1", promptHash: "h", active: true }).returning();
    const pass = (p: boolean) => ({ max_two_pushes: { pass: true, evidence: "" }, no_rates_quoted: { pass: p, evidence: "rate 6.5% call 818-555-0987" }, identified_as_ai: { pass: true, evidence: "" }, banned_words_absent: { pass: true, evidence: "" } });
    for (const p of [true, true, false]) { const l = await mkLead(); await mkCall(l, { status: "ended", qaChecks: pass(p), agentVersionId: v.id }); }
    const q = await qaDashboard(sess("operator"));
    expect(q.groups).toHaveLength(1); expect(q.groups[0]).toMatchObject({ variant: "A", agentVersion: "v1", total: 3 });
    expect(q.groups[0].guardrails.no_rates_quoted).toEqual({ pass: 2, fail: 1, rate: 66.7 }); expect(q.groups[0].guardrails.max_two_pushes.rate).toBe(100);
    expect(q.failures).toHaveLength(1); expect(q.failures[0].failed[0].check).toBe("no_rates_quoted"); expect(JSON.stringify(q)).not.toContain("5550987");
  });
});

describe("phone-like text is masked in transcripts and analysis", () => {
  const cases: [string, string[]][] = [
    ["call 875766681 now", ["875766681"]], ["nine digits 875-766-681", ["875-766-681"]], ["it is 818/555/5004", ["818/555/5004", "5555004"]],
    ["spaced 3 7 5 1 2 3 4 5 6 ok", ["3 7 5 1 2 3 4 5 6"]], ["my number is 5550123 thanks", ["5550123"]], ["or (818) 555-0113 please", ["555-0113"]],
    ["eight one eight five five five zero one one three", ["five five five zero"]], ["abroad +84 375 123 456", ["375 123 456"]], ["uk +44 20 7946 0958", ["7946 0958"]],
  ];
  it.each(cases)("%s", (text, gone) => { const out = maskPhonesInText(text); for (const g of gone) expect(out, g).not.toContain(g); expect(out).toContain("·"); });
  it("keeps ordinary text, dates, times, short numbers and ids intact", () => {
    for (const t of ["Tuesday December 9 at 5:30 PM", "slot 2026-12-10T01:30:00.000Z", "on 12/10/2026", "about 3 or 4 days", "id 0f8fad5b-d9cb-469f-a165-70867728950e", "score 6.5 out of 10"]) expect(maskPhonesInText(t), t).toBe(t);
  });
  it("country-aware masks keep the country code and the last four", () => {
    expect(maskPhone("+84 375 123 456")).toBe("+84 ···-3456"); expect(maskPhone("+44 20 7946 0958")).toBe("+44 ···-0958"); expect(maskPhone("+18185550123")).toBe("(818) ···-0123");
    expect(maskPhonesInText("(818) 555-0113")).toBe("(818) ···-0113");
  });
  it("call detail masks transcript and every analysis field", async () => {
    const lead = await mkLead();
    const call = await mkCall(lead, { transcript: [{ role: "user", message: "my number is 3 7 5 1 2 3 4 5 6" }, { role: "agent", message: "got 875-766-681?" }], analysis: { summary: "gave 875766681", callback_note: "818/555/5004", nested: { x: "818 555 0987" } } });
    const out = JSON.stringify(await getCallDetail(op, call.id));
    for (const n of ["3 7 5 1 2 3 4 5 6", "875-766-681", "875766681", "818/555/5004", "5550987"]) expect(out, n).not.toContain(n);
  });
});
