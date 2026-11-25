import { beforeEach, describe, expect, it } from "vitest";
import { db, schema } from "@/db";
import { nextStep, whenShortPT } from "@/lib/next-step";
import { callsMenu, getCallDetail, listCalls } from "@/lib/queries";
import { loginBlocked, loginFailed } from "@/lib/rate-limit";
import { parseCallFilters } from "@/app/(app)/calls/filters";
import { toolEvent } from "@/app/(app)/calls/[id]/tool-events";
import { mkCall, mkLead, NOW, resetDb, seedBasics, sess } from "./helpers";

const h = (n: number) => new Date(NOW.getTime() + n * 3600_000); // NOW = Tue Dec 8, 11:00 AM PT

describe("next step (Calls column)", () => {
  it("formats PT times relative to now", () => {
    expect(whenShortPT(h(4), NOW)).toBe("3 PM");
    expect(whenShortPT(new Date(h(4).getTime() + 30 * 60_000), NOW)).toBe("3:30 PM");
    expect(whenShortPT(h(28), NOW)).toBe("Wed 3 PM");
    expect(whenShortPT(h(-30), NOW)).toBe("Dec 7");
  });
  it("covers every outcome", () => {
    const n = (o: string | null, x: Partial<Parameters<typeof nextStep>[0]> = {}) => nextStep({ outcome: o, status: "ended", now: NOW, ...x });
    expect(n(null, { status: "in_progress" })).toBe("In progress");
    expect(n("booked", { booking: { startAt: h(28), status: "booked" } })).toBe("Tal · Wed 3 PM");
    expect(n("booked", { booking: { startAt: h(-28), status: "done" } })).toBe("Met Tal");
    expect(n("text_sent", { smsHeld: true })).toBe("Text queued");
    expect(n("callback", { nextCallAt: h(5) })).toBe("Call 4 PM");
    expect(n("callback")).toBe("Call back");
    expect(n("voicemail", { nextCallAt: h(28) })).toBe("Try Wed 3 PM");
    expect(n("failed", { nextCallAt: h(4) })).toBe("Retry 3 PM");
    expect(n("no_answer", { leadStatus: "exhausted" })).toBe("No tries left");
    expect(n("declined")).toBe("None"); expect(n("wrong_number")).toBe("Removed"); expect(n("removed")).toBe("On Do not call");
  });
});

describe("Calls URL params", () => {
  it("default range is the last 7 PT days; presets and custom dates", () => {
    const d = parseCallFilters({}, NOW);
    expect(d.range).toBe("7d"); expect(d.filters.from?.toISOString()).toBe("2026-12-02T08:00:00.000Z");
    expect(parseCallFilters({ range: "all" }, NOW).filters.from).toBeUndefined();
    expect(parseCallFilters({ range: "today" }, NOW).filters.from?.toISOString()).toBe("2026-12-08T08:00:00.000Z");
    const c = parseCallFilters({ range: "30d", from: "2026-11-01", to: "2026-11-02" }, NOW);
    expect(c.range).toBe("custom"); expect(c.filters.from?.toISOString()).toBe("2026-11-01T07:00:00.000Z");
  });
  it("maps handoff params (and old variant/qaFail links) to filters; ignores junk", () => {
    const f = parseCallFilters({ outcome: "booked", source: "call_now", script: "B", qa: "fail", q: "  West Hills " }, NOW).filters;
    expect(f).toMatchObject({ outcome: "booked", source: "call_now", variant: "B", qaFail: true, q: "West Hills" });
    expect(parseCallFilters({ variant: "A", qaFail: "1" }, NOW).filters).toMatchObject({ variant: "A", qaFail: true });
    expect(parseCallFilters({ source: "seed", script: "C" }, NOW).filters).not.toHaveProperty("source");
  });
  it("Seeded is off unless seeded=1; Mode accepts only test or live", () => {
    expect(parseCallFilters({}, NOW).filters).not.toHaveProperty("seeded"); expect(parseCallFilters({}, NOW).filters).not.toHaveProperty("mode");
    expect(parseCallFilters({ seeded: "1", mode: "live" }, NOW).filters).toMatchObject({ seeded: true, mode: "live" });
    expect(parseCallFilters({ seeded: "yes", mode: "prod" }, NOW).filters).not.toHaveProperty("seeded"); expect(parseCallFilters({ mode: "prod" }, NOW).filters).not.toHaveProperty("mode");
    expect(parseCallFilters({ seeded: "1", mode: "test" }, NOW).raw).toEqual({ seeded: "1", mode: "test" }); // kept by the table, panel and CSV export links
  });
});

describe("Calls Seeded and Mode filters", () => {
  beforeEach(async () => { await resetDb(); await seedBasics(); });
  it("seeded demo calls are hidden by default and shown with the filter; mode narrows test and live", async () => {
    const l = await mkLead();
    await mkCall(l, { status: "ended", outcome: "declined", mode: "test", createdAt: h(-1) });
    await mkCall(await mkLead(), { status: "ended", outcome: "booked", mode: "live", createdAt: h(-2) });
    await mkCall(await mkLead({ sourceFile: "seed" }), { status: "ended", outcome: "removed", mode: "test", source: "seed", isSeeded: true, createdAt: h(-3) });
    const v = sess("viewer"); const f = (x: Parameters<typeof listCalls>[1]) => listCalls(v, x, NOW).then((r) => r.rows.map((c) => c.outcome).sort());
    expect(await f({})).toEqual(["booked", "declined"]);
    expect(await f({ seeded: true })).toEqual(["booked", "declined", "removed"]);
    expect(await f({ mode: "live" })).toEqual(["booked"]); expect(await f({ mode: "test" })).toEqual(["declined"]);
    expect(await f({ mode: "test", seeded: true })).toEqual(["declined", "removed"]);
    expect((await listCalls(v, { seeded: true }, NOW)).rows.find((c) => c.outcome === "removed")?.seeded).toBe(true);
  });
});

