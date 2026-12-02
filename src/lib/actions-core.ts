/**
 * Plain async actions taking a Session. Server actions, route handlers and tests all call these; each one checks can() and throws ForbiddenError.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { can, ForbiddenError, type Permission } from "./rbac";
import { getSettings, setSetting, envFlags, type Settings } from "./settings";
import { audit } from "./audit";
import { smsReadiness } from "./sms";
import { toE164, toE164Test } from "./phone";
import { maskPhone } from "./mask";
import { addDnc } from "./dnc";
import { InputError } from "./dispatcher";
import { and } from "drizzle-orm";

export class ConflictError extends Error { status = 409; constructor(msg: string) { super(msg); } }
export function guard(s: Session | null | undefined, perm: Permission): asserts s is Session {
  if (!s || !can(s.role, perm)) throw new ForbiddenError(perm);
}

/** Operators may turn the kill switch ON; only admins turn it OFF. Idempotent. */
export async function setKillSwitch(s: Session, on: boolean) {
  guard(s, on ? "kill_switch_on" : "kill_switch_off");
  const cur = await getSettings();
  if (cur.killSwitch === on) return { killSwitch: on, changed: false };
  await setSetting(s.username, "killSwitch", on);
  return { killSwitch: on, changed: true };
}

/** The word an admin must type to switch to LIVE (Settings → Switch to live modal). Checked here, not only in the browser. */
export const LIVE_CONFIRM_WORD = "LIVE";
/** LIVE needs two layers: DB mode=live AND env OUTBOUND_MODE=live, plus the typed confirm word. Admin only (both directions). */
export async function setMode(s: Session, mode: "test" | "live", confirm?: string) {
  guard(s, "mode_live");
  if (mode === "live" && confirm?.trim() !== LIVE_CONFIRM_WORD) throw new InputError(`Type ${LIVE_CONFIRM_WORD} to confirm the switch to live`);
  if (mode === "live" && !envFlags().outboundLive) throw new ConflictError("OUTBOUND_MODE env is not live; cannot switch to live");
  const cur = await getSettings();
  if (cur.mode === mode) return { mode, changed: false };
  await setSetting(s.username, "mode", mode);
  return { mode, changed: true };
}

export async function setSmsEnabled(s: Session, on: boolean) {
  guard(s, "sms_toggle");
  if (on) {
    const r = await smsReadiness();
    if (!r.ready) throw new ConflictError(`SMS readiness failed: ${r.checks.filter((c) => !c.ok).map((c) => c.key).join(", ")}`);
  }
  const cur = await getSettings();
  if (cur.smsEnabled === on) return { smsEnabled: on, changed: false };
  await setSetting(s.username, "smsEnabled", on);
  return { smsEnabled: on, changed: true };
}
/** Admin marks the 10DLC campaign as approved (input to readiness). */
export async function setTenDlcApproved(s: Session, approved: boolean) {
  guard(s, "sms_toggle");
  const cur = await getSettings();
  await setSetting(s.username, "smsReadiness", { ...cur.smsReadiness, tenDlcApproved: approved });
  if (!approved && cur.smsEnabled) await setSetting(s.username, "smsEnabled", false);
  return { tenDlcApproved: approved };
}

/** Links go into texts sent to homeowners: only web addresses, never javascript: or ftp:. */
const webLink = z.string().max(300).refine((v) => { try { return ["http:", "https:"].includes(new URL(v).protocol); } catch { return false; } }, { message: "must be a web address starting with http:// or https://" }).or(z.literal(""));
const dialerSchema = z.object({
  maxConcurrent: z.number().int().min(1).max(50), minutesCapMonth: z.number().int().min(0).max(1_000_000), windowStartHour: z.number().int().min(0).max(23), windowEndHour: z.number().int().min(1).max(24),
  callbackNumber: z.string().max(32), infoLink: webLink, bookingLink: webLink,
  cooldownHours: z.number().min(0).max(24 * 30), staleQueuedMin: z.number().int().min(1).max(120), staleInProgressMin: z.number().int().min(1).max(240),
}).partial();
export type DialerSettings = z.infer<typeof dialerSchema>;
const SETTING_LABEL: Record<string, string> = { maxConcurrent: "Max concurrent calls", minutesCapMonth: "Monthly minutes cap", windowStartHour: "Window start hour", windowEndHour: "Window end hour", callbackNumber: "Callback number", infoLink: "Info link", bookingLink: "Booking link", cooldownHours: "Cooldown hours", staleQueuedMin: "Stale queued minutes", staleInProgressMin: "Stale in-progress minutes" };
/** One plain sentence per bad field instead of a raw validation dump. */
function settingsProblem(e: z.ZodError): string {
  const i = e.issues[0]; const label = SETTING_LABEL[String(i?.path[0])] ?? "A setting";
  const why = i?.code === "too_small" ? `must be at least ${i.minimum}` : i?.code === "too_big" ? `must be at most ${i.maximum}` : i?.code === "invalid_type" ? (i.expected === "int" ? "must be a whole number" : "must be a number") : (i?.message ?? "is not valid");
  return `${label} ${why}.`;
}
/** Dialer & links. Admin only. Validates, writes each changed key with an audit entry. */
export async function updateDialerSettings(s: Session, patch: DialerSettings) {
  guard(s, "dialer_links");
  const parsed = dialerSchema.safeParse(patch);
  if (!parsed.success) throw new InputError(settingsProblem(parsed.error));
  const p = parsed.data;
  const cur = await getSettings();
  const next = { ...cur, ...p };
  if (next.windowStartHour >= next.windowEndHour) throw new InputError("call window start must be before end");
  if (p.callbackNumber) { const e = toE164(p.callbackNumber); if (!e) throw new InputError("callback number must be a valid US number"); p.callbackNumber = e; }
  const changed: string[] = [];
  for (const [k, v] of Object.entries(p) as [keyof Settings, never][]) if (JSON.stringify(cur[k]) !== JSON.stringify(v)) { await setSetting(s.username, k, v); changed.push(k); }
  return { changed };
}

