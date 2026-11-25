import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { addDncManual } from "@/lib/actions-core";
import { runDispatch } from "@/lib/dispatcher";
import { getSettings, setSetting } from "@/lib/settings";
import { mockTwilio } from "@/lib/twilio";
import { activeLines, isStale, reconcileStale } from "@/lib/calls";
import { endCall, scheduleCallback, setDialerPaused, skipQueuedLead } from "@/lib/floor-ops";
import { bookedLast7Days, callbackSlots, callsPerHourToday, floorView, nextDialStart, ordinal, queueEta, queuePreview, systemItems, DEFAULT_CALL_SEC } from "@/lib/read-floor";
import { mkCall, mkLead, NOW, resetDb, resetMocks, seedBasics, sess } from "./helpers";

const op = sess("operator"), viewer = sess("viewer");
const M = 60_000, H = 3600_000;
const W = { startHour: 9, endHour: 20 };
beforeEach(async () => { await resetDb(); resetMocks(); await seedBasics(); });

async function mkCampaign(leads: { id: string }[], over: Partial<typeof schema.campaign.$inferInsert> = {}) {
  const [c] = await db.insert(schema.campaign).values({ name: "Calabasas SFR", status: "running", variantMode: "A", ...over }).returning();
  for (const l of leads) await db.insert(schema.campaignLead).values({ campaignId: c.id, leadId: l.id });
  return c;
}

describe("floor helpers (pure)", () => {
  it("ordinals", () => { expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]); });
  it("next dial start: now inside hours, next opening otherwise, skips holidays", () => {
    expect(nextDialStart(NOW, W, new Set())).toEqual(NOW); // Tue 11 AM PT
    expect(nextDialStart(new Date("2026-12-08T15:00:00Z"), W, new Set())?.toISOString()).toBe("2026-12-08T17:00:00.000Z"); // 7 AM -> 9 AM
    expect(nextDialStart(new Date("2026-12-09T05:00:00Z"), W, new Set())?.toISOString()).toBe("2026-12-09T17:00:00.000Z"); // 9 PM -> next day 9 AM
    expect(nextDialStart(NOW, W, new Set(["2026-12-08"]))?.toISOString()).toBe("2026-12-09T17:00:00.000Z");
  });
  it("queue ETA = position / lines × average length", () => {
    expect(queueEta(NOW, 1, 1, 90).getTime() - NOW.getTime()).toBe(90_000);
    expect(queueEta(NOW, 3, 3, 120).getTime() - NOW.getTime()).toBe(120_000);
    expect(queueEta(NOW, 1, 0, 60).getTime() - NOW.getTime()).toBe(60_000);
  });
  it("callback slots stay on the quarter hour, 30 min apart, inside hours", () => {
    const s = callbackSlots(new Date("2026-12-09T03:20:00Z"), NOW, W); // asked for 7:20 PM PT
    expect(s.map((d) => d.toISOString())).toEqual(["2026-12-09T03:30:00.000Z", "2026-12-09T17:00:00.000Z", "2026-12-09T17:30:00.000Z", "2026-12-09T18:00:00.000Z"]);
    expect(callbackSlots(null, NOW, W, new Set(), 2).map((d) => d.toISOString())).toEqual(["2026-12-08T19:15:00.000Z", "2026-12-08T19:45:00.000Z"]);
  });
  it("system items: SMS off, stale calls warn, last signal text", () => {
    const base = { now: NOW, lastTwilio: new Date(NOW.getTime() - 3 * M), lastEleven: null, lastBooking: null, lastImport: null, activeLines: 1, maxConcurrent: 3, staleCalls: 0, liveCallsNow: 1, failedToday: 0, smsEnabled: false, tenDlcApproved: false, smsHeld: 2, smsFailed24h: 0, mock: false };
    const it = systemItems(base);
    expect(it.map((x) => x.label)).toEqual(["Phone lines", "Voice agent", "Tal's calendar", "Lead sync", "Text messages"]);
    expect(it[0]).toMatchObject({ state: "ok", note: "1 of 3 in use · last signal 3 min ago" });
    expect(it[1].state).toBe("ok"); // the agent reports at call end; Twilio heard 3 min ago
    expect(systemItems({ ...base, lastTwilio: null }).slice(0, 2).map((x) => x.state)).toEqual(["warn", "warn"]); // live call, no signal from either
    expect(it[4]).toMatchObject({ state: "off", note: "2 queued · 10DLC registration pending" });
    expect(systemItems({ ...base, staleCalls: 1 })[0].state).toBe("warn");
  });
});

