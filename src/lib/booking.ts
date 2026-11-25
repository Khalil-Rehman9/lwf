import { and, eq, inArray, sql as dsql } from "drizzle-orm";
import { db, schema, isUniqueViolation, type Exec, type Tx } from "@/db";
import { ACTIVE_BOOKING, BOOKING_HORIZON_DAYS, BOOKING_MIN, MIN_LEAD_HOURS, isSlotOpen, offeredSlots } from "./availability";
import { confirmationText } from "./time";
import { can, ForbiddenError } from "./rbac";
import type { Session } from "./auth";
import { audit } from "./audit";
import { maskPhone } from "./mask";

export type Booking = typeof schema.booking.$inferSelect;
export type CreateResult =
  | { ok: true; booking: Booking; confirmationText: string; existing?: boolean }
  | { ok: false; error: "slot_taken" | "slot_not_open"; nextSlots: Date[] };

/**
 * Create a booking in one transaction. The partial unique index booking_slot_uq is the final guard; the advisory lock only avoids noisy retries.
 * Idempotent per callId: a call that already has an active booking gets that booking back.
 */
export async function createBooking(
  input: { startAt: Date; leadId?: string | null; callId?: string | null; createdBy: "agent" | "user"; notes?: string | null; now?: Date; requireOpenSlot?: boolean },
): Promise<CreateResult> {
  const now = input.now ?? new Date();
  try {
    return await db.transaction(async (tx): Promise<CreateResult> => {
      await tx.execute(dsql`select pg_advisory_xact_lock(hashtext('booking_slots'))`);
      if (input.callId) {
        const [ex] = await tx.select().from(schema.booking).where(and(eq(schema.booking.callId, input.callId), inArray(schema.booking.status, [...ACTIVE_BOOKING])));
        if (ex) return { ok: true, booking: ex, confirmationText: confirmationText(ex.startAt), existing: true };
      }
      // The agent only books what it may offer; staff booking by hand can book any open slot.
      const t = input.startAt.getTime(); const outsideAgentRange = input.createdBy === "agent" && (t < now.getTime() + MIN_LEAD_HOURS * 3600_000 || t > now.getTime() + BOOKING_HORIZON_DAYS * 86400_000);
      if (outsideAgentRange || (input.requireOpenSlot !== false && !(await isSlotOpen(input.startAt, now, tx)))) {
        const taken = await tx.select({ id: schema.booking.id }).from(schema.booking).where(and(eq(schema.booking.startAt, input.startAt), inArray(schema.booking.status, [...ACTIVE_BOOKING])));
        return { ok: false, error: taken.length ? "slot_taken" : "slot_not_open", nextSlots: await offeredSlots(2, now, tx) };
      }
      const [b] = await tx.insert(schema.booking).values({
        startAt: input.startAt, durationMin: BOOKING_MIN, leadId: input.leadId ?? null, callId: input.callId ?? null, createdBy: input.createdBy, notes: input.notes ?? null, status: "booked", createdAt: now,
      }).returning();
      if (input.leadId) await tx.update(schema.lead).set({ status: "booked", nextCallAt: null }).where(eq(schema.lead.id, input.leadId));
      return { ok: true, booking: b, confirmationText: confirmationText(b.startAt) };
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, error: "slot_taken", nextSlots: await offeredSlots(2, now) };
    throw e;
  }
}

function need(s: Session) { if (!can(s.role, "booking_manage")) throw new ForbiddenError("booking_manage"); }
type TransitionResult = { ok: true; booking: Booking } | { ok: false; error: "not_found" | "invalid_state" | "slot_taken" | "slot_not_open" };

/** UPDATE ... WHERE status IN (allowed) and check affected rows; never overwrite a later state. */
async function transition(id: string, from: Booking["status"][], set: Partial<Booking>, exec: Exec = db): Promise<TransitionResult> {
  const [row] = await exec.update(schema.booking).set(set).where(and(eq(schema.booking.id, id), inArray(schema.booking.status, from))).returning();
  if (row) return { ok: true, booking: row };
  const [ex] = await exec.select({ id: schema.booking.id }).from(schema.booking).where(eq(schema.booking.id, id));
  return { ok: false, error: ex ? "invalid_state" : "not_found" };
}
export async function confirmBooking(s: Session, id: string) { need(s); return transition(id, ["booked", "moved"], { status: "confirmed" }); }
export async function cancelBooking(s: Session, id: string) { need(s); return transition(id, ["booked", "confirmed", "moved"], { status: "cancelled" }); }
export async function markNoShow(s: Session, id: string) { need(s); return transition(id, ["booked", "confirmed", "moved"], { status: "no_show" }); }
export async function markDone(s: Session, id: string) { need(s); return transition(id, ["booked", "confirmed", "moved"], { status: "done" }); }
export async function addBookingNote(s: Session, id: string, note: string) {
  need(s);
  const text = note.trim().slice(0, 2000);
  const [row] = await db.update(schema.booking).set({ notes: text }).where(eq(schema.booking.id, id)).returning();
  return row ? ({ ok: true, booking: row } as const) : ({ ok: false, error: "not_found" } as const);
}
export async function moveBooking(s: Session, id: string, newStart: Date, now = new Date()): Promise<TransitionResult> {
  need(s);
  try {
    return await db.transaction(async (tx): Promise<TransitionResult> => {
      await tx.execute(dsql`select pg_advisory_xact_lock(hashtext('booking_slots'))`);
      if (!(await isSlotOpen(newStart, now, tx))) return { ok: false, error: "slot_not_open" };
      return transition(id, ["booked", "confirmed", "moved"], { status: "moved", startAt: newStart }, tx);
    });
  } catch (e) { if (isUniqueViolation(e)) return { ok: false, error: "slot_taken" }; throw e; }
}
/** Manual booking from the calendar (click an open slot). */
export async function bookManual(s: Session, input: { startAt: Date; leadId?: string | null; notes?: string; now?: Date }) {
  need(s);
  return createBooking({ startAt: input.startAt, leadId: input.leadId ?? null, createdBy: "user", notes: input.notes ?? null, now: input.now });
}
/** Tal's "Call" button: the number to call for one booking (mobile captured on the call, else the lead's phone). booking_call_number (all roles, incl. Tal as viewer); audited with the masked number. */
export async function showBookingNumber(s: Session, id: string): Promise<{ phoneE164: string } | null> {
  if (!can(s.role, "booking_call_number")) throw new ForbiddenError("booking_call_number");
  const [r] = await db.select({ m: schema.lead.mobileCaptured, p: schema.lead.phoneE164 }).from(schema.booking).innerJoin(schema.lead, eq(schema.lead.id, schema.booking.leadId)).where(eq(schema.booking.id, id));
  if (!r) return null;
  const phone = r.m ?? r.p;
  await audit(s.username, "booking.show_number", `booking:${id}`, null, { masked: maskPhone(phone) });
  return { phoneE164: phone };
}
export type { Tx };
