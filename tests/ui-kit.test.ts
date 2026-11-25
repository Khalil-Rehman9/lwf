import { beforeEach, describe, expect, it } from "vitest";
import { db, schema } from "@/db";
import { furthestStep, permissionTurn, stepTimes, succeededTools } from "@/lib/steps";
import { clockPT, dayLabelPT, headerClockPT, mmss, moneyShort, pct } from "@/lib/format-pt";
import { closePanelHref, openPanelHref, readPanel, withParam } from "@/lib/panel-url";
import { callsSummary, floorSnapshot, getCallDetail, listCalls, qaDots } from "@/lib/queries";
import { activeTurn, mergeTimeline } from "@/components/rc/timeline";
import { peaksFrom, placeholderPeaks } from "@/components/rc/peaks";
import { mkCall, mkLead, NOW, resetDb, seedBasics, sess } from "./helpers";

const at = (sec: number) => new Date(NOW.getTime() + sec * 1000);
const ok = (name: string, sec: number, extra: Record<string, unknown> = {}) => ({ name, result: { ok: true, ...extra }, at: at(sec) });
const TRANSCRIPT = [
  { role: "agent", message: "Hi, this is Reconnect, an AI assistant. Do you have a minute?", timeInCallSecs: 0 },
  { role: "user", message: "Sure.", timeInCallSecs: 5 },
  { role: "agent", message: "Would it be alright if I text you a two-line summary?", timeInCallSecs: 20 },
  { role: "user", message: "Yes, that's fine.", timeInCallSecs: 30 },
];

describe("steps: furthest step", () => {
  const ended = { status: "ended", answeredAt: NOW, durationSec: 120 };
  it("only successful tools count; a logged-only text is not sent", () => {
    expect(succeededTools([ok("capture_mobile_number", 1), { name: "book_appointment", result: { ok: false }, at: NOW }, ok("send_sms_summary", 2, { textSent: false })])).toEqual(new Set(["capture_mobile_number"]));
    expect(furthestStep(ended, [ok("capture_mobile_number", 40), ok("send_sms_summary", 50, { textSent: false })])).toBe(2);
  });
  it("booked and text_sent outcomes reach their step even without tool rows", () => {
    expect(furthestStep({ ...ended, outcome: "booked" }, [])).toBe(4);
    expect(furthestStep({ ...ended, outcome: "text_sent" }, [])).toBe(3);
  });
  it("never connected = -1; talked = 0; agreed to a text = 1", () => {
    expect(furthestStep({ status: "ended", answeredAt: null, outcome: "no_answer" }, [])).toBe(-1);
    expect(furthestStep(ended, [], TRANSCRIPT.slice(0, 2))).toBe(0);
    expect(furthestStep(ended, [], TRANSCRIPT)).toBe(1);
    expect(permissionTurn([TRANSCRIPT[2], { role: "user", message: "No thanks." }])).toBeNull();
  });
  it("live calls keep the Floor rule (Permission after 15 s of talk)", () => {
    expect(furthestStep({ status: "ringing" }, [])).toBe(0);
    expect(furthestStep({ status: "in_progress" }, [], [], 10)).toBe(0);
    expect(furthestStep({ status: "in_progress" }, [], [], 20)).toBe(1);
    expect(furthestStep({ status: "in_progress" }, [ok("capture_mobile_number", 1)], [], 20)).toBe(2);
  });
});

describe("steps: step times", () => {
  it("opener at 0, tools relative to answeredAt, permission estimated from the transcript", () => {
    const t = stepTimes({ status: "ended", answeredAt: NOW, durationSec: 120 }, [ok("capture_mobile_number", 42), ok("send_sms_summary", 55), ok("book_appointment", 90)], TRANSCRIPT);
    expect(t.map((x) => [x.key, x.atSec, x.estimated])).toEqual([["opener", 0, false], ["permission", 30, true], ["number", 42, false], ["text", 55, false], ["booked", 90, false]]);
  });
  it("falls back to 10 s before the number when no yes is found, clamps to the call length, empty when never connected", () => {
    const t = stepTimes({ status: "ended", answeredAt: NOW, durationSec: 60 }, [ok("capture_mobile_number", 42), ok("book_appointment", 500)], []);
    expect(t.find((x) => x.key === "permission")?.atSec).toBe(32);
    expect(t.find((x) => x.key === "booked")?.atSec).toBe(60);
    expect(stepTimes({ status: "ended", answeredAt: null }, [])).toEqual([]);
  });
});

