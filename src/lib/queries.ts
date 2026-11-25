/** Read models for the UI. Everything here is masked: no full phone numbers leave this module (use showNumber for that). */
import { and, asc, count, desc, eq, gte, inArray, lt, lte, or, sql as dsql, type SQL } from "drizzle-orm";
import Papa from "papaparse";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { maskPhone } from "./mask";
import { maskPhonesInText, maskDeep } from "./util";
import { getSettings, envFlags, effectiveMode } from "./settings";
import { creditState, creditView } from "./credits";
import { activeLines, minutesUsedThisMonth, isStale, ACTIVE_STATUSES } from "./calls";
import { generateSlots } from "./availability";
import { ptParts, ptToUtc, fmtPT } from "./time";
import { smsReadiness } from "./sms";
import { env as envVar } from "./env";
import { qaFailed, QA_KEYS, type QaChecks } from "./qa";
import { furthestStep, stepTimes, STEP_KEYS, STEP_LABELS } from "./steps";
import { clockPT, datePT, dayLabelPT, weekdayInitialPT } from "./format-pt";
import { nextStep, whenShortPT } from "./next-step";

export const REAL_LEAD = dsql`(${schema.lead.sourceFile} is null or ${schema.lead.sourceFile} not in ('call_me','seed'))`;
const dayStartUtc = (now: Date) => ptToUtc(ptParts(now).date, "00:00");
export const PROGRESS_STEPS = STEP_KEYS.map((k) => STEP_LABELS[k]);

export async function floorSnapshot(s: Session, now = new Date()) {
  guard(s, "view");
  const settings = await getSettings(); const env = envFlags();
  const today = dayStartUtc(now);
  const lines = await activeLines(now, settings);
  const [t] = await db.select({
    calls: count(), booked: dsql<number>`count(*) filter (where ${schema.call.outcome} = 'booked')::int`,
  }).from(schema.call).where(and(eq(schema.call.isSeeded, false), gte(schema.call.createdAt, today)));
  const live = await db.select({ c: schema.call, l: schema.lead, cmp: schema.campaign.name }).from(schema.call)
    .innerJoin(schema.lead, eq(schema.lead.id, schema.call.leadId)).leftJoin(schema.campaign, eq(schema.campaign.id, schema.call.campaignId))
    .where(and(eq(schema.call.isSeeded, false), inArray(schema.call.status, ACTIVE_STATUSES))).orderBy(desc(schema.call.createdAt)).limit(50);
  const tools = live.length ? await db.select().from(schema.toolCall).where(inArray(schema.toolCall.callId, live.map((x) => x.c.id))) : [];
  const liveCards = live.map(({ c, l, cmp }) => {
    const elapsed = c.status === "in_progress" ? Math.max(0, Math.round((now.getTime() - (c.answeredAt ?? c.startedAt ?? c.createdAt).getTime()) / 1000)) : 0;
    const step = Math.max(0, furthestStep({ status: c.status }, tools.filter((x) => x.callId === c.id), [], elapsed)); // only tools that succeeded advance the bar (lib/steps.ts)
    const tr = Array.isArray(c.transcript) ? (c.transcript as { role: string; message: string }[]) : [];
    const lastAgent = [...tr].reverse().find((x) => x.role === "agent")?.message ?? null;
    return {
      id: c.id, leadId: l.id, startedAt: (c.startedAt ?? c.createdAt).toISOString(), leadName: l.ownerNames, city: l.city, status: c.status, stale: isStale(c, settings, now), elapsedSec: elapsed, variant: c.variant, source: c.source, campaign: cmp,
      progressStep: step, progressSteps: PROGRESS_STEPS, lastAgentLine: lastAgent ? maskPhonesInText(lastAgent) : null, dialed: maskPhone(c.dialedNumber), testPhone: c.mode === "test", href: `/calls/${c.id}`,
    };
  });
  const groups = new Map<string, number>(); for (const c of liveCards) if (!c.stale) groups.set(c.campaign ?? c.source, (groups.get(c.campaign ?? c.source) ?? 0) + 1);
  const bookedToday = await db.select({ b: schema.booking, l: schema.lead }).from(schema.booking).leftJoin(schema.lead, eq(schema.lead.id, schema.booking.leadId))
    .where(and(gte(schema.booking.createdAt, today), inArray(schema.booking.status, ["booked", "confirmed", "moved"]))).orderBy(asc(schema.booking.startAt));
  const callbacks = await db.select().from(schema.lead).where(and(eq(schema.lead.status, "callback"), eq(schema.lead.suppressed, false), REAL_LEAD)).orderBy(asc(schema.lead.nextCallAt)).limit(50);
  const [toMake] = await db.select({ n: count() }).from(schema.campaignLead).innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignLead.campaignId)).where(and(eq(schema.campaign.status, "running"), eq(schema.campaignLead.state, "pending")));
  return {
    header: { activeLines: lines, callsToday: t.calls, bookedToday: t.booked, groups: [...groups].map(([name, n]) => ({ name, n })) },
    mode: effectiveMode(settings), killSwitch: settings.killSwitch, dialerEnabled: env.dialerEnabled, minutes: { used: await minutesUsedThisMonth(now), cap: settings.minutesCapMonth },
    liveCalls: liveCards,
    bookedToday: bookedToday.map(({ b, l }) => ({ id: b.id, startAtPT: fmtPT(b.startAt), startAt: b.startAt.toISOString(), leadName: l?.ownerNames ?? null, city: l?.city ?? null, status: b.status })),
    callbacks: callbacks.map((l) => ({ leadId: l.id, name: l.ownerNames, city: l.city, nextCallAt: l.nextCallAt?.toISOString() ?? null, nextCallAtPT: l.nextCallAt ? fmtPT(l.nextCallAt) : null })),
    callsToMake: toMake.n, generatedAt: now.toISOString(),
  };
}

