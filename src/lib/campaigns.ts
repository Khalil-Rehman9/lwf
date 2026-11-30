import { and, asc, eq, inArray, notInArray, sql as dsql, count } from "drizzle-orm";
import { z } from "zod";
import { db, schema, type Exec, type Tx } from "@/db";
import { can, ForbiddenError } from "./rbac";
import type { Session } from "./auth";
import { audit } from "./audit";
import { getSettings, envFlags, effectiveMode, dialerOn } from "./settings";
import { evaluateGates, GATE, PERMANENT_SKIP, type SkipReason } from "./gates";
import { isDnc, dncSet } from "./dnc";
import { InputError } from "./dispatcher";

/** Most leads one Bulk call can take (selection or "all matching" on Leads). */
export const MAX_BULK = 2000;
export const campaignInput = z.object({
  name: z.string().trim().min(1).max(120), zips: z.array(z.string().regex(/^\d{5}$/)).default([]), cities: z.array(z.string().trim().min(1)).default([]),
  variantMode: z.enum(["A", "B", "AB_alternate"]).default("AB_alternate"), maxAttemptsPerLead: z.number().int().min(1).max(10).default(3),
  cellOnly: z.boolean().default(true), includeDoNotMail: z.boolean().default(false), start: z.boolean().default(false),
  /** Bulk call from Leads: exactly these leads (ZIP/city filters are ignored). */
  leadIds: z.array(z.string().min(1).max(64)).max(MAX_BULK).optional(),
  maxLines: z.number().int().min(1).max(50).nullable().default(null), maxPerMinute: z.number().int().min(1).max(60).nullable().default(null),
});
export type CampaignInput = z.input<typeof campaignInput>;
type Filters = { zips?: string[]; cities?: string[]; includeDoNotMail?: boolean; leadIds?: string[] };

function need(s: Session) { if (!can(s.role, "campaign_manage")) throw new ForbiddenError("campaign_manage"); }
const norm = (a: string[] | undefined) => (a ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean);

/** Real leads only (not call-me or seed demo rows), matching the campaign filters. */
const baseFilter = (f: Filters) => and(dsql`(${schema.lead.sourceFile} is null or ${schema.lead.sourceFile} not in ('call_me','seed'))`, filterRest(f));
function filterRest(f: Filters) {
  const zips = f.leadIds ? [] : f.zips ?? []; const cities = f.leadIds ? [] : norm(f.cities);
  return and(
    notInArray(schema.lead.status, ["booked", "removed"]),
    f.leadIds ? inArray(schema.lead.id, f.leadIds.length ? f.leadIds : ["-"]) : undefined,
    zips.length ? inArray(schema.lead.zip, zips) : undefined,
    cities.length ? inArray(dsql`lower(${schema.lead.city})`, cities) : undefined,
    f.includeDoNotMail ? undefined : eq(schema.lead.doNotMail, false),
  );
}

export type Preview = { matching: number; eligible: number; skipped: Record<string, number> };
type GateOpts = { variantMode?: "A" | "B" | "AB_alternate"; maxAttemptsPerLead?: number; cellOnly?: boolean };
type LeadRow = typeof schema.lead.$inferSelect;
/** Lead-level gates for each lead (null = can be called). Time and capacity gates (kill switch, dialer, window, busy, cooldown, quota) are evaluated at dial time. */
async function leadVerdicts(leads: LeadRow[], f: GateOpts, exec: Exec = db): Promise<(SkipReason | null)[]> {
  const settings = await getSettings();
  const dnc = await dncSet(leads.map((l) => l.phoneE164), exec);
  const mode = effectiveMode(settings); const variant = f.variantMode === "B" ? "B" : "A";
  return leads.map((l) => {
    const r = evaluateGates({
      now: new Date(), source: "campaign", variant, killSwitch: false, effectiveMode: mode, testNumbers: settings.testNumbers, dialerEnabled: true,
      window: { startHour: 0, endHour: 24 }, holidays: new Set(), lead: { id: l.id, phoneE164: l.phoneE164, phoneType: l.phoneType, suppressed: l.suppressed, consent: l.consent, attempts: l.attempts, lastCalledAt: null },
      dnc: dnc.has(l.phoneE164), activeCallForLead: false, campaign: { maxAttempts: f.maxAttemptsPerLead ?? 3, cellOnly: f.cellOnly ?? true }, isCallbackDue: false, cooldownHours: 0,
      minutesUsedMonth: 0, minutesCap: 1, activeLines: 0, maxConcurrent: 1,
    }, { skip: [GATE.mode] });
    return r.ok ? null : r.skipReason;
  });
}
export async function eligiblePreview(s: Session, f: Filters & GateOpts): Promise<Preview> {
  need(s);
  const leads = await db.select().from(schema.lead).where(baseFilter(f));
  const skipped: Record<string, number> = {}; let eligible = 0;
  for (const r of await leadVerdicts(leads, f)) { if (r) skipped[r] = (skipped[r] ?? 0) + 1; else eligible++; }
  return { matching: leads.length, eligible, skipped };
}

