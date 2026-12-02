import { and, asc, desc, eq, inArray, isNull, lte, or, sql as dsql } from "drizzle-orm";
import { db, schema, isUniqueViolation, type Tx } from "@/db";
import { getSettings, envFlags, effectiveMode, type Settings } from "./settings";
import { evaluateGates, PERMANENT_SKIP, type CallSource, type GateResult, type SkipReason } from "./gates";
import { activeLines, campaignLoad, minutesUsedThisMonth, advanceStatus, setOutcome, finalizeCall, ingestConversation, completeCampaignIfDone } from "./calls";
import { isDnc } from "./dnc";
import { holidayRows } from "./holidays";
import { offeredSlots } from "./availability";
import { getEleven, classifyDialError } from "./elevenlabs";
import { creditsBlockDialing, noteCreditsRefused } from "./credits";
import { noteProviderBusy } from "./provider-busy";
import { buildDynamicVariables } from "@/agents/variables";
import { can, ForbiddenError } from "./rbac";
import type { Session } from "./auth";
import { toE164Test, isUsNumber } from "./phone";
import { firstNamesFrom } from "./names";
import { formatInTimeZone } from "date-fns-tz";
import { PT } from "./time";
import { hashInt, log } from "./util";
import { env } from "./env";
import { maskPhone } from "./mask";
import type { Persona } from "./elevenlabs";

type Lead = typeof schema.lead.$inferSelect;
type CampaignRow = typeof schema.campaign.$inferSelect;
export type DialOutcome = { ok: true; callId: string; existing?: boolean } | { ok: false; skipReason: SkipReason | "dial_failed" | "invalid_input" };
export class InputError extends Error { constructor(msg: string) { super(msg); } }
/** Agent id or phone number id missing: a configuration problem, never the homeowner's fault, so it must not use up an attempt. */
class ProviderNotConfigured extends Error { constructor(msg: string) { super(msg); } }

const minuteBucket = (now: Date) => Math.floor(now.getTime() / 60_000);
const TRANSIENT_GLOBAL: SkipReason[] = ["kill_switch", "dialer_disabled", "outside_window", "holiday", "no_capacity", "no_quota", "settings_unavailable", "no_test_numbers", "provider_not_configured", "no_callback_number", "provider_unavailable", "provider_quota"];

export function pickVariant(mode: CampaignRow["variantMode"], leadId: string, attemptNo: number): "A" | "B" {
  if (mode === "A" || mode === "B") return mode;
  return (hashInt(leadId) + attemptNo) % 2 === 0 ? "A" : "B"; // balanced across leads, alternates per attempt
}

type ReserveParams = {
  source: CallSource; leadId: string; variant: "A" | "B"; actor: string; now: Date; idempotencyKey: string; campaign?: CampaignRow; testNumber?: string; userNumber?: string; seeded?: boolean;
};
type Reserved = { ok: true; call: typeof schema.call.$inferSelect; lead: Lead; settings: Settings; existing: boolean; slots: Date[] } | { ok: false; skipReason: SkipReason; gate?: number };

