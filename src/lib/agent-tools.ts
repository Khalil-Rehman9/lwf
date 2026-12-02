import { and, eq, sql as dsql } from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";
import { z } from "zod";
import { db, schema } from "@/db";
import { normalizeUsTen } from "./phone";
import { maskPhone, last4 } from "./mask";
import { sha256, stableStringify, log } from "./util";
import { createBooking } from "./booking";
import { offeredSlots } from "./availability";
import { setOutcome, finalizeCall } from "./calls";
import { addDnc, isDnc } from "./dnc";
import { sendSms, renderSummarySms } from "./sms";
import { getSettings } from "./settings";
import { confirmationText, PT } from "./time";
import { offeredSlotsText } from "@/agents/variables";
import { callbackTimeProblem } from "./floor-ops";
import { clock12 } from "./availability-grid";

export const TOOL_NAMES = ["capture_mobile_number", "send_sms_summary", "book_appointment", "schedule_callback", "add_to_dnc", "log_call_end", "end_call"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];
export type ToolReply = { status: number; body: Record<string, unknown> };

const schemas = {
  capture_mobile_number: z.object({ number: z.string().min(1).max(32) }),
  send_sms_summary: z.object({}).passthrough(),
  book_appointment: z.object({ slot: z.string().min(10).max(40) }),
  schedule_callback: z.object({ datetime: z.string().min(8).max(40), note: z.string().max(500).optional().default("") }),
  add_to_dnc: z.object({}).passthrough(),
  log_call_end: z.object({ reason: z.string().max(200).optional().default("") }),
  /** Old name, still called by agents synced before the rename; remove after the next agents:sync. */
  end_call: z.object({ reason: z.string().max(200).optional().default("") }),
} as const;

type CallRow = typeof schema.call.$inferSelect;
type LeadRow = typeof schema.lead.$inferSelect;
type Ctx = { call: CallRow; lead: LeadRow; now: Date };

/** Parse a callback time; offsets honoured, otherwise Pacific time. */
export function parseCallbackTime(v: string): Date | null {
  const hasZone = /(Z|[+-]\d{2}:?\d{2})$/i.test(v.trim());
  const d = hasZone ? new Date(v) : fromZonedTime(v.trim().replace(" ", "T"), PT);
  return Number.isNaN(d.getTime()) ? null : d;
}

const SENT_STATUSES: string[] = ["queued", "sent", "delivered"];
const redact = (name: string, args: Record<string, unknown>) => (name === "capture_mobile_number" && typeof args.number === "string" ? { number: maskPhone(args.number) } : args);

/**
 * Entry for every agent tool. Idempotent by callId + tool + argsHash (tool_call unique index): a repeat of a successful call returns the stored result.
 * Conversation id resolves the call; the caller (route) has already checked the secret header.
 */
export async function runTool(name: string, body: Record<string, unknown>, now = new Date()): Promise<ToolReply> {
  if (!(TOOL_NAMES as readonly string[]).includes(name)) return { status: 404, body: { ok: false, error: "unknown_tool" } };
  const tool = name as ToolName;
  const convId = typeof body.conversation_id === "string" ? body.conversation_id : null;
  if (!convId) return { status: 400, body: { ok: false, error: "conversation_id_required" } };
  const [call] = await db.select().from(schema.call).where(eq(schema.call.elevenConversationId, convId)).limit(1);
  if (!call) return { status: 404, body: { ok: false, error: "unknown_conversation" } };
  const { conversation_id: _c, ...rawArgs } = body; void _c;
  const parsed = schemas[tool].safeParse(rawArgs);
  if (!parsed.success) return { status: 200, body: { ok: false, error: "invalid_args", message: "I could not use that input." } };
  const argsHash = sha256(stableStringify(parsed.data));

  const ins = await db.insert(schema.toolCall).values({ callId: call.id, name: tool, argsHash, args: redact(tool, parsed.data) as never }).onConflictDoNothing().returning({ id: schema.toolCall.id });
  let rowId: string;
  if (ins.length === 0) {
    const [prev] = await db.select().from(schema.toolCall).where(and(eq(schema.toolCall.callId, call.id), eq(schema.toolCall.name, tool), eq(schema.toolCall.argsHash, argsHash)));
    // A success is final: return it, never repeat the effect. A refusal (for example "no mobile yet") may become possible later, so identical args run again.
    if (prev?.result && (prev.result as { ok?: boolean }).ok === true) return { status: 200, body: { ...(prev.result as object), repeated: true } };
    if (!prev?.result) return { status: 200, body: { ok: false, error: "in_progress" } };
    rowId = prev.id;
  } else rowId = ins[0].id;
  const [lead] = await db.select().from(schema.lead).where(eq(schema.lead.id, call.leadId));
  try {
    const result = await handlers[tool]({ call, lead, now }, parsed.data as never);
    await db.update(schema.toolCall).set({ result: result as never, at: now }).where(eq(schema.toolCall.id, rowId));
    log("tool", { callId: call.id, tool, ok: result.ok === true });
    return { status: 200, body: result };
  } catch (e) {
    await db.delete(schema.toolCall).where(eq(schema.toolCall.id, rowId)); // allow a retry
    log("tool.error", { callId: call.id, tool, err: (e as Error).message.slice(0, 100) });
    return { status: 500, body: { ok: false, error: "server_error" } };
  }
}

