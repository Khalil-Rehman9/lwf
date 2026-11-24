import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, schema, isUniqueViolation } from "@/db";
import { createBooking, confirmBooking, cancelBooking, moveBooking, markNoShow, markDone, addBookingNote, bookManual } from "@/lib/booking";
import { generateSlots, offeredSlots, blockSlot, unblockSlot, addAvailabilityRule } from "@/lib/availability";
import { ForbiddenError } from "@/lib/rbac";
import { confirmationText } from "@/lib/time";
import { mkLead, NOW, resetDb, seedBasics, sess } from "./helpers";

const op = sess("operator"); const viewer = sess("viewer");
beforeEach(async () => { await resetDb(); await seedBasics(); });
const active = () => db.select().from(schema.booking).where(inArray(schema.booking.status, ["booked", "confirmed", "moved"]));

describe("availability and offered slots", () => {
  it("offers the 2 nearest open slots with at least 2 hours of lead time, in Pacific time", async () => {
    const s = await offeredSlots(2, NOW);
    expect(s.map((d) => d.toISOString())).toEqual(["2026-12-08T21:00:00.000Z", "2026-12-08T21:30:00.000Z"]); // 13:00 and 13:30 PST
    expect(confirmationText(s[0])).toBe("Tuesday, December 8 at 1:00 PM Pacific");
  });
  it("skips booked slots, blocked slots and holidays", async () => {
    await createBooking({ startAt: new Date("2026-12-08T21:00:00Z"), createdBy: "user", now: NOW });
    await blockSlot(op, new Date("2026-12-08T21:30:00Z"));
    expect((await offeredSlots(2, NOW)).map((d) => d.toISOString())).toEqual(["2026-12-08T22:00:00.000Z", "2026-12-08T22:30:00.000Z"]);
    const late = new Date("2026-12-24T22:30:00Z"); // Thu Dec 24 14:30 PST: next days Dec 25 is a holiday
    const slots = await generateSlots({ from: late, days: 3 });
    expect(slots.filter((x) => x.blockedBy === "holiday").length).toBeGreaterThan(0);
    const next = await offeredSlots(2, late); expect(next.every((d) => !d.toISOString().startsWith("2026-12-25"))).toBe(true);
  });
  it("a Pacific 10:00 slot is 18:00Z in winter and 17:00Z in summer (DST)", async () => {
    const win = await generateSlots({ from: new Date("2026-12-08T08:00:00Z"), days: 1 }); const sum = await generateSlots({ from: new Date("2026-07-14T08:00:00Z"), days: 1 });
    expect(win[0].startAt.toISOString()).toBe("2026-12-08T18:00:00.000Z"); expect(sum[0].startAt.toISOString()).toBe("2026-07-14T17:00:00.000Z");
  });
  it("editing availability needs booking_manage and an unblock restores the slot", async () => {
    await blockSlot(op, new Date("2026-12-08T21:00:00Z")); expect((await offeredSlots(1, NOW))[0].toISOString()).toBe("2026-12-08T21:30:00.000Z");
    expect(await unblockSlot(op, new Date("2026-12-08T21:00:00Z"))).toBe(1); expect((await offeredSlots(1, NOW))[0].toISOString()).toBe("2026-12-08T21:00:00.000Z");
    await expect(addAvailabilityRule(sess("viewer"), { weekday: 6, start: "10:00", end: "12:00", type: "open" })).resolves.toBeTruthy(); // viewer (Tal) may edit availability (spec 3)
    await expect(addAvailabilityRule(sess("viewer"), { weekday: 6, start: "12:00", end: "10:00", type: "open" })).rejects.toThrow();
  });
  it("a booking blocks the slot: blockSlot refuses to block an active booking", async () => {
    await createBooking({ startAt: new Date("2026-12-08T21:00:00Z"), createdBy: "user", now: NOW });
    expect(await blockSlot(op, new Date("2026-12-08T21:00:00Z"))).toEqual({ ok: false, error: "slot_booked" });
  });
});