export async function setTestNumbers(s: Session, numbers: string[]) {
  guard(s, "test_numbers");
  if (numbers.length === 0) throw new InputError("Keep at least one team test number. With none, TEST mode cannot place any call.");
  const e164 = numbers.map((n) => toE164Test(n));
  if (e164.some((n) => !n)) throw new InputError("every test number must be a valid US number or a valid number of an allowed test country (see TEST_DIAL_COUNTRIES)");
  const uniq = [...new Set(e164 as string[])];
  await setSetting(s.username, "testNumbers", uniq);
  return { count: uniq.length };
}

/** Returns the full number of one lead and writes an audit entry (the audit row never stores the number). */
export async function showNumber(s: Session, leadId: string): Promise<{ phoneE164: string; altPhones: string[] }> {
  guard(s, "show_numbers");
  const [l] = await db.select({ p: schema.lead.phoneE164, alt: schema.lead.altPhones }).from(schema.lead).where(eq(schema.lead.id, leadId));
  if (!l) throw new InputError("lead not found");
  await audit(s.username, "lead.show_number", `lead:${leadId}`, null, { masked: maskPhone(l.p) });
  return { phoneE164: l.p, altPhones: l.alt };
}

export async function addDncManual(s: Session, phone: string, leadId?: string | null) {
  guard(s, "dnc_add");
  const e = toE164(phone);
  if (!e) throw new InputError("Enter a valid US phone number, like (818) 555-0123.");
  return addDnc({ phoneE164: e, reason: "manual", leadId: leadId ?? null, actor: s.username });
}
/** Admin only, reason required, audited. The lead stays suppressed until an operator clears the flag. */
export async function removeDnc(s: Session, dncId: string, reason: string) {
  guard(s, "dnc_delete");
  const why = reason.trim();
  if (why.length < 3) throw new InputError("a reason is required to remove a DNC entry");
  return db.transaction(async (tx) => {
    const [row] = await tx.delete(schema.dnc).where(eq(schema.dnc.id, dncId)).returning();
    if (!row) return { removed: false };
    await audit(s.username, "dnc.remove", `dnc:${maskPhone(row.phoneE164)}`, { reason: row.reason, leadId: row.leadId }, { removalReason: why }, tx);
    return { removed: true };
  });
}

const flagsSchema = z.object({ suppressed: z.boolean(), consent: z.boolean(), approved: z.boolean(), consentSource: z.string().trim().min(2).max(120), notes: z.string().max(2000) }).partial();
/** Lead flags (Suppressed, Consent, Approved). Consent=true requires a source and stamps consentAt. */
export async function updateLeadFlags(s: Session, leadId: string, patch: z.input<typeof flagsSchema>) {
  guard(s, "leads_manage");
  const p = flagsSchema.parse(patch);
  return db.transaction(async (tx) => {
    const [l] = await tx.select().from(schema.lead).where(eq(schema.lead.id, leadId)).for("update");
    if (!l) throw new InputError("lead not found");
    const set: Partial<typeof schema.lead.$inferInsert> = {};
    if (p.suppressed !== undefined) set.suppressed = p.suppressed;
    if (p.approved !== undefined) set.approved = p.approved;
    if (p.notes !== undefined) set.notes = p.notes;
    if (p.consent === true) {
      const src = p.consentSource ?? l.consentSource;
      if (!src) throw new InputError("consent requires a source");
      set.consent = true; set.consentSource = src; set.consentAt = l.consent ? l.consentAt : new Date();
    } else if (p.consent === false) { set.consent = false; set.consentAt = null; }
    if (Object.keys(set).length === 0) return l;
    const [u] = await tx.update(schema.lead).set(set).where(eq(schema.lead.id, leadId)).returning();
    await audit(s.username, "lead.flags", `lead:${leadId}`, { suppressed: l.suppressed, consent: l.consent, approved: l.approved }, { suppressed: u.suppressed, consent: u.consent, approved: u.approved }, tx);
    return u;
  });
}

/** Call detail buttons "Re-ingest" and "Re-fetch recording". Admin and operator. */
export async function reingest(s: Session, callId: string) { guard(s, "calls_manage"); const { reingestCall } = await import("./calls"); return reingestCall(callId); }
export async function refetchRecordingAction(s: Session, callId: string) { guard(s, "calls_manage"); const { refetchRecording } = await import("./calls"); return refetchRecording(callId); }

export { callNow, callMe, startSeed, startBrowserCall, releaseBrowserCall } from "./dispatcher";
export { createCampaign, pauseCampaign, resumeCampaign, stopCampaign, duplicateCampaign, eligiblePreview, campaignStats, skipCampaignLead, setCampaignPace, MAX_BULK } from "./campaigns";
export { previewImport, commitImport } from "./leads-import";
export { confirmBooking, cancelBooking, moveBooking, markNoShow, markDone, addBookingNote, bookManual, showBookingNumber } from "./booking";
export { blockSlot, unblockSlot, addAvailabilityRule, removeAvailabilityRule, saveAvailabilityBatch } from "./availability";
void and;
