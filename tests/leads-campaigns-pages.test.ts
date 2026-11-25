import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { db, schema } from "@/db";
import { eq } from "drizzle-orm";
import { BLOCKED_KINDS, buildTimeline, eligibility, leadDetailView, leadsMenu, leadsTable, ltvPercent } from "@/lib/read-leads";
import { clampToWindow, planQueue, queueView, type QueueCtx, type QueueInput } from "@/lib/read-queue";
import { campaignCards, campaignDetailView, campaignsMenu, funnel, patternNote } from "@/lib/read-campaigns";
import { addDncManual, createCampaign, skipCampaignLead } from "@/lib/actions-core";
import { previewImport, previewRejectedCsv } from "@/lib/leads-import";
import { setSetting } from "@/lib/settings";
import { ForbiddenError } from "@/lib/rbac";
import { mkCall, mkLead, NOW, resetDb, seedBasics, sess } from "./helpers";

const h = (n: number) => new Date(NOW.getTime() + n * 3600_000); // NOW = Tue Dec 8 2026, 11:00 AM PT
const base = { dnc: false, suppressed: false, phoneType: "cell", consent: true, status: "new", lastCalledAt: null, nextCallAt: null };
const op = sess("operator");

describe("lead eligibility (pure)", () => {
  it("first reason wins, in gate order", () => {
    expect(eligibility({ ...base, dnc: true, suppressed: true }, 24, NOW).kind).toBe("dnc");
    expect(eligibility({ ...base, status: "removed" }, 24, NOW).kind).toBe("dnc");
    expect(eligibility({ ...base, suppressed: true, phoneType: "landline" }, 24, NOW).kind).toBe("suppressed");
    expect(eligibility({ ...base, phoneType: "landline", consent: false }, 24, NOW).kind).toBe("landline");
    expect(eligibility({ ...base, consent: false }, 24, NOW).kind).toBe("no_consent");
    expect(eligibility({ ...base, status: "exhausted" }, 24, NOW).kind).toBe("max_attempts");
    expect(eligibility(base, 24, NOW)).toMatchObject({ kind: "callable", blocked: false });
  });
  it("cooldown uses the Settings hours and names the next eligible time; a set call-back time bypasses it", () => {
    const e = eligibility({ ...base, lastCalledAt: h(-2) }, 24, NOW);
    expect(e).toMatchObject({ kind: "cooldown", blocked: false, title: "Cooldown · next eligible Wed 9 AM PT" });
    expect(e.nextEligibleAt?.toISOString()).toBe(h(22).toISOString());
    expect(eligibility({ ...base, lastCalledAt: h(-2) }, 1, NOW).kind).toBe("callable");
    expect(eligibility({ ...base, lastCalledAt: h(-2), nextCallAt: h(3) }, 24, NOW).kind).toBe("callable");
    expect(BLOCKED_KINDS).not.toContain("cooldown");
  });
  it("LTV: ratio or percent", () => {
    expect(ltvPercent(0.17)).toBe(17); expect(ltvPercent(133.04)).toBe(133); expect(ltvPercent(null)).toBeNull();
  });
});

describe("lead timeline (pure)", () => {
  it("merges calls, texts, bookings, campaigns, DNC and import, newest first, with masked text", () => {
    const t = buildTimeline({
      calls: [{ id: "c1", createdAt: h(-3), answeredAt: h(-3), durationSec: 106, variant: "A", outcome: "booked", status: "ended", summary: "Gave 818-555-0199 for texts" }],
      texts: [{ id: "s1", createdAt: h(-2.9), direction: "out", status: "logged_only" }],
      bookings: [{ id: "b1", createdAt: h(-2.8), startAt: h(28), status: "booked", createdBy: "agent" }],
      campaigns: [{ campaignId: "k1", name: "Calabasas SFR", at: h(-30), attemptNo: 1, max: 3, state: "done" }],
      importedAt: h(-40), sourceFile: "calabasas_nov.xlsx", dnc: null, smsOn: false,
    }, NOW);
    expect(t.map((x) => x.kind)).toEqual(["booking", "text", "call", "campaign", "import"]);
    expect(t[0]).toMatchObject({ title: "Booked with Tal · Wed 3 PM PT", sub: "Not confirmed yet · booked by Reconnect", tone: "success" });
    expect(t[1]).toMatchObject({ title: "Text summary queued", sub: "Waiting · SMS sending is off" });
    expect(t[2]).toMatchObject({ title: "Call answered · 01:46 · Variant A", href: "/calls/c1" });
    expect(t[2].sub).not.toMatch(/555-0199/);
    expect(t[3].sub).toBe("Calabasas SFR · attempt 1 of 3");
  });
});

