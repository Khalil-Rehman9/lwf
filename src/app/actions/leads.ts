"use server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { getSettings } from "@/lib/settings";
import { addDncManual, callNow, showNumber, updateLeadFlags } from "@/lib/actions-core";
import { InputError } from "@/lib/dispatcher";
import { dialFailText } from "@/components/format";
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
    const id = str(fd, "leadId");
    const [l] = await db.select({ p: schema.lead.phoneE164 }).from(schema.lead).where(eq(schema.lead.id, id));
    if (!l) throw new InputError("lead not found");
    await addDncManual(s, l.p, id);
    return { message: "Added to Do not call." };
  });
}
export async function callNowAction(fd: FormData): Promise<ActionResult<{ callId?: string }>> {
  return run(async (s) => {
    let testNumber: string | undefined;
    const idx = str(fd, "testIndex");
    if (idx !== "" && idx !== "auto") { testNumber = (await getSettings()).testNumbers[Number(idx)]; if (!testNumber) throw new InputError("test number not found"); }
    const r = await callNow(s, str(fd, "leadId"), variantOf(fd), testNumber);
    if (!r.ok) throw new InputError(dialFailText(r.skipReason));
    return { message: "Call placed.", data: { callId: r.callId } };
  });
}
export async function showNumberAction(fd: FormData): Promise<ActionResult<{ phone: string; alt: string[] }>> {
  return run(async (s) => { const r = await showNumber(s, str(fd, "leadId")); return { data: { phone: r.phoneE164, alt: r.altPhones } }; }, { revalidate: false });
}