describe("queue preview", () => {
  it("uses the dispatcher's order and lead gates; try number = attempts + 1; ETA from the 7-day average", async () => {
    const a = await mkLead({ ownerNames: "First In" });
    const dnc = await mkLead({ ownerNames: "On DNC" }); await addDncManual(op, dnc.phoneE164);
    const sup = await mkLead({ ownerNames: "Suppressed", suppressed: true });
    const cool = await mkLead({ ownerNames: "Cooling", lastCalledAt: new Date(NOW.getTime() - H), attempts: 1 });
    const cb = await mkLead({ ownerNames: "Call back due", status: "callback", nextCallAt: new Date(NOW.getTime() - M), lastCalledAt: new Date(NOW.getTime() - 2 * H), attempts: 1 });
    const later = await mkLead({ ownerNames: "Call back later", status: "callback", nextCallAt: new Date(NOW.getTime() + 2 * H), attempts: 1 });
    const land = await mkLead({ ownerNames: "Landline", phoneType: "landline" });
    await mkCampaign([a, dnc, sup, cool, cb, later, land]);
    const q = await queuePreview(viewer, 10, NOW);
    expect(q.items.map((i) => i.name)).toEqual(["Call back due", "First In"]);
    expect(q.items.map((i) => i.tryNo)).toEqual([2, 1]);
    expect(q.pending).toBe(7); expect(q.eligible).toBe(2); expect(q.avgCallSec).toBe(DEFAULT_CALL_SEC);
    expect(q.paused).toBeNull();
    expect(new Date(q.items[1].etaAt!).getTime() - NOW.getTime()).toBe(Math.round((2 / 3) * DEFAULT_CALL_SEC) * 1000);
    await setSetting("t", "killSwitch", true);
    const off = await queuePreview(viewer, 10, NOW);
    expect(off.paused).toBe("kill_switch"); expect(off.items[0].etaAt).toBeNull();
  });
  it("average call length over 7 days drives the ETA", async () => {
    const l = await mkLead();
    await mkCall(l, { status: "ended", outcome: "no_answer", startedAt: new Date(NOW.getTime() - H), endedAt: new Date(NOW.getTime() - H + 60_000), createdAt: new Date(NOW.getTime() - H) });
    await mkCampaign([await mkLead()]);
    expect((await queuePreview(viewer, 5, NOW)).avgCallSec).toBe(60);
  });
});

describe("floor aggregates and view", () => {
  it("calls per hour today, booked over 7 days", async () => {
    const l = await mkLead();
    await mkCall(l, { status: "ended", outcome: "booked", createdAt: new Date(NOW.getTime() - H) }); // 10 AM PT
    await mkCall(await mkLead(), { status: "ended", outcome: "no_answer", createdAt: new Date(NOW.getTime() - 30 * M) });
    await mkCall(await mkLead(), { status: "ended", outcome: "booked", createdAt: new Date(NOW.getTime() - 2 * 86_400_000) });
    const h = await callsPerHourToday(viewer, NOW, W);
    expect(h[0]).toMatchObject({ hour: 9, label: "9 AM", n: 0 }); expect(h.find((x) => x.hour === 10)!.n).toBe(2); expect(h.length).toBe(11);
    const b = await bookedLast7Days(viewer, NOW);
    expect(b.length).toBe(7); expect(b[6]).toMatchObject({ date: "2026-12-08", n: 1 }); expect(b[4].n).toBe(1);
  });
  it("keeps the old /api/floor fields and adds tiles: live, done (one per homeowner), queued", async () => {
    const live = await mkLead({ ownerNames: "Live One" }); await mkCall(live, { startedAt: new Date(NOW.getTime() - 2 * M), answeredAt: new Date(NOW.getTime() - 2 * M) });
    const done = await mkLead({ ownerNames: "Done One" });
    await mkCall(done, { status: "ended", outcome: "no_answer", createdAt: new Date(NOW.getTime() - 2 * H) });
    await mkCall(done, { status: "ended", outcome: "callback", createdAt: new Date(NOW.getTime() - H), analysis: { summary: "Call me at 818-555-0199 later" } });
    await mkCampaign([await mkLead({ ownerNames: "Queued One" })]);
    const v = await floorView(viewer, NOW);
    for (const k of ["header", "mode", "killSwitch", "dialerEnabled", "minutes", "liveCalls", "bookedToday", "callbacks", "callsToMake", "generatedAt"]) expect(v).toHaveProperty(k);
    expect(v.tiles.map((t) => `${t.kind}:${t.name}`)).toEqual(["live:Live One", "done:Done One", "queued:Queued One"]);
    const d = v.tiles[1]; expect(d.kind === "done" && d.outcome).toBe("callback");
    expect(JSON.stringify(v)).not.toMatch(/555-?0199|\+1818555/); // numbers masked everywhere
    expect(v.tiles[0].kind === "live" && v.tiles[0].line).toBe(1);
    expect(v.dialer).toBe("running"); expect(v.window.open).toBe(true); expect(v.kpi.talking).toBe(1); expect(v.kpi.upNext).toBe(1);
    expect(v.system.items).toHaveLength(5);
  });
});