describe("format-pt", () => {
  it("formats Pacific times and labels days", () => {
    expect(clockPT(NOW)).toBe("11:00 AM");
    expect(headerClockPT(NOW)).toBe("TUE, DEC 8 · 11:00 AM PT");
    expect(dayLabelPT(NOW, NOW)).toBe("Today");
    expect(dayLabelPT(new Date("2026-12-08T07:30:00Z"), NOW)).toBe("Yesterday"); // 11:30 PM PT on Dec 7
    expect(dayLabelPT(new Date("2026-12-03T19:00:00Z"), NOW)).toBe("Dec 3");
    expect(dayLabelPT(new Date("2025-12-03T19:00:00Z"), NOW)).toBe("Dec 3, 2025");
  });
  it("formats lengths, money and percents", () => {
    expect([mmss(0), mmss(124), mmss(null), mmss(3725)]).toEqual(["00:00", "02:04", "—", "62:05"]);
    expect([moneyShort(940), moneyShort(12_400), moneyShort(250_000), moneyShort(2_430_000), moneyShort(1_000_000), moneyShort(null)]).toEqual(["$940", "$12.4K", "$250K", "$2.43M", "$1M", "—"]);
    expect([pct(1, 3), pct(0, 0)]).toEqual([33, null]);
  });
});

describe("panel-url", () => {
  it("opens and closes a panel while keeping filters, and filter changes reset the page", () => {
    const sp = { outcome: "booked", page: "2" };
    expect(openPanelHref("/calls", sp, "call", "c1")).toBe("/calls?outcome=booked&page=2&panel=call&id=c1");
    expect(closePanelHref("/calls", "?outcome=booked&panel=call&id=c1")).toBe("/calls?outcome=booked");
    expect(openPanelHref("/calls", "panel=call&id=c1", "system")).toBe("/calls?panel=system");
    expect(withParam("/calls", sp, "outcome", null)).toBe("/calls");
    expect(withParam("/calls", sp, "page", "3")).toBe("/calls?outcome=booked&page=3");
    expect(readPanel(new URLSearchParams("panel=booking&id=b9"))).toEqual({ panel: "booking", id: "b9" });
  });
});

describe("transcript and waveform helpers", () => {
  it("merges tool events between turns by time; untimed events go last", () => {
    const items = mergeTimeline(TRANSCRIPT, [{ id: "a", name: "capture_mobile_number", atSec: 25 }, { id: "b", name: "end_call", atSec: null }]);
    expect(items.map((x) => (x.kind === "turn" ? `t${x.i}` : x.tool.id))).toEqual(["t0", "t1", "t2", "a", "t3", "b"]);
    expect([activeTurn(TRANSCRIPT, 0), activeTurn(TRANSCRIPT, 21), activeTurn(TRANSCRIPT, 99)]).toEqual([0, 2, 3]);
  });
  it("placeholder peaks are stable per seed; real peaks are normalised", () => {
    expect(placeholderPeaks("c1", 48)).toEqual(placeholderPeaks("c1", 48));
    expect(placeholderPeaks("c1", 48)).not.toEqual(placeholderPeaks("c2", 48));
    const p = peaksFrom(new Float32Array([0, 0.5, -1, 0.25]), 2);
    expect(p).toEqual([0.5, 1]);
  });
});

