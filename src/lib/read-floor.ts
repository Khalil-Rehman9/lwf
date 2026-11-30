/**
 * Floor read models (redesign phase 5). Everything is masked: no full phone numbers leave this module.
 * `floorView` = the old `floorSnapshot` contract (kept for /api/floor clients) plus the redesign's extra blocks.
 */
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql as dsql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { floorSnapshot } from "./queries";
import { getSettings, envFlags, type Settings } from "./settings";
import { evaluateGates, GATE } from "./gates";
import { pickVariant } from "./dispatcher";
import { holidayRows } from "./holidays";
import { ACTIVE_STATUSES, isStale } from "./calls";
import { furthestStep, type StepTurn } from "./steps";
import { nextStep } from "./next-step";
import { ptParts, ptToUtc, PT } from "./time";
import { datePT, weekdayInitialPT } from "./format-pt";
import { maskPhone } from "./mask";
import { maskPhonesInText } from "./util";
import { formatInTimeZone } from "date-fns-tz";
import { busySummary } from "./provider-busy";

const DAY = 86_400_000;
/** Fallback call length (seconds) for queue ETAs when no call ended in the last 7 days. */
export const DEFAULT_CALL_SEC = 90;
/** Gates the queue preview skips: global ones (kill switch, mode, dialer, window, capacity). The rest are lead-level and run exactly as in the dispatcher. */
const GLOBAL_GATES = [GATE.killSwitch, GATE.mode, GATE.dialer, GATE.window, GATE.capacity];

// ---------- pure helpers (tested) ----------

export { ordinal } from "./floor-format";

/**
 * When the dispatcher can next dial: now while calling hours are open, else the next opening on a non-holiday day.
 * PT dates; `holidays` = "yyyy-MM-dd" set. Returns null if nothing opens in the next 14 days.
 */
export function nextDialStart(now: Date, w: { startHour: number; endHour: number }, holidays: Set<string>): Date | null {
  for (let i = 0; i < 14; i++) {
    const date = datePT(now.getTime() + i * DAY);
    if (holidays.has(date)) continue;
    const open = ptToUtc(date, `${String(w.startHour).padStart(2, "0")}:00`);
    const close = ptToUtc(date, w.endHour >= 24 ? "23:59" : `${String(w.endHour).padStart(2, "0")}:00`);
    if (now < open) return open;
    if (now < close) return now;
  }
  return null;
}

/** Queue ETA: start + position / max concurrent lines × average call length. `position` is 1-based. */
export const queueEta = (start: Date, position: number, maxConcurrent: number, avgCallSec: number) =>
  new Date(start.getTime() + Math.round((position / Math.max(1, maxConcurrent)) * avgCallSec) * 1000);

/** Callback slot chips: 4 times from `from` (or now, whichever is later), on the quarter hour, 30 min apart, inside calling hours (PT). */
export function callbackSlots(from: Date | null, now: Date, w: { startHour: number; endHour: number }, holidays: Set<string> = new Set(), n = 4): Date[] {
  const out: Date[] = [];
  let t = new Date(Math.max(now.getTime() + 15 * 60_000, from?.getTime() ?? 0));
  t = new Date(Math.ceil(t.getTime() / (15 * 60_000)) * 15 * 60_000);
  for (let guard = 0; out.length < n && guard < 400; guard++) {
    const start = nextDialStart(t, w, holidays);
    if (!start) break;
    if (start.getTime() !== t.getTime()) { t = start; continue; }
    out.push(t); t = new Date(t.getTime() + 30 * 60_000);
  }
  return out;
}

