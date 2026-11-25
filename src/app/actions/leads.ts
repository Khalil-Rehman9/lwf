"use server";
import { eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { getSettings } from "@/lib/settings";
import { addDncManual, callNow, guard, showNumber, updateLeadFlags } from "@/lib/actions-core";
import { InputError } from "@/lib/dispatcher";
import { callPlacedText, dialFailText } from "@/components/format";
import { run, str, bool, variantOf, type ActionResult } from "./_util";

export async function flagAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    const flag = str(fd, "flag"); const on = bool(fd, "on");
    if (flag !== "suppressed" && flag !== "consent" && flag !== "approved") throw new InputError("unknown flag");
    await updateLeadFlags(s, str(fd, "leadId"), flag === "consent" ? { consent: on, ...(on ? { consentSource: str(fd, "consentSource") || undefined } : {}) } : { [flag]: on });
    return { message: "Saved." };
  });
}
export async function notesAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => { await updateLeadFlags(s, str(fd, "leadId"), { notes: str(fd, "notes") }); return { message: "Notes saved." }; });
}
/** The phone is read on the server only; it never goes through the browser. */
export async function dncLeadAction(fd: FormData): Promise<ActionResult> {
  return run(async (s) => {
    guard(s, "dnc_add"); // before the lookup, so a missing id does not tell a forbidden caller anything
    const id = str(fd, "leadId");
    const [l] = await db.select({ p: schema.lead.phoneE164 }).from(schema.lead).where(eq(schema.lead.id, id));
    if (!l) throw new InputError("lead not found");
    const r = await addDncManual(s, l.p, id);
    return { message: r.created ? "Added to Do not call." : "Already on the Do not call list." };
  });
}
export async function callNowAction(fd: FormData): Promise<ActionResult<{ callId?: string }>> {
  return run(async (s) => {
    let testNumber: string | undefined;
    const idx = str(fd, "testIndex");
    if (idx !== "" && idx !== "auto") { testNumber = (await getSettings()).testNumbers[Number(idx)]; if (!testNumber) throw new InputError("test number not found"); }
    const r = await callNow(s, str(fd, "leadId"), variantOf(fd), testNumber);
    if (!r.ok) throw new InputError(dialFailText(r.skipReason));
    return { message: callPlacedText(r.existing), data: { callId: r.callId } };
  });
}
export async function showNumberAction(fd: FormData): Promise<ActionResult<{ phone: string; alt: string[] }>> {
  return run(async (s) => { const r = await showNumber(s, str(fd, "leadId")); return { data: { phone: r.phoneE164, alt: r.altPhones } }; }, { revalidate: false });
}
/** Leads bulk bar: the same per-lead actions as the row switches (Suppress, Add to DNC), for up to 200 selected leads. Each one is checked and audited as usual. */
export async function bulkLeadsAction(fd: FormData): Promise<ActionResult<{ done: number }>> {
  return run(async (s) => {
    const op = str(fd, "op"); const ids = [...new Set(str(fd, "ids").split(",").map((x) => x.trim()).filter(Boolean))];
    if (ids.length === 0) throw new InputError("select at least one lead");
    if (ids.length > 200) throw new InputError("select 200 leads or fewer");
    let done = 0;
    if (op === "suppress") { for (const id of ids) { await updateLeadFlags(s, id, { suppressed: true }); done++; } return { message: `${done} suppressed.`, data: { done } }; }
    if (op === "dnc") {
      const rows = await db.select({ id: schema.lead.id, p: schema.lead.phoneE164 }).from(schema.lead).where(inArray(schema.lead.id, ids));
      for (const r of rows) { await addDncManual(s, r.p, r.id); done++; }
      return { message: `${done} added to Do not call.`, data: { done } };
    }
    throw new InputError("unknown bulk action");
  });
}