describe("read models", () => {
  beforeEach(async () => { await resetDb(); await seedBasics(); });
  it("callsSummary counts outcomes, PT days, booked rate by script and QA, ignoring the outcome/QA chips", async () => {
    const lead = await mkLead();
    const pass = { max_two_pushes: { pass: true, evidence: "" }, no_rates_quoted: { pass: true, evidence: "" }, identified_as_ai: { pass: true, evidence: "" }, banned_words_absent: { pass: true, evidence: "" } };
    const fail = { ...pass, no_rates_quoted: { pass: false, evidence: "6%" } };
    const day = (d: number) => new Date(NOW.getTime() - d * 86_400_000);
    await mkCall(lead, { status: "ended", outcome: "booked", variant: "A", qaChecks: pass, createdAt: day(0) });
    await mkCall(await mkLead(), { status: "ended", outcome: "declined", variant: "A", qaChecks: fail, createdAt: day(0) });
    await mkCall(await mkLead(), { status: "ended", outcome: "no_answer", variant: "B", createdAt: day(2) });
    await mkCall(await mkLead(), { status: "ended", outcome: "booked", variant: "B", qaChecks: pass, createdAt: day(1) });
    await mkCall(await mkLead(), { status: "ended", outcome: "booked", variant: "B", createdAt: day(9) }); // outside 7 days
    await mkCall(await mkLead(), { status: "in_progress", variant: "A", createdAt: day(0) });
    await mkCall(await mkLead(), { status: "ended", outcome: "booked", isSeeded: true, createdAt: day(0) }); // seeded never counts
    const s = await callsSummary(sess("viewer"), { outcome: "declined", qaFail: true }, NOW);
    expect(s.total).toBe(5); expect(s.inProgress).toBe(1);
    expect(s.outcomes).toEqual({ booked: 2, declined: 1, no_answer: 1 });
    expect(s.days).toHaveLength(7);
    expect(s.days.at(-1)).toMatchObject({ label: "Today", calls: 3, booked: 1 });
    expect(s.days.at(-2)).toMatchObject({ label: "Yesterday", calls: 1, booked: 1 });
    expect(s.variants, "booked rate counts finished calls only, so the in-progress call is not in the denominator").toEqual([{ variant: "A", calls: 2, booked: 1, rate: 50 }, { variant: "B", calls: 2, booked: 1, rate: 50 }]);
    expect(s.qa).toEqual({ checked: 3, failed: 1, passed: 2 });
    const onlyB = await callsSummary(sess("viewer"), { variant: "B" }, NOW);
    expect(onlyB.total).toBe(2);
  });
  it("listCalls and getCallDetail carry furthestStep, QA dots and step times; the Floor still shows live progress", async () => {
    const lead = await mkLead();
    const c = await mkCall(lead, { status: "ended", outcome: "text_sent", durationSec: 90, transcript: TRANSCRIPT, qaChecks: { max_two_pushes: { pass: true, evidence: "" }, no_rates_quoted: { pass: false, evidence: "" }, identified_as_ai: { pass: true, evidence: "" }, banned_words_absent: { pass: true, evidence: "" } } });
    await db.insert(schema.toolCall).values([
      { callId: c.id, name: "capture_mobile_number", argsHash: "h1", result: { ok: true }, at: at(40) },
      { callId: c.id, name: "send_sms_summary", argsHash: "h2", result: { ok: true, textSent: true }, at: at(50) },
    ]);
    const list = await listCalls(sess("viewer"));
    expect(list.rows[0]).toMatchObject({ furthestStep: 3, qa: ["pass", "fail", "pass", "pass"] });
    const d = await getCallDetail(sess("viewer"), c.id);
    expect(d?.furthestStep).toBe(3);
    expect(d?.steps.map((x) => x.key)).toEqual(["opener", "permission", "number", "text"]);
    expect(qaDots(null)).toEqual(["none", "none", "none", "none"]);

    const live = await mkCall(await mkLead(), { status: "in_progress", answeredAt: new Date(NOW.getTime() - 60_000) });
    await db.insert(schema.toolCall).values({ callId: live.id, name: "capture_mobile_number", argsHash: "h3", result: { ok: true }, at: NOW });
    const f = await floorSnapshot(sess("viewer"), NOW);
    expect(f.liveCalls.find((x) => x.id === live.id)?.progressStep).toBe(2);
  });
});