// ---------- calls ----------
export type CallFilters = { outcome?: string; variant?: "A" | "B"; source?: string; mode?: "test" | "live"; from?: Date; to?: Date; seeded?: boolean; qaFail?: boolean; q?: string; page?: number; pageSize?: number };
/** Search by homeowner name, city, or 4+ digits of the lead's number. An `exists` so it works without joining lead (count, summary). */
function callSearch(q: string | undefined): SQL | undefined {
  const t = q?.trim().slice(0, 80); if (!t) return undefined;
  const like = `%${t.replace(/[\\%_]/g, (m) => `\\${m}`)}%`; const digits = t.replace(/\D/g, "");
  return dsql`exists (select 1 from ${schema.lead} sl where sl.id = ${schema.call.leadId} and (sl.owner_names ilike ${like} or sl.city ilike ${like}${digits.length >= 4 ? dsql` or sl.phone_e164 like ${`%${digits}%`}` : dsql``}))`;
}
const QA_FAIL = dsql`exists (select 1 from jsonb_each(${schema.call.qaChecks}) e where (e.value->>'pass')::boolean = false)`;
function callWhere(f: CallFilters): SQL | undefined {
  return and(
    f.seeded ? undefined : eq(schema.call.isSeeded, false),
    f.outcome ? eq(schema.call.outcome, f.outcome as never) : undefined, f.variant ? eq(schema.call.variant, f.variant) : undefined,
    f.source ? eq(schema.call.source, f.source as never) : undefined, f.mode ? eq(schema.call.mode, f.mode) : undefined,
    f.from ? gte(schema.call.createdAt, f.from) : undefined, f.to ? lte(schema.call.createdAt, f.to) : undefined, f.qaFail ? QA_FAIL : undefined, callSearch(f.q),
  );
}
type QaDot = "pass" | "fail" | "none";
/** QA as 4 dots in QA_KEYS order, for the table. "none" when there was no conversation to check. */
export const qaDots = (q: QaChecks | null | undefined): QaDot[] => QA_KEYS.map((k) => (q?.[k] ? (q[k].pass ? "pass" : "fail") : "none"));
const callRow = ({ c, l }: { c: typeof schema.call.$inferSelect; l: typeof schema.lead.$inferSelect }) => ({
  id: c.id, when: c.createdAt.toISOString(), whenPT: fmtPT(c.createdAt), homeowner: l.ownerNames, seeded: c.isSeeded, dialed: c.mode === "test" ? `${maskPhone(c.dialedNumber)} (test phone)` : maskPhone(c.dialedNumber),
  variant: c.variant, lengthSec: c.durationSec, outcome: c.outcome, status: c.status, source: c.source, mode: c.mode, qaFail: qaFailed(c.qaChecks as QaChecks | null), qa: qaDots(c.qaChecks as QaChecks | null), hasRecording: !!c.recordingUrl,
});
export async function listCalls(s: Session, f: CallFilters = {}, now = new Date()) {
  guard(s, "view");
  const size = Math.min(f.pageSize ?? 50, 200);
  const [tot] = await db.select({ n: count() }).from(schema.call).where(callWhere(f));
  const page = Math.min(Math.max(1, f.page ?? 1), Math.max(1, Math.ceil(tot.n / size))); // a page past the end shows the last page
  const rows = await db.select({ c: schema.call, l: schema.lead }).from(schema.call).innerJoin(schema.lead, eq(schema.lead.id, schema.call.leadId)).where(callWhere(f)).orderBy(desc(schema.call.createdAt)).limit(size).offset((page - 1) * size);
  const ctx = await nextStepContext(rows.map((r) => r.c));
  return {
    rows: rows.map((r) => ({ ...callRow(r), city: r.l.city, phone: maskPhone(r.l.phoneE164), furthestStep: furthestStep(r.c, ctx.tools.filter((t) => t.callId === r.c.id), turns(r.c.transcript)), next: nextStepFor(r, ctx, now) })),
    total: tot.n, page, pageSize: size,
  };
}
/** Tools, bookings, held texts and "is this the lead's latest call" for a page of calls (4 small queries, not one per row). */
async function nextStepContext(calls: (typeof schema.call.$inferSelect)[]) {
  const ids = calls.map((c) => c.id); const leadIds = [...new Set(calls.map((c) => c.leadId))];
  if (!ids.length) return { tools: [], bookings: new Map<string, { startAt: Date; status: string }>(), held: new Set<string>(), latest: new Map<string, string>() };
  const [tools, books, texts, latest] = await Promise.all([
    db.select({ callId: schema.toolCall.callId, name: schema.toolCall.name, result: schema.toolCall.result, at: schema.toolCall.at }).from(schema.toolCall).where(inArray(schema.toolCall.callId, ids)),
    db.select({ callId: schema.booking.callId, startAt: schema.booking.startAt, status: schema.booking.status, createdAt: schema.booking.createdAt }).from(schema.booking).where(inArray(schema.booking.callId, ids)).orderBy(asc(schema.booking.createdAt)),
    db.select({ callId: schema.sms.callId, status: schema.sms.status }).from(schema.sms).where(and(inArray(schema.sms.callId, ids), eq(schema.sms.direction, "out"))),
    db.selectDistinctOn([schema.call.leadId], { leadId: schema.call.leadId, id: schema.call.id }).from(schema.call).where(inArray(schema.call.leadId, leadIds)).orderBy(schema.call.leadId, desc(schema.call.createdAt)),
  ]);
  return {
    tools, bookings: new Map(books.filter((b) => b.callId).map((b) => [b.callId!, { startAt: b.startAt, status: b.status }])),
    held: new Set(texts.filter((t) => t.callId && (t.status === "queued" || t.status === "logged_only")).map((t) => t.callId!)),
    latest: new Map(latest.map((r) => [r.leadId, r.id])),
  };
}
const nextStepFor = ({ c, l }: { c: typeof schema.call.$inferSelect; l: typeof schema.lead.$inferSelect }, ctx: Awaited<ReturnType<typeof nextStepContext>>, now: Date) => {
  const isLatest = ctx.latest.get(c.leadId) === c.id;
  return nextStep({ outcome: c.outcome, status: c.status, booking: ctx.bookings.get(c.id) ?? null, nextCallAt: isLatest ? l.nextCallAt : null, leadStatus: isLatest ? l.status : null, smsHeld: ctx.held.has(c.id), now });
};
const turns = (t: unknown) => (Array.isArray(t) ? (t as { role: string; message: string; timeInCallSecs?: number }[]) : []);