export type SystemState = "ok" | "warn" | "off";
export type SystemItem = { key: "phone" | "agent" | "calendar" | "leads" | "sms"; label: string; state: SystemState; note: string; lastAt: string | null };
type SystemInput = {
  now: Date; lastTwilio: Date | null; lastEleven: Date | null; lastBooking: Date | null; lastImport: Date | null;
  activeLines: number; maxConcurrent: number; staleCalls: number; liveCallsNow: number; failedToday: number;
  smsEnabled: boolean; tenDlcApproved: boolean; smsHeld: number; smsFailed24h: number; mock: boolean;
};
const ago = (now: Date, at: Date | null) => {
  if (!at) return "no signal yet";
  const m = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (m < 1) return "just now"; if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60); if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
};
/** The 5 System items. No latency is measured; each shows when Reconnect last heard from it. */
export function systemItems(x: SystemInput): SystemItem[] {
  const silent = (at: Date | null) => x.liveCallsNow > 0 && (!at || x.now.getTime() - at.getTime() > 10 * 60_000);
  const phoneLast = x.lastTwilio;
  const voiceLast = x.lastEleven;
  return [
    { key: "phone", label: "Phone lines", lastAt: phoneLast?.toISOString() ?? null,
      state: x.staleCalls > 0 || silent(phoneLast) && silent(voiceLast) ? "warn" : "ok",
      note: `${x.activeLines} of ${x.maxConcurrent} in use · last signal ${ago(x.now, phoneLast ?? voiceLast)}${x.staleCalls ? ` · ${x.staleCalls} stale` : ""}${x.mock ? " · mock" : ""}` },
    { key: "agent", label: "Voice agent", lastAt: voiceLast?.toISOString() ?? null,
      state: silent(phoneLast) && silent(voiceLast) ? "warn" : "ok", // the agent reports only when a call ends, so a long call alone is not silence
      note: `last call report ${ago(x.now, voiceLast)}${x.failedToday ? ` · ${x.failedToday} failed today` : ""}${x.mock ? " · mock" : ""}` },
    { key: "calendar", label: "Tal's calendar", lastAt: x.lastBooking?.toISOString() ?? null, state: "ok",
      note: `kept in Reconnect · last booking ${ago(x.now, x.lastBooking)}` },
    { key: "leads", label: "Lead sync", lastAt: x.lastImport?.toISOString() ?? null, state: "ok",
      note: x.lastImport ? `last upload ${ago(x.now, x.lastImport)}` : "no upload yet" },
    { key: "sms", label: "Text messages", lastAt: null,
      state: !x.smsEnabled ? "off" : x.smsFailed24h > 0 ? "warn" : "ok",
      note: !x.smsEnabled ? `${x.smsHeld} queued · ${x.tenDlcApproved ? "sending is off" : "10DLC registration pending"}` : x.smsFailed24h > 0 ? `${x.smsFailed24h} failed in 24 h` : "sending" },
  ];
}

// ---------- queue preview ----------
export type QueueItem = {
  leadId: string; campaignId: string; campaign: string; name: string; city: string; zip: string;
  variant: "A" | "B"; tryNo: number; position: number; etaAt: string | null; callback: boolean;
};
export type QueuePreview = { items: QueueItem[]; eligible: number; pending: number; avgCallSec: number; maxConcurrent: number; startAt: string | null; paused: "kill_switch" | "dialer_off" | "paused" | null };

/** Average length (s) of calls that ended in the last 7 days, dial to hang-up (an unanswered dial also holds a line). */
export async function avgCallSec(now: Date): Promise<number> {
  const [r] = await db.select({ a: dsql<number | null>`avg(extract(epoch from (${schema.call.endedAt} - coalesce(${schema.call.startedAt}, ${schema.call.createdAt}))))::float` })
    .from(schema.call).where(and(eq(schema.call.isSeeded, false), eq(schema.call.status, "ended"), isNotNull(schema.call.endedAt), gte(schema.call.createdAt, new Date(now.getTime() - 7 * DAY))));
  const a = r?.a == null ? null : Number(r.a);
  return a && Number.isFinite(a) && a > 0 ? Math.min(1200, Math.max(20, Math.round(a))) : DEFAULT_CALL_SEC;
}

/**
 * The next `n` leads the dispatcher would dial, in its order (due callbacks first, then FIFO) and with its lead-level gates
 * (DNC, suppressed, consent in LIVE, busy, attempts/cooldown, landline + script A). Global gates (kill switch, window, capacity) only move the ETA.
 */