/** Run gates for one lead and, if all pass, reserve the dial: lead row lock, Call(queued) with idempotency key, lead + CampaignLead update, all in one transaction. */
export async function reserveCall(p: ReserveParams): Promise<Reserved> {
  let settings: Settings;
  try { settings = await getSettings(); } catch { return { ok: false, skipReason: "settings_unavailable" }; }
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(dsql`select pg_advisory_xact_lock(hashtext('dial_reserve'))`); // serializes capacity decisions
      const locked = await tx.execute(dsql`select id from lead where id = ${p.leadId} for update skip locked`);
      if (locked.length === 0) return { ok: false, skipReason: "lead_busy" } as Reserved;
      const [lead] = await tx.select().from(schema.lead).where(eq(schema.lead.id, p.leadId));
      if (!lead) return { ok: false, skipReason: "settings_unavailable" } as Reserved;

      const [dup] = await tx.select().from(schema.call).where(eq(schema.call.idempotencyKey, p.idempotencyKey));
      // A repeat inside the same minute is only "already placed" while dialing is allowed: with the kill switch ON the true reason is the switch.
      if (dup && settings.killSwitch !== false) return { ok: false, skipReason: "kill_switch" } as Reserved;
      if (dup) return { ok: true, call: dup, lead, settings, existing: true, slots: [] } as Reserved;

      const mode = effectiveMode(settings); const env = envFlags();
      const tz = PT;
      const localDate = formatInTimeZone(p.now, tz, "yyyy-MM-dd");
      const hol = await holidayRows(localDate, localDate, tx);
      const [active] = await tx.select({ id: schema.call.id }).from(schema.call).where(and(eq(schema.call.leadId, lead.id), inArray(schema.call.status, ["queued", "dialing", "ringing", "in_progress"]))).limit(1);
      const isCallbackDue = lead.status === "callback" && !!lead.nextCallAt && lead.nextCallAt <= p.now;
      const dialCheckNumbers = [lead.phoneE164, ...(p.userNumber ? [p.userNumber] : [])];
      const res: GateResult = evaluateGates({
        now: p.now, source: p.source, variant: p.variant, killSwitch: settings.killSwitch, effectiveMode: mode, testNumbers: settings.testNumbers, testNumberOverride: p.testNumber, userNumber: p.userNumber,
        dialerEnabled: env.dialerEnabled && settings.dialerPaused !== true, window: { startHour: settings.windowStartHour, endHour: settings.windowEndHour }, holidays: new Set(hol.map((h) => h.date)),
        lead: { id: lead.id, phoneE164: lead.phoneE164, phoneType: lead.phoneType, suppressed: lead.suppressed, consent: lead.consent, attempts: lead.attempts, lastCalledAt: lead.lastCalledAt, status: lead.status },
        dnc: await isDnc(dialCheckNumbers, tx), activeCallForLead: !!active,
        campaign: p.campaign ? { maxAttempts: p.campaign.maxAttemptsPerLead, cellOnly: p.campaign.cellOnly } : undefined, isCallbackDue, cooldownHours: settings.cooldownHours,
        minutesUsedMonth: await minutesUsedThisMonth(p.now, tx), minutesCap: settings.minutesCapMonth, activeLines: await activeLines(p.now, settings, tx), maxConcurrent: settings.maxConcurrent,
      });
      if (!res.ok) {
        log("gate.fail", { leadId: lead.id, source: p.source, gate: res.gate, reason: res.skipReason });
        if (p.campaign) await markSkip(tx, p.campaign.id, lead.id, res.skipReason);
        return { ok: false, skipReason: res.skipReason, gate: res.gate } as Reserved;
      }
      // LIVE: the voicemail message tells people to call back, so an empty callback number must never reach a homeowner.
      if (res.mode === "live" && p.source !== "seed" && !settings.callbackNumber?.trim()) {
        log("gate.fail", { leadId: lead.id, source: p.source, reason: "no_callback_number" });
        if (p.campaign) await markSkip(tx, p.campaign.id, lead.id, "no_callback_number");
        return { ok: false, skipReason: "no_callback_number" } as Reserved;
      }
      const slots = await offeredSlots(2, p.now, tx);
      const [call] = await tx.insert(schema.call).values({
        leadId: lead.id, campaignId: p.campaign?.id ?? null, source: p.source, variant: p.variant, dialedNumber: res.dialNumber, mode: res.mode, idempotencyKey: p.idempotencyKey,
        status: "queued", isSeeded: !!p.seeded, offeredSlots: slots.map((d) => d.toISOString()), createdAt: p.now, updatedAt: p.now,
      }).onConflictDoNothing({ target: schema.call.idempotencyKey }).returning();
      if (!call) { const [ex] = await tx.select().from(schema.call).where(eq(schema.call.idempotencyKey, p.idempotencyKey)); return { ok: true, call: ex, lead, settings, existing: true, slots } as Reserved; }
      if (p.source === "campaign" || p.source === "call_now") {
        await tx.update(schema.lead).set({ attempts: dsql`${schema.lead.attempts} + 1`, lastCalledAt: p.now, status: "in_progress", nextCallAt: null }).where(eq(schema.lead.id, lead.id));
      } else await tx.update(schema.lead).set({ lastCalledAt: p.now }).where(eq(schema.lead.id, lead.id));
      if (p.campaign) await tx.update(schema.campaignLead).set({ state: "queued", attemptNo: dsql`${schema.campaignLead.attemptNo} + 1`, assignedVariant: p.variant, skipReason: null }).where(and(eq(schema.campaignLead.campaignId, p.campaign.id), eq(schema.campaignLead.leadId, lead.id)));
      return { ok: true, call, lead, settings, existing: false, slots } as Reserved;
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: false, skipReason: "lead_busy" };
    throw e;
  }
}

