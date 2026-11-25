/**
 * Calls to make (/queue): pending campaign leads in the order the dispatcher will dial them, with state and an estimated next call time.
 * Self-contained on purpose (phase 7). Phase 5 (Floor) has its own queue preview; the two can be merged later.
 * Ordering and gates follow lib/dispatcher.ts runDispatch + lib/gates.ts; times are estimates (marked `estimate`).
 */
import { and, asc, desc, eq, gte, inArray, isNotNull, sql as dsql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { getSettings, envFlags, effectiveMode } from "./settings";
import { evaluateGates, GATE, type SkipReason } from "./gates";
import { pickVariant } from "./dispatcher";
import { holidayRows } from "./holidays";
import { ptParts, ptToUtc } from "./time";
import { datePT } from "./format-pt";

export type QueueState = "ready" | "callback" | "retry" | "cooldown" | "blocked";
export type QueueInput = {
  leadId: string; campaignId: string; name: string; city: string; zip: string; campaign: string; variantMode: "A" | "B" | "AB_alternate";
  attemptNo: number; maxAttempts: number; cellOnly: boolean; leadCreatedAt: Date;
  lead: { phoneE164: string; phoneType: "cell" | "landline" | "unknown"; suppressed: boolean; consent: boolean; attempts: number; status: typeof schema.lead.$inferSelect["status"]; lastCalledAt: Date | null; nextCallAt: Date | null };
  dnc: boolean; last: { outcome: string | null; at: Date } | null;
};
export type QueueCtx = {
  now: Date; cooldownHours: number; lines: number; slotMin: number; windowStartHour: number; windowEndHour: number; holidays: Set<string>;
  mode: "test" | "live"; paused: boolean;
};
export type QueueRow = Omit<QueueInput, "lead" | "dnc" | "leadCreatedAt"> & {
  pos: number; tryNo: number; variant: "A" | "B"; state: QueueState; blockReason: SkipReason | null; eligibleAt: Date | null; eta: Date | null; estimate: boolean; paused: boolean;
};

const MIN = 60_000;
/** Start of the calling window on the PT day of `t`, or the next open day when `t` is past it. */
export function clampToWindow(t: Date, c: Pick<QueueCtx, "windowStartHour" | "windowEndHour" | "holidays">): Date {
  let cur = t;
  for (let i = 0; i < 14; i++) {
    const day = datePT(cur);
    const open = ptToUtc(day, `${String(c.windowStartHour).padStart(2, "0")}:00`);
    const close = ptToUtc(day, c.windowEndHour >= 24 ? "23:59" : `${String(c.windowEndHour).padStart(2, "0")}:00`);
    if (!c.holidays.has(day)) {
      if (cur < open) return open;
      if (cur < close) return cur;
    }
    cur = new Date(ptToUtc(day, "00:00").getTime() + 26 * 3600_000); // a moment into the next PT day
    cur = ptToUtc(datePT(cur), "00:00");
  }
  return cur;
}
export const windowCloseToday = (now: Date, c: Pick<QueueCtx, "windowEndHour">) => ptToUtc(ptParts(now).date, c.windowEndHour >= 24 ? "23:59" : `${String(c.windowEndHour).padStart(2, "0")}:00`);

/** Pure: state, dial order and estimated time for each pending campaign lead. */
export function planQueue(items: QueueInput[], c: QueueCtx): QueueRow[] {
  const now = c.now;
  const rows = items.map((it) => {
    const variant = pickVariant(it.variantMode, it.leadId, it.attemptNo);
    // Lead-level gates only; kill switch, dialer, window and capacity are what the ETA models.
    const g = evaluateGates({
      now, source: "campaign", variant, killSwitch: false, effectiveMode: c.mode, testNumbers: [], dialerEnabled: true, window: { startHour: 0, endHour: 24 }, holidays: new Set(),
      lead: { id: it.leadId, phoneE164: it.lead.phoneE164, phoneType: it.lead.phoneType, suppressed: it.lead.suppressed, consent: it.lead.consent, attempts: it.lead.attempts, lastCalledAt: null, status: it.lead.status },
      dnc: it.dnc, activeCallForLead: false, campaign: { maxAttempts: it.maxAttempts, cellOnly: it.cellOnly }, isCallbackDue: false, cooldownHours: 0,
      minutesUsedMonth: 0, minutesCap: 1, activeLines: 0, maxConcurrent: 1,
    }, { skip: [GATE.mode] });
    // Same eligibility as runDispatch: a set next_call_at bypasses cooldown; otherwise cooldown from Settings after the last dial.
    const l = it.lead;
    const eligibleAt = l.nextCallAt ? new Date(Math.max(now.getTime(), l.nextCallAt.getTime()))
      : l.lastCalledAt ? new Date(Math.max(now.getTime(), l.lastCalledAt.getTime() + c.cooldownHours * 3600_000)) : now;
    let state: QueueState;
    if (!g.ok) state = "blocked";
    else if (l.status === "callback" && l.nextCallAt) state = "callback";
    else if (it.last?.outcome === "failed") state = "retry";
    else if (eligibleAt > now) state = "cooldown";
    else state = "ready";
    const { lead, dnc, leadCreatedAt, ...rest } = it; void lead; void dnc;
    return { ...rest, leadCreatedAt, variant, tryNo: Math.min(it.attemptNo + 1, it.maxAttempts), state, blockReason: g.ok ? null : g.skipReason, eligibleAt: g.ok ? eligibleAt : null, hasNext: !!l.nextCallAt, nextCallAt: l.nextCallAt };
  });
  // Dispatcher order among the ones due now: set call-back times first (earliest first), then oldest lead. Later ones by when they become due.
  const tie = (a: (typeof rows)[number], b: (typeof rows)[number]) => (a.hasNext !== b.hasNext ? (a.hasNext ? -1 : 1) : (a.nextCallAt?.getTime() ?? 0) - (b.nextCallAt?.getTime() ?? 0) || a.leadCreatedAt.getTime() - b.leadCreatedAt.getTime() || (a.leadId < b.leadId ? -1 : 1));
  const live = rows.filter((r) => r.state !== "blocked").sort((a, b) => a.eligibleAt!.getTime() - b.eligibleAt!.getTime() || tie(a, b));
  const lines = Array.from({ length: Math.max(1, c.lines) }, () => clampToWindow(new Date(Math.ceil((now.getTime() + 1) / MIN) * MIN), c)); // next cron tick
  const planned = live.map((r) => {
    let li = 0; for (let i = 1; i < lines.length; i++) if (lines[i] < lines[li]) li = i;
    const eta = clampToWindow(new Date(Math.max(lines[li].getTime(), r.eligibleAt!.getTime())), c);
    lines[li] = new Date(eta.getTime() + c.slotMin * MIN);
    return { ...r, eta, estimate: r.state === "ready" || eta.getTime() !== r.eligibleAt!.getTime() };
  }).sort((a, b) => a.eta.getTime() - b.eta.getTime());
  const blocked = rows.filter((r) => r.state === "blocked").sort(tie).map((r) => ({ ...r, eta: null, estimate: false }));
  return [...planned, ...blocked].map((r, i) => {
    const { leadCreatedAt, hasNext, nextCallAt, ...rest } = r; void leadCreatedAt; void hasNext; void nextCallAt;
    return { ...rest, pos: i + 1, paused: c.paused, eta: c.paused && r.state === "ready" ? null : r.eta } as QueueRow;
  });
}

export type QueueFilter = "all" | QueueState;
const PAGE = 25;
/** Average dial slot: mean length of ended calls in the last 7 days plus a minute of ringing and wrap-up; 6 minutes when there is no history. */
async function slotMinutes(now: Date) {
  const [r] = await db.select({ avg: dsql<number | null>`avg(${schema.call.durationSec})::float` }).from(schema.call)
    .where(and(eq(schema.call.isSeeded, false), eq(schema.call.status, "ended"), gte(schema.call.createdAt, new Date(now.getTime() - 7 * 86_400_000)), isNotNull(schema.call.durationSec)));
  return r?.avg ? Math.min(15, Math.max(2, Math.round(r.avg / 60 + 1))) : 6;
}

export async function queueView(s: Session, f: { state?: QueueFilter; campaignId?: string; page?: number } = {}, now = new Date()) {
  guard(s, "view");
  const settings = await getSettings(); const env = envFlags();
  const rows = await db.select({ cl: schema.campaignLead, c: schema.campaign, l: schema.lead }).from(schema.campaignLead)
    .innerJoin(schema.campaign, eq(schema.campaign.id, schema.campaignLead.campaignId)).innerJoin(schema.lead, eq(schema.lead.id, schema.campaignLead.leadId))
    .where(and(eq(schema.campaign.status, "running"), eq(schema.campaignLead.state, "pending"))).limit(5000);
  const ids = [...new Set(rows.map((r) => r.l.id))];
  const [lastCalls, dncRows, hol, slotMin, running] = await Promise.all([
    ids.length ? db.selectDistinctOn([schema.call.leadId], { leadId: schema.call.leadId, outcome: schema.call.outcome, at: schema.call.createdAt }).from(schema.call).where(and(inArray(schema.call.leadId, ids), eq(schema.call.isSeeded, false))).orderBy(schema.call.leadId, desc(schema.call.createdAt)) : Promise.resolve([]),
    ids.length ? db.select({ p: schema.dnc.phoneE164 }).from(schema.dnc).where(inArray(schema.dnc.phoneE164, [...new Set(rows.map((r) => r.l.phoneE164))])) : Promise.resolve([]),
    holidayRows(datePT(now), null),
    slotMinutes(now),
    db.select({ id: schema.campaign.id, name: schema.campaign.name }).from(schema.campaign).where(eq(schema.campaign.status, "running")).orderBy(asc(schema.campaign.createdAt)),
  ]);
  const last = new Map(lastCalls.map((x) => [x.leadId, { outcome: x.outcome, at: x.at }]));
  const dnc = new Set(dncRows.map((d) => d.p));
  const paused = !env.dialerEnabled || settings.killSwitch !== false;
  const ctx: QueueCtx = { now, cooldownHours: settings.cooldownHours, lines: settings.maxConcurrent, slotMin, windowStartHour: settings.windowStartHour, windowEndHour: settings.windowEndHour, holidays: new Set(hol.map((h) => h.date)), mode: effectiveMode(settings), paused };
  const all = planQueue(rows.map(({ cl, c, l }) => ({
    leadId: l.id, campaignId: c.id, name: l.ownerNames, city: l.city, zip: l.zip, campaign: c.name, variantMode: c.variantMode, attemptNo: cl.attemptNo, maxAttempts: c.maxAttemptsPerLead, cellOnly: c.cellOnly, leadCreatedAt: l.createdAt,
    lead: { phoneE164: l.phoneE164, phoneType: l.phoneType, suppressed: l.suppressed, consent: l.consent, attempts: l.attempts, status: l.status, lastCalledAt: l.lastCalledAt, nextCallAt: l.nextCallAt },
    dnc: dnc.has(l.phoneE164), last: last.get(l.id) ?? null,
  })), ctx);

  const byState = (st: QueueState) => all.filter((r) => r.state === st);
  const close = windowCloseToday(now, ctx);
  const open = clampToWindow(now, ctx);
  const inWindow = open.getTime() === now.getTime();
  const span = Math.max(0, close.getTime() - now.getTime());
  const projection = {
    inWindow, opensAt: inWindow ? null : open.toISOString(), closesAt: close.toISOString(), lines: ctx.lines, slotMin,
    fits: inWindow ? Math.floor(span / (slotMin * MIN)) * ctx.lines : 0,
    ticks: inWindow && !paused ? all.filter((r) => r.eta && r.eta < close).map((r) => ({ at: r.eta!.toISOString(), x: span ? (r.eta!.getTime() - now.getTime()) / span : 0, state: r.state })) : [],
  };
  const campaignRows = f.campaignId ? all.filter((r) => r.campaignId === f.campaignId) : all;
  const filtered = f.state && f.state !== "all" ? campaignRows.filter((r) => r.state === f.state) : campaignRows;
  const page = Math.max(1, f.page ?? 1);
  const firstReady = byState("ready")[0];
  const firstCallback = byState("callback")[0];
  return {
    total: all.length, paused, dialerEnabled: env.dialerEnabled, killSwitch: settings.killSwitch !== false, cooldownHours: settings.cooldownHours, mode: ctx.mode,
    stats: {
      ready: byState("ready").length, nextDial: firstReady?.eta?.toISOString() ?? null,
      callbacks: byState("callback").length, nextCallback: firstCallback?.eta?.toISOString() ?? firstCallback?.eligibleAt?.toISOString() ?? null,
      retries: byState("retry").length, cooling: byState("cooldown").length, blocked: byState("blocked").length,
    },
    counts: { all: campaignRows.length, ready: campaignRows.filter((r) => r.state === "ready").length, callback: campaignRows.filter((r) => r.state === "callback").length, retry: campaignRows.filter((r) => r.state === "retry").length, cooldown: campaignRows.filter((r) => r.state === "cooldown").length, blocked: campaignRows.filter((r) => r.state === "blocked").length },
    campaigns: running, projection, page, pageSize: PAGE, filteredTotal: filtered.length,
    rows: filtered.slice((page - 1) * PAGE, page * PAGE).map((r) => ({ ...r, eligibleAt: r.eligibleAt?.toISOString() ?? null, eta: r.eta?.toISOString() ?? null, last: r.last ? { outcome: r.last.outcome, at: r.last.at.toISOString() } : null })),
    nextByCampaign: Object.fromEntries(running.map((c) => { const r = all.find((x) => x.campaignId === c.id && x.eta); return [c.id, r ? { name: r.name, eta: r.eta!.toISOString(), estimate: r.estimate } : null]; })),
  };
}