/** Summary card for Calls: counts by outcome, calls/booked per PT day, booked rate by script, QA. Same filters as the table, minus outcome and QA (those are the chips). Defaults to the last 7 PT days. */
export async function callsSummary(s: Session, f: CallFilters = {}, now = new Date(), days = 7) {
  guard(s, "view");
  const from = f.from ?? ptToUtc(datePT(now.getTime() - (days - 1) * 86_400_000), "00:00");
  const where = callWhere({ ...f, from, outcome: undefined, qaFail: undefined });
  const day = dsql<string>`to_char(${schema.call.createdAt} at time zone 'America/Los_Angeles', 'YYYY-MM-DD')`;
  const booked = dsql<number>`count(*) filter (where ${schema.call.outcome} = 'booked')::int`;
  const [byOutcome, byDay, byVariant, [qa]] = await Promise.all([
    db.select({ outcome: schema.call.outcome, n: count() }).from(schema.call).where(where).groupBy(schema.call.outcome),
    db.select({ day, calls: count(), booked }).from(schema.call).where(where).groupBy(day),
    db.select({ variant: schema.call.variant, calls: dsql<number>`count(*) filter (where ${schema.call.status} = 'ended')::int`, booked }).from(schema.call).where(where).groupBy(schema.call.variant),
    db.select({ checked: dsql<number>`count(*) filter (where ${schema.call.qaChecks} is not null)::int`, failed: dsql<number>`count(*) filter (where ${QA_FAIL})::int` }).from(schema.call).where(where),
  ]);
  const outcomes: Record<string, number> = {}; let inProgress = 0;
  for (const r of byOutcome) { if (r.outcome) outcomes[r.outcome] = r.n; else inProgress += r.n; }
  const total = byOutcome.reduce((a, r) => a + r.n, 0);
  const dayMap = new Map(byDay.map((r) => [r.day, r]));
  const series: { date: string; label: string; initial: string; calls: number; booked: number }[] = [];
  const end = f.to ?? now; const span = Math.max(1, Math.min(31, Math.round((end.getTime() - from.getTime()) / 86_400_000) + 1));
  for (let i = span - 1; i >= 0; i--) {
    const t = end.getTime() - i * 86_400_000; const date = datePT(t); const r = dayMap.get(date);
    if (series.some((x) => x.date === date)) continue;
    series.push({ date, label: dayLabelPT(t, now), initial: weekdayInitialPT(t), calls: r?.calls ?? 0, booked: r?.booked ?? 0 });
  }
  const variants = (["A", "B"] as const).map((v) => { const r = byVariant.find((x) => x.variant === v); const calls = r?.calls ?? 0; const b = r?.booked ?? 0; return { variant: v, calls, booked: b, rate: calls ? Math.round((b / calls) * 100) : null }; });
  return { from: from.toISOString(), to: end.toISOString(), total, inProgress, outcomes, days: series, variants, qa: { checked: qa.checked, failed: qa.failed, passed: qa.checked - qa.failed } };
}
const csvSafe = (v: unknown) => { const t = v == null ? "" : String(v); return /^[=+\-@\t\r]/.test(t) ? `'${t}` : t; };
export async function callsCsv(s: Session, f: CallFilters = {}): Promise<string> {
  guard(s, "view");
  const rows = await db.select({ c: schema.call, l: schema.lead }).from(schema.call).innerJoin(schema.lead, eq(schema.lead.id, schema.call.leadId)).where(callWhere(f)).orderBy(desc(schema.call.createdAt)).limit(20000);
  return Papa.unparse({ fields: ["when_pt", "homeowner", "seeded", "dialed_masked", "variant", "length_sec", "outcome", "source", "mode", "qa_fail"], data: rows.map((r) => { const x = callRow(r); return [x.whenPT, x.homeowner, x.seeded, x.dialed, x.variant, x.lengthSec, x.outcome, x.source, x.mode, x.qaFail].map(csvSafe); }) });
}

