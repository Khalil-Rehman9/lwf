/** Read models for Campaigns cards, the campaign drawer, Campaign detail and its second menu (redesign phase 7). */
import { and, asc, count, desc, eq, inArray, like, sql as dsql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { dialerOn, getSettings } from "./settings";
import { displayStatus } from "./campaigns";
import { maskPhonesInText } from "./util";
import { REAL_LEAD } from "./queries";

export const SKIP_REASON_LABEL: Record<string, string> = {
  dnc: "On Do not call", suppressed: "Suppressed", no_consent: "No consent", max_attempts: "No tries left", landline_script_a: "Landline", campaign_stopped: "Campaign stopped",
  manual_skip: "Skipped by the team", no_callback_number: "No callback number set", provider_not_configured: "Voice provider not set up", already_booked: "Already booked", invalid_phone: "Phone number is not valid", lead_removed: "Asked to be removed", unknown: "Other",
};
export const skipLabel = (r: string | null | undefined) => SKIP_REASON_LABEL[r ?? "unknown"] ?? (r ?? "Other").replace(/_/g, " ");

export type CampaignCounts = { leads: number; skipped: number; toGo: number; dialed: number; answeredLeads: number; textLeads: number; bookedLeads: number; calls: number; answeredCalls: number; bookedCalls: number };
export type FunnelStep = { key: string; label: string; n: number; dropped: number; why: string };
/** "Where leads drop off": still in after each step, how many dropped there and why. Pure. */
export function funnel(c: CampaignCounts, skipped: Record<string, number>): FunnelStep[] {
  const can = Math.max(0, c.leads - c.skipped);
  const reasons = Object.entries(skipped).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${skipLabel(k)} ${v}`).join(", ");
  return [
    { key: "leads", label: "Leads", n: c.leads, dropped: c.skipped, why: c.skipped ? `blocked · ${reasons}` : "none blocked" },
    { key: "callable", label: "Can be called", n: can, dropped: Math.max(0, can - c.dialed), why: "not dialed yet · in the queue" },
    { key: "dialed", label: "Dialed", n: c.dialed, dropped: Math.max(0, c.dialed - c.answeredLeads), why: "no answer, voicemail or failed" },
    { key: "answered", label: "Answered", n: c.answeredLeads, dropped: Math.max(0, c.answeredLeads - c.textLeads), why: "said no or asked for a call back" },
    { key: "text", label: "Text sent", n: c.textLeads, dropped: Math.max(0, c.textLeads - c.bookedLeads), why: "got the text, didn't book yet" },
    { key: "booked", label: "Booked", n: c.bookedLeads, dropped: 0, why: "" },
  ];
}
export type VariantRow = { variant: "A" | "B"; calls: number; answered: number; texts: number; booked: number };
/** Simple rule: show a note when the two scripts differ by more than 10 points in answered calls that reached "text sent". Under 30 answered calls it is "early". Pure. */
export function patternNote(v: VariantRow[]): { early: boolean; title: string; sub: string; answered: number } | null {
  const a = v.find((x) => x.variant === "A"); const b = v.find((x) => x.variant === "B");
  if (!a || !b || !a.answered || !b.answered) return null;
  const ra = a.texts / a.answered; const rb = b.texts / b.answered;
  if (Math.abs(ra - rb) * 100 <= 10) return null;
  const [hi, lo] = ra > rb ? [a, b] : [b, a];
  const answered = a.answered + b.answered; const early = answered < 30;
  return {
    early, answered,
    title: `Variant ${hi.variant} got to “text sent” on ${hi.texts} of ${hi.answered} answered calls. Variant ${lo.variant}: ${lo.texts} of ${lo.answered}.`,
    sub: early ? `Only ${answered} answered calls so far. Check again after 30.` : `${answered} answered calls in this campaign.`,
  };
}
export const rateText = (booked: number, calls: number) => (calls > 0 ? `${((booked / calls) * 100).toFixed(1)}%` : "—");

type Row = typeof schema.campaign.$inferSelect;
async function countsFor(ids: string[]) {
  if (!ids.length) return { by: new Map<string, CampaignCounts>(), skips: new Map<string, Record<string, number>>(), variants: new Map<string, VariantRow[]>() };
  const [states, skips, leadAgg, variants] = await Promise.all([
    db.select({ id: schema.campaignLead.campaignId, state: schema.campaignLead.state, n: count() }).from(schema.campaignLead).where(inArray(schema.campaignLead.campaignId, ids)).groupBy(schema.campaignLead.campaignId, schema.campaignLead.state),
    db.select({ id: schema.campaignLead.campaignId, r: schema.campaignLead.skipReason, n: count() }).from(schema.campaignLead).where(and(inArray(schema.campaignLead.campaignId, ids), eq(schema.campaignLead.state, "skipped"))).groupBy(schema.campaignLead.campaignId, schema.campaignLead.skipReason),
    db.select({
      id: schema.call.campaignId, calls: count(), dialed: dsql<number>`count(distinct ${schema.call.leadId})::int`,
      answeredCalls: dsql<number>`count(*) filter (where ${schema.call.answeredAt} is not null)::int`, bookedCalls: dsql<number>`count(*) filter (where ${schema.call.outcome} = 'booked')::int`,
      answeredLeads: dsql<number>`count(distinct ${schema.call.leadId}) filter (where ${schema.call.answeredAt} is not null)::int`,
      textLeads: dsql<number>`count(distinct ${schema.call.leadId}) filter (where ${schema.call.outcome} in ('text_sent','booked'))::int`,
      bookedLeads: dsql<number>`count(distinct ${schema.call.leadId}) filter (where ${schema.call.outcome} = 'booked')::int`,
    }).from(schema.call).where(and(inArray(schema.call.campaignId, ids), eq(schema.call.isSeeded, false))).groupBy(schema.call.campaignId),
    db.select({
      id: schema.call.campaignId, variant: schema.call.variant, calls: count(), answered: dsql<number>`count(*) filter (where ${schema.call.answeredAt} is not null)::int`,
      texts: dsql<number>`count(*) filter (where ${schema.call.outcome} in ('text_sent','booked'))::int`, booked: dsql<number>`count(*) filter (where ${schema.call.outcome} = 'booked')::int`,
    }).from(schema.call).where(and(inArray(schema.call.campaignId, ids), eq(schema.call.isSeeded, false))).groupBy(schema.call.campaignId, schema.call.variant),
  ]);
  const by = new Map<string, CampaignCounts>();
  for (const id of ids) {
    const st = Object.fromEntries(states.filter((x) => x.id === id).map((x) => [x.state, x.n]));
    const a = leadAgg.find((x) => x.id === id);
    by.set(id, {
      leads: Object.values(st).reduce((s, n) => s + n, 0), skipped: st.skipped ?? 0, toGo: (st.pending ?? 0) + (st.queued ?? 0) + (st.dialing ?? 0),
      dialed: a?.dialed ?? 0, answeredLeads: a?.answeredLeads ?? 0, textLeads: a?.textLeads ?? 0, bookedLeads: a?.bookedLeads ?? 0,
      calls: a?.calls ?? 0, answeredCalls: a?.answeredCalls ?? 0, bookedCalls: a?.bookedCalls ?? 0,
    });
  }
  const sk = new Map<string, Record<string, number>>();
  for (const x of skips) { const m = sk.get(x.id) ?? {}; m[x.r ?? "unknown"] = (m[x.r ?? "unknown"] ?? 0) + x.n; sk.set(x.id, m); }
  const vr = new Map<string, VariantRow[]>();
  for (const x of variants) if (x.id) vr.set(x.id, [...(vr.get(x.id) ?? []), { variant: x.variant, calls: x.calls, answered: x.answered, texts: x.texts, booked: x.booked }]);
  return { by, skips: sk, variants: vr };
}
/** Who started / paused each campaign and when, from the audit log. */
async function history(ids: string[]) {
  if (!ids.length) return new Map<string, { startedAt?: string; startedBy?: string; pausedAt?: string; pausedBy?: string; stoppedAt?: string; stoppedBy?: string }>();
  const rows = await db.select().from(schema.auditLog).where(and(like(schema.auditLog.entity, "campaign:%"), inArray(schema.auditLog.action, ["campaign.create", "campaign.resume", "campaign.pause", "campaign.stop"]), inArray(schema.auditLog.entity, ids.map((i) => `campaign:${i}`)))).orderBy(asc(schema.auditLog.at));
  const out = new Map<string, { startedAt?: string; startedBy?: string; pausedAt?: string; pausedBy?: string; stoppedAt?: string; stoppedBy?: string }>();
  for (const r of rows) {
    const id = r.entity.slice("campaign:".length); const h = out.get(id) ?? {};
    const startNow = r.action === "campaign.resume" || (r.action === "campaign.create" && (r.after as { status?: string } | null)?.status === "running");
    if (startNow && !h.startedAt) { h.startedAt = r.at.toISOString(); h.startedBy = r.actor; }
    if (r.action === "campaign.pause") { h.pausedAt = r.at.toISOString(); h.pausedBy = r.actor; }
    if (r.action === "campaign.stop") { h.stoppedAt = r.at.toISOString(); h.stoppedBy = r.actor; }
    out.set(id, h);
  }
  return out;
}

function card(c: Row, counts: CampaignCounts, skipped: Record<string, number>, hist: Awaited<ReturnType<typeof history>> extends Map<string, infer H> ? H : never, dialerEnabled: boolean) {
  const done = counts.leads - counts.toGo;
  return {
    id: c.id, name: c.name, status: c.status, display: displayStatus(c.status, dialerEnabled), zips: c.zips, cities: c.cities, variantMode: c.variantMode, maxAttempts: c.maxAttemptsPerLead,
    cellOnly: c.cellOnly, includeDoNotMail: c.includeDoNotMail, createdAt: c.createdAt.toISOString(), createdBy: c.createdBy, ...hist,
    kind: c.kind, maxLines: c.maxLines, maxPerMinute: c.maxPerMinute,
    counts, skipped, done, rate: rateText(counts.bookedCalls, counts.calls),
    bar: { booked: counts.bookedLeads, answered: Math.max(0, counts.answeredLeads - counts.bookedLeads), noAnswer: Math.max(0, counts.dialed - counts.answeredLeads), skipped: counts.skipped, total: counts.leads },
  };
}
export type CampaignCard = ReturnType<typeof card>;

export async function campaignCards(s: Session) {
  guard(s, "view");
  const rows = await db.select().from(schema.campaign).orderBy(desc(schema.campaign.createdAt));
  const ids = rows.map((r) => r.id);
  const [{ by, skips }, hist] = await Promise.all([countsFor(ids), history(ids)]);
  const dialerEnabled = dialerOn(await getSettings());
  const cards = rows.map((c) => card(c, by.get(c.id)!, skips.get(c.id) ?? {}, hist.get(c.id) ?? {}, dialerEnabled));
  return { dialerEnabled, cards, running: rows.filter((r) => r.status === "running").length, drafts: rows.filter((r) => r.status === "draft").length };
}

const LEAD_PAGE = 25;
export async function campaignDetailView(s: Session, id: string, page = 1) {
  guard(s, "view");
  const [c] = await db.select().from(schema.campaign).where(eq(schema.campaign.id, id));
  if (!c) return null;
  const settings = await getSettings();
  const [{ by, skips, variants }, hist] = await Promise.all([countsFor([id]), history([id])]);
  const cd = card(c, by.get(id)!, skips.get(id) ?? {}, hist.get(id) ?? {}, dialerOn(settings));
  const order = dsql`case ${schema.campaignLead.state} when 'dialing' then 0 when 'queued' then 1 when 'pending' then 2 when 'done' then 3 else 4 end`;
  const leads = await db.select({ cl: schema.campaignLead, l: schema.lead }).from(schema.campaignLead).innerJoin(schema.lead, eq(schema.lead.id, schema.campaignLead.leadId))
    .where(eq(schema.campaignLead.campaignId, id)).orderBy(order, asc(schema.lead.nextCallAt), asc(schema.lead.createdAt), asc(schema.lead.id)).limit(LEAD_PAGE).offset((Math.max(1, page) - 1) * LEAD_PAGE);
  const leadIds = leads.map((x) => x.l.id);
  const last = leadIds.length ? await db.selectDistinctOn([schema.call.leadId], { leadId: schema.call.leadId, outcome: schema.call.outcome, status: schema.call.status, variant: schema.call.variant, analysis: schema.call.analysis })
    .from(schema.call).where(and(eq(schema.call.campaignId, id), inArray(schema.call.leadId, leadIds), eq(schema.call.isSeeded, false))).orderBy(schema.call.leadId, desc(schema.call.createdAt)) : [];
  const books = leadIds.length ? await db.select({ leadId: schema.booking.leadId, startAt: schema.booking.startAt }).from(schema.booking).where(and(inArray(schema.booking.leadId, leadIds), inArray(schema.booking.status, ["booked", "confirmed", "moved"]))) : [];
  const lm = new Map(last.map((x) => [x.leadId, x])); const bm = new Map(books.map((b) => [b.leadId, b.startAt]));
  return {
    ...cd, cooldownHours: settings.cooldownHours, funnel: funnel(cd.counts, cd.skipped),
    variants: (["A", "B"] as const).filter((v) => c.variantMode === "AB_alternate" || c.variantMode === v || (variants.get(id) ?? []).some((x) => x.variant === v)).map((v) => (variants.get(id) ?? []).find((x) => x.variant === v) ?? { variant: v, calls: 0, answered: 0, texts: 0, booked: 0 }),
    pattern: patternNote(variants.get(id) ?? []),
    leadsPage: Math.max(1, page), leadsPageSize: LEAD_PAGE,
    leads: leads.map(({ cl, l }) => {
      const lc = lm.get(l.id);
      const live = lc && lc.status !== "ended";
      const summary = lc && typeof (lc.analysis as { summary_line?: unknown } | null)?.summary_line === "string" ? maskPhonesInText(String((lc.analysis as { summary_line: string }).summary_line)) : null;
      const next = cl.state === "pending" ? (l.nextCallAt ?? (l.lastCalledAt ? new Date(l.lastCalledAt.getTime() + settings.cooldownHours * 3600_000) : null)) : null;
      return {
        id: l.id, name: l.ownerNames, attemptNo: cl.attemptNo, max: c.maxAttemptsPerLead, state: live ? "dialing" : cl.state, variant: cl.assignedVariant,
        result: cl.state === "skipped" ? skipLabel(cl.skipReason) : live ? `Talking now · Variant ${lc.variant}` : lc?.outcome ? { outcome: lc.outcome, bookedAt: lc.outcome === "booked" ? bm.get(l.id)?.toISOString() ?? null : null, summary } : cl.attemptNo === 0 ? "Not called yet" : "No result yet",
        next: next?.toISOString() ?? null,
      };
    }),
  };
}

/** Campaign detail second menu: grouped by status. */
export async function campaignsMenu(s: Session) {
  guard(s, "view");
  const rows = await db.select().from(schema.campaign).orderBy(desc(schema.campaign.createdAt));
  const { by } = await countsFor(rows.map((r) => r.id));
  const dialerEnabled = dialerOn(await getSettings());
  return rows.map((c) => { const n = by.get(c.id)!; return { id: c.id, name: c.name, status: c.status, display: displayStatus(c.status, dialerEnabled), dialed: n.leads - n.toGo - n.skipped, leads: n.leads, booked: n.bookedLeads, createdAt: c.createdAt.toISOString() }; });
}

/** Cities with lead counts for the New campaign city chips (same pool rule as campaigns: real leads, not booked or removed). */
export async function campaignCityOptions(s: Session) {
  guard(s, "view");
  const rows = await db.select({ city: schema.lead.city, n: count() }).from(schema.lead).where(and(REAL_LEAD, dsql`${schema.lead.status} not in ('booked','removed')`)).groupBy(schema.lead.city).orderBy(desc(count()), asc(schema.lead.city));
  return rows.filter((r) => r.city).map((r) => ({ city: r.city, n: r.n }));
}