async function markSkip(tx: Tx, campaignId: string, leadId: string, reason: SkipReason) {
  const permanent = PERMANENT_SKIP.has(reason);
  await tx.update(schema.campaignLead).set({ skipReason: reason, ...(permanent ? { state: "skipped" as const } : {}) }).where(and(eq(schema.campaignLead.campaignId, campaignId), eq(schema.campaignLead.leadId, leadId), eq(schema.campaignLead.state, "pending")));
}

async function agentFor(variant: "A" | "B") {
  const [v] = await db.select().from(schema.agentVersion).where(and(eq(schema.agentVersion.variant, variant), eq(schema.agentVersion.active, true)));
  const agentId = v?.elevenAgentId ?? env(`ELEVENLABS_AGENT_ID_${variant}`) ?? (envFlags().mock ? `mock_agent_${variant}` : null);
  return { agentId, versionId: v?.id ?? null };
}

/** Place the call for a reserved (queued) row. Never throws; failures end the call as failed. */
export async function dialReserved(r: Extract<Reserved, { ok: true }>, now: Date): Promise<DialOutcome> {
  const { call, lead, settings } = r;
  // A repeated idempotency key means another run owns this reservation (or it already dialed): never dial it a second time.
  if (r.existing) return { ok: true, callId: call.id, existing: true };
  try {
    const { agentId, versionId } = await agentFor(call.variant);
    const phoneNumberId = env("ELEVENLABS_PHONE_NUMBER_ID") ?? (envFlags().mock ? "mock_phone" : null);
    if (!agentId || !phoneNumberId) throw new ProviderNotConfigured("agent or phone number not configured");
    const slots = (Array.isArray(call.offeredSlots) ? (call.offeredSlots as string[]) : []).map((s) => new Date(s));
    const vars = buildDynamicVariables({ ownerNames: lead.ownerNames, firstNames: lead.firstNames, city: lead.city, variant: call.variant, slots, callbackNumber: settings.callbackNumber, isTest: call.mode === "test", dialedNumber: call.dialedNumber });
    const res = await getEleven().outboundCall({ agentId, phoneNumberId, toNumber: call.dialedNumber, dynamicVariables: { ...vars, call_ref: call.id }, idempotencyKey: call.idempotencyKey });
    await advanceStatus(call.id, "dialing", { twilioCallSid: res.callSid, elevenConversationId: res.conversationId, agentVersionId: versionId, startedAt: now }, db, now);
    if (call.campaignId) await db.update(schema.campaignLead).set({ state: "dialing" }).where(and(eq(schema.campaignLead.campaignId, call.campaignId), eq(schema.campaignLead.leadId, lead.id), eq(schema.campaignLead.state, "queued")));
    log("call.dialed", { callId: call.id, source: call.source, variant: call.variant, mode: call.mode, to: maskPhone(call.dialedNumber) });
    return { ok: true, callId: call.id };
  } catch (e) {
    if (e instanceof ProviderNotConfigured) { await releaseReservation(r); return { ok: false, skipReason: "provider_not_configured" }; }
    const kind = classifyDialError(e);
    log("call.dial_failed", { callId: call.id, kind, err: (e as Error).message.slice(0, 100) });
    // Provider said 429/5xx: no call was started, so the homeowner loses nothing. Give the attempt back and let the tick stop.
    if (kind === "refused") { await noteProviderBusy(now).catch(() => {}); await releaseReservation(r); return { ok: false, skipReason: "provider_unavailable" }; }
    // Out of credits: nothing was dialed either. Remember it for the banner and Health, give the attempt back and stop the tick.
    if (kind === "quota") { await noteCreditsRefused(now); await releaseReservation(r); return { ok: false, skipReason: "provider_quota" }; }
    // Timeout or cut connection: the provider may have started the call. Keep the row open (holds the line and the lead) so the post-call webhook can adopt it by call_ref; the reconciler closes it as timed_out otherwise.
    if (kind === "unknown") {
      await advanceStatus(call.id, "dialing", { startedAt: now }, db, now);
      if (call.campaignId) await db.update(schema.campaignLead).set({ state: "dialing" }).where(and(eq(schema.campaignLead.campaignId, call.campaignId), eq(schema.campaignLead.leadId, lead.id), eq(schema.campaignLead.state, "queued")));
      return { ok: true, callId: call.id };
    }
    await advanceStatus(call.id, "ended", { endedAt: now, endedBy: "dial_error" }, db, now);
    await setOutcome(call.id, "failed", "twilio", now); await finalizeCall(call.id, now);
    return { ok: false, skipReason: "dial_failed" };
  }
}