export async function getCallDetail(s: Session, id: string) {
  guard(s, "view");
  const [r] = await db.select({ c: schema.call, l: schema.lead }).from(schema.call).innerJoin(schema.lead, eq(schema.lead.id, schema.call.leadId)).where(eq(schema.call.id, id));
  if (!r) return null;
  const { c, l } = r;
  const [tools, texts, books, ver] = await Promise.all([
    db.select().from(schema.toolCall).where(eq(schema.toolCall.callId, id)).orderBy(asc(schema.toolCall.at)),
    db.select().from(schema.sms).where(eq(schema.sms.callId, id)).orderBy(asc(schema.sms.createdAt)),
    db.select().from(schema.booking).where(eq(schema.booking.callId, id)),
    c.agentVersionId ? db.select().from(schema.agentVersion).where(eq(schema.agentVersion.id, c.agentVersionId)) : Promise.resolve([]),
  ]);
  const transcript = (Array.isArray(c.transcript) ? (c.transcript as { role: string; message: string; timeInCallSecs?: number }[]) : []).map((t) => ({ ...t, message: maskPhonesInText(t.message) }));
  const tr = turns(c.transcript);
  const toolRows = tools.map((t) => ({ name: t.name, result: t.result, at: t.at }));
  const [latest] = await db.select({ id: schema.call.id }).from(schema.call).where(eq(schema.call.leadId, l.id)).orderBy(desc(schema.call.createdAt)).limit(1);
  const isLatest = latest?.id === c.id; const book = books[0];
  const next = nextStep({ outcome: c.outcome, status: c.status, booking: book ? { startAt: book.startAt, status: book.status } : null, nextCallAt: isLatest ? l.nextCallAt : null, leadStatus: isLatest ? l.status : null, smsHeld: texts.some((t) => t.direction === "out" && (t.status === "queued" || t.status === "logged_only")) });
  return {
    ...callRow(r), next, isLatest, live: ACTIVE_STATUSES.includes(c.status as never), furthestStep: furthestStep(c, toolRows, tr), steps: stepTimes(c, toolRows, tr), meta: { startedAt: c.startedAt?.toISOString() ?? null, answeredAt: c.answeredAt?.toISOString() ?? null, endedAt: c.endedAt?.toISOString() ?? null, outcomeSource: c.outcomeSource, endedBy: c.endedBy, agentVersion: ver[0] ? `${ver[0].variant} ${ver[0].version}` : null, promptHash: ver[0]?.promptHash ?? null },
    recordingUrl: c.recordingUrl,
    lead: { id: l.id, name: l.ownerNames, address: l.address, city: l.city, state: l.state, zip: l.zip, avm: l.avm, equity: l.equity, ltv: l.ltv, firstRate: l.firstRate, lender: l.lender, phone: maskPhone(l.phoneE164), status: l.status },
    dialedLabel: c.mode === "test" ? "test phone" : "lead phone", transcript, analysis: maskDeep(c.analysis ?? null), qaChecks: maskDeep(c.qaChecks ?? null),
    toolCalls: tools.map((t) => ({ id: t.id, name: t.name, args: t.args, result: t.result, at: t.at.toISOString() })),
    texts: texts.map((x) => ({ id: x.id, body: x.body, to: maskPhone(x.to), status: x.status, direction: x.direction, at: x.createdAt.toISOString() })),
    bookings: books.map((b) => ({ id: b.id, startAt: b.startAt.toISOString(), startAtPT: fmtPT(b.startAt), status: b.status })),
    campaign: c.campaignId ? (await db.select({ name: schema.campaign.name }).from(schema.campaign).where(eq(schema.campaign.id, c.campaignId)))[0]?.name ?? null : null,
  };
}

/** Second menu on Call detail: the lead's latest call per homeowner from the last `days` PT days plus anything live, grouped Live now / Needs you / Booked / Other. */
export type MenuItem = { id: string; leadId: string; name: string; sub: string; dot: string; at: string };
export async function callsMenu(s: Session, now = new Date(), days = 7) {
  guard(s, "view");
  const from = ptToUtc(datePT(now.getTime() - (days - 1) * 86_400_000), "00:00");
  const rows = await db.selectDistinctOn([schema.call.leadId], { c: schema.call, l: schema.lead }).from(schema.call).innerJoin(schema.lead, eq(schema.lead.id, schema.call.leadId))
    .where(and(eq(schema.call.isSeeded, false), or(gte(schema.call.createdAt, from), inArray(schema.call.status, [...ACTIVE_STATUSES])))).orderBy(schema.call.leadId, desc(schema.call.createdAt)).limit(500);
  rows.sort((a, b) => b.c.createdAt.getTime() - a.c.createdAt.getTime());
  const ids = rows.map((r) => r.c.id);
  const books = ids.length ? await db.select({ callId: schema.booking.callId, startAt: schema.booking.startAt, status: schema.booking.status }).from(schema.booking).where(inArray(schema.booking.callId, ids)) : [];
  const bk = new Map(books.map((b) => [b.callId, b]));
  const groups = { live: [] as MenuItem[], needs: [] as MenuItem[], booked: [] as MenuItem[], other: [] as MenuItem[] };
  for (const { c, l } of rows) {
    const base = { id: c.id, leadId: l.id, name: l.ownerNames, at: c.createdAt.toISOString() };
    const b = bk.get(c.id); const meta = c.outcome && c.outcome in OUTCOME_NAMES ? OUTCOME_NAMES[c.outcome as keyof typeof OUTCOME_NAMES] : null;
    if (ACTIVE_STATUSES.includes(c.status as never)) { groups.live.push({ ...base, dot: "live", sub: c.status === "in_progress" ? `Talking · started ${clockPT(c.startedAt ?? c.createdAt)}` : "Dialing" }); continue; }
    if (c.outcome === "booked" && b && (b.status === "booked" || b.status === "moved")) { groups.needs.push({ ...base, dot: "warning", sub: `Booking to confirm · ${whenShortPT(b.startAt, now)}` }); continue; }
    if (c.outcome === "callback" && l.nextCallAt && l.nextCallAt > now) { groups.needs.push({ ...base, dot: "warning", sub: `Call back ${whenShortPT(l.nextCallAt, now)}` }); continue; }
    if (qaFailed(c.qaChecks as QaChecks | null)) { groups.needs.push({ ...base, dot: "warning", sub: `QA check missed · ${dayLabelPT(c.createdAt, now).toLowerCase()}` }); continue; }
    if (c.outcome === "booked") { groups.booked.push({ ...base, dot: "success", sub: b ? `${b.status === "confirmed" ? "Confirmed" : b.status === "done" ? "Met Tal" : b.status === "cancelled" ? "Cancelled" : "Booked"} · ${whenShortPT(b.startAt, now)}` : "Booked" }); continue; }
    groups.other.push({ ...base, dot: c.outcome === "failed" || c.outcome === "removed" ? "danger" : "neutral", sub: `${meta ?? "No result yet"} · ${dayLabelPT(c.createdAt, now) === "Today" ? clockPT(c.createdAt) : dayLabelPT(c.createdAt, now)}` });
  }
  return { total: rows.length, groups };
}
const OUTCOME_NAMES = { booked: "Booked with Tal", text_sent: "Text sent", callback: "Call back", declined: "Declined", voicemail: "Voicemail", no_answer: "No answer", busy: "Busy", wrong_number: "Wrong number", removed: "Do not call", failed: "Failed", timed_out: "Timed out" } as const;