export async function queuePreview(s: Session, n = 24, now = new Date(), settings?: Settings): Promise<QueuePreview> {
  guard(s, "view");
  const st = settings ?? await getSettings(); const env = envFlags();
  const mode = st.mode === "live" && env.outboundLive ? "live" : "test";
  const cooldownCut = new Date(now.getTime() - st.cooldownHours * 3600_000);
  const [pending] = await db.select({ n: count() }).from(schema.campaignLead).innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignLead.campaignId)).where(and(eq(schema.campaign.status, "running"), eq(schema.campaignLead.state, "pending")));
  const rows = await db.select({ cl: schema.campaignLead, campaign: schema.campaign, lead: schema.lead }).from(schema.campaignLead)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignLead.campaignId)).innerJoin(schema.lead, eq(schema.lead.id, schema.campaignLead.leadId))
    .where(and(eq(schema.campaign.status, "running"), eq(schema.campaignLead.state, "pending"),
      or(isNull(schema.lead.nextCallAt), lte(schema.lead.nextCallAt, now)),
      or(isNull(schema.lead.lastCalledAt), lte(schema.lead.lastCalledAt, cooldownCut), dsql`${schema.lead.nextCallAt} is not null`)))
    .orderBy(desc(dsql`${schema.lead.nextCallAt} is not null`), asc(schema.lead.nextCallAt), asc(schema.lead.createdAt), asc(schema.lead.id)).limit(200);
  const phones = [...new Set(rows.map((r) => r.lead.phoneE164))];
  const leadIds = rows.map((r) => r.lead.id);
  const [dncRows, busyRows, hol] = await Promise.all([
    phones.length ? db.select({ p: schema.dnc.phoneE164 }).from(schema.dnc).where(inArray(schema.dnc.phoneE164, phones)) : Promise.resolve([]),
    leadIds.length ? db.select({ id: schema.call.leadId }).from(schema.call).where(and(inArray(schema.call.leadId, leadIds), inArray(schema.call.status, ACTIVE_STATUSES))) : Promise.resolve([]),
    holidayRows(datePT(now), null),
  ]);
  const dnc = new Set(dncRows.map((r) => r.p)); const busy = new Set(busyRows.map((r) => r.id));
  const ok = rows.filter(({ cl, campaign, lead }) => {
    const variant = pickVariant(campaign.variantMode, lead.id, cl.attemptNo);
    return evaluateGates({
      now, source: "campaign", variant, killSwitch: false, effectiveMode: mode, testNumbers: st.testNumbers, dialerEnabled: true,
      window: { startHour: 0, endHour: 24 }, holidays: new Set(),
      lead: { id: lead.id, phoneE164: lead.phoneE164, phoneType: lead.phoneType, suppressed: lead.suppressed, consent: lead.consent, attempts: lead.attempts, lastCalledAt: lead.lastCalledAt, status: lead.status },
      dnc: dnc.has(lead.phoneE164), activeCallForLead: busy.has(lead.id), campaign: { maxAttempts: campaign.maxAttemptsPerLead, cellOnly: campaign.cellOnly },
      isCallbackDue: lead.status === "callback" && !!lead.nextCallAt && lead.nextCallAt <= now, cooldownHours: st.cooldownHours,
      minutesUsedMonth: 0, minutesCap: 1, activeLines: 0, maxConcurrent: 1,
    }, { skip: GLOBAL_GATES }).ok;
  });
  const paused = st.killSwitch !== false ? "kill_switch" as const : !env.dialerEnabled ? "dialer_off" as const : st.dialerPaused ? "paused" as const : null;
  const start = paused ? null : nextDialStart(now, { startHour: st.windowStartHour, endHour: st.windowEndHour }, new Set(hol.map((h) => h.date)));
  const avg = await avgCallSec(now);
  // A lead in two running campaigns (e.g. a Bulk call that overlaps a ZIP campaign) is dialed once: show it once, at its first place.
  const seen = new Set<string>(); const once = ok.filter((r) => (seen.has(r.lead.id) ? false : (seen.add(r.lead.id), true)));
  const items = once.slice(0, n).map(({ cl, campaign, lead }, i) => ({
    leadId: lead.id, campaignId: campaign.id, campaign: campaign.name, name: lead.ownerNames, city: lead.city, zip: lead.zip,
    variant: pickVariant(campaign.variantMode, lead.id, cl.attemptNo), tryNo: lead.attempts + 1, position: i + 1,
    etaAt: start ? queueEta(start, i + 1, st.maxConcurrent, avg).toISOString() : null, callback: !!lead.nextCallAt,
  }));
  return { items, eligible: once.length, pending: pending.n, avgCallSec: avg, maxConcurrent: st.maxConcurrent, startAt: start?.toISOString() ?? null, paused };
}

