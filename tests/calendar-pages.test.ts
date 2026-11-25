import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { cellOpen, diffRules, gridTimes, hoursPerWeek, runs, setWeekdayCells, sortRules, validateRule, weekdayCells, type DraftRule } from "@/lib/availability-grid";
import { addDays, bookingDetail, calendarMenu, calendarWeek, dayGroupLabel, mondayOf, rangeLabel, talWeek } from "@/lib/read-calendar";
import { saveAvailabilityBatch } from "@/lib/availability";
import { showBookingNumber } from "@/lib/booking";
import { ForbiddenError } from "@/lib/rbac";
import { generateSlots } from "@/lib/availability";
import { mkCall, mkLead, NOW, resetDb, seedBasics, sess } from "./helpers";

const r = (o: Partial<DraftRule> & Pick<DraftRule, "start" | "end">): DraftRule => ({ key: o.id ?? Math.random().toString(36), id: null, weekday: 1, date: null, type: "open", note: null, ...o });
const FULL = Array.from({ length: 48 }, (_, i) => i * 30);
const hm = (h: number, m = 0) => h * 60 + m;

describe("availability grid (pure)", () => {
  const base = [r({ id: "a", start: "09:00", end: "12:00" }), r({ id: "b", start: "12:00", end: "13:00", type: "blocked", note: "Lunch" }), r({ id: "c", start: "13:00", end: "17:00" })];
  it("cells mirror generateSlots: 30-min starts, 10-min call must fit, blocks remove", () => {
    expect(cellOpen(base, 1, hm(9))).toBe(true); expect(cellOpen(base, 1, hm(11, 30))).toBe(true); expect(cellOpen(base, 1, hm(12))).toBe(false);
    expect(cellOpen(base, 2, hm(9))).toBe(false);
    expect(cellOpen([r({ start: "10:00", end: "10:05" })], 1, hm(10))).toBe(false);
    expect(weekdayCells(base, 1, FULL).size).toBe(14);
    expect(runs([600, 630, 690])).toEqual([[600, 660], [690, 720]]);
  });
  it("painting a blocked cell trims the block and merges open runs; unchanged rules keep their ids", () => {
    const cells = weekdayCells(base, 1, FULL); cells.add(hm(12));
    const next = setWeekdayCells(base, 1, cells);
    expect(next.filter((x) => x.type === "open").map((x) => `${x.start}-${x.end}`)).toEqual(["09:00-12:30", "13:00-17:00"]);
    const block = next.find((x) => x.type === "blocked")!; expect([block.start, block.end, block.note, block.id]).toEqual(["12:30", "13:00", "Lunch", null]);
    expect(next.find((x) => x.start === "13:00")!.id).toBe("c");
    const d = diffRules(base, next); expect(d.remove.sort()).toEqual(["a", "b"]); expect(d.add).toHaveLength(2);
  });
  it("unpainting splits an open rule; repainting restores the same rules (no changes)", () => {
    const cells = weekdayCells(base, 1, FULL); cells.delete(hm(10));
    const split = setWeekdayCells(base, 1, cells);
    expect(split.filter((x) => x.type === "open").map((x) => `${x.start}-${x.end}`)).toEqual(["09:00-10:00", "10:30-12:00", "13:00-17:00"]);
    cells.add(hm(10));
    const back = setWeekdayCells(split, 1, cells);
    expect(diffRules(base, setWeekdayCells(base, 1, weekdayCells(base, 1, FULL)))).toEqual({ remove: [], add: [] });
    expect(back.filter((x) => x.type === "open").map((x) => `${x.start}-${x.end}`)).toEqual(["09:00-12:00", "13:00-17:00"]);
  });
  it("other weekdays and dated rules are untouched; hours, rows, sort and validation", () => {
    const rules = [...base, r({ id: "t", weekday: 2, start: "07:00", end: "08:00" }), r({ id: "d", weekday: null, date: "2026-12-24", start: "09:00", end: "12:00", type: "blocked" })];
    const next = setWeekdayCells(rules, 1, new Set());
    expect(next.map((x) => x.id)).toEqual(expect.arrayContaining(["t", "d"]));
    expect(diffRules(rules, next).remove.sort()).toEqual(["a", "c"]); // the Lunch block stays
    expect(hoursPerWeek(rules)).toBe(8); // Mon 7h + Tue 1h
    expect(gridTimes(rules)[0]).toBe(hm(7)); expect(gridTimes([]).length).toBe(20);
    expect(sortRules([rules[4], rules[3], rules[0]]).map((x) => x.id)).toEqual(["a", "t", "d"]);
    expect(validateRule({ weekday: 1, start: "10:00", end: "09:00", type: "open" })).toMatch(/before/);
    expect(validateRule({ weekday: 1, date: "2026-12-24", start: "09:00", end: "10:00", type: "open" })).toMatch(/weekday or a date/);
    expect(validateRule({ date: "2026-12-24", start: "09:00", end: "10:00", type: "blocked" })).toBeNull();
  });
});