/** Leads that already fail a permanent lead-level gate enter the campaign as skipped, so "can be called" and the queue match the preview and the dialer. */
async function populate(tx: Tx, campaignId: string, f: Filters & GateOpts) {
  const leads = await tx.select().from(schema.lead).where(baseFilter(f)).orderBy(asc(schema.lead.createdAt), asc(schema.lead.id));
  const verdicts = await leadVerdicts(leads, f, tx);
  for (let i = 0; i < leads.length; i += 500) await tx.insert(schema.campaignLead).values(leads.slice(i, i + 500).map((l, k) => { const r = verdicts[i + k]; return r && PERMANENT_SKIP.has(r) ? { campaignId, leadId: l.id, state: "skipped" as const, skipReason: r } : { campaignId, leadId: l.id }; })).onConflictDoNothing();
  return leads.length;
}

export async function createCampaign(s: Session, raw: CampaignInput) {
  need(s);
  const i = campaignInput.parse(raw);
  return db.transaction(async (tx) => {
    const [c] = await tx.insert(schema.campaign).values({
      name: i.name, zips: i.leadIds ? [] : i.zips, cities: i.leadIds ? [] : i.cities, variantMode: i.variantMode, maxAttemptsPerLead: i.maxAttemptsPerLead, cellOnly: i.cellOnly, includeDoNotMail: i.includeDoNotMail,
      kind: i.leadIds ? "selection" : "filter", maxLines: i.maxLines, maxPerMinute: i.maxPerMinute,
      status: i.start ? "running" : "draft", createdBy: s.username,
    }).returning();
    const n = await populate(tx, c.id, { zips: c.zips, cities: c.cities, includeDoNotMail: c.includeDoNotMail, variantMode: c.variantMode, maxAttemptsPerLead: c.maxAttemptsPerLead, cellOnly: c.cellOnly, leadIds: i.leadIds });
    if (i.leadIds && n === 0) throw new InputError("none of the selected leads can be added (booked or removed leads are left out)");
    await audit(s.username, "campaign.create", `campaign:${c.id}`, null, { name: c.name, kind: c.kind, leads: n, status: c.status, maxLines: c.maxLines, maxPerMinute: c.maxPerMinute }, tx);
    return { ...c, leads: n };
  });
}

async function setStatus(s: Session, id: string, to: "running" | "paused" | "stopped", from: string[], action: string) {
  need(s);
  return db.transaction(async (tx) => {
    const [c] = await tx.update(schema.campaign).set({ status: to }).where(and(eq(schema.campaign.id, id), inArray(schema.campaign.status, from as never))).returning();
    if (!c) { const [ex] = await tx.select().from(schema.campaign).where(eq(schema.campaign.id, id)); if (!ex) throw new InputError("campaign not found"); return { ok: true as const, campaign: ex, changed: false }; }
    if (to === "stopped") await tx.update(schema.campaignLead).set({ state: "skipped", skipReason: "campaign_stopped" }).where(and(eq(schema.campaignLead.campaignId, id), eq(schema.campaignLead.state, "pending")));
    await audit(s.username, action, `campaign:${id}`, { status: from }, { status: to }, tx);
    return { ok: true as const, campaign: c, changed: true };
  });
}
export const pauseCampaign = (s: Session, id: string) => setStatus(s, id, "paused", ["running"], "campaign.pause");
export const resumeCampaign = (s: Session, id: string) => setStatus(s, id, "running", ["paused", "draft"], "campaign.resume");
export const stopCampaign = (s: Session, id: string) => setStatus(s, id, "stopped", ["running", "paused", "draft"], "campaign.stop");
export async function duplicateCampaign(s: Session, id: string) {
  need(s);
  const [c] = await db.select().from(schema.campaign).where(eq(schema.campaign.id, id));
  if (!c) throw new InputError("campaign not found");
  const leadIds = c.kind === "selection" ? (await db.select({ id: schema.campaignLead.leadId }).from(schema.campaignLead).where(eq(schema.campaignLead.campaignId, id))).map((r) => r.id) : undefined;
  return createCampaign(s, { name: `${c.name} (copy)`.slice(0, 120), zips: c.zips, cities: c.cities, variantMode: c.variantMode, maxAttemptsPerLead: c.maxAttemptsPerLead, cellOnly: c.cellOnly, includeDoNotMail: c.includeDoNotMail, start: false, leadIds, maxLines: c.maxLines, maxPerMinute: c.maxPerMinute });
}

