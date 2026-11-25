import { and, eq, gte, inArray, lt, sql as dsql } from "drizzle-orm";
import { db, schema, type Exec } from "@/db";
import { PT, ptToUtc, ptParts } from "./time";
import { can } from "./rbac";
import { ForbiddenError } from "./rbac";
import type { Session } from "./auth";
import { audit } from "./audit";
import { InputError } from "./dispatcher";
import { validateRule } from "./availability-grid";

export const SLOT_STEP_MIN = 30; // grid between offered start times
export const BOOKING_MIN = 10;   // length of one booking
export const MIN_LEAD_HOURS = 2;
export const ACTIVE_BOOKING = ["booked", "confirmed", "moved"] as const;

export type SlotStatus = "open" | "booked" | "confirmed" | "blocked";
export type Slot = { startAt: Date; status: SlotStatus; bookingId?: string; blockedBy?: "rule" | "holiday" };

const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const addDays = (d: string, n: number) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const weekdayOf = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

/** Slots for `days` Pacific dates starting at the PT date of `from`. Open grid minus blocks and holidays, with active bookings overlaid. Stored/returned in UTC. */
export async function generateSlots(opts: { from: Date; days?: number }, exec: Exec = db): Promise<Slot[]> {
  const days = opts.days ?? 14;
  const first = ptParts(opts.from).date; const last = addDays(first, days - 1);
  const rules = await exec.select().from(schema.availability);
  const hols = new Set((await exec.select({ d: schema.holiday.date }).from(schema.holiday).where(and(gte(schema.holiday.date, first), dsql`${schema.holiday.date} <= ${last}`))).map((h) => h.d));
  const rangeStart = ptToUtc(first, "00:00"); const rangeEnd = ptToUtc(addDays(last, 1), "00:00");
  const bookings = await exec.select().from(schema.booking).where(and(inArray(schema.booking.status, [...ACTIVE_BOOKING]), gte(schema.booking.startAt, rangeStart), lt(schema.booking.startAt, rangeEnd)));
  const byTime = new Map(bookings.map((b) => [b.startAt.getTime(), b]));
  const out = new Map<number, Slot>();
  for (let i = 0; i < days; i++) {
    const date = addDays(first, i); const wd = weekdayOf(date);
    const applies = (r: { weekday: number | null; date: string | null }) => (r.date ? r.date === date : r.weekday === wd);
    const opens = rules.filter((r) => r.type === "open" && applies(r)); const blocks = rules.filter((r) => r.type === "blocked" && applies(r));
    const holiday = hols.has(date);
    for (const r of opens) for (let m = toMin(r.start); m + BOOKING_MIN <= toMin(r.end); m += SLOT_STEP_MIN) {
      const startAt = ptToUtc(date, hhmm(m));
      const blocked = blocks.some((b) => m < toMin(b.end) && m + BOOKING_MIN > toMin(b.start));
      const bk = byTime.get(startAt.getTime());
      out.set(startAt.getTime(), bk ? { startAt, status: bk.status === "confirmed" ? "confirmed" : "booked", bookingId: bk.id }
        : holiday ? { startAt, status: "blocked", blockedBy: "holiday" } : blocked ? { startAt, status: "blocked", blockedBy: "rule" } : { startAt, status: "open" });
    }
  }
  for (const b of bookings) if (!out.has(b.startAt.getTime())) out.set(b.startAt.getTime(), { startAt: b.startAt, status: b.status === "confirmed" ? "confirmed" : "booked", bookingId: b.id });
  return [...out.values()].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
}

/** The n nearest open future slots with at least MIN_LEAD_HOURS lead. */
export async function offeredSlots(n = 2, now = new Date(), exec: Exec = db): Promise<Date[]> {
  const min = now.getTime() + MIN_LEAD_HOURS * 3600_000;
  const slots = await generateSlots({ from: now, days: 21 }, exec);
  return slots.filter((s) => s.status === "open" && s.startAt.getTime() >= min).slice(0, n).map((s) => s.startAt);
}

export async function isSlotOpen(startAt: Date, now = new Date(), exec: Exec = db): Promise<boolean> {
  if (startAt.getTime() <= now.getTime()) return false;
  const slots = await generateSlots({ from: new Date(Math.min(startAt.getTime(), startAt.getTime())), days: 2 }, exec);
  return slots.some((s) => s.startAt.getTime() === startAt.getTime() && s.status === "open");
}