// ---------- aggregates ----------
/** Ended calls per PT hour today, covering calling hours (and any hour that had calls). */
export async function callsPerHourToday(s: Session, now = new Date(), w?: { startHour: number; endHour: number }) {
  guard(s, "view");
  const win: { startHour: number; endHour: number } = w ?? await getSettings().then((x) => ({ startHour: x.windowStartHour, endHour: x.windowEndHour }));
  const today = ptToUtc(ptParts(now).date, "00:00");
  const rows = await db.select({ h: dsql<number>`extract(hour from ${schema.call.createdAt} at time zone ${PT})::int`, n: count() }).from(schema.call)
    .where(and(eq(schema.call.isSeeded, false), eq(schema.call.status, "ended"), gte(schema.call.createdAt, today))).groupBy(dsql`1`);
  const by = new Map(rows.map((r) => [Number(r.h), r.n]));
  const hours = [...by.keys()];
  const from = Math.min(win.startHour, ...hours); const to = Math.max(win.endHour - 1, ...hours);
  const out: { hour: number; label: string; n: number }[] = [];
  for (let h = from; h <= to; h++) out.push({ hour: h, label: `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? "AM" : "PM"}`, n: by.get(h) ?? 0 });
  return out;
}

/** Calls booked with Tal per PT day, last 7 days (today last). */
export async function bookedLast7Days(s: Session, now = new Date()) {
  guard(s, "view");
  const from = ptToUtc(datePT(now.getTime() - 6 * DAY), "00:00");
  const rows = await db.select({ d: dsql<string>`to_char(${schema.call.createdAt} at time zone ${PT}, 'YYYY-MM-DD')`, n: count() }).from(schema.call)
    .where(and(eq(schema.call.isSeeded, false), eq(schema.call.outcome, "booked"), gte(schema.call.createdAt, from))).groupBy(dsql`1`);
  const by = new Map(rows.map((r) => [r.d, r.n]));
  return Array.from({ length: 7 }, (_, i) => { const t = now.getTime() - (6 - i) * DAY; const d = datePT(t); return { date: d, initial: weekdayInitialPT(t), label: formatInTimeZone(new Date(t), PT, "EEE MMM d"), n: by.get(d) ?? 0 }; });
}

/** System drawer: Phone lines, Voice agent, Tal's calendar, Lead sync, Text messages, each with the time of the last signal. Any signed-in role. */
export async function floorSystem(s: Session, now = new Date(), settings?: Settings) {
  guard(s, "view");
  const st = settings ?? await getSettings(); const env = envFlags();
  const since = new Date(now.getTime() - DAY);
  const today = ptToUtc(ptParts(now).date, "00:00");
  const [hooks, open, lastBooking, lastImport, held, smsFailed, failedToday] = await Promise.all([
    db.select({ provider: schema.webhookEvent.provider, at: dsql<string>`max(${schema.webhookEvent.receivedAt})` }).from(schema.webhookEvent).groupBy(schema.webhookEvent.provider),
    db.select({ status: schema.call.status, createdAt: schema.call.createdAt, startedAt: schema.call.startedAt, answeredAt: schema.call.answeredAt }).from(schema.call).where(and(eq(schema.call.isSeeded, false), inArray(schema.call.status, ACTIVE_STATUSES))),
    db.select({ at: dsql<string | null>`max(${schema.booking.createdAt})` }).from(schema.booking),
    db.select({ at: dsql<string | null>`max(${schema.importBatch.createdAt})` }).from(schema.importBatch),
    db.select({ n: count() }).from(schema.sms).where(and(eq(schema.sms.direction, "out"), inArray(schema.sms.status, ["logged_only", "queued"]))),
    db.select({ n: count() }).from(schema.sms).where(and(inArray(schema.sms.status, ["failed", "undelivered"]), gte(schema.sms.createdAt, since))),
    db.select({ n: count() }).from(schema.call).where(and(eq(schema.call.isSeeded, false), eq(schema.call.outcome, "failed"), gte(schema.call.createdAt, today))),
  ]);
  const at = (v: string | null | undefined) => (v ? new Date(v) : null);
  const hook = new Map(hooks.map((h) => [h.provider, at(h.at)]));
  const stale = open.filter((c) => isStale(c, st, now)).length;
  const items = systemItems({
    now, lastTwilio: hook.get("twilio-voice") ?? null, lastEleven: hook.get("elevenlabs") ?? null, lastBooking: at(lastBooking[0]?.at), lastImport: at(lastImport[0]?.at),
    activeLines: open.length - stale, maxConcurrent: st.maxConcurrent, staleCalls: stale, liveCallsNow: open.length - stale, failedToday: failedToday[0].n,
    smsEnabled: st.smsEnabled, tenDlcApproved: st.smsReadiness?.tenDlcApproved === true, smsHeld: held[0].n, smsFailed24h: smsFailed[0].n, mock: env.mock,
  });
  return { items, ok: items.every((i) => i.state !== "warn"), issues: items.filter((i) => i.state === "warn").length, checkedAt: now.toISOString(), smsHeld: held[0].n };
}