describe("campaign funnel and pattern note (pure)", () => {
  const c = { leads: 42, skipped: 6, toGo: 29, dialed: 7, answeredLeads: 4, textLeads: 2, bookedLeads: 1, calls: 7, answeredCalls: 4, bookedCalls: 1 };
  it("still in and dropped per step", () => {
    const f = funnel(c, { landline_script_a: 3, dnc: 2, no_consent: 1 });
    expect(f.map((x) => [x.n, x.dropped])).toEqual([[42, 6], [36, 29], [7, 3], [4, 2], [2, 1], [1, 0]]);
    expect(f[0].why).toBe("blocked · Landline 3, On Do not call 2, No consent 1");
  });
  it("needs both scripts and a gap over 10 points; under 30 answered calls it is early", () => {
    expect(patternNote([{ variant: "A", calls: 4, answered: 2, texts: 2, booked: 1 }])).toBeNull();
    expect(patternNote([{ variant: "A", calls: 4, answered: 2, texts: 1, booked: 0 }, { variant: "B", calls: 4, answered: 2, texts: 1, booked: 0 }])).toBeNull();
    const p = patternNote([{ variant: "A", calls: 4, answered: 2, texts: 2, booked: 1 }, { variant: "B", calls: 3, answered: 2, texts: 0, booked: 0 }]);
    expect(p).toMatchObject({ early: true, title: "Variant A got to “text sent” on 2 of 2 answered calls. Variant B: 0 of 2." });
  });
});