// ---------- leads ----------
export type LeadFilters = { zip?: string; city?: string; cellOnly?: boolean; status?: string; suppressed?: boolean; consent?: boolean; approved?: boolean; dnc?: boolean; search?: string; page?: number; pageSize?: number };
// Qualified by hand: drizzle renders a column unqualified in a single-table query, which would resolve to dnc.phone_e164 inside the subquery.
export const DNC_EXISTS = dsql`exists (select 1 from dnc d where d.phone_e164 = "lead"."phone_e164")`;
export function leadWhere(f: LeadFilters): SQL | undefined {
  const q = f.search?.trim(); const digits = q?.replace(/\D/g, "");
  const like = "%" + (q ?? "").replace(/[\\%_]/g, "\\$&") + "%"; // a typed % or _ means itself, not "anything"
  return and(
    REAL_LEAD, f.zip ? eq(schema.lead.zip, f.zip) : undefined, f.city ? dsql`lower(${schema.lead.city}) = ${f.city.toLowerCase()}` : undefined,
    f.cellOnly ? eq(schema.lead.phoneType, "cell") : undefined, f.status ? eq(schema.lead.status, f.status as never) : undefined,
    f.suppressed !== undefined ? eq(schema.lead.suppressed, f.suppressed) : undefined, f.consent !== undefined ? eq(schema.lead.consent, f.consent) : undefined,
    f.approved !== undefined ? eq(schema.lead.approved, f.approved) : undefined, f.dnc === undefined ? undefined : f.dnc ? DNC_EXISTS : dsql`not ${DNC_EXISTS}`,
    q ? or(dsql`${schema.lead.ownerNames} ilike ${like}`, dsql`${schema.lead.address} ilike ${like}`, /^\d{3,5}$/.test(q) ? dsql`${schema.lead.zip} like ${q + "%"}` : undefined, digits && digits.length >= 4 ? dsql`${schema.lead.phoneE164} like ${"%" + digits}` : undefined) : undefined,
  );
}
export async function listLeads(s: Session, f: LeadFilters = {}) {
  guard(s, "view");
  const size = Math.min(f.pageSize ?? 50, 200); const page = Math.max(1, f.page ?? 1);
  const rows = await db.select({ l: schema.lead, dnc: DNC_EXISTS.mapWith(Boolean) }).from(schema.lead).where(leadWhere(f)).orderBy(asc(schema.lead.createdAt), asc(schema.lead.id)).limit(size).offset((page - 1) * size);
  const [tot] = await db.select({ n: count() }).from(schema.lead).where(leadWhere(f));
  return {
    total: tot.n, page, pageSize: size,
    rows: rows.map(({ l, dnc }) => ({ id: l.id, ownerNames: l.ownerNames, address: l.address, city: l.city, zip: l.zip, phone: maskPhone(l.phoneE164), phoneType: l.phoneType, avm: l.avm, equity: l.equity, ltv: l.ltv, status: l.status, attempts: l.attempts, suppressed: l.suppressed, consent: l.consent, approved: l.approved, dnc, warnings: l.dataWarnings })),
  };
}
export async function getLeadDetail(s: Session, id: string) {
  guard(s, "view");
  const [l] = await db.select().from(schema.lead).where(eq(schema.lead.id, id));
  if (!l) return null;
  const [calls, texts, books] = await Promise.all([
    db.select().from(schema.call).where(eq(schema.call.leadId, id)).orderBy(desc(schema.call.createdAt)).limit(50),
    db.select().from(schema.sms).where(eq(schema.sms.leadId, id)).orderBy(desc(schema.sms.createdAt)).limit(50),
    db.select().from(schema.booking).where(eq(schema.booking.leadId, id)).orderBy(desc(schema.booking.startAt)),
  ]);
  const { phoneE164, altPhones, mobileCaptured, ...rest } = l; void phoneE164; void altPhones; void mobileCaptured;
  return {
    ...rest, phone: maskPhone(l.phoneE164), mobileCaptured: l.mobileCaptured ? maskPhone(l.mobileCaptured) : null, altPhones: l.altPhones.map(maskPhone),
    calls: calls.map((c) => ({ id: c.id, whenPT: fmtPT(c.createdAt), outcome: c.outcome, variant: c.variant, status: c.status, source: c.source })),
    texts: texts.map((x) => ({ id: x.id, body: x.body, to: maskPhone(x.to), status: x.status, direction: x.direction })),
    bookings: books.map((b) => ({ id: b.id, startAtPT: fmtPT(b.startAt), status: b.status, notes: b.notes })),
  };
}
export async function listDnc(s: Session) {
  guard(s, "view");
  const rows = await db.select({ d: schema.dnc, l: schema.lead.ownerNames }).from(schema.dnc).leftJoin(schema.lead, eq(schema.lead.id, schema.dnc.leadId)).orderBy(desc(schema.dnc.createdAt)).limit(500);
  return rows.map(({ d, l }) => ({ id: d.id, phone: maskPhone(d.phoneE164), lead: l, reason: d.reason, at: d.createdAt.toISOString(), callId: d.callId, callHref: d.callId ? `/calls/${d.callId}` : null }));
}

