"use server";
import { confirmBooking, cancelBooking, moveBooking, markNoShow, markDone, addBookingNote, bookManual, blockSlot, unblockSlot, addAvailabilityRule, removeAvailabilityRule } from "@/lib/actions-core";
import { InputError } from "@/lib/dispatcher";
import { run, str, type ActionResult } from "./_util";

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