/** capture_mobile_number argument meaning "the number we are calling". */
export const CALLED_NUMBER = "called";

const handlers: { [K in ToolName]: (ctx: Ctx, args: z.infer<(typeof schemas)[K]>) => Promise<Record<string, unknown> & { ok: boolean }> } = {
  async capture_mobile_number({ call, lead }, { number }) {
    // number "called": the homeowner agreed to use the number we are calling, so no read-out.
    if (number.trim().toLowerCase() === CALLED_NUMBER) {
      if (lead.phoneType === "landline") return { ok: false, error: "not_mobile", message: "The number we called is a landline, so it cannot get texts. Ask for their mobile number instead." };
      if (await isDnc([lead.phoneE164])) return { ok: false, error: "do_not_contact", message: "We cannot text that number." };
      await db.update(schema.lead).set({ mobileCaptured: lead.phoneE164 }).where(eq(schema.lead.id, lead.id));
      void call;
      return { ok: true, last4: last4(lead.phoneE164), usedCalledNumber: true, message: "Saved the number we are calling. Do not ask them to say or read back the number; just go on." };
    }
    const e164 = normalizeUsTen(number);
    if (!e164) return { ok: false, error: "invalid_number", message: "That is not a 10 digit US number, so it was not saved. Do not guess or change digits: ask the homeowner to say the whole number again. Only US numbers can be used." };
    if (await isDnc([e164])) return { ok: false, error: "do_not_contact", message: "We cannot text that number." };
    await db.update(schema.lead).set({ mobileCaptured: e164 }).where(eq(schema.lead.id, lead.id));
    await db.update(schema.lead).set({ phoneType: "cell" }).where(and(eq(schema.lead.id, lead.id), eq(schema.lead.phoneE164, e164)));
    void call;
    return { ok: true, last4: last4(e164), message: `Got it, the number ends in ${last4(e164).split("").join(" ")}. Read those four digits back to confirm.` };
  },

  async send_sms_summary({ call, lead }) {
    if (call.variant !== "A") return { ok: false, error: "not_available", message: "Texting is not part of this call." };
    const [fresh] = await db.select().from(schema.lead).where(eq(schema.lead.id, lead.id));
    if (!fresh.mobileCaptured) return { ok: false, error: "no_mobile", message: "I need the mobile number first." };
    const s = await getSettings();
    // The template carries both links; never send (or log as sent) a text with a hole in it.
    if (!s.infoLink?.trim() || !s.bookingLink?.trim()) return { ok: false, error: "links_not_configured", message: "The text did not go out. Do not say it was sent or will come later, and do not say anyone will contact them. Say only: Okay, I'll skip the text for now, and carry on with the call." };
    // TEST: the same team test number that was dialed receives the text.
    const to = call.mode === "test" ? call.dialedNumber : fresh.mobileCaptured;
    const body = renderSummarySms({ firstName: fresh.firstNames[0], infoLink: s.infoLink, bookingLink: s.bookingLink });
    const r = await sendSms({ callId: call.id, leadId: fresh.id, to, body, leadPhone: fresh.phoneE164, idempotencyKey: `sms:${call.id}:summary` });
    if (r.status === "failed") return { ok: false, error: r.reason ?? "failed", message: "I was not able to send the text." };
    // Only a text that was actually handed to the provider counts. logged_only (SMS off or kill switch) sent nothing: no text_sent outcome, no promise of a queued text.
    if (!SENT_STATUSES.includes(r.status)) return { ok: true, textSent: false, smsStatus: r.status, message: "The text did not go out. Do not say it was sent, is on its way or will come later, and do not say anyone will contact them. Say only: Okay, I'll skip the text for now." };
    await setOutcome(call.id, "text_sent", "tool");
    return { ok: true, textSent: true, smsStatus: r.status, message: "The text is on its way." };
  },

  async book_appointment({ call, lead, now }, { slot }) {
    const startAt = new Date(slot);
    if (Number.isNaN(startAt.getTime())) return { ok: false, error: "invalid_slot", message: "I could not read that time." };
    const offered = Array.isArray(call.offeredSlots) ? (call.offeredSlots as string[]) : null;
    const existing = await db.select().from(schema.booking).where(and(eq(schema.booking.callId, call.id), dsql`${schema.booking.status} in ('booked','confirmed','moved')`));
    // One booking per call: a second request (even for another slot) returns the booking that already exists.
    if (existing.length > 0) { const ct = confirmationText(existing[0].startAt); return { ok: true, confirmation_text: ct, message: `Already booked for ${ct}.`, bookingId: existing[0].id }; }
    if (offered && !offered.some((o) => new Date(o).getTime() === startAt.getTime())) {
      const next = await offeredSlots(2, now);
      return { ok: false, error: "slot_not_offered", offered_slots: offeredSlotsText(next), message: "That time was not one of the options. Offer these instead." };
    }
    const r = await createBooking({ startAt, leadId: lead.id, callId: call.id, createdBy: "agent", now });
    if (!r.ok) return { ok: false, error: r.error, offered_slots: offeredSlotsText(r.nextSlots), message: "That slot was just taken. Offer these instead." };
    await setOutcome(call.id, "booked", "tool", now);
    if (call.status === "ended") await finalizeCall(call.id, now);
    return { ok: true, confirmation_text: r.confirmationText, message: `Booked for ${r.confirmationText}.`, bookingId: r.booking.id };
  },

  async schedule_callback({ call, lead, now }, { datetime, note }) {
    const at = parseCallbackTime(datetime);
    if (!at || at.getTime() <= now.getTime() || at.getTime() > now.getTime() + 60 * 86400_000) return { ok: false, error: "invalid_time", message: "Please ask for a callback time in the next two months." };
    const problem = await callbackTimeProblem(at);
    if (problem) { const st = await getSettings(); return { ok: false, error: "invalid_time", message: `${problem}. Callbacks only fit ${clock12(st.windowStartHour * 60)} to ${clock12(st.windowEndHour * 60)} Pacific on days that are not holidays: ask for another time.` }; }
    const refused = await db.transaction(async (tx) => {
      // Same guard as the Floor callback: a booking or removal made earlier in this call must not be undone.
      const [cur] = await tx.select({ status: schema.lead.status, suppressed: schema.lead.suppressed }).from(schema.lead).where(eq(schema.lead.id, lead.id)).for("update");
      // A Call me or seed lead is a reusable test lead that is already booked from earlier tests: only a booking made in this very call blocks the callback.
      const demo = call.source === "call_me" || call.source === "seed";
      const [bookedHere] = demo ? await tx.select({ id: schema.booking.id }).from(schema.booking).where(eq(schema.booking.callId, call.id)).limit(1) : [];
      if (!cur || cur.suppressed || (demo ? !!bookedHere : cur.status === "booked" || cur.status === "removed")) return true;
      await tx.update(schema.lead).set({ nextCallAt: at, status: "callback", notes: note ? dsql`coalesce(${schema.lead.notes} || E'\n', '') || ${`callback: ${note}`}` : schema.lead.notes }).where(eq(schema.lead.id, lead.id));
      await tx.update(schema.campaignLead).set({ state: "pending", skipReason: null }).where(and(eq(schema.campaignLead.leadId, lead.id), dsql`${schema.campaignLead.state} in ('done','pending','queued','dialing')`));
      await tx.update(schema.call).set({ analysis: dsql`coalesce(${schema.call.analysis}, '{}'::jsonb) || ${JSON.stringify({ callback_note: note })}::jsonb` }).where(eq(schema.call.id, call.id));
      return false;
    });
    if (refused) return { ok: false, error: "not_allowed", message: "Do not set a callback. Wrap up the call politely." };
    await setOutcome(call.id, "callback", "tool", now);
    if (call.status === "ended") await finalizeCall(call.id, now);
    return { ok: true, callbackAt: at.toISOString(), message: `Callback set for ${confirmationText(at)}.` };
  },

  async add_to_dnc({ call, lead, now }) {
    const demo = call.source === "call_me" || call.source === "seed"; // never block the tester's own phone
    await addDnc({ phoneE164: lead.phoneE164, reason: "agent_request", leadId: lead.id, callId: call.id, actor: "agent", setLeadRemoved: true, skipNumberRow: demo });
    await setOutcome(call.id, "removed", "tool", now);
    if (call.status === "ended") await finalizeCall(call.id, now);
    return { ok: true, message: "Done. You will not be contacted again." };
  },

  async log_call_end(ctx, args) { return recordCallEnd(ctx.call, args.reason); },
  async end_call(ctx, args) { return recordCallEnd(ctx.call, args.reason); },
};

async function recordCallEnd(call: typeof schema.call.$inferSelect, reason: string) {
  await db.update(schema.call).set({ endedBy: call.endedBy ?? "agent", analysis: dsql`coalesce(${schema.call.analysis}, '{}'::jsonb) || ${JSON.stringify({ end_reason: reason })}::jsonb`, updatedAt: new Date() }).where(eq(schema.call.id, call.id));
  return { ok: true, message: "Call end recorded." };
}