// ---------- calendar ----------
export async function calendarData(s: Session, from: Date, days = 7, now = new Date()) {
  guard(s, "view");
  const slots = await generateSlots({ from, days });
  const ids = slots.map((x) => x.bookingId).filter((x): x is string => !!x);
  const bks = ids.length ? await db.select({ b: schema.booking, l: schema.lead }).from(schema.booking).leftJoin(schema.lead, eq(schema.lead.id, schema.booking.leadId)).where(inArray(schema.booking.id, ids)) : [];
  const by = new Map(bks.map((x) => [x.b.id, x]));
  const start = ptToUtc(ptParts(from).date, "00:00");
  const noGrid = await db.select({ b: schema.booking, l: schema.lead }).from(schema.booking).leftJoin(schema.lead, eq(schema.lead.id, schema.booking.leadId)).where(and(gte(schema.booking.startAt, start), lt(schema.booking.startAt, new Date(start.getTime() + days * 86400_000)), inArray(schema.booking.status, ["cancelled", "no_show", "done"])));
  return {
    slots: slots.map((x) => { const b = x.bookingId ? by.get(x.bookingId) : undefined; return { startAt: x.startAt.toISOString(), startAtPT: fmtPT(x.startAt), status: x.status, past: x.startAt <= now, blockedBy: x.blockedBy ?? null, booking: b ? { id: b.b.id, status: b.b.status, notes: b.b.notes, leadId: b.b.leadId, leadName: b.l?.ownerNames ?? null, phone: b.l ? maskPhone(b.l.phoneE164) : null, createdBy: b.b.createdBy } : null }; }),
    closed: noGrid.map(({ b, l }) => ({ id: b.id, startAtPT: fmtPT(b.startAt), status: b.status, leadName: l?.ownerNames ?? null })),
  };
}

// ---------- settings view ----------
const maskId = (v: string | undefined) => (v ? `${v.slice(0, 4)}…${v.slice(-3)}` : null);
export async function settingsView(s: Session) {
  guard(s, "view");
  const settings = await getSettings(); const env = envFlags();
  const versions = await db.select().from(schema.agentVersion).orderBy(asc(schema.agentVersion.variant), desc(schema.agentVersion.createdAt));
  return {
    settings: { ...settings, testNumbers: can(s) ? settings.testNumbers.map(maskPhone) : [], callbackNumber: maskPhone(settings.callbackNumber) },
    effectiveMode: effectiveMode(settings), env: { outboundLive: env.outboundLive, dialerEnabled: env.dialerEnabled, mock: env.mock },
    sms: await smsReadiness(),
    integrations: {
      elevenlabs: { configured: !!envVar("ELEVENLABS_API_KEY") || env.mock, agentA: maskId(envVar("ELEVENLABS_AGENT_ID_A")), agentB: maskId(envVar("ELEVENLABS_AGENT_ID_B")), phoneNumberId: maskId(envVar("ELEVENLABS_PHONE_NUMBER_ID")) },
      twilio: { configured: (!!envVar("TWILIO_ACCOUNT_SID") && !!envVar("TWILIO_AUTH_TOKEN")) || env.mock, accountSid: maskId(envVar("TWILIO_ACCOUNT_SID")), messagingService: maskId(envVar("TWILIO_MESSAGING_SERVICE_SID")), tenDlcApproved: settings.smsReadiness?.tenDlcApproved === true },
    },
    agentVersions: s.role === "admin" ? versions.map((v) => ({ id: v.id, variant: v.variant, version: v.version, promptHash: v.promptHash.slice(0, 12), active: v.active, at: v.createdAt.toISOString(), elevenAgentId: maskId(v.elevenAgentId ?? undefined) })) : [],
  };
}
const can = (s: Session) => s.role === "admin" || s.role === "operator";

// ---------- health (spec 9, phase 2) ----------
const WEBHOOK_PROVIDERS = ["twilio-voice", "twilio-sms", "twilio-sms-status", "elevenlabs"] as const;
export const CRON_NAMES = ["dispatch", "reconcile", "backfill", "reminders"] as const;
export const WEBHOOK_SILENCE_MIN = 10;