describe("calendar date helpers", () => {
  it("weeks start Monday; labels in PT", () => {
    expect(mondayOf("2026-12-08")).toBe("2026-12-07"); expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(rangeLabel("2026-11-23", "2026-11-29")).toBe("NOV 23 – 29, 2026"); expect(rangeLabel("2026-11-30", "2026-12-06")).toBe("NOV 30 – DEC 6, 2026");
    expect(dayGroupLabel("2026-12-08", "2026-12-08")).toBe("Today · Tue 8"); expect(dayGroupLabel("2026-12-09", "2026-12-08")).toBe("Tomorrow · Wed 9");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("calendar read models", () => {
  const op = sess("operator"); const viewer = sess("viewer");
  beforeEach(async () => { await resetDb(); await seedBasics(); });
  const at = (iso: string) => new Date(iso);

  it("week grid: future open slots, bookings, blocks, holiday column", async () => {
    const lead = await mkLead({ ownerNames: "Pat Doe", city: "Encino" });
    await db.insert(schema.booking).values({ id: "b1", leadId: lead.id, startAt: at("2026-12-09T22:00:00Z"), status: "booked", createdBy: "agent" }); // Wed 2 PM PT
    await db.insert(schema.availability).values({ id: "blk", date: "2026-12-10", start: "12:00", end: "13:00", type: "blocked", note: "Dentist" });
    const w = await calendarWeek(viewer, "2026-12-07", 7, NOW);
    const tue = w.days.find((d) => d.date === "2026-12-08")!;
    expect(tue.today).toBe(true);
    expect(tue.events.filter((e) => e.kind === "open").every((e) => e.kind === "open" && new Date(e.startAt) > NOW)).toBe(true);
    const wed = w.days.find((d) => d.date === "2026-12-09")!;
    expect(wed.events.find((e) => e.kind === "booking")).toMatchObject({ id: "b1", name: "Pat Doe", city: "Encino", startMin: 14 * 60, status: "booked" });
    expect(wed.events.some((e) => e.kind === "open" && e.startMin === 14 * 60)).toBe(false);
    expect(w.days.find((d) => d.date === "2026-12-10")!.events.find((e) => e.kind === "block")).toMatchObject({ ruleId: "blk", label: "Dentist", repeats: false });
    expect([w.startMin, w.endMin]).toEqual([8 * 60, 18 * 60]); expect(w.upcoming).toBe(1);
    const xmas = await calendarWeek(viewer, "2026-12-21", 7, NOW);
    const fri = xmas.days.find((d) => d.date === "2026-12-25")!;
    expect(fri.holiday).toBe("Christmas Day"); expect(fri.events).toEqual([]);
  });

  it("booking detail masks every number, including ones inside the summary and notes", async () => {
    const lead = await mkLead({ ownerNames: "Kim Lee", mobileCaptured: "+13055559080", avm: 2430000, ltv: 17, firstRate: 3.77 });
    const call = await mkCall(lead, { status: "ended", outcome: "booked", analysis: { summary: "Call her back at 305-555-9080 about a HELOC." } });
    await db.insert(schema.booking).values({ id: "b2", leadId: lead.id, callId: call.id, startAt: at("2026-12-09T23:00:00Z"), status: "booked", createdBy: "agent", notes: "alt +18185550123" });
    const b = (await bookingDetail(viewer, "b2", NOW))!;
    expect(b).toMatchObject({ name: "Kim Lee", phone: "(305) ···-9080", when: "Wed Dec 9 · 3:00–3:10 PM PT", callId: call.id, avm: 2430000, rate: 3.77 });
    expect(b.bookedBy).toMatch(/^Reconnect · Script A · /);
    const json = JSON.stringify(b);
    expect(json).not.toMatch(/555-?9080|5559080|5550123/);
    expect(await bookingDetail(viewer, "nope", NOW)).toBeNull();
  });

  it("second menu groups upcoming bookings by PT day and lists days off", async () => {
    const l1 = await mkLead({ ownerNames: "A One" }); const l2 = await mkLead({ ownerNames: "B Two" }); const l3 = await mkLead({ ownerNames: "C Past" });
    await db.insert(schema.booking).values([
      { id: "m1", leadId: l1.id, startAt: at("2026-12-08T22:00:00Z"), status: "confirmed", createdBy: "agent" },
      { id: "m2", leadId: l2.id, startAt: at("2026-12-09T18:00:00Z"), status: "booked", createdBy: "agent" },
      { id: "m3", leadId: l3.id, startAt: at("2026-12-08T17:00:00Z"), status: "booked", createdBy: "agent" }, // earlier today: not upcoming
    ]);
    await db.insert(schema.availability).values({ date: "2026-12-11", start: "09:00", end: "12:00", type: "blocked", note: "Morning only" });
    const m = await calendarMenu(viewer, NOW);
    expect(m.days.map((d) => [d.label, d.items.map((i) => i.id)])).toEqual([["Today · Tue 8", ["m1"]], ["Tomorrow · Wed 9", ["m2"]]]);
    expect(m.days[0].items[0].sub).toBe("2:00 PM · Calabasas · confirmed");
    expect([m.upcoming, m.toConfirm, m.confirmed]).toEqual([2, 1, 1]);
    expect(m.off.map((o) => o.name)).toEqual(["Morning only", "Christmas Day", "New Year's Day"]);
  });

  it("Tal week strip marks days to confirm; list for the chosen day", async () => {
    const l = await mkLead();
    await db.insert(schema.booking).values([{ id: "t1", leadId: l.id, startAt: at("2026-12-10T19:00:00Z"), status: "booked", createdBy: "agent" }]);
    const w = await talWeek(viewer, "2026-12-10", NOW);
    expect(w.first).toBe("2026-12-07"); expect(w.strip).toHaveLength(7);
    expect(w.strip.find((d) => d.date === "2026-12-10")!.dot).toBe("warning"); expect(w.strip.find((d) => d.date === "2026-12-08")).toMatchObject({ today: true, dot: null });
    expect(w.list.map((b) => b.id)).toEqual(["t1"]);
  });

  it("batch save replaces rules in one transaction; invalid input writes nothing", async () => {
    const before = await db.select().from(schema.availability);
    const mon = before.find((x) => x.weekday === 1)!;
    const res = await saveAvailabilityBatch(viewer, { remove: [mon.id], add: [{ weekday: 1, start: "09:00", end: "12:00", type: "open" }, { weekday: 1, start: "13:00", end: "17:00", type: "open", note: "Afternoon" }] });
    expect(res).toEqual({ removed: 1, added: 2 });
    const monRules = await db.select().from(schema.availability).where(eq(schema.availability.weekday, 1));
    expect(monRules.map((x) => `${x.start}-${x.end}`).sort()).toEqual(["09:00-12:00", "13:00-17:00"]);
    const slots = await generateSlots({ from: new Date("2026-12-14T08:00:00Z"), days: 1 });
    expect(slots.length).toBe(14);
    const audits = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "availability.batch"));
    expect(audits).toHaveLength(1);
    await expect(saveAvailabilityBatch(op, { remove: [monRules[0].id], add: [{ weekday: 1, start: "12:00", end: "11:00", type: "open" }] })).rejects.toThrow(/before/);
    expect(await db.select().from(schema.availability).where(eq(schema.availability.weekday, 1))).toHaveLength(2);
  });

  it("Call button reveal: Tal (viewer) can, audited with the masked number", async () => {
    const l = await mkLead({ mobileCaptured: "+13055559080" });
    await db.insert(schema.booking).values({ id: "c1", leadId: l.id, startAt: at("2026-12-10T19:00:00Z"), status: "booked", createdBy: "agent" });
    expect(await showBookingNumber(viewer, "c1")).toEqual({ phoneE164: "+13055559080" });
    expect(await showBookingNumber(op, "c1")).toEqual({ phoneE164: "+13055559080" });
    expect(await showBookingNumber({ ...viewer, role: undefined } as never, "c1").catch((e) => e)).toBeInstanceOf(ForbiddenError);
    const [a] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "booking.show_number"));
    expect(JSON.stringify(a.after)).toBe(JSON.stringify({ masked: "(305) ···-9080" }));
  });
});
