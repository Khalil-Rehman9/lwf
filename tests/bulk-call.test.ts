import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { createCampaign, duplicateCampaign, eligiblePreview, setCampaignPace } from "@/lib/actions-core";
import { paceAllows, runDispatch } from "@/lib/dispatcher";
import { capacityView, dialRate, finishAt } from "@/lib/capacity";
import { leadFiltersFromParams, leadIdsForFilters } from "@/lib/read-leads";
import { planQueue, type QueueInput } from "@/lib/read-queue";
import { busySummary } from "@/lib/provider-busy";
import { getSettings, setSetting } from "@/lib/settings";
import { ElevenHttpError, mockEleven } from "@/lib/elevenlabs";
import { ForbiddenError } from "@/lib/rbac";
import { mkLead, NOW, resetDb, resetMocks, seedBasics, sess } from "./helpers";

const op = sess("operator"), viewer = sess("viewer");
const M = 60_000;
beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); });
const campCalls = (id: string) => db.select().from(schema.call).where(eq(schema.call.campaignId, id));
const leadsOf = async (id: string) => (await db.select().from(schema.campaignLead).where(eq(schema.campaignLead.campaignId, id))).map((r) => r.leadId).sort();

describe("pace rule (pure)", () => {
  it("max lines and max per minute each stop the next dial; null means no own limit", () => {
    expect(paceAllows({ maxLines: null, maxPerMinute: null }, { lines: 40, lastMinute: 40 })).toBe(true);
    expect(paceAllows({ maxLines: 2, maxPerMinute: null }, { lines: 1, lastMinute: 9 })).toBe(true);
    expect(paceAllows({ maxLines: 2, maxPerMinute: null }, { lines: 2, lastMinute: 0 })).toBe(false);
    expect(paceAllows({ maxLines: null, maxPerMinute: 1 }, { lines: 0, lastMinute: 1 })).toBe(false);
  });
  it("dial rate: own lines never exceed the system lines; per minute caps the rate", () => {
    expect(dialRate({ systemLines: 3, maxLines: null, maxPerMinute: null, slotMin: 6 })).toEqual({ lines: 3, perMinute: 0.5 });
    expect(dialRate({ systemLines: 3, maxLines: 10, maxPerMinute: null, slotMin: 6 }).lines).toBe(3);
    expect(dialRate({ systemLines: 6, maxLines: 6, maxPerMinute: 1, slotMin: 2 }).perMinute).toBe(1);
  });
  it("finish time counts calling hours only", () => {
    const w = { windowStartHour: 9, windowEndHour: 20, holidays: new Set<string>() };
    // NOW = Tue 11:00 PT. 60 dials at 1/min end 12:00 PT the same day.
    expect(finishAt(60, 1, NOW, w)!.toISOString()).toBe(new Date(NOW.getTime() + 60 * M).toISOString());
    // 9 h left today (11:00–20:00) at 1/min = 540; 600 dials spill 60 min into Wed 9:00 PT → 10:00 PT = 18:00Z
    expect(finishAt(600, 1, NOW, w)!.toISOString()).toBe("2026-12-09T18:00:00.000Z");
    expect(finishAt(5, 0, NOW, w)).toBeNull();
    expect(finishAt(0, 1, NOW, w)).toEqual(NOW);
  });
});