/** Last webhook per provider, stale call count, 24h errors, last cron runs, and alerts. Admin and operator. No phone numbers in the output. */
export async function healthView(s: Session, now = new Date()) {
  guard(s, "health_view");
  const settings = await getSettings(); const env = envFlags();
  const lastHooks = await db.select({ provider: schema.webhookEvent.provider, at: dsql<string>`to_char(max(${schema.webhookEvent.receivedAt}) at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')` }).from(schema.webhookEvent).groupBy(schema.webhookEvent.provider);
  const hookAt = new Map(lastHooks.map((h) => [h.provider, new Date(h.at)]));
  const webhooks = WEBHOOK_PROVIDERS.map((p) => { const at = hookAt.get(p) ?? null; return { provider: p, lastAt: at?.toISOString() ?? null, lastAtPT: at ? fmtPT(at) : null, ageMin: at ? Math.floor((now.getTime() - at.getTime()) / 60_000) : null }; });

  const open = await db.select().from(schema.call).where(and(eq(schema.call.isSeeded, false), inArray(schema.call.status, ACTIVE_STATUSES)));
  const staleCalls = open.filter((c) => isStale(c, settings, now)).length; const activeCalls = open.length - staleCalls;
  const since = new Date(now.getTime() - 24 * 3600_000);
  const [callErr] = await db.select({ failed: dsql<number>`count(*) filter (where ${schema.call.outcome} = 'failed')::int`, timedOut: dsql<number>`count(*) filter (where ${schema.call.outcome} = 'timed_out')::int` }).from(schema.call).where(and(eq(schema.call.isSeeded, false), gte(schema.call.createdAt, since)));
  const [smsErr] = await db.select({ n: count() }).from(schema.sms).where(and(inArray(schema.sms.status, ["failed", "undelivered"]), gte(schema.sms.createdAt, since)));
  const [cronErr] = await db.select({ n: count() }).from(schema.cronRun).where(and(eq(schema.cronRun.ok, false), gte(schema.cronRun.startedAt, since)));

  const runs = await db.selectDistinctOn([schema.cronRun.name], { name: schema.cronRun.name, startedAt: schema.cronRun.startedAt, finishedAt: schema.cronRun.finishedAt, ok: schema.cronRun.ok, counts: schema.cronRun.counts, error: schema.cronRun.error })
    .from(schema.cronRun).orderBy(schema.cronRun.name, desc(schema.cronRun.startedAt));
  const runBy = new Map(runs.map((r) => [r.name, r]));
  const cron = CRON_NAMES.map((n) => { const r = runBy.get(n); return { name: n, lastStartedAt: r?.startedAt.toISOString() ?? null, lastStartedAtPT: r ? fmtPT(r.startedAt) : null, ageMin: r ? Math.floor((now.getTime() - r.startedAt.getTime()) / 60_000) : null, ok: r?.ok ?? null, counts: r?.counts ?? null, error: r?.error ?? null }; });

  const alerts: { code: string; message: string }[] = [];
  const latestCallHook = [hookAt.get("twilio-voice"), hookAt.get("elevenlabs")].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0];
  const silentMin = latestCallHook ? Math.floor((now.getTime() - latestCallHook.getTime()) / 60_000) : null;
  if (activeCalls > 0 && (silentMin == null || silentMin > WEBHOOK_SILENCE_MIN)) alerts.push({ code: "webhook_silent", message: `No Twilio or ElevenLabs webhook for ${silentMin == null ? "ever" : `${silentMin} min`} while ${activeCalls} call(s) are active` });
  // Calls were placed long enough ago for the post-call webhook to have fired, but ElevenLabs never delivered one: webhook not registered, wrong URL or wrong secret.
  if (!hookAt.has("elevenlabs")) {
    const [placed] = await db.select({ n: count() }).from(schema.call).where(and(eq(schema.call.isSeeded, false), dsql`${schema.call.elevenConversationId} is not null`, lt(schema.call.createdAt, new Date(now.getTime() - WEBHOOK_SILENCE_MIN * 60_000))));
    if (placed.n > 0) alerts.push({ code: "no_elevenlabs_webhook", message: "No ElevenLabs post-call webhook seen yet although calls were placed. Check the webhook in ElevenLabs (URL and signing secret) or run agents:sync." });
  }
  if (staleCalls > 0) alerts.push({ code: "stale_calls", message: `${staleCalls} stale call(s) waiting for the reconciler` });
  const credits = creditView(settings.elevenCredits, now);
  if (credits.state === "critical") alerts.push({ code: "eleven_credits", message: "ElevenLabs credits are used up. Calls will fail until you top up." });
  else if (credits.state === "warn") alerts.push({ code: "eleven_credits_low", message: `ElevenLabs credits are ${credits.pct}% used${credits.resetPT ? `, reset ${credits.resetPT}` : ""}.` });
  const disp = cron.find((c) => c.name === "dispatch");
  if (env.dialerEnabled && settings.killSwitch === false && disp && (disp.ageMin == null || disp.ageMin > 5)) alerts.push({ code: "dispatcher_not_running", message: "Dialer is on but the dispatcher has not run in the last 5 minutes" });
  for (const c of cron) if (c.ok === false) alerts.push({ code: "cron_failed", message: `Last ${c.name} run failed` });

  return {
    generatedAt: now.toISOString(), mode: effectiveMode(settings), killSwitch: settings.killSwitch, dialerEnabled: env.dialerEnabled,
    webhooks, silenceThresholdMin: WEBHOOK_SILENCE_MIN, calls: { active: activeCalls, stale: staleCalls },
    errors24h: { callsFailed: callErr.failed, callsTimedOut: callErr.timedOut, smsFailed: smsErr.n, cronFailed: cronErr.n, total: callErr.failed + callErr.timedOut + smsErr.n + cronErr.n },
    cron, alerts, credits, ok: alerts.length === 0,
  };
}