const callRow = async (id: string) => (await db.select().from(schema.call).where(eq(schema.call.id, id)))[0];

describe("floor actions", () => {
  it("End call: calls_manage, Twilio hang-up (mock), audited, reconciler then ends it", async () => {
    const c = await mkCall(await mkLead(), { createdAt: new Date(NOW.getTime() - 30 * M), answeredAt: new Date(NOW.getTime() - 30 * M), startedAt: new Date(NOW.getTime() - 30 * M) });
    await expect(endCall(viewer, c.id)).rejects.toThrow(/Forbidden/);
    expect(await endCall(op, c.id)).toEqual({ ended: true, already: false });
    expect(mockTwilio.ended).toEqual([c.twilioCallSid]);
    const [a] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "call.end"));
    expect(a).toMatchObject({ actor: "operator", entity: `call:${c.id}` });
    await reconcileStale(NOW);
    const [after] = await db.select().from(schema.call).where(eq(schema.call.id, c.id));
    expect(after.status).toBe("ended"); expect(after.endedBy).toBe("operator");
    expect(await endCall(op, c.id)).toEqual({ ended: false, already: true });
    const q = await mkCall(await mkLead(), { status: "queued", twilioCallSid: null });
    await expect(endCall(op, q.id)).rejects.toThrow(/not connected/);
  });
  it("End call asks the providers right away: the call is ended at once, with no wait for the stale limit", async () => {
    const c = await mkCall(await mkLead(), { createdAt: new Date(), answeredAt: new Date(), startedAt: new Date() });
    await endCall(op, c.id);
    expect(await callRow(c.id)).toMatchObject({ status: "ended", endedBy: "operator" });
  });
  it("End call while the provider still says the call is running keeps it live, then it is stale after 60 s and closed once the line is gone", async () => {
    const c = await mkCall(await mkLead(), { createdAt: NOW, answeredAt: NOW, startedAt: NOW });
    mockTwilio.endCall = async () => { /* provider accepted, but still reports in-progress */ }; mockTwilio.calls.set(c.twilioCallSid!, { status: "in-progress", durationSec: null });
    try { await endCall(op, c.id); } finally { delete (mockTwilio as { endCall?: unknown }).endCall; }
    expect((await callRow(c.id)).status, "provider says live: not closed").toBe("in_progress");
    const st = await getSettings(); const row = await callRow(c.id);
    expect(isStale(row, st, new Date(row.updatedAt.getTime() + 30_000)), "Ending shows for at most 60 s").toBe(false);
    expect(isStale(row, st, new Date(row.updatedAt.getTime() + 61_000))).toBe(true);
    const tile = (v: Awaited<ReturnType<typeof floorView>>) => v.tiles.find((t) => t.kind === "live" && t.callId === c.id) as { ending: boolean; stale: boolean };
    const early = await floorView(op, new Date(row.updatedAt.getTime() + 30_000)); expect(tile(early)).toMatchObject({ ending: true, stale: false });
    const late = await floorView(op, new Date(row.updatedAt.getTime() + 61_000)); expect(tile(late), "Ending is shown for 60 s at most").toMatchObject({ ending: false, stale: true });
    mockTwilio.calls.set(c.twilioCallSid!, { status: "completed", durationSec: 20 });
    expect(await reconcileStale(new Date(row.updatedAt.getTime() + 61_000))).toMatchObject({ checked: 1, synced: 1 });
    expect((await callRow(c.id)).status).toBe("ended");
  });
  it("a call with no provider id after 60 s is closed as failed; a real in-progress call or a younger one is left alone", async () => {
    const [a, b, d] = await Promise.all([mkLead(), mkLead(), mkLead()]); const ago = (s: number) => new Date(NOW.getTime() - s * 1000);
    const noId = await mkCall(a, { status: "dialing", twilioCallSid: null, elevenConversationId: null, createdAt: ago(61), startedAt: ago(61) });
    const young = await mkCall(b, { status: "dialing", twilioCallSid: null, elevenConversationId: null, createdAt: ago(30), startedAt: ago(30) });
    const live = await mkCall(d, { status: "in_progress", createdAt: ago(300), answeredAt: ago(240), startedAt: ago(240) });
    const st = await getSettings();
    expect(isStale(noId, st, NOW)).toBe(true); expect(isStale(young, st, NOW)).toBe(false); expect(isStale(live, st, NOW), "a real in-progress call keeps its long limit").toBe(false);
    expect(await activeLines(NOW, st), "the stuck row no longer holds a line").toBe(2);
    expect(await reconcileStale(NOW)).toMatchObject({ checked: 1, timedOut: 1 });
    expect(await callRow(noId.id)).toMatchObject({ status: "ended", outcome: "failed", outcomeSource: "reconciler" });
    expect((await callRow(young.id)).status).toBe("dialing"); expect((await callRow(live.id)).status, "in-progress call is not closed by mistake").toBe("in_progress");
  });
  it("Pause stops the dispatcher; Resume lets it dial", async () => {
    await mkCampaign([await mkLead()]);
    await expect(setDialerPaused(viewer, true)).rejects.toThrow(/Forbidden/);
    expect(await setDialerPaused(op, true)).toEqual({ paused: true, changed: true });
    expect((await runDispatch(NOW)).blocked).toBe("dialer_disabled");
    expect((await floorView(viewer, NOW)).dialer).toBe("paused");
    await setDialerPaused(op, false);
    expect((await runDispatch(NOW)).dialed).toBe(1);
  });
  it("Schedule callback and Skip", async () => {
    const l = await mkLead();
    await expect(scheduleCallback(op, l.id, new Date(NOW.getTime() - M), NOW)).rejects.toThrow(/future/);
    await expect(scheduleCallback(op, l.id, new Date("2026-12-09T06:00:00Z"), NOW)).rejects.toThrow(/calling hours/); // 10 PM PT
    await scheduleCallback(op, l.id, new Date("2026-12-08T23:00:00Z"), NOW);
    const [u] = await db.select().from(schema.lead).where(eq(schema.lead.id, l.id));
    expect(u.status).toBe("callback"); expect(u.nextCallAt?.toISOString()).toBe("2026-12-08T23:00:00.000Z");
    const c = await mkCampaign([l]);
    await expect(skipQueuedLead(viewer, c.id, l.id)).rejects.toThrow(/Forbidden/);
    await skipQueuedLead(op, c.id, l.id);
    const [cl] = await db.select().from(schema.campaignLead).where(and(eq(schema.campaignLead.campaignId, c.id), eq(schema.campaignLead.leadId, l.id)));
    expect(cl).toMatchObject({ state: "skipped", skipReason: "manual_skip" });
    await expect(skipQueuedLead(op, c.id, l.id)).rejects.toThrow(/no longer/);
  });
});

describe("floor text helpers", async () => {
  const { headline, untilText } = await import("@/lib/floor-format");
  it("headline covers live lines, stopped dialer, closed hours", () => {
    expect(headline({ lines: 1, dialer: "running", windowOpen: true, opensLabel: null })).toEqual({ bold: "1 line", rest: " is calling homeowners for Tal." });
    expect(headline({ lines: 2, dialer: "kill_switch", windowOpen: true, opensLabel: null }).rest).toBe(" are calling homeowners for Tal.");
    expect(headline({ lines: 0, dialer: "paused", windowOpen: true, opensLabel: null })).toEqual({ bold: "Nothing", rest: " is being dialed." });
    expect(headline({ lines: 0, dialer: "running", windowOpen: false, opensLabel: "at 9 AM PT" }).rest).toBe("Calling opens at 9 AM PT.");
    expect(headline({ lines: 0, dialer: "running", windowOpen: true, opensLabel: null }).bold).toBe("No line");
  });
  it("time left", () => { expect([30_000, 14 * M, 142 * M, 50 * H].map(untilText)).toEqual(["now", "14m", "2h 22m", "2 days"]); });
});