describe("dispatcher follows the campaign pace", () => {
  it("max lines 1: one call at a time for this campaign even with 3 free system lines", async () => {
    for (let i = 0; i < 4; i++) await mkLead();
    const c = await createCampaign(op, { name: "One line", start: true, maxLines: 1 });
    const t1 = await runDispatch(NOW);
    expect(t1).toMatchObject({ dialed: 1, free: 3 }); expect(t1.paced).toBeGreaterThan(0);
    expect(await runDispatch(new Date(NOW.getTime() + 2 * M))).toMatchObject({ dialed: 0 }); // the first call still holds its line
    const [first] = await campCalls(c.id);
    await db.update(schema.call).set({ status: "ended", endedAt: NOW, outcome: "no_answer" }).where(eq(schema.call.id, first.id));
    expect((await runDispatch(new Date(NOW.getTime() + 3 * M))).dialed).toBe(1); // line free again: the next lead
    expect(await campCalls(c.id)).toHaveLength(2);
  });

  it("max 2 per minute: two dials, then none until a minute has passed", async () => {
    for (let i = 0; i < 5; i++) await mkLead();
    await setSetting("test", "maxConcurrent", 10);
    const c = await createCampaign(op, { name: "Two a minute", start: true, maxPerMinute: 2 });
    expect((await runDispatch(NOW)).dialed).toBe(2);
    expect((await runDispatch(new Date(NOW.getTime() + 30_000))).dialed).toBe(0);
    expect((await runDispatch(new Date(NOW.getTime() + 61_000))).dialed).toBe(2);
    expect(await campCalls(c.id)).toHaveLength(4);
  });

  it("a paced campaign leaves free lines to another running campaign", async () => {
    for (const zip of ["91301", "91301", "91302", "91302"]) await mkLead({ zip });
    const ca = await createCampaign(op, { name: "A slow", zips: ["91301"], start: true, maxLines: 1 });
    const cb = await createCampaign(op, { name: "B", zips: ["91302"], start: true });
    expect((await runDispatch(NOW)).dialed).toBe(3);
    expect(await campCalls(ca.id)).toHaveLength(1); expect(await campCalls(cb.id)).toHaveLength(2);
  });

  it("changing the pace is audited, applies to the next tick, and needs campaign_manage", async () => {
    for (let i = 0; i < 3; i++) await mkLead();
    const c = await createCampaign(op, { name: "Pace later", start: true });
    await expect(setCampaignPace(viewer, c.id, { maxLines: 1, maxPerMinute: null })).rejects.toBeInstanceOf(ForbiddenError);
    await setCampaignPace(op, c.id, { maxLines: 1, maxPerMinute: null });
    const [log] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "campaign.pace"));
    expect(log).toMatchObject({ actor: "operator", entity: `campaign:${c.id}`, after: { maxLines: 1, maxPerMinute: null } });
    expect((await runDispatch(NOW)).dialed).toBe(1);
    await expect(setCampaignPace(op, c.id, { maxLines: 0, maxPerMinute: null })).rejects.toThrow();
  });
});