/** Undo reserveCall when nothing was dialed (our own configuration, or the provider refused to start a call): no attempt used, no cooldown, same idempotency key usable next tick. */
async function releaseReservation(r: Extract<Reserved, { ok: true }>) {
  const { call, lead } = r;
  log("call.released", { callId: call.id, source: call.source });
  await db.transaction(async (tx) => {
    await tx.delete(schema.call).where(and(eq(schema.call.id, call.id), eq(schema.call.status, "queued"))); // nothing references a queued, never-dialed row
    if (call.source === "campaign" || call.source === "call_now") await tx.update(schema.lead).set({ attempts: lead.attempts, lastCalledAt: lead.lastCalledAt, status: lead.status, nextCallAt: lead.nextCallAt }).where(eq(schema.lead.id, lead.id));
    else await tx.update(schema.lead).set({ lastCalledAt: lead.lastCalledAt }).where(eq(schema.lead.id, lead.id));
    if (call.campaignId) await tx.update(schema.campaignLead).set({ state: "pending", attemptNo: dsql`greatest(${schema.campaignLead.attemptNo} - 1, 0)` }).where(and(eq(schema.campaignLead.campaignId, call.campaignId), eq(schema.campaignLead.leadId, lead.id), eq(schema.campaignLead.state, "queued")));
  });
}

export async function dialLead(p: ReserveParams): Promise<DialOutcome> {
  if (creditsBlockDialing(await getSettings().catch(() => ({ elevenCredits: null })), p.now)) return { ok: false, skipReason: "provider_quota" };
  const r = await reserveCall(p);
  if (!r.ok) return { ok: false, skipReason: r.skipReason };
  return dialReserved(r, p.now);
}

// ---------- manual entry points (permission checked here) ----------
function need(s: Session) { if (!can(s.role, "call_now")) throw new ForbiddenError("call_now"); }

/** Call now: all gates except the dispatcher-only DIALER_ENABLED flag. TEST: optional specific team test number. */
export async function callNow(s: Session, leadId: string, variant: "A" | "B", testNumber?: string, now = new Date()): Promise<DialOutcome> {
  need(s);
  if (variant !== "A" && variant !== "B") throw new InputError("variant must be A or B");
  if (testNumber) { const st = await getSettings(); if (!st.testNumbers.includes(testNumber)) throw new InputError("test number is not in the team test numbers"); }
  return dialLead({ source: "call_now", leadId, variant, actor: s.username, now, idempotencyKey: `call_now:${leadId}:${variant}:${minuteBucket(now)}`, testNumber });
}

async function demoLead(kind: "call_me" | "seed", name: string, phone: string, city = "Calabasas"): Promise<Lead> {
  const [ex] = await db.select().from(schema.lead).where(and(eq(schema.lead.phoneE164, phone), eq(schema.lead.sourceFile, kind))).limit(1);
  if (ex) { const [u] = await db.update(schema.lead).set({ ownerNames: name, firstNames: firstNamesFrom(name), city }).where(eq(schema.lead.id, ex.id)).returning(); return u; }
  const [l] = await db.insert(schema.lead).values({ sourceFile: kind, ownerNames: name, firstNames: firstNamesFrom(name), address: `${kind} demo`, city, zip: "00000", phoneE164: phone, phoneType: "cell", suppressed: false, consent: true, approved: true, dataWarnings: [] }).returning();
  return l;
}

