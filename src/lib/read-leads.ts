/** Read models for Leads, Lead detail and the Leads second menu (redesign phase 7). Phone numbers leave this module masked only. */
import { and, asc, count, desc, eq, inArray, sql as dsql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { VALID_E164 } from "./gates";
import { maskPhone } from "./mask";
import { maskPhonesInText } from "./util";
import { getSettings, effectiveMode } from "./settings";
import { DNC_EXISTS, REAL_LEAD, leadWhere, type LeadFilters } from "./queries";
import { whenShortPT } from "./next-step";
import type { EligibilityKey } from "@/components/rc/meta";

// ---------- eligibility ----------
/** `live` (default true): consent only blocks when the app is effectively LIVE, like gate 7. `attempts` and `maxAttempts` mirror the max-attempts gate. */
export type EligInput = { dnc: boolean; suppressed: boolean; phoneType: string; consent: boolean; status: string; phoneE164?: string; lastCalledAt: Date | null; nextCallAt: Date | null; live?: boolean; attempts?: number; maxAttempts?: number };
export type Eligibility = { kind: EligibilityKey; blocked: boolean; title: string; nextEligibleAt: Date | null };
/** Kinds that keep a lead out of every campaign until a person changes something (the "Blocked" tab). Cooldown is temporary, so it counts as callable. */
export const BLOCKED_KINDS: readonly EligibilityKey[] = ["dnc", "suppressed", "landline", "no_consent", "max_attempts", "booked", "invalid_phone"];
/**
 * Why a lead can or cannot be called right now, first reason wins. Mirrors the lead-level dial gates (lib/gates.ts):
 * DNC, suppressed, landline (script A, cell only), consent (required for LIVE), max attempts; cooldown uses the Settings value.
 */
export function eligibility(l: EligInput, cooldownHours: number, now: Date = new Date()): Eligibility {
  const r = (kind: EligibilityKey, title: string, next: Date | null = null): Eligibility => ({ kind, blocked: BLOCKED_KINDS.includes(kind), title, nextEligibleAt: next });
  if (l.phoneE164 != null && !VALID_E164.test(l.phoneE164)) return r("invalid_phone", "Phone number is not valid: never dialed.");
  if (l.dnc || l.status === "removed") return r("dnc", "On the Do not call list. Never called or texted.");
  if (l.suppressed) return r("suppressed", "Suppressed: skipped by every campaign.");
  if (l.status === "booked") return r("booked", "Booked: not called again.");
  if (l.phoneType === "landline") return r("landline", "Landline: skipped by cell-only campaigns and script A.");
  if (!l.consent && l.live !== false) return r("no_consent", "No consent on file: LIVE calls need consent.");
  if (l.status === "exhausted" || (l.attempts != null && l.maxAttempts != null && l.attempts >= l.maxAttempts)) return r("max_attempts", "No tries left.");
  const callbackDue = l.nextCallAt != null; // the dispatcher lets a set call-back time bypass cooldown
  if (!callbackDue && l.lastCalledAt && now.getTime() - l.lastCalledAt.getTime() < cooldownHours * 3600_000) {
    const next = new Date(l.lastCalledAt.getTime() + cooldownHours * 3600_000);
    return r("cooldown", `Cooldown · next eligible ${whenShortPT(next, now)} PT`, next);
  }
  return r("callable", "Can be called.");
}
/** Same rule as BLOCKED_KINDS in SQL, for the tabs and their counts. Must be used in a query on lead (maxTries reads "lead"."id"). */
export const blockedSql = (live: boolean) => dsql`(${schema.lead.phoneE164} !~ ${VALID_E164.source} or ${DNC_EXISTS} or ${schema.lead.status} in ('removed','exhausted','booked') or ${schema.lead.suppressed} or ${schema.lead.phoneType} = 'landline' or ${live ? dsql`not ${schema.lead.consent}` : dsql`false`} or ${schema.lead.attempts} >= ${maxTries})`;

/** LTV is stored as a percent by the importer; older rows hold a ratio. */
export const ltvPercent = (v: number | null | undefined): number | null => (v == null ? null : v <= 1.5 ? Math.round(v * 1000) / 10 : Math.round(v * 10) / 10);
export const WARNING_LABEL: Record<string, string> = {
  ltv_over_100: "Debt is higher than value", equity_gt_avm: "Equity is higher than value", ltv_mismatch: "LTV does not match debt and value",
  missing_avm: "No value (AVM)", missing_first_rate: "No 1st rate", missing_address: "No address", negative_value: "Negative number ignored", unknown_state: "State not recognized",
};
export const warningText = (w: string) => WARNING_LABEL[w] ?? w.replace(/_/g, " ");
export const STATUS_LABEL: Record<string, string> = { new: "New", in_progress: "In progress", booked: "Booked", callback: "Callback", declined: "Declined", removed: "Removed", exhausted: "Exhausted" };

// ---------- Leads table ----------
export type LeadTab = "all" | "callable" | "blocked";
export type LeadListFilters = LeadFilters & { tab?: LeadTab };
const maxTries = dsql<number>`coalesce((select max(c.max_attempts_per_lead) from campaign_lead cl join campaign c on c.id = cl.campaign_id where cl.lead_id = "lead"."id"), 3)`;

export async function leadsTable(s: Session, f: LeadListFilters = {}, now = new Date()) {
  guard(s, "view");
  const size = Math.min(f.pageSize ?? 25, 200);
  const base = leadWhere(f);
  const settings = await getSettings(); const live = effectiveMode(settings) === "live"; const BLOCKED_SQL = blockedSql(live);
  const tabWhere = (t: LeadTab | undefined): SQL | undefined => and(base, t === "blocked" ? BLOCKED_SQL : t === "callable" ? dsql`not ${BLOCKED_SQL}` : undefined);
  const [tot] = await db.select({ n: count() }).from(schema.lead).where(tabWhere(f.tab));
  const page = Math.min(Math.max(1, f.page ?? 1), Math.max(1, Math.ceil(tot.n / size))); // a page past the end shows the last page
  const [rows, [counts]] = await Promise.all([
    db.select({ l: schema.lead, dnc: DNC_EXISTS.mapWith(Boolean), max: maxTries.mapWith(Number) }).from(schema.lead).where(tabWhere(f.tab)).orderBy(asc(schema.lead.createdAt), asc(schema.lead.id)).limit(size).offset((page - 1) * size),
    db.select({ all: count(), blocked: dsql<number>`count(*) filter (where ${BLOCKED_SQL})`.mapWith(Number) }).from(schema.lead).where(base),
  ]);
  return {
    total: tot.n, page, pageSize: size,
    counts: { all: counts.all, blocked: counts.blocked, callable: counts.all - counts.blocked },
    rows: rows.map(({ l, dnc, max }) => {
      const e = eligibility({ dnc, suppressed: l.suppressed, phoneType: l.phoneType, consent: l.consent, status: l.status, phoneE164: l.phoneE164, lastCalledAt: l.lastCalledAt, nextCallAt: l.nextCallAt, live, attempts: l.attempts, maxAttempts: max }, settings.cooldownHours, now);
      return {
        id: l.id, ownerNames: l.ownerNames, address: l.address, city: l.city, zip: l.zip, propertyType: l.propertyType, yearBuilt: l.yearBuilt,
        phone: maskPhone(l.phoneE164), phoneType: l.phoneType, avm: l.avm, equity: l.equity, ltv: ltvPercent(l.ltv), firstRate: l.firstRate,
        status: l.status, attempts: l.attempts, maxAttempts: max, lastCalledAt: l.lastCalledAt?.toISOString() ?? null,
        suppressed: l.suppressed, consent: l.consent, approved: l.approved, dnc, warnings: l.dataWarnings.map(warningText), eligibility: { kind: e.kind, title: e.title },
      };
    }),
  };
}

const tri = (v: string | undefined) => (v === "yes" ? true : v === "no" ? false : undefined);
/** The Leads page URL filters (q, city, zip, phone, status, consent, approved, suppressed, dnc, tab) as LeadListFilters. Shared by the page and Bulk call "all matching". */
export function leadFiltersFromParams(get: (k: string) => string): LeadListFilters {
  const t = get("tab"); const st = get("status");
  return {
    tab: t === "callable" || t === "blocked" ? t : "all", search: get("q") || undefined, zip: get("zip") || undefined, city: get("city") || undefined,
    status: st && st in STATUS_LABEL ? st : undefined, cellOnly: get("phone") === "cell" ? true : undefined,
    suppressed: tri(get("suppressed")), consent: tri(get("consent")), approved: tri(get("approved")), dnc: tri(get("dnc")),
  };
}

/** Bulk call → "all matching": ids of every lead the Leads table would list for these filters (same tab rule), oldest first, at most `cap`. */
export async function leadIdsForFilters(s: Session, f: LeadListFilters, cap: number): Promise<{ ids: string[]; total: number }> {
  guard(s, "view");
  const live = effectiveMode(await getSettings()) === "live"; const BLOCKED_SQL = blockedSql(live);
  const where = and(leadWhere(f), f.tab === "blocked" ? BLOCKED_SQL : f.tab === "callable" ? dsql`not ${BLOCKED_SQL}` : undefined);
  const [[tot], rows] = await Promise.all([
    db.select({ n: count() }).from(schema.lead).where(where),
    db.select({ id: schema.lead.id }).from(schema.lead).where(where).orderBy(asc(schema.lead.createdAt), asc(schema.lead.id)).limit(cap),
  ]);
  return { ids: rows.map((r) => r.id), total: tot.n };
}

/** Filter options: cities and ZIPs of real leads with counts. */
export async function leadFilterOptions(s: Session) {
  guard(s, "view");
  const [cities, zips] = await Promise.all([
    db.select({ v: schema.lead.city, n: count() }).from(schema.lead).where(REAL_LEAD).groupBy(schema.lead.city).orderBy(desc(count()), asc(schema.lead.city)),
    db.select({ v: schema.lead.zip, n: count() }).from(schema.lead).where(REAL_LEAD).groupBy(schema.lead.zip).orderBy(asc(schema.lead.zip)),
  ]);
  return { cities: cities.filter((c) => c.v).map((c) => ({ value: c.v, n: c.n })), zips: zips.filter((z) => z.v).map((z) => ({ value: z.v, n: z.n })) };
}

// ---------- Lead detail ----------
export type TimelineKind = "call" | "text" | "booking" | "campaign" | "import" | "dnc";
export type TimelineItem = { key: string; kind: TimelineKind; at: string; title: string; sub: string; href?: string; tone?: "success" | "warning" | "danger" | "neutral" };
type TCall = { id: string; createdAt: Date; answeredAt: Date | null; durationSec: number | null; variant: string; outcome: string | null; status: string; summary: string | null };
type TText = { id: string; createdAt: Date; direction: string; status: string };
type TBook = { id: string; createdAt: Date; startAt: Date; status: string; createdBy: string };
type TCamp = { campaignId: string; name: string; at: Date; attemptNo: number; max: number; state: string };
const OUT: Record<string, string> = { booked: "Booked with Tal", text_sent: "Text sent", callback: "Asked for a call back", declined: "Declined", voicemail: "Voicemail", no_answer: "No answer", busy: "Busy", wrong_number: "Wrong number", removed: "Asked not to be called", failed: "Failed", timed_out: "Timed out" };
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
const BOOK_SUB: Record<string, string> = { booked: "Not confirmed yet", confirmed: "Confirmed", moved: "Moved · not confirmed yet", cancelled: "Cancelled", no_show: "No-show", done: "Met Tal" };

/** One list of everything that happened to a lead, newest first. Pure. */
export function buildTimeline(x: { calls: TCall[]; texts: TText[]; bookings: TBook[]; campaigns: TCamp[]; importedAt: Date; sourceFile: string | null; dnc: { at: Date; reason: string } | null; smsOn: boolean }, now: Date = new Date()): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const c of x.calls) {
    const live = c.status !== "ended";
    const title = live ? "Call in progress" : c.answeredAt ? `Call answered · ${mmss(c.durationSec ?? 0)} · Variant ${c.variant}` : `${c.outcome ? OUT[c.outcome] ?? c.outcome : "No result"} · Variant ${c.variant}`;
    const sub = c.summary ? maskPhonesInText(c.summary) : c.outcome ? OUT[c.outcome] ?? c.outcome : live ? "Talking now" : "No result yet";
    items.push({ key: `call:${c.id}`, kind: "call", at: c.createdAt.toISOString(), title, sub, href: `/calls/${c.id}`, tone: c.outcome === "failed" || c.outcome === "removed" ? "danger" : "neutral" });
  }
  for (const t of x.texts) {
    if (t.direction === "in") { items.push({ key: `sms:${t.id}`, kind: "text", at: t.createdAt.toISOString(), title: "Text received", sub: "Reply from the homeowner" }); continue; }
    const held = t.status === "queued" || t.status === "logged_only";
    items.push({
      key: `sms:${t.id}`, kind: "text", at: t.createdAt.toISOString(), title: held ? "Text summary queued" : t.status === "failed" || t.status === "undelivered" ? "Text not delivered" : "Text summary sent",
      sub: held ? (x.smsOn ? "Waiting to send" : "Waiting · SMS sending is off") : t.status === "delivered" ? "Delivered" : t.status === "sent" ? "Sent" : "Carrier did not deliver it", tone: held ? "warning" : t.status === "failed" || t.status === "undelivered" ? "danger" : "neutral",
    });
  }
  for (const b of x.bookings) items.push({ key: `book:${b.id}`, kind: "booking", at: b.createdAt.toISOString(), title: `Booked with Tal · ${whenShortPT(b.startAt, now)} PT`, sub: `${BOOK_SUB[b.status] ?? b.status} · booked by ${b.createdBy === "agent" ? "Reconnect" : "the team"}`, tone: b.status === "cancelled" || b.status === "no_show" ? "neutral" : "success" });
  for (const c of x.campaigns) items.push({ key: `camp:${c.campaignId}`, kind: "campaign", at: c.at.toISOString(), title: "Added to campaign", sub: `${c.name} · ${c.state === "skipped" ? "skipped" : `attempt ${Math.max(1, c.attemptNo)} of ${c.max}`}`, href: `/campaigns/${c.campaignId}` });
  if (x.dnc) items.push({ key: "dnc", kind: "dnc", at: x.dnc.at.toISOString(), title: "Added to Do not call", sub: x.dnc.reason === "agent_request" ? "Asked on a call" : x.dnc.reason === "sms_stop" ? "Replied STOP" : x.dnc.reason === "import" ? "From an import" : "Added by the team", tone: "danger" });
  items.push({ key: "import", kind: "import", at: x.importedAt.toISOString(), title: "Imported", sub: x.sourceFile ? x.sourceFile : "Added by hand" });
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