/** Change a campaign's pace (any status but completed/stopped). Takes effect on the next dispatcher tick. Audited. */
export const paceInput = z.object({ maxLines: z.number().int().min(1).max(50).nullable(), maxPerMinute: z.number().int().min(1).max(60).nullable() });
export async function setCampaignPace(s: Session, id: string, raw: z.input<typeof paceInput>) {
  need(s);
  const p = paceInput.parse(raw);
  return db.transaction(async (tx) => {
    const [prev] = await tx.select().from(schema.campaign).where(eq(schema.campaign.id, id));
    if (!prev) throw new InputError("campaign not found");
    if (prev.status === "completed" || prev.status === "stopped") throw new InputError("this campaign has ended");
    const [c] = await tx.update(schema.campaign).set({ maxLines: p.maxLines, maxPerMinute: p.maxPerMinute }).where(eq(schema.campaign.id, id)).returning();
    await audit(s.username, "campaign.pace", `campaign:${id}`, { maxLines: prev.maxLines, maxPerMinute: prev.maxPerMinute }, p, tx);
    return c;
  });
}

/** Status as shown to people: a running campaign with the dialer off is "paused_dialer_off". */
export const displayStatus = (status: string, dialerEnabled = envFlags().dialerEnabled) => (status === "running" && !dialerEnabled ? "paused_dialer_off" : status);

export async function campaignStats(id: string) {
  const [c] = await db.select().from(schema.campaign).where(eq(schema.campaign.id, id));
  if (!c) return null;
  const states = await db.select({ state: schema.campaignLead.state, n: count() }).from(schema.campaignLead).where(eq(schema.campaignLead.campaignId, id)).groupBy(schema.campaignLead.state);
  const skipRows = await db.select({ r: schema.campaignLead.skipReason, n: count() }).from(schema.campaignLead).where(and(eq(schema.campaignLead.campaignId, id), eq(schema.campaignLead.state, "skipped"))).groupBy(schema.campaignLead.skipReason);
  const [calls] = await db.select({
    calls: count(), answered: dsql<number>`count(*) filter (where ${schema.call.answeredAt} is not null)::int`, booked: dsql<number>`count(*) filter (where ${schema.call.outcome} = 'booked')::int`,
  }).from(schema.call).where(and(eq(schema.call.campaignId, id), eq(schema.call.isSeeded, false)));
  const by = Object.fromEntries(states.map((x) => [x.state, Number(x.n)]));
  const total = states.reduce((a, x) => a + Number(x.n), 0);
  return {
    id, name: c.name, status: c.status, displayStatus: displayStatus(c.status, dialerOn(await getSettings())), leads: total, toGo: (by.pending ?? 0) + (by.queued ?? 0) + (by.dialing ?? 0),
    calls: Number(calls.calls), answered: calls.answered, booked: calls.booked, skippedTotal: by.skipped ?? 0, skipped: Object.fromEntries(skipRows.map((x) => [x.r ?? "unknown", Number(x.n)])),
  };
}
export async function listCampaigns() {
  const rows = await db.select().from(schema.campaign).orderBy(asc(schema.campaign.createdAt));
  return Promise.all(rows.map(async (c) => ({ ...c, displayStatus: displayStatus(c.status, dialerOn(await getSettings())), stats: await campaignStats(c.id) })));
}
void isDnc;

/** Calls to make → Skip: take one pending lead out of one campaign (state skipped, reason manual_skip). Only a pending row changes; audited. */
export async function skipCampaignLead(s: Session, campaignId: string, leadId: string) {
  need(s);
  return db.transaction(async (tx) => {
    const [r] = await tx.update(schema.campaignLead).set({ state: "skipped", skipReason: "manual_skip" })
      .where(and(eq(schema.campaignLead.campaignId, campaignId), eq(schema.campaignLead.leadId, leadId), eq(schema.campaignLead.state, "pending"))).returning();
    if (!r) return { skipped: false };
    await audit(s.username, "campaign.skip_lead", `campaign:${campaignId}`, { leadId, state: "pending" }, { leadId, state: "skipped" }, tx);
    return { skipped: true };
  });
}