/** Call me: dials only the valid number the user typed (US, or an allowed test country in TEST mode) (never a placeholder). Obeys kill switch, mode, DNC, capacity. */
export async function callMe(s: Session, name: string, number: string, variant: "A" | "B", now = new Date()): Promise<DialOutcome> {
  need(s);
  const e164 = toE164Test(number);
  if (!e164) throw new InputError("enter a valid US phone number (or a valid number of an allowed test country, with country code)");
  // Non-US numbers are a TEST-only convenience for the team. Never dial them when the app is effectively LIVE.
  if (!isUsNumber(e164)) { let mode: "test" | "live" = "live"; try { mode = effectiveMode(await getSettings()); } catch { /* fail closed: treat as live */ } if (mode === "live") throw new InputError("non-US numbers can only be called in TEST mode"); }
  if (variant !== "A" && variant !== "B") throw new InputError("variant must be A or B");
  const lead = await demoLead("call_me", name.trim().slice(0, 80) || "Test caller", e164);
  return dialLead({ source: "call_me", leadId: lead.id, variant, actor: s.username, now, idempotencyKey: `call_me:${e164}:${variant}:${minuteBucket(now)}`, userNumber: e164 });
}

const SEED_PHONES: Record<Persona, string> = { warm: "+15550100001", busy: "+15550100002", hostile: "+15550100003", voicemail: "+15550100004" };
/** Demo seed: agent-to-agent simulated conversation. No phone line, no real booking; same kill switch, mode and DNC gates. */
export async function startSeed(s: Session, persona: Persona, variant: "A" | "B" = "A", now = new Date()): Promise<DialOutcome> {
  need(s);
  if (!(persona in SEED_PHONES)) throw new InputError("unknown persona");
  if (creditsBlockDialing(await getSettings().catch(() => ({ elevenCredits: null })), now)) return { ok: false, skipReason: "provider_quota" };
  const lead = await demoLead("seed", `Seed ${persona}`, SEED_PHONES[persona], "Calabasas");
  const r = await reserveCall({ source: "seed", leadId: lead.id, variant, actor: s.username, now, idempotencyKey: `seed:${persona}:${variant}:${minuteBucket(now)}`, userNumber: SEED_PHONES[persona], seeded: true });
  if (!r.ok) return { ok: false, skipReason: r.skipReason };
  if (r.existing) return { ok: true, callId: r.call.id, existing: true };
  try {
    const { agentId, versionId } = await agentFor(variant);
    if (!agentId) throw new Error("agent not configured");
    const vars = buildDynamicVariables({ ownerNames: lead.ownerNames, firstNames: lead.firstNames, city: lead.city, variant, slots: r.slots, callbackNumber: r.settings.callbackNumber, isTest: true, dialedNumber: SEED_PHONES[persona] });
    await db.update(schema.call).set({ dialedNumber: "simulated", startedAt: now, agentVersionId: versionId, status: "in_progress", answeredAt: now }).where(eq(schema.call.id, r.call.id));
    const conv = await getEleven().simulateConversation(agentId, persona, vars);
    await db.update(schema.call).set({ elevenConversationId: conv.conversationId }).where(eq(schema.call.id, r.call.id));
    await ingestConversation(r.call.id, { ...conv, status: "done" }, now);
    return { ok: true, callId: r.call.id };
  } catch (e) {
    log("seed.failed", { callId: r.call.id, err: (e as Error).message.slice(0, 100) });
    if (classifyDialError(e) === "quota") await noteCreditsRefused(now);
    await advanceStatus(r.call.id, "ended", { endedAt: now, endedBy: "dial_error" }, db, now); await setOutcome(r.call.id, "failed", "analysis", now);
    return { ok: false, skipReason: "dial_failed" };
  }
}

// ---------- browser test call ----------
/** Demo "number" of the browser lead: a 555 number so capture_mobile_number "called" behaves as on a phone, while TEST mode and SMS-off keep every text on the team phones or logged only. */
export const BROWSER_PHONE = "+15550100005";
export type BrowserCallOutcome =
  | { ok: true; callId: string; conversationId: string; token: string; variant: "A" | "B"; variables: Record<string, string | number | boolean> }
  | { ok: false; skipReason: SkipReason | "dial_failed" };
/**
 * Browser test: the operator talks to the real agent from the browser over WebRTC, no phone line. Seeded like Script tests (same kill switch, mode and DNC gates;
 * never in the stats or on a line). The conversation id comes with the token, so the tools and the post-call webhook find the call from the first turn.
 */