export async function leadDetailView(s: Session, id: string, now = new Date()) {
  guard(s, "view");
  const [row] = await db.select({ l: schema.lead, dnc: DNC_EXISTS.mapWith(Boolean), max: maxTries.mapWith(Number) }).from(schema.lead).where(eq(schema.lead.id, id));
  if (!row) return null;
  const { l } = row;
  const [settings, calls, texts, books, camps, dncRows] = await Promise.all([
    getSettings(),
    db.select().from(schema.call).where(and(eq(schema.call.leadId, id), eq(schema.call.isSeeded, false))).orderBy(desc(schema.call.createdAt)).limit(100),
    db.select({ id: schema.sms.id, createdAt: schema.sms.createdAt, direction: schema.sms.direction, status: schema.sms.status }).from(schema.sms).where(eq(schema.sms.leadId, id)).orderBy(desc(schema.sms.createdAt)).limit(100),
    db.select().from(schema.booking).where(eq(schema.booking.leadId, id)).orderBy(desc(schema.booking.createdAt)),
    db.select({ cl: schema.campaignLead, c: schema.campaign }).from(schema.campaignLead).innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignLead.campaignId)).where(eq(schema.campaignLead.leadId, id)),
    db.select({ at: schema.dnc.createdAt, reason: schema.dnc.reason }).from(schema.dnc).where(eq(schema.dnc.phoneE164, l.phoneE164)).limit(1),
  ]);
  const e = eligibility({ dnc: row.dnc, suppressed: l.suppressed, phoneType: l.phoneType, consent: l.consent, status: l.status, phoneE164: l.phoneE164, lastCalledAt: l.lastCalledAt, nextCallAt: l.nextCallAt, live: effectiveMode(settings) === "live", attempts: l.attempts, maxAttempts: row.max }, settings.cooldownHours, now);
  const summary = (a: unknown) => { const v = (a as Record<string, unknown> | null)?.summary; return typeof v === "string" && v ? v : null; };
  const timeline = buildTimeline({
    calls: calls.map((c) => ({ id: c.id, createdAt: c.createdAt, answeredAt: c.answeredAt, durationSec: c.durationSec, variant: c.variant, outcome: c.outcome, status: c.status, summary: summary(c.analysis) })),
    texts, bookings: books.map((b) => ({ id: b.id, createdAt: b.createdAt, startAt: b.startAt, status: b.status, createdBy: b.createdBy })),
    campaigns: camps.map(({ cl, c }) => ({ campaignId: c.id, name: c.name, at: c.createdAt, attemptNo: cl.attemptNo, max: c.maxAttemptsPerLead, state: cl.state })),
    importedAt: l.createdAt, sourceFile: l.sourceFile, dnc: dncRows[0] ?? null, smsOn: settings.smsEnabled,
  }, now);
  const ltv = ltvPercent(l.ltv);
  return {
    id: l.id, ownerNames: l.ownerNames, address: l.address, city: l.city, state: l.state, zip: l.zip, propertyType: l.propertyType, yearBuilt: l.yearBuilt,
    phone: maskPhone(l.phoneE164), phoneType: l.phoneType, mobileCaptured: l.mobileCaptured ? maskPhone(l.mobileCaptured) : null, altPhones: l.altPhones.map(maskPhone),
    sourceFile: l.sourceFile, avm: l.avm, equity: l.equity, totalDebt: l.totalDebt, ltv, firstRate: l.firstRate, lender: l.lender, doNotMail: l.doNotMail,
    equityShare: l.avm && l.equity != null && l.avm > 0 ? Math.round((l.equity / l.avm) * 100) : null,
    status: l.status, attempts: l.attempts, maxAttempts: row.max, lastCalledAt: l.lastCalledAt?.toISOString() ?? null, nextCallAt: l.nextCallAt?.toISOString() ?? null,
    suppressed: l.suppressed, consent: l.consent, consentSource: l.consentSource, consentAt: l.consentAt?.toISOString() ?? null, approved: l.approved, dnc: row.dnc,
    notes: l.notes ?? "", warnings: l.dataWarnings.map(warningText), eligibility: { kind: e.kind, title: e.title, blocked: e.blocked },
    timeline, counts: { calls: calls.length, texts: texts.length, bookings: books.length },
    createdAt: l.createdAt.toISOString(),
  };
}