describe("queue plan (pure)", () => {
  const ctx: QueueCtx = { now: NOW, cooldownHours: 24, lines: 1, slotMin: 6, windowStartHour: 9, windowEndHour: 20, holidays: new Set(), mode: "test", paused: false };
  let n = 0;
  const item = (over: Partial<QueueInput["lead"]> & { last?: QueueInput["last"]; dnc?: boolean; created?: number } = {}): QueueInput => {
    n++;
    const { last, dnc, created, ...lead } = over;
    return {
      leadId: `l${n}`, campaignId: "k", name: `Lead ${n}`, city: "Calabasas", zip: "91302", campaign: "K", variantMode: "A", attemptNo: lead.attempts ?? 0, maxAttempts: 3, cellOnly: true, leadCreatedAt: h(-100 + (created ?? n)),
      lead: { phoneE164: `+1818555${1000 + n}`, phoneType: "cell", suppressed: false, consent: true, attempts: 0, status: "new", lastCalledAt: null, nextCallAt: null, ...lead }, dnc: !!dnc, last: last ?? null,
    };
  };
  it("orders due call-backs first, then oldest leads, then later ones; ETAs step by the slot length inside the window", () => {
    const rows = planQueue([
      item({ created: 5 }), item({ created: 1 }),
      item({ status: "callback", nextCallAt: h(-0.5), attempts: 1, lastCalledAt: h(-3) }),
      item({ status: "callback", nextCallAt: h(5), attempts: 1, lastCalledAt: h(-3) }),
      item({ attempts: 1, lastCalledAt: h(-2), last: { outcome: "failed", at: h(-2) } }),
      item({ attempts: 1, lastCalledAt: h(-5), last: { outcome: "no_answer", at: h(-5) } }),
      item({ dnc: true }), item({ phoneType: "landline" }),
    ], ctx);
    expect(rows.map((r) => [r.name, r.state])).toEqual([
      ["Lead 3", "callback"], ["Lead 2", "ready"], ["Lead 1", "ready"], ["Lead 4", "callback"], ["Lead 6", "cooldown"], ["Lead 5", "retry"], ["Lead 7", "blocked"], ["Lead 8", "blocked"],
    ]);
    expect(rows[0].eta?.toISOString()).toBe(new Date(NOW.getTime() + 60_000).toISOString());
    expect(rows[1].eta?.toISOString()).toBe(new Date(NOW.getTime() + 7 * 60_000).toISOString());
    expect(rows[3]).toMatchObject({ estimate: false }); expect(rows[3].eta?.toISOString()).toBe(h(5).toISOString());
    // cooldown ends tomorrow 6 AM PT -> moved to the 9 AM window start
    expect(rows[4].eta?.toISOString()).toBe(new Date("2026-12-09T17:00:00Z").toISOString());
    expect(rows.slice(6).map((r) => r.blockReason)).toEqual(["dnc", "landline_script_a"]);
    expect(rows.map((r) => r.pos)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
  it("paused (dialer off or kill switch) keeps the list but has no estimate for ready rows", () => {
    const rows = planQueue([item(), item({ status: "callback", nextCallAt: h(2), attempts: 1 })], { ...ctx, paused: true });
    expect(rows.every((r) => r.paused)).toBe(true);
    expect(rows.find((r) => r.state === "ready")?.eta).toBeNull();
    expect(rows.find((r) => r.state === "callback")?.eta?.toISOString()).toBe(h(2).toISOString());
  });
  it("clamps to the calling window and skips holidays", () => {
    const late = new Date("2026-12-09T05:00:00Z"); // Tue 9 PM PT
    expect(clampToWindow(late, ctx).toISOString()).toBe("2026-12-09T17:00:00.000Z");
    expect(clampToWindow(late, { ...ctx, holidays: new Set(["2026-12-09"]) }).toISOString()).toBe("2026-12-10T17:00:00.000Z");
  });
});

describe("read models on the DB", () => {
  beforeEach(async () => { await resetDb(); await seedBasics(); });

  it("Leads tabs: SQL blocked rule matches the eligibility badge; numbers masked", async () => {
    const ok = await mkLead({ ownerNames: "Ok Lead" });
    await mkLead({ ownerNames: "Land Line", phoneType: "landline" });
    await mkLead({ ownerNames: "No Consent", consent: false });
    const d = await mkLead({ ownerNames: "On Dnc" }); await addDncManual(op, d.phoneE164, d.id);
    await mkLead({ ownerNames: "Cooling", lastCalledAt: new Date(Date.now() - 3600_000), status: "in_progress", attempts: 1 });
    const all = await leadsTable(op, {});
    expect(all.counts).toEqual({ all: 5, callable: 2, blocked: 3 });
    for (const r of all.rows) expect(["dnc", "suppressed", "landline", "no_consent", "max_attempts"].includes(r.eligibility.kind)).toBe(r.dnc || r.phoneType === "landline" || !r.consent || r.suppressed);
    expect((await leadsTable(op, { tab: "blocked" })).rows.map((r) => r.ownerNames).sort()).toEqual(["Land Line", "No Consent", "On Dnc"]);
    expect((await leadsTable(op, { tab: "callable" })).rows.find((r) => r.ownerNames === "Cooling")?.eligibility.kind).toBe("cooldown");
    expect(JSON.stringify(all)).not.toContain(ok.phoneE164);
  });

  it("Lead detail: timeline, flags and masked phones; menu groups", async () => {
    const l = await mkLead({ ownerNames: "Pat Detail", status: "booked", dataWarnings: ["ltv_over_100"], notes: "Prefers mornings" });
    const c = await mkCall(l, { status: "ended", outcome: "booked", durationSec: 90, analysis: { summary: "Booked a call" } });
    await db.insert(schema.booking).values({ leadId: l.id, callId: c.id, startAt: h(26) });
    const v = await leadDetailView(op, l.id);
    expect(v).toMatchObject({ ownerNames: "Pat Detail", notes: "Prefers mornings", warnings: ["Debt is higher than value"], counts: { calls: 1, texts: 0, bookings: 1 } });
    expect(v!.timeline.map((t) => t.kind).sort()).toEqual(["booking", "call", "import"]);
    expect(JSON.stringify(v)).not.toContain(l.phoneE164);
    expect(await leadDetailView(op, "nope")).toBeNull();
    const m = await leadsMenu(op);
    expect(m.groups.booked.map((x) => x.name)).toEqual(["Pat Detail"]);
  });

  it("Calls to make: pending rows of running campaigns only; Skip takes one out (operator yes, viewer no)", async () => {
    const a = await mkLead({ ownerNames: "Queue A" }); const b = await mkLead({ ownerNames: "Queue B" });
    const k = await createCampaign(op, { name: "Run", start: true });
    await createCampaign(op, { name: "Draft" });
    const q = await queueView(op, {}, NOW);
    expect(q.total).toBe(2); expect(q.rows.map((r) => r.name)).toEqual(["Queue A", "Queue B"]);
    expect(q.paused).toBe(false); expect(q.stats.ready).toBe(2);
    await expect(skipCampaignLead(sess("viewer"), k.id, a.id)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await skipCampaignLead(op, k.id, a.id)).toEqual({ skipped: true });
    expect(await skipCampaignLead(op, k.id, a.id)).toEqual({ skipped: false });
    const q2 = await queueView(op, {}, NOW);
    expect(q2.rows.map((r) => r.leadId)).toEqual([b.id]);
    await setSetting("test", "killSwitch", true);
    expect((await queueView(op, {}, NOW)).paused).toBe(true);
  });

  it("Campaign cards, detail and menu: counts, skipped, history", async () => {
    const a = await mkLead({ ownerNames: "Camp A" }); await mkLead({ ownerNames: "Camp B", phoneType: "landline" });
    const k = await createCampaign(op, { name: "Detail", start: true, variantMode: "A" });
    await db.update(schema.campaignLead).set({ state: "skipped", skipReason: "landline_script_a" }).where(eq(schema.campaignLead.leadId, (await db.select().from(schema.lead).where(eq(schema.lead.ownerNames, "Camp B")))[0].id));
    await mkCall(a, { campaignId: k.id, status: "ended", outcome: "booked", durationSec: 80 });
    await db.update(schema.campaignLead).set({ state: "done", attemptNo: 1 }).where(eq(schema.campaignLead.leadId, a.id));
    const cards = await campaignCards(op);
    const card = cards.cards.find((c) => c.id === k.id)!;
    expect(card.counts).toMatchObject({ leads: 2, skipped: 1, toGo: 0, dialed: 1, bookedLeads: 1, calls: 1, bookedCalls: 1 });
    expect(card).toMatchObject({ rate: "100.0%", startedBy: "operator", skipped: { landline_script_a: 1 } });
    const d = await campaignDetailView(op, k.id);
    expect(d!.funnel.map((f) => f.n)).toEqual([2, 1, 1, 1, 1, 1]);
    expect(d!.variants.map((v) => v.variant)).toEqual(["A"]);
    expect(d!.leads.find((l) => l.name === "Camp B")?.result).toBe("Landline");
    expect((await campaignsMenu(op)).map((c) => c.name)).toEqual(["Detail"]);
  });

  it("Upload review: skipped rows by reason with names only, and the skipped CSV before import", async () => {
    await addDncManual(op, "(818) 555-0113");
    const fixture = readFileSync("tests/fixtures/leads.csv");
    const pv = await previewImport(op, fixture, "leads.csv");
    expect(pv.skippedReasons).toEqual({ invalid_phone: 1, duplicate_in_file: 1, dnc: 1 });
    expect(pv.skipped).toHaveLength(3);
    expect(pv.skipped.every((r) => typeof r.name === "string" && r.row >= 2)).toBe(true);
    expect(JSON.stringify(pv.skipped)).not.toMatch(/\d{3}\D?\d{4}/);
    const csv = await previewRejectedCsv(op, fixture, "leads.csv");
    expect(csv.split("\n")[0]).toMatch(/^row,reason,/);
    expect(csv.trim().split("\n")).toHaveLength(4);
    expect(await db.select().from(schema.lead)).toHaveLength(0);
    await expect(previewRejectedCsv(sess("viewer"), fixture, "leads.csv")).rejects.toBeInstanceOf(ForbiddenError);
  });
});