// ---------- the whole Floor ----------
type Analysis = Record<string, unknown> | null;
const text = (a: Analysis, k: string) => (a && typeof a[k] === "string" && (a[k] as string).trim() ? maskPhonesInText((a[k] as string).trim()) : null);

export type LiveTile = { kind: "live"; key: string; callId: string; /** End was pressed; waiting for the provider to report the hang-up. */ ending: boolean; leadId: string; name: string; city: string; status: string; stale: boolean; elapsedSec: number; step: number; variant: string; campaign: string | null; line: number | null; dialed: string; startedAt: string };
export type DoneTile = { kind: "done"; key: string; callId: string; leadId: string; name: string; city: string; outcome: string | null; step: number; lengthSec: number | null; variant: string; at: string; summary: string | null; hasRecording: boolean; next: string };
export type QueuedTile = { kind: "queued"; key: string } & QueueItem;
export type FloorTile = LiveTile | DoneTile | QueuedTile;
export type BookedItem = { id: string; leadId: string | null; callId: string | null; name: string; city: string | null; startAt: string; createdAt: string; status: string; variant: string | null; summary: string | null };
export type CallbackItem = { leadId: string; name: string; city: string; nextCallAt: string | null; askedAt: string | null; lastCallId: string | null; lastLengthSec: number | null; note: string | null; said: string | null; phone: string; tryNo: number; slots: string[] };

/** Max tiles before "+n more in queue" (4 columns × 6 rows, minus the more tile). */
export const TILE_CAP = 23;