/** Short summary for the lead drawer on /leads. */
export async function leadDrawerView(s: Session, id: string, now = new Date()) {
  const d = await leadDetailView(s, id, now);
  if (!d) return null;
  const { timeline, ...rest } = d; void timeline;
  return rest;
}

// ---------- Leads second menu ----------
export type LeadMenuItem = { id: string; name: string; sub: string; dot: "warning" | "success" | "danger" | "neutral" | "live" };
const MENU_CAP = 300;
/** Lead detail second menu: Booked, Call back, In progress, Blocked (+ Other for declined and no-tries-left), capped per group. */
export async function leadsMenu(s: Session, now = new Date()) {
  guard(s, "view");
  const pick = (where: SQL | undefined, order: SQL[]) => db.select({ l: schema.lead }).from(schema.lead).where(and(REAL_LEAD, where)).orderBy(...order).limit(MENU_CAP);
  const settings = await getSettings(); const live = effectiveMode(settings) === "live"; const BLOCKED_SQL = blockedSql(live);
  const notBlocked = dsql`not ${BLOCKED_SQL}`;
  const [booked, callback, progress, blocked, other, [tot]] = await Promise.all([
    pick(eq(schema.lead.status, "booked"), [desc(schema.lead.lastCalledAt)]),
    pick(and(eq(schema.lead.status, "callback"), notBlocked), [asc(schema.lead.nextCallAt)]),
    pick(and(inArray(schema.lead.status, ["in_progress", "new"]), notBlocked), [desc(schema.lead.lastCalledAt), asc(schema.lead.createdAt)]),
    db.select({ l: schema.lead, dnc: DNC_EXISTS.mapWith(Boolean), max: maxTries.mapWith(Number) }).from(schema.lead).where(and(REAL_LEAD, BLOCKED_SQL, dsql`${schema.lead.status} <> 'booked'`)).orderBy(asc(schema.lead.ownerNames)).limit(MENU_CAP),
    pick(and(inArray(schema.lead.status, ["declined"]), notBlocked), [desc(schema.lead.lastCalledAt)]),
    db.select({ n: count(), blocked: dsql<number>`count(*) filter (where ${BLOCKED_SQL})`.mapWith(Number) }).from(schema.lead).where(REAL_LEAD),
  ]);
  const why = (l: typeof schema.lead.$inferSelect, dnc: boolean, max: number) => eligibility({ dnc, suppressed: l.suppressed, phoneType: l.phoneType, consent: l.consent, status: l.status, phoneE164: l.phoneE164, lastCalledAt: null, nextCallAt: null, live, attempts: l.attempts, maxAttempts: max }, 0, now).kind;
  const WHY: Partial<Record<EligibilityKey, string>> = { dnc: "On Do not call", suppressed: "Suppressed", landline: "Landline", no_consent: "No consent", max_attempts: "No tries left", invalid_phone: "Bad number" };
  return {
    total: tot.n, callable: tot.n - tot.blocked, blocked: tot.blocked,
    groups: {
      booked: booked.map(({ l }) => ({ id: l.id, name: l.ownerNames, sub: `${l.city} · ${l.avm ? `$${(l.avm / 1e6).toFixed(2)}M` : "no value"}`, dot: "success" as const })),
      callback: callback.map(({ l }) => ({ id: l.id, name: l.ownerNames, sub: `${l.city}${l.nextCallAt ? ` · ${whenShortPT(l.nextCallAt, now)}` : ""}`, dot: "warning" as const })),
      progress: progress.map(({ l }) => ({ id: l.id, name: l.ownerNames, sub: `${l.city} · ${l.status === "new" ? "not called yet" : `try ${l.attempts}`}`, dot: "live" as const })),
      blocked: blocked.map(({ l, dnc, max }) => ({ id: l.id, name: l.ownerNames, sub: `${l.city} · ${WHY[why(l, dnc, max)] ?? "Blocked"}`, dot: "danger" as const })),
      other: other.map(({ l }) => ({ id: l.id, name: l.ownerNames, sub: `${l.city} · declined`, dot: "neutral" as const })),
    },
  };
}