describe("bulk call from Leads", () => {
  it("a selection campaign holds exactly the picked leads (booked left out) and its copy keeps them", async () => {
    const picked = [await mkLead(), await mkLead(), await mkLead({ status: "booked" })];
    await mkLead(); await mkLead({ zip: "90000" });
    const prev = await eligiblePreview(op, { leadIds: picked.map((l) => l.id) });
    expect(prev).toMatchObject({ matching: 2, eligible: 2 });
    const c = await createCampaign(op, { name: "Picked", zips: ["99999"], leadIds: picked.map((l) => l.id), start: false, maxLines: 2, maxPerMinute: 1 });
    expect(c).toMatchObject({ kind: "selection", leads: 2, zips: [], maxLines: 2, maxPerMinute: 1, status: "draft" });
    expect(await leadsOf(c.id)).toEqual(picked.slice(0, 2).map((l) => l.id).sort());
    const copy = await duplicateCampaign(op, c.id);
    expect(copy).toMatchObject({ kind: "selection", leads: 2, maxLines: 2, maxPerMinute: 1 });
    expect(await leadsOf(copy.id)).toEqual(await leadsOf(c.id));
  });

  it("refuses an empty result and a viewer", async () => {
    const booked = await mkLead({ status: "booked" });
    await expect(createCampaign(op, { name: "None", leadIds: [booked.id] })).rejects.toThrow(/none of the selected leads/);
    expect(await db.select().from(schema.campaign)).toHaveLength(0); // rolled back
    await expect(createCampaign(viewer, { name: "x", leadIds: [booked.id] })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("'all matching' resolves the same leads as the Leads filters", async () => {
    const hit = [await mkLead({ city: "Agoura Hills" }), await mkLead({ city: "Agoura Hills" })];
    await mkLead({ city: "Calabasas" }); await mkLead({ city: "Agoura Hills", phoneType: "landline" });
    const f = leadFiltersFromParams((k) => new URLSearchParams("city=Agoura%20Hills&phone=cell").get(k) ?? "");
    const r = await leadIdsForFilters(op, f, 10);
    expect(r.total).toBe(2); expect(r.ids.sort()).toEqual(hit.map((l) => l.id).sort());
    expect((await leadIdsForFilters(op, f, 1)).ids).toHaveLength(1);
  });

  it("'call next N' takes the oldest callable leads only", async () => {
    await mkLead({ status: "booked", createdAt: new Date(1000) });
    const ok = [await mkLead({ createdAt: new Date(2000) }), await mkLead({ createdAt: new Date(3000) }), await mkLead({ createdAt: new Date(4000) })];
    const r = await leadIdsForFilters(op, { ...leadFiltersFromParams(() => ""), tab: "callable" }, 2);
    expect(r.ids).toEqual(ok.slice(0, 2).map((l) => l.id));
    expect(r.total).toBe(3);
  });
});

describe("capacity", () => {
  it("a provider busy refusal is remembered and shown as a warning; blockers list what stops dialing", async () => {
    for (let i = 0; i < 2; i++) await mkLead();
    const c = await createCampaign(op, { name: "Busy", start: true, maxLines: 2 });
    mockEleven.failNextDial = new ElevenHttpError("POST", "/v1/convai/twilio/outbound-call", 429, "too_many_concurrent_requests");
    expect(await runDispatch(NOW)).toMatchObject({ dialed: 0, blocked: "provider_unavailable" });
    expect(busySummary((await getSettings()).providerBusy, NOW)).toMatchObject({ count: 1, last: NOW.toISOString() });
    const v = await capacityView(op, NOW);
    expect(v.warnings.join(" ")).toMatch(/refused 1 dial as busy/);
    expect(v.blockers).toEqual([]);
    expect(v.campaigns).toEqual([expect.objectContaining({ id: c.id, toGo: 2, lines: 2, maxLines: 2 })]);
    expect(v.campaigns[0].finishAt).not.toBeNull();
    await setSetting("test", "killSwitch", true);
    expect((await capacityView(op, NOW)).blockers.map((b) => b.key)).toEqual(["kill_switch"]);
    expect(busySummary((await getSettings()).providerBusy, new Date(NOW.getTime() + 25 * 3600_000)).count).toBe(0);
  });

  it("warns when the remaining leads need more minutes than the month has left", async () => {
    for (let i = 0; i < 3; i++) await mkLead();
    await setSetting("test", "minutesCapMonth", 5);
    await createCampaign(op, { name: "Big", start: true });
    expect((await capacityView(op, NOW)).warnings.join(" ")).toMatch(/needs about 15 minutes, but only 5/);
  });
});

describe("Calls to make ETA follows the pace", () => {
  it("1 per minute spreads the ETAs one minute apart even with 3 lines", () => {
    const base: Omit<QueueInput, "leadId"> = {
      campaignId: "c1", name: "x", city: "c", zip: "1", campaign: "C", variantMode: "A", attemptNo: 0, maxAttempts: 3, cellOnly: false, leadCreatedAt: new Date(0),
      pace: { maxLines: null, maxPerMinute: 1 },
      lead: { phoneE164: "+18185551234", phoneType: "cell", suppressed: false, consent: true, attempts: 0, status: "new", lastCalledAt: null, nextCallAt: null }, dnc: false, last: null,
    };
    const rows = planQueue(["a", "b", "c"].map((id, i) => ({ ...base, leadId: id, leadCreatedAt: new Date(i) })), {
      now: NOW, cooldownHours: 24, lines: 3, slotMin: 6, windowStartHour: 9, windowEndHour: 20, holidays: new Set(), mode: "test", paused: false,
    });
    const t = rows.map((r) => new Date(r.eta!).getTime());
    expect(t[1] - t[0]).toBe(M); expect(t[2] - t[1]).toBe(M);
  });
});

