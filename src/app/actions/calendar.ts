"use server";
import { confirmBooking, cancelBooking, moveBooking, markNoShow, markDone, addBookingNote, bookManual, blockSlot, unblockSlot, addAvailabilityRule, removeAvailabilityRule, saveAvailabilityBatch, showBookingNumber } from "@/lib/actions-core";
import { InputError } from "@/lib/dispatcher";
import { run, str, type ActionResult } from "./_util";
import type { RuleInput } from "@/lib/availability-grid";

const when = (fd: FormData, k = "startAt") => { const d = new Date(str(fd, k)); if (Number.isNaN(d.getTime())) throw new InputError("invalid time"); return d; };
const check = (r: unknown, msg: string) => { const x = r as { ok?: boolean; error?: string } | null; if (x && x.ok === false) throw new InputError(x.error ? `${msg} (${x.error.replace(/_/g, " ")})` : msg); };

export async function bookingOpAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const id = str(fd, "id"); const op = str(fd, "op");
    let r: unknown;
    if (op === "confirm") r = await confirmBooking(s, id);
    else if (op === "cancel") r = await cancelBooking(s, id);
    else if (op === "no_show") r = await markNoShow(s, id);
    else if (op === "done") r = await markDone(s, id);
    else if (op === "move") r = await moveBooking(s, id, when(fd, "newStart"));
    else if (op === "note") r = await addBookingNote(s, id, str(fd, "note"));
    else throw new InputError("unknown action");
    check(r, "Could not update the booking");
    return { message: "Updated." };
  });
}
export async function bookManualAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const r = await bookManual(s, { startAt: when(fd), leadId: str(fd, "leadId") || null, notes: str(fd, "notes") });
    check(r, "That slot is not available");
    return { message: "Booked." };
  });
}
export async function blockSlotAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { check(await blockSlot(s, when(fd), str(fd, "note") || undefined), "Could not block that slot"); return { message: "Blocked." }; });
}
export async function unblockSlotAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { const n = await unblockSlot(s, when(fd)); if (!n) throw new InputError("This slot is closed by the weekly availability rules, not a manual block. Edit availability instead."); return { message: "Unblocked." }; });
}
export async function addRuleAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const kind = str(fd, "kind"); const type = str(fd, "type") === "blocked" ? "blocked" : "open";
    await addAvailabilityRule(s, kind === "date" ? { date: str(fd, "date"), start: str(fd, "start"), end: str(fd, "end"), type, note: str(fd, "note") || undefined } : { weekday: Number(str(fd, "weekday")), start: str(fd, "start"), end: str(fd, "end"), type, note: str(fd, "note") || undefined });
    return { message: "Rule added." };
  }, { exposeMessage: true });
}
export async function removeRuleAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { await removeAvailabilityRule(s, str(fd, "id")); return { message: "Rule removed." }; });
}
/** Edit availability footer "Save availability": `payload` is JSON { remove: string[], add: RuleInput[] } built by diffRules. */
export async function saveAvailabilityAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    let p: { remove?: unknown; add?: unknown };
    try { p = JSON.parse(str(fd, "payload")); } catch { throw new InputError("invalid changes"); }
    const remove = Array.isArray(p.remove) ? p.remove.filter((x): x is string => typeof x === "string") : [];
    const add = Array.isArray(p.add) ? p.add.filter((x): x is RuleInput => !!x && typeof x === "object") : [];
    const r = await saveAvailabilityBatch(s, { remove, add });
    return { message: r.added + r.removed === 0 ? "Nothing to save." : "Availability saved." };
  });
}
/** Tal mobile "Call": reveals one number (logged) so the phone can dial it. Never cached on the page. */
export async function showBookingNumberAction(fd: FormData): Promise<ActionResult<{ phone: string }>> {
  return run(async (s) => { const r = await showBookingNumber(s, str(fd, "id")); if (!r) throw new InputError("No number for this booking"); return { data: { phone: r.phoneE164 } }; }, { revalidate: false });
}
