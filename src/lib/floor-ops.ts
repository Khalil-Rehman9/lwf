/** Floor actions (redesign phase 5): End call, Pause/Resume dialer, Schedule callback, Skip a queued lead. Permission checked here; every change is audited. */
import { and, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { audit } from "./audit";
import { getSettings, setSetting } from "./settings";
import { getTwilio } from "./twilio";
import { InputError } from "./dispatcher";
import { ACTIVE_STATUSES } from "./calls";
import { ptParts } from "./time";
import { log } from "./util";

/** Hang up a live call through Twilio (calls(sid).update completed). The status webhook / reconciler then finalizes it as usual. */
export async function endCall(s: Session, callId: string) {
  guard(s, "calls_manage");
  const [c] = await db.select().from(schema.call).where(eq(schema.call.id, callId));
  if (!c) throw new InputError("call not found");
  if (!ACTIVE_STATUSES.includes(c.status)) return { ended: false, already: true };
  if (!c.twilioCallSid) throw new InputError("This call has not connected yet, so there is nothing to hang up. Try again in a few seconds.");
  try { await getTwilio().endCall(c.twilioCallSid); } catch (e) {
    log("call.end_failed", { callId, err: (e as Error).message.slice(0, 80) });
    throw new InputError("The phone provider did not end the call. Try again, or turn on the kill switch.");
  }
  await db.update(schema.call).set({ endedBy: "operator", updatedAt: new Date() }).where(and(eq(schema.call.id, callId), inArray(schema.call.status, ACTIVE_STATUSES)));
  await audit(s.username, "call.end", `call:${callId}`, { status: c.status }, { requested: "completed" });
  return { ended: true, already: false };
}

/** Floor Pause/Resume: a DB flag the dispatcher reads next to DIALER_ENABLED. Admin and operator (same as campaigns). Audited by setSetting. */
export async function setDialerPaused(s: Session, paused: boolean) {
  guard(s, "campaign_manage");
  const cur = await getSettings();
  if (cur.dialerPaused === paused) return { paused, changed: false };
  await setSetting(s.username, "dialerPaused", paused);
  return { paused, changed: true };
}

/** Callback drawer: set when Reconnect calls the homeowner back. Must be in the future and inside calling hours (PT). */
export async function scheduleCallback(s: Session, leadId: string, at: Date, now = new Date()) {
  guard(s, "leads_manage");
  if (Number.isNaN(at.getTime()) || at <= now) throw new InputError("pick a time in the future");
  const st = await getSettings(); const h = ptParts(at).hour;
  if (h < st.windowStartHour || h >= st.windowEndHour) throw new InputError("pick a time inside calling hours");
  return db.transaction(async (tx) => {
    const [l] = await tx.select().from(schema.lead).where(eq(schema.lead.id, leadId)).for("update");
    if (!l) throw new InputError("lead not found");
    if (["booked", "declined", "removed"].includes(l.status) || l.suppressed) throw new InputError("this homeowner should not be called back");
    await tx.update(schema.lead).set({ status: "callback", nextCallAt: at }).where(eq(schema.lead.id, leadId));
    await audit(s.username, "lead.callback", `lead:${leadId}`, { status: l.status, nextCallAt: l.nextCallAt?.toISOString() ?? null }, { status: "callback", nextCallAt: at.toISOString() }, tx);
    return { nextCallAt: at };
  });
}

/** Skip a queued lead in a campaign (manual). The dispatcher only picks pending rows, so it is never dialed by that campaign. */
export async function skipQueuedLead(s: Session, campaignId: string, leadId: string) {
  guard(s, "campaign_manage");
  const [r] = await db.update(schema.campaignLead).set({ state: "skipped", skipReason: "manual" })
    .where(and(eq(schema.campaignLead.campaignId, campaignId), eq(schema.campaignLead.leadId, leadId), eq(schema.campaignLead.state, "pending"))).returning();
  if (!r) throw new InputError("this lead is no longer waiting in the queue");
  await audit(s.username, "campaign.skip_lead", `campaign:${campaignId}`, { leadId, state: "pending" }, { leadId, state: "skipped" });
  return { skipped: true };
}