export async function floorView(s: Session, now = new Date()) {
  guard(s, "view");
  const settings = await getSettings(); const env = envFlags();
  const snap = await floorSnapshot(s, now);
  const today = ptToUtc(ptParts(now).date, "00:00");
  const win = { startHour: settings.windowStartHour, endHour: settings.windowEndHour };

  const [queue, byHour, booked7, system, campaigns, doneRows, hol] = await Promise.all([
    queuePreview(s, TILE_CAP, now, settings), callsPerHourToday(s, now, win), bookedLast7Days(s, now), floorSystem(s, now, settings),
    db.select({ name: schema.campaign.name }).from(schema.campaign).where(eq(schema.campaign.status, "running")).orderBy(asc(schema.campaign.createdAt)),
    db.select({ c: schema.call, l: schema.lead }).from(schema.call).innerJoin(schema.lead, eq(schema.lead.id, schema.call.leadId))
      .where(and(eq(schema.call.isSeeded, false), eq(schema.call.status, "ended"), gte(schema.call.createdAt, today))).orderBy(desc(schema.call.createdAt)).limit(60),
    holidayRows(datePT(now), datePT(now)),
  ]);

  // Live tiles: line numbers by start order among calls that hold a line.
  const holding = snap.liveCalls.filter((c) => !c.stale).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const endingRows = snap.liveCalls.length ? await db.select({ id: schema.call.id }).from(schema.call).where(and(inArray(schema.call.id, snap.liveCalls.map((c) => c.id)), eq(schema.call.endedBy, "operator"))) : [];
  const ending = new Set(endingRows.map((r) => r.id));
  const live: LiveTile[] = snap.liveCalls.map((c) => ({
    kind: "live", key: `call:${c.id}`, callId: c.id, ending: ending.has(c.id) && !c.stale, leadId: c.leadId, name: c.leadName, city: c.city, status: c.status, stale: c.stale, elapsedSec: c.elapsedSec,
    step: c.progressStep, variant: c.variant, campaign: c.campaign, line: c.stale ? null : holding.findIndex((x) => x.id === c.id) + 1, dialed: c.dialed, startedAt: c.startedAt,
  }));
  const liveLeads = new Set(live.map((t) => t.leadId));

  // Done tiles: latest finished call per homeowner today.
  const seen = new Set<string>(); const latest = doneRows.filter(({ l }) => (liveLeads.has(l.id) || seen.has(l.id) ? false : (seen.add(l.id), true)));
  const doneIds = latest.map((r) => r.c.id);
  const [tools, bookings] = doneIds.length ? await Promise.all([
    db.select().from(schema.toolCall).where(inArray(schema.toolCall.callId, doneIds)),
    db.select({ callId: schema.booking.callId, startAt: schema.booking.startAt, status: schema.booking.status }).from(schema.booking).where(inArray(schema.booking.callId, doneIds)),
  ]) : [[], []];
  const done: DoneTile[] = latest.map(({ c, l }) => {
    const tr = Array.isArray(c.transcript) ? (c.transcript as StepTurn[]) : [];
    const a = c.analysis as Analysis;
    return {
      kind: "done", key: `call:${c.id}`, callId: c.id, leadId: l.id, name: l.ownerNames, city: l.city, outcome: c.outcome,
      step: furthestStep(c, tools.filter((t) => t.callId === c.id), tr), lengthSec: c.durationSec, variant: c.variant, at: c.createdAt.toISOString(),
      summary: text(a, "summary"), hasRecording: !!c.recordingUrl,
      next: nextStep({ outcome: c.outcome, status: c.status, booking: bookings.find((b) => b.callId === c.id) ?? null, nextCallAt: l.nextCallAt, leadStatus: l.status, smsHeld: !settings.smsEnabled, now }),
    };
  });

  // Tile budget: live first, then finished (newest first), then the queue; keep at least 8 queued tiles when there is a queue.
  const queued = queue.items.filter((q) => !liveLeads.has(q.leadId) && !seen.has(q.leadId));
  const room = Math.max(0, TILE_CAP - live.length);
  const qn = Math.min(queued.length, Math.max(Math.min(8, room), room - done.length));
  const dn = Math.min(done.length, room - qn);
  const tiles: FloorTile[] = [...live, ...done.slice(0, dn), ...queued.slice(0, qn).map((q) => ({ kind: "queued" as const, key: `lead:${q.leadId}`, ...q }))];
  const moreInQueue = Math.max(0, queue.pending - qn);

  // Booked with Tal this week (Mon–Sun PT).
  const wd = ptParts(now).weekday; const monday = ptToUtc(datePT(now.getTime() - ((wd + 6) % 7) * DAY), "00:00");
  const weekEnd = new Date(monday.getTime() + 7 * DAY + 2 * 3600_000); // DST-safe upper bound; filtered by PT date below
  const bk = await db.select({ b: schema.booking, l: schema.lead, c: schema.call }).from(schema.booking).leftJoin(schema.lead, eq(schema.lead.id, schema.booking.leadId)).leftJoin(schema.call, eq(schema.call.id, schema.booking.callId))
    .where(and(gte(schema.booking.startAt, monday), lt(schema.booking.startAt, weekEnd), inArray(schema.booking.status, ["booked", "confirmed", "moved", "done"]))).orderBy(asc(schema.booking.startAt));
  const weekDates = new Set(Array.from({ length: 7 }, (_, i) => datePT(monday.getTime() + i * DAY + 12 * 3600_000)));
  const rank = (st: string) => (st === "booked" || st === "moved" ? 0 : st === "confirmed" ? 1 : 2);
  const booked: BookedItem[] = bk.filter(({ b }) => weekDates.has(datePT(b.startAt)))
    .map(({ b, l, c }) => ({ id: b.id, leadId: l?.id ?? null, callId: c?.id ?? null, name: l?.ownerNames ?? "Manual booking", city: l?.city ?? null, startAt: b.startAt.toISOString(), createdAt: b.createdAt.toISOString(), status: b.status, variant: c?.variant ?? null, summary: text(c?.analysis as Analysis ?? null, "summary") }))
    .sort((a, b) => rank(a.status) - rank(b.status) || (rank(a.status) === 2 ? b.startAt.localeCompare(a.startAt) : a.startAt.localeCompare(b.startAt)));

  // Asked for a call back: what they said and when, from their latest call.
  const cbLeads = snap.callbacks.map((c) => c.leadId);
  const cbCalls = cbLeads.length ? await db.selectDistinctOn([schema.call.leadId], { c: schema.call }).from(schema.call).where(and(inArray(schema.call.leadId, cbLeads), eq(schema.call.isSeeded, false))).orderBy(schema.call.leadId, desc(schema.call.createdAt)) : [];
  const cbLeadRows = cbLeads.length ? await db.select({ id: schema.lead.id, p: schema.lead.phoneE164, attempts: schema.lead.attempts }).from(schema.lead).where(inArray(schema.lead.id, cbLeads)) : [];
  const callbacks: CallbackItem[] = snap.callbacks.map((cb) => {
    const c = cbCalls.find((x) => x.c.leadId === cb.leadId)?.c; const l = cbLeadRows.find((x) => x.id === cb.leadId);
    const a = (c?.analysis ?? null) as Analysis;
    const tr = Array.isArray(c?.transcript) ? (c!.transcript as StepTurn[]) : [];
    const said = [...tr].reverse().find((t) => t.role === "user")?.message ?? null;
    return { leadId: cb.leadId, name: cb.name, city: cb.city, nextCallAt: cb.nextCallAt, askedAt: c?.createdAt.toISOString() ?? null, lastCallId: c?.id ?? null, lastLengthSec: c?.durationSec ?? null,
      note: text(a, "callback_note") ?? text(a, "summary"), said: said ? maskPhonesInText(said) : null, phone: maskPhone(l?.p), tryNo: (l?.attempts ?? 0) + 1,
      slots: callbackSlots(cb.nextCallAt ? new Date(cb.nextCallAt) : null, now, win).map((d) => d.toISOString()) };
  }).sort((a, b) => (a.nextCallAt ?? "9").localeCompare(b.nextCallAt ?? "9"));
  const nextCb = callbacks.find((c) => c.nextCallAt && c.nextCallAt > now.toISOString()) ?? callbacks[0] ?? null;

  const holiday = hol.length > 0;
  const opensAt = nextDialStart(now, win, new Set(hol.map((h) => h.date)));
  const windowOpen = !!opensAt && opensAt.getTime() === now.getTime();
  const [smsQueued] = await db.select({ n: count() }).from(schema.sms).where(and(eq(schema.sms.direction, "out"), inArray(schema.sms.status, ["logged_only", "queued"])));
  const dialer = settings.killSwitch !== false ? "kill_switch" : !env.dialerEnabled ? "off" : settings.dialerPaused ? "paused" : "running";

  return {
    ...snap,
    dialer: dialer as "kill_switch" | "off" | "paused" | "running",
    window: { open: windowOpen, holiday, startHour: win.startHour, endHour: win.endHour, opensAt: opensAt?.toISOString() ?? null },
    campaigns: campaigns.map((c) => c.name),
    sms: { enabled: settings.smsEnabled, queued: smsQueued.n },
    kpi: {
      talking: live.filter((t) => t.status === "in_progress" && !t.stale).length,
      done: byHour.reduce((a, h) => a + h.n, 0), byHour,
      callbacks: callbacks.length, nextCallback: nextCb ? { at: nextCb.nextCallAt, askedAt: nextCb.askedAt } : null,
      booked7: booked7.reduce((a, d) => a + d.n, 0), booked7Days: booked7,
      upNext: queue.pending, eligible: queue.eligible,
    },
    queue: { avgCallSec: queue.avgCallSec, maxConcurrent: queue.maxConcurrent, startAt: queue.startAt, paused: queue.paused },
    /** Lines in use of the system limit, and provider "busy" refusals in the last 24 h (Bulk call capacity, see lib/capacity.ts). */
    capacity: { maxLines: settings.maxConcurrent, providerBusy24h: busySummary(settings.providerBusy, now).count },
    tiles, moreInQueue, booked, callbackList: callbacks, system,
  };
}
export type FloorView = Awaited<ReturnType<typeof floorView>>;