describe("booking concurrency: exactly one wins", () => {
  it("8 parallel bookings for the same slot -> exactly one booking", async () => {
    const leads = await Promise.all(Array.from({ length: 8 }, () => mkLead()));
    const slot = new Date("2026-12-08T21:00:00Z");
    const res = await Promise.all(leads.map((l) => createBooking({ startAt: slot, leadId: l.id, createdBy: "agent", now: NOW })));
    expect(res.filter((r) => r.ok)).toHaveLength(1);
    const lost = res.filter((r) => !r.ok); expect(lost).toHaveLength(7);
    for (const r of lost) { expect(r).toMatchObject({ ok: false, error: "slot_taken" }); if (!r.ok) expect(r.nextSlots.length).toBe(2); }
    expect(await active()).toHaveLength(1);
  });
  it("the partial unique index is the final guard even when the lock is bypassed", async () => {
    const slot = new Date("2026-12-08T21:00:00Z");
    await db.insert(schema.booking).values({ startAt: slot });
    let err: unknown; try { await db.insert(schema.booking).values({ startAt: slot }); } catch (e) { err = e; }
    expect(isUniqueViolation(err)).toBe(true);
    await db.update(schema.booking).set({ status: "cancelled" }); // a cancelled booking frees the slot
    await expect(db.insert(schema.booking).values({ startAt: slot })).resolves.toBeDefined();
  });
  it("two moves onto the same free slot: one wins", async () => {
    const a = await createBooking({ startAt: new Date("2026-12-08T21:00:00Z"), createdBy: "user", now: NOW }); const b = await createBooking({ startAt: new Date("2026-12-08T21:30:00Z"), createdBy: "user", now: NOW });
    if (!a.ok || !b.ok) throw new Error("setup");
    const target = new Date("2026-12-08T22:00:00Z");
    const r = await Promise.all([moveBooking(op, a.booking.id, target, NOW), moveBooking(op, b.booking.id, target, NOW)]);
    expect(r.filter((x) => x.ok)).toHaveLength(1); expect((await active()).filter((x) => x.startAt.getTime() === target.getTime())).toHaveLength(1);
  });
  it("is idempotent per call: the same call gets its booking back", async () => {
    const l = await mkLead(); const [call] = await db.insert(schema.call).values({ leadId: l.id, source: "campaign", variant: "A", dialedNumber: "+12025550101", mode: "test", idempotencyKey: "k1" }).returning();
    const one = await createBooking({ startAt: new Date("2026-12-08T21:00:00Z"), leadId: l.id, callId: call.id, createdBy: "agent", now: NOW });
    const two = await createBooking({ startAt: new Date("2026-12-08T22:00:00Z"), leadId: l.id, callId: call.id, createdBy: "agent", now: NOW });
    expect(one.ok && two.ok && one.booking.id === two.booking.id).toBe(true); expect(await active()).toHaveLength(1);
    expect((await db.select().from(schema.lead).where(eq(schema.lead.id, l.id)))[0].status).toBe("booked");
  });
  it("refuses slots that are not on the open grid or are in the past", async () => {
    expect(await createBooking({ startAt: new Date("2026-12-08T21:07:00Z"), createdBy: "user", now: NOW })).toMatchObject({ ok: false, error: "slot_not_open" });
    expect(await createBooking({ startAt: new Date("2026-12-08T18:00:00Z"), createdBy: "user", now: NOW })).toMatchObject({ ok: false }); // 10:00 already passed
    expect(await createBooking({ startAt: new Date("2026-12-06T21:00:00Z"), createdBy: "user", now: NOW })).toMatchObject({ ok: false }); // Sunday
  });
});

describe("booking lifecycle and permissions", () => {
  it("confirm, move, note, no-show, done, cancel with guarded transitions", async () => {
    const r = await createBooking({ startAt: new Date("2026-12-08T21:00:00Z"), createdBy: "agent", now: NOW }); if (!r.ok) throw new Error("setup");
    const id = r.booking.id;
    expect(await confirmBooking(viewer, id)).toMatchObject({ ok: true, booking: { status: "confirmed" } });
    expect(await addBookingNote(viewer, id, " call him after lunch ")).toMatchObject({ ok: true, booking: { notes: "call him after lunch" } });
    const mv = await moveBooking(viewer, id, new Date("2026-12-09T21:00:00Z"), NOW); expect(mv).toMatchObject({ ok: true, booking: { status: "moved" } });
    expect(await markNoShow(op, id)).toMatchObject({ ok: true });
    expect(await markDone(op, id)).toMatchObject({ ok: false, error: "invalid_state" }); // never overwrite a later state
    expect(await cancelBooking(op, id)).toMatchObject({ ok: false, error: "invalid_state" });
    expect(await confirmBooking(op, "00000000-0000-0000-0000-000000000000")).toMatchObject({ ok: false, error: "not_found" });
  });
  it("manual booking from an open slot works; anonymous or unknown roles are refused", async () => {
    expect(await bookManual(viewer, { startAt: new Date("2026-12-08T22:00:00Z"), now: NOW })).toMatchObject({ ok: true });
    await expect(confirmBooking({ userId: "x", username: "x", role: "guest" as never }, "id")).rejects.toBeInstanceOf(ForbiddenError);
    await expect(bookManual(null as never, { startAt: NOW })).rejects.toThrow();
  });
  it("cancelled bookings free the slot for offering again", async () => {
    const r = await createBooking({ startAt: new Date("2026-12-08T21:00:00Z"), createdBy: "user", now: NOW }); if (!r.ok) throw new Error("setup");
    await cancelBooking(op, r.booking.id);
    expect((await offeredSlots(1, NOW))[0].toISOString()).toBe("2026-12-08T21:00:00.000Z");
    expect(await db.select().from(schema.booking).where(and(eq(schema.booking.id, r.booking.id), eq(schema.booking.status, "cancelled")))).toHaveLength(1);
  });
});