export async function startBrowserCall(s: Session, name: string, variant: "A" | "B" = "A", now = new Date()): Promise<BrowserCallOutcome> {
  need(s);
  if (variant !== "A" && variant !== "B") throw new InputError("variant must be A or B");
  if (creditsBlockDialing(await getSettings().catch(() => ({ elevenCredits: null })), now)) return { ok: false, skipReason: "provider_quota" };
  const lead = await demoLead("seed", name.trim().slice(0, 80) || "Browser test", BROWSER_PHONE);
  // A browser call left open (tab closed) would keep the demo lead busy: end it so the next one can start. Its transcript still arrives from the webhook.
  const open = await db.select({ id: schema.call.id }).from(schema.call).where(and(eq(schema.call.leadId, lead.id), inArray(schema.call.status, ["queued", "dialing", "ringing", "in_progress"])));
  for (const o of open) await advanceStatus(o.id, "ended", { endedAt: now, endedBy: "browser_replaced" }, db, now);
  const r = await reserveCall({ source: "seed", leadId: lead.id, variant, actor: s.username, now, idempotencyKey: `browser:${s.username}:${now.getTime()}`, userNumber: BROWSER_PHONE, seeded: true });
  if (!r.ok) return { ok: false, skipReason: r.skipReason };
  try {
    const { agentId, versionId } = await agentFor(variant);
    if (!agentId) throw new Error("agent not configured");
    const variables = buildDynamicVariables({ ownerNames: lead.ownerNames, firstNames: lead.firstNames, city: lead.city, variant, slots: r.slots, callbackNumber: r.settings.callbackNumber, isTest: true, dialedNumber: BROWSER_PHONE });
    const t = await getEleven().webrtcToken(agentId);
    await db.update(schema.call).set({ dialedNumber: BROWSER_PHONE, startedAt: now, answeredAt: now, agentVersionId: versionId, status: "in_progress", elevenConversationId: t.conversationId }).where(eq(schema.call.id, r.call.id));
    return { ok: true, callId: r.call.id, conversationId: t.conversationId, token: t.token, variant, variables };
  } catch (e) {
    log("browser.failed", { callId: r.call.id, err: (e as Error).message.slice(0, 100) });
    if (classifyDialError(e) === "quota") await noteCreditsRefused(now);
    await advanceStatus(r.call.id, "ended", { endedAt: now, endedBy: "dial_error" }, db, now); await setOutcome(r.call.id, "failed", "analysis", now);
    return { ok: false, skipReason: "dial_failed" };
  }
}
/** The browser left the call (End button, tab closed). Marks it ended; transcript, outcome and QA still arrive from the post-call webhook. */
export async function releaseBrowserCall(s: Session, callId: string, now = new Date()): Promise<{ ended: boolean }> {
  need(s);
  const [c] = await db.select().from(schema.call).where(eq(schema.call.id, callId)).limit(1);
  if (!c || c.dialedNumber !== BROWSER_PHONE || c.status === "ended") return { ended: false };
  const ended = await advanceStatus(callId, "ended", { endedAt: now, endedBy: c.endedBy ?? "user" }, db, now);
  return { ended };
}