function need(s: Session) { if (!can(s.role, "booking_manage")) throw new ForbiddenError("booking_manage"); }

export type RuleInput = { weekday?: number | null; date?: string | null; start: string; end: string; type: "open" | "blocked"; note?: string };
export async function addAvailabilityRule(s: Session, r: RuleInput) {
  need(s);
  if ((r.weekday == null) === (r.date == null)) throw new Error("exactly one of weekday or date");
  if (!/^\d{2}:\d{2}$/.test(r.start) || !/^\d{2}:\d{2}$/.test(r.end) || toMin(r.start) >= toMin(r.end)) throw new Error("invalid time range");
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(schema.availability).values({ weekday: r.weekday ?? null, date: r.date ?? null, start: r.start, end: r.end, type: r.type, note: r.note ?? null }).returning();
    await audit(s.username, "availability.add", `availability:${row.id}`, null, { weekday: row.weekday, date: row.date, start: row.start, end: row.end, type: row.type }, tx);
    return row;
  });
}
export async function removeAvailabilityRule(s: Session, id: string) {
  need(s);
  return db.transaction(async (tx) => {
    const [row] = await tx.delete(schema.availability).where(eq(schema.availability.id, id)).returning();
    if (row) await audit(s.username, "availability.remove", `availability:${id}`, { weekday: row.weekday, date: row.date, start: row.start, end: row.end, type: row.type }, null, tx);
    return !!row;
  });
}
/** Edit availability "Save": delete and insert rules in one transaction with one audit entry. Validates everything before writing. */
export async function saveAvailabilityBatch(s: Session, batch: { remove: string[]; add: RuleInput[] }) {
  need(s);
  if (batch.remove.length > 500 || batch.add.length > 500) throw new InputError("too many changes at once");
  for (const r of batch.add) { const err = validateRule(r); if (err) throw new InputError(err); }
  return db.transaction(async (tx) => {
    const removed = batch.remove.length ? await tx.delete(schema.availability).where(inArray(schema.availability.id, batch.remove)).returning() : [];
    const added = batch.add.length ? await tx.insert(schema.availability).values(batch.add.map((r) => ({ weekday: r.weekday ?? null, date: r.date ?? null, start: r.start, end: r.end, type: r.type, note: r.note?.trim() || null }))).returning() : [];
    const brief = (r: typeof schema.availability.$inferSelect) => ({ weekday: r.weekday, date: r.date, start: r.start, end: r.end, type: r.type });
    if (removed.length || added.length) await audit(s.username, "availability.batch", "availability", { removed: removed.map(brief) }, { added: added.map(brief) }, tx);
    return { removed: removed.length, added: added.length };
  });
}
/** Block one grid slot (Pacific date + time). Refuses when a booking is active there. */
export async function blockSlot(s: Session, startAt: Date, note?: string) {
  need(s);
  return db.transaction(async (tx) => {
    await tx.execute(dsql`select pg_advisory_xact_lock(hashtext('booking_slots'))`);
    const [bk] = await tx.select({ id: schema.booking.id }).from(schema.booking).where(and(eq(schema.booking.startAt, startAt), inArray(schema.booking.status, [...ACTIVE_BOOKING])));
    if (bk) return { ok: false as const, error: "slot_booked" as const };
    const { date, hour, minute } = ptParts(startAt); const m = hour * 60 + minute;
    const [row] = await tx.insert(schema.availability).values({ date, start: hhmm(m), end: hhmm(m + BOOKING_MIN), type: "blocked", note: note ?? "blocked" }).returning();
    await audit(s.username, "availability.block_slot", `availability:${row.id}`, null, { date, start: row.start }, tx);
    return { ok: true as const, id: row.id };
  });
}
export async function unblockSlot(s: Session, startAt: Date) {
  need(s);
  const { date, hour, minute } = ptParts(startAt); const st = hhmm(hour * 60 + minute);
  const r = await db.delete(schema.availability).where(and(eq(schema.availability.date, date), eq(schema.availability.start, st), eq(schema.availability.type, "blocked"))).returning({ id: schema.availability.id });
  return r.length;
}
export { PT };