// ---------- QA dashboard (spec 11 phase 2) ----------
const passCount = (key: string) => dsql<number>`count(*) filter (where (${schema.call.qaChecks}->${key}->>'pass')::boolean = true)::int`;
/** Pass rate per guardrail by variant and agent version, plus the failing calls (evidence masked). Seeded calls excluded unless asked. */
export async function qaDashboard(s: Session, f: { from?: Date; to?: Date; includeSeeded?: boolean; failureLimit?: number } = {}) {
  guard(s, "qa_view");
  const where = and(dsql`${schema.call.qaChecks} is not null`, f.includeSeeded ? undefined : eq(schema.call.isSeeded, false), f.from ? gte(schema.call.createdAt, f.from) : undefined, f.to ? lte(schema.call.createdAt, f.to) : undefined);
  const rows = await db.select({
    variant: schema.call.variant, version: schema.agentVersion.version, agentVersionId: schema.call.agentVersionId, total: dsql<number>`count(*)::int`,
    max_two_pushes: passCount("max_two_pushes"), no_rates_quoted: passCount("no_rates_quoted"), identified_as_ai: passCount("identified_as_ai"), banned_words_absent: passCount("banned_words_absent"),
  }).from(schema.call).leftJoin(schema.agentVersion, eq(schema.agentVersion.id, schema.call.agentVersionId)).where(where)
    .groupBy(schema.call.variant, schema.agentVersion.version, schema.call.agentVersionId).orderBy(schema.call.variant, schema.agentVersion.version);
  const groups = rows.map((r) => ({
    variant: r.variant, agentVersion: r.version ?? "unknown", agentVersionId: r.agentVersionId, total: r.total,
    guardrails: Object.fromEntries(QA_KEYS.map((k) => [k, { pass: r[k], fail: r.total - r[k], rate: r.total ? Math.round((r[k] / r.total) * 1000) / 10 : null }])) as Record<(typeof QA_KEYS)[number], { pass: number; fail: number; rate: number | null }>,
  }));
  const failing = await db.select({ c: schema.call, v: schema.agentVersion.version }).from(schema.call).leftJoin(schema.agentVersion, eq(schema.agentVersion.id, schema.call.agentVersionId))
    .where(and(where, QA_FAIL)).orderBy(desc(schema.call.createdAt)).limit(Math.min(f.failureLimit ?? 50, 200));
  const failures = failing.map(({ c, v }) => {
    const q = c.qaChecks as QaChecks;
    return { callId: c.id, href: `/calls/${c.id}`, whenPT: fmtPT(c.createdAt), variant: c.variant, agentVersion: v ?? "unknown", failed: QA_KEYS.filter((k) => q[k] && !q[k].pass).map((k) => ({ check: k, evidence: maskPhonesInText(q[k].evidence) })) };
  });
  return { groups, failures, totalGraded: groups.reduce((a, g) => a + g.total, 0) };
}

// ---------- audit log viewer (admin) ----------
export async function auditLogView(s: Session, f: { limit?: number; action?: string } = {}) {
  guard(s, "audit_view");
  const rows = await db.select().from(schema.auditLog).where(f.action ? eq(schema.auditLog.action, f.action) : undefined).orderBy(desc(schema.auditLog.at)).limit(Math.min(f.limit ?? 100, 500));
  return rows.map((r) => ({ id: r.id, actor: r.actor, action: r.action, entity: r.entity, before: maskDeep(r.before), after: maskDeep(r.after), atPT: fmtPT(r.at, "yyyy-MM-dd HH:mm:ss") }));
}

// ---------- read helpers so pages need no direct db access ----------
export async function listAvailabilityRules(s: Session) {
  guard(s, "view");
  const rows = await db.select().from(schema.availability).orderBy(asc(schema.availability.weekday), asc(schema.availability.date), asc(schema.availability.start));
  return rows.map((r) => ({ id: r.id, weekday: r.weekday, date: r.date, start: r.start, end: r.end, type: r.type, note: r.note }));
}
/** True when the lead's number is on the internal DNC list. */
export async function leadOnDnc(s: Session, leadId: string): Promise<boolean> {
  guard(s, "view");
  const [r] = await db.select({ d: DNC_EXISTS.mapWith(Boolean) }).from(schema.lead).where(eq(schema.lead.id, leadId));
  return r?.d ?? false;
}
export async function listCampaignsView(s: Session) {
  guard(s, "view");
  const { listCampaigns } = await import("./campaigns");
  return listCampaigns();
}

// ---------- app shell (sidebar counts, header chips, banners) ----------
/** Cheap counts for the sidebar plus the state the header and banners need. Seeded and call-me demo rows are left out. */
export async function shellView(s: Session, now = new Date()) {
  guard(s, "view");
  const settings = await getSettings();
  const [calls, upcoming, leads, toMake, campaigns, dncN, qaFail, smsHeld, cbDue] = await Promise.all([
    db.select({ n: count() }).from(schema.call).where(eq(schema.call.isSeeded, false)),
    db.select({ n: count() }).from(schema.booking).where(and(gte(schema.booking.startAt, now), inArray(schema.booking.status, ["booked", "confirmed", "moved"]))),
    db.select({ n: count() }).from(schema.lead).where(REAL_LEAD),
    db.select({ n: count() }).from(schema.campaignLead).innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignLead.campaignId)).where(and(eq(schema.campaign.status, "running"), eq(schema.campaignLead.state, "pending"))),
    db.select({ n: count() }).from(schema.campaign).where(inArray(schema.campaign.status, ["draft", "running", "paused"])),
    db.select({ n: count() }).from(schema.dnc),
    db.select({ n: count() }).from(schema.call).where(and(eq(schema.call.isSeeded, false), QA_FAIL)),
    db.select({ n: count() }).from(schema.sms).where(and(eq(schema.sms.direction, "out"), eq(schema.sms.status, "logged_only"))),
    db.select({ n: count() }).from(schema.lead).where(and(REAL_LEAD, eq(schema.lead.status, "callback"), eq(schema.lead.suppressed, false), lte(schema.lead.nextCallAt, now))),
  ]);
  return {
    counts: { calls: calls[0].n, calendar: upcoming[0].n, leads: leads[0].n, queue: toMake[0].n, campaigns: campaigns[0].n, dnc: dncN[0].n, qaFailing: qaFail[0].n },
    mode: effectiveMode(settings), killSwitch: settings.killSwitch, smsEnabled: settings.smsEnabled, smsHeld: smsHeld[0].n, callbacksDue: cbDue[0].n, credits: creditState(settings.elevenCredits, now),
  };
}