// ---------- cron dispatcher ----------
export type DispatchResult = { blocked?: SkipReason; candidates: number; dialed: number; skipped: number; free: number; /** pending leads held back this tick by their campaign's pace */ paced?: number };
/** Campaign pace check (pure): room for one more dial under the campaign's own max lines and max dials per minute. */
export function paceAllows(c: Pick<CampaignRow, "maxLines" | "maxPerMinute">, used: { lines: number; lastMinute: number }): boolean {
  if (c.maxLines != null && used.lines >= c.maxLines) return false;
  if (c.maxPerMinute != null && used.lastMinute >= c.maxPerMinute) return false;
  return true;
}
export async function runDispatch(now = new Date(), opts: { batch?: number } = {}): Promise<DispatchResult> {
  const out: DispatchResult = { candidates: 0, dialed: 0, skipped: 0, free: 0 };
  const settings = await getSettings().catch(() => null);
  if (!settings) return { ...out, blocked: "settings_unavailable" };
  if (settings.killSwitch !== false) return { ...out, blocked: "kill_switch" };
  if (!envFlags().dialerEnabled || settings.dialerPaused === true) return { ...out, blocked: "dialer_disabled" }; // env flag or Floor Pause
  if (creditsBlockDialing(settings, now)) return { ...out, blocked: "provider_quota" };
  const lines = await activeLines(now, settings);
  out.free = Math.max(0, settings.maxConcurrent - lines);
  if (out.free === 0) return { ...out, blocked: "no_capacity" };
  const cooldownCut = new Date(now.getTime() - settings.cooldownHours * 3600_000);
  const rows = await db.select({ cl: schema.campaignLead, campaign: schema.campaign, lead: schema.lead }).from(schema.campaignLead)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignLead.campaignId)).innerJoin(schema.lead, eq(schema.lead.id, schema.campaignLead.leadId))
    .where(and(eq(schema.campaign.status, "running"), eq(schema.campaignLead.state, "pending"),
      or(isNull(schema.lead.nextCallAt), lte(schema.lead.nextCallAt, now)),
      or(isNull(schema.lead.lastCalledAt), lte(schema.lead.lastCalledAt, cooldownCut), dsql`${schema.lead.nextCallAt} is not null`)))
    // callbacks that are due first, then FIFO
    .orderBy(desc(dsql`${schema.lead.nextCallAt} is not null`), asc(schema.lead.nextCallAt), asc(schema.lead.createdAt), asc(schema.lead.id)).limit(opts.batch ?? 100);
  // A callback the homeowner asked for is honoured even when no running campaign holds the lead (Call now, paused or stopped campaign). Leads with a pending row in a running campaign go through that row below.
  const callbacks = await db.select().from(schema.lead).where(and(eq(schema.lead.status, "callback"), eq(schema.lead.suppressed, false), lte(schema.lead.nextCallAt, now),
    dsql`(${schema.lead.sourceFile} is null or ${schema.lead.sourceFile} not in ('call_me','seed'))`,
    dsql`not exists (select 1 from ${schema.campaignLead} cl join ${schema.campaign} c on c.id = cl.campaign_id where cl.lead_id = ${schema.lead.id} and cl.state = 'pending' and c.status = 'running')`))
    .orderBy(asc(schema.lead.nextCallAt), asc(schema.lead.id)).limit(opts.batch ?? 100);
  out.candidates = callbacks.length + rows.length;
  // true = stop the tick (a global gate or the provider is blocking every dial)
  const place = async (p: Parameters<typeof dialLead>[0], noCampaignRow = false) => {
    const r = await dialLead(p);
    if (r.ok) { if (!r.existing) out.dialed++; return false; } // an existing reservation belongs to a parallel run
    out.skipped++;
    if (TRANSIENT_GLOBAL.includes(r.skipReason as SkipReason)) { out.blocked = r.skipReason as SkipReason; return true; }
    // No campaign row to mark: a callback that can never be made (DNC, landline script A, no consent) must not sit at the front of the queue forever.
    if (noCampaignRow && PERMANENT_SKIP.has(r.skipReason as SkipReason)) await db.update(schema.lead).set({ status: "exhausted", nextCallAt: null }).where(eq(schema.lead.id, p.leadId));
    return false;
  };
  let stop = false;
  for (const lead of callbacks) {
    if (out.dialed >= out.free) break;
    if (await place({ source: "campaign", leadId: lead.id, variant: pickVariant("AB_alternate", lead.id, lead.attempts), actor: "dispatcher", now, idempotencyKey: `cb:${lead.id}:${lead.nextCallAt!.getTime()}` }, true)) { stop = true; break; }
  }
  // Campaign pace: a campaign never holds more than its own max lines, nor starts more than its max dials in any 60 s.
  const load = rows.some((r) => r.campaign.maxLines != null || r.campaign.maxPerMinute != null) ? await campaignLoad(now, settings) : new Map<string, { lines: number; lastMinute: number }>();
  for (const { cl, campaign, lead } of stop ? [] : rows) {
    if (out.dialed >= out.free) break;
    const used = load.get(campaign.id) ?? { lines: 0, lastMinute: 0 };
    if (!paceAllows(campaign, used)) { out.paced = (out.paced ?? 0) + 1; continue; }
    const variant = pickVariant(campaign.variantMode, lead.id, cl.attemptNo);
    const before = out.dialed;
    if (await place({ source: "campaign", leadId: lead.id, variant, actor: "dispatcher", now, campaign, idempotencyKey: `camp:${campaign.id}:${lead.id}:${cl.attemptNo + 1}` })) break;
    if (out.dialed > before) load.set(campaign.id, { lines: used.lines + 1, lastMinute: used.lastMinute + 1 });
  }
  const running = await db.select({ id: schema.campaign.id }).from(schema.campaign).where(eq(schema.campaign.status, "running"));
  for (const c of running) await completeCampaignIfDone(c.id);
  return out;
}