describe("tool events on Call detail", () => {
  const t = (name: string, args: unknown, result: unknown, sec = 45) => toolEvent({ id: "t", name, args, result, at: new Date(NOW.getTime() + sec * 1000).toISOString() }, NOW.toISOString(), false);
  it("masks numbers, flags held texts and failures", () => {
    expect(t("capture_mobile_number", { number: "+13055559080" }, { ok: true })).toMatchObject({ atSec: 45, detail: "(305) ···-9080" });
    expect(t("send_sms_summary", {}, { ok: true, status: "queued" })).toMatchObject({ tone: "warning", detail: "queued · SMS off" });
    expect(t("book_appointment", { slot: "2026-12-09T23:00:00Z" }, { ok: false, error: "slot_taken" })).toMatchObject({ tone: "danger", detail: "failed · slot taken" });
    expect(t("book_appointment", { slot: "2026-12-09T23:00:00Z" }, { ok: true }).detail).toBe("Dec 9, 3:00 PM PT");
  });
});

describe("Calls read models (phase 4)", () => {
  beforeEach(async () => { await resetDb(); await seedBasics(); });
  it("search by name, city or 4+ digits; next step uses the lead's plan only on its latest call", async () => {
    const kate = await mkLead({ ownerNames: "Kate Isa", city: "West Hills", phoneE164: "+18185550180", nextCallAt: h(5), status: "callback" });
    const old = await mkCall(kate, { status: "ended", outcome: "no_answer", createdAt: h(-48) });
    await mkCall(kate, { status: "ended", outcome: "callback", createdAt: h(-1) });
    await mkCall(await mkLead({ ownerNames: "Ben Aliav", city: "Calabasas", phoneE164: "+18185550111" }), { status: "ended", outcome: "declined", createdAt: h(-2) });
    const all = await listCalls(sess("viewer"), {}, NOW);
    expect(all.rows.map((r) => r.next)).toEqual(["Call 4 PM", "None", "Retry later"]);
    expect(all.rows[0]).toMatchObject({ city: "West Hills", phone: expect.stringMatching(/···-0180$/) });
    expect((await listCalls(sess("viewer"), { q: "kate" }, NOW)).total).toBe(2);
    expect((await listCalls(sess("viewer"), { q: "calab" }, NOW)).total).toBe(1);
    expect((await listCalls(sess("viewer"), { q: "0111" }, NOW)).total).toBe(1);
    expect((await listCalls(sess("viewer"), { q: "50%" }, NOW)).total).toBe(0); // LIKE wildcards are literal
    expect((await getCallDetail(sess("viewer"), old.id))?.next).toBe("Retry later");
  });
  it("second menu groups the latest call per homeowner: live, needs you, booked, other", async () => {
    const booked = await mkCall(await mkLead({ ownerNames: "To Confirm" }), { status: "ended", outcome: "booked", createdAt: h(-3) });
    await db.insert(schema.booking).values({ leadId: booked.leadId, callId: booked.id, startAt: h(28), status: "booked" });
    const conf = await mkCall(await mkLead({ ownerNames: "Confirmed" }), { status: "ended", outcome: "booked", createdAt: h(-4) });
    await db.insert(schema.booking).values({ leadId: conf.leadId, callId: conf.id, startAt: h(29), status: "confirmed" });
    await mkCall(await mkLead({ ownerNames: "Live One" }), { status: "in_progress", createdAt: h(0) });
    const vm = await mkLead({ ownerNames: "Voicemail" });
    await mkCall(vm, { status: "ended", outcome: "voicemail", createdAt: h(-30) });
    await mkCall(vm, { status: "ended", outcome: "no_answer", createdAt: h(-2) });
    await mkCall(await mkLead({ ownerNames: "Too Old" }), { status: "ended", outcome: "declined", createdAt: h(-24 * 9) });
    const m = await callsMenu(sess("viewer"), NOW);
    expect(m.total).toBe(4);
    expect(m.groups.live.map((i) => i.name)).toEqual(["Live One"]);
    expect(m.groups.needs).toMatchObject([{ name: "To Confirm", sub: "Booking to confirm · Wed 3 PM" }]);
    expect(m.groups.booked).toMatchObject([{ name: "Confirmed", sub: "Confirmed · Wed 4 PM" }]);
    expect(m.groups.other).toMatchObject([{ name: "Voicemail", sub: "No answer · 9:00 AM" }]);
  });
  it("failed logins: one insert per attempt and one query to check both limits", async () => {
    for (let i = 0; i < 5; i++) await loginFailed("9.9.9.9", "Kate", NOW);
    expect(await loginBlocked("9.9.9.9", "kate", NOW)).toBe(true);
    expect(await loginBlocked("8.8.8.8", "someone", NOW)).toBe(false);
    expect(await loginBlocked("9.9.9.9", "kate", new Date(NOW.getTime() + 16 * 60_000))).toBe(false);
  });
});
