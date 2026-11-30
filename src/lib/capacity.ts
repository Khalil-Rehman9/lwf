/**
 * Infrastructure capacity for Bulk call: how many lines exist and are busy, what stops dialing right now, the monthly minutes and ElevenLabs credits left,
 * recent "provider busy" refusals, and per running campaign how fast it can go at its pace and when it should be through its leads.
 * Read-only. Estimates use the same average dial slot as Calls to make (lib/read-queue.ts).
 */
import { and, eq, inArray, count } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { getSettings, envFlags, effectiveMode } from "./settings";
import { activeLines, campaignLoad, minutesUsedThisMonth } from "./calls";
import { creditView, creditsBlockDialing } from "./credits";
import { busySummary } from "./provider-busy";
import { holidayRows } from "./holidays";
import { clampToWindow, windowCloseToday, slotMinutes } from "./read-queue";
import { datePT } from "./format-pt";

const MIN = 60_000;
type Win = { windowStartHour: number; windowEndHour: number; holidays: Set<string> };

/** Pure: dials per minute a campaign can make with `lines` lines of `slotMin` minutes each, capped by its own per-minute limit. */
export function dialRate(p: { systemLines: number; maxLines: number | null; maxPerMinute: number | null; slotMin: number }): { lines: number; perMinute: number } {
  const lines = Math.max(0, Math.min(p.maxLines ?? p.systemLines, p.systemLines));
  const perMinute = Math.min(lines / Math.max(1, p.slotMin), p.maxPerMinute ?? Infinity);
  return { lines, perMinute };
}

/** Pure: when `n` dials at `perMinute` are done, counting calling-window time only (from now or the next opening). Null when nothing can be dialed. */
export function finishAt(n: number, perMinute: number, now: Date, w: Win): Date | null {
  if (n <= 0) return now;
  if (!(perMinute > 0)) return null;
  let left = n; let t = clampToWindow(now, w);
  for (let i = 0; i < 400; i++) {
    const close = windowCloseToday(t, w);
    const mins = Math.max(0, (close.getTime() - t.getTime()) / MIN);
    if (mins * perMinute >= left) return new Date(t.getTime() + Math.ceil((left / perMinute) * MIN));
    left -= mins * perMinute;
    t = clampToWindow(new Date(close.getTime() + MIN), w);
  }
  return null;
}

export type Blocker = { key: "kill_switch" | "dialer_off" | "dialer_paused" | "outside_window" | "holiday" | "no_minutes" | "no_credits"; text: string };

export async function capacityView(s: Session, now = new Date(), only?: { campaignId?: string }) {
  guard(s, "view");
  const settings = await getSettings(); const env = envFlags();
  const [active, minutesUsed, slotMin, hol, load] = await Promise.all([
    activeLines(now, settings), minutesUsedThisMonth(now), slotMinutes(now), holidayRows(datePT(now), null), campaignLoad(now, settings),
  ]);
  const w: Win = { windowStartHour: settings.windowStartHour, windowEndHour: settings.windowEndHour, holidays: new Set(hol.map((h) => h.date)) };
  const open = clampToWindow(now, w); const inWindow = open.getTime() === now.getTime();
  const credits = creditView(settings.elevenCredits, now);
  const busy = busySummary(settings.providerBusy, now);
  const systemLines = settings.maxConcurrent;
  const callMin = Math.max(1, slotMin - 1); // slot = call + a minute of ringing and wrap-up

  const blockers: Blocker[] = [];
  if (settings.killSwitch !== false) blockers.push({ key: "kill_switch", text: "Kill switch is on" });
  if (!env.dialerEnabled) blockers.push({ key: "dialer_off", text: "Dialer is off on the server (DIALER_ENABLED)" });
  else if (settings.dialerPaused === true) blockers.push({ key: "dialer_paused", text: "Dialer is paused on the Floor" });
  if (!inWindow) blockers.push({ key: w.holidays.has(datePT(now)) ? "holiday" : "outside_window", text: w.holidays.has(datePT(now)) ? "Holiday: no calls today" : "Outside calling hours" });
  if (minutesUsed >= settings.minutesCapMonth) blockers.push({ key: "no_minutes", text: "Monthly minutes are used up" });
  if (creditsBlockDialing(settings, now)) blockers.push({ key: "no_credits", text: "ElevenLabs credits are used up" });

  const running = await db.select().from(schema.campaign).where(only?.campaignId ? eq(schema.campaign.id, only.campaignId) : eq(schema.campaign.status, "running"));
  const ids = running.map((c) => c.id);
  const toGoRows = ids.length ? await db.select({ id: schema.campaignLead.campaignId, n: count() }).from(schema.campaignLead)
    .where(and(inArray(schema.campaignLead.campaignId, ids), inArray(schema.campaignLead.state, ["pending", "queued", "dialing"]))).groupBy(schema.campaignLead.campaignId) : [];
  const toGo = new Map(toGoRows.map((r) => [r.id, Number(r.n)]));
  const minutesLeft = Math.max(0, settings.minutesCapMonth - minutesUsed);

  const campaigns = running.map((c) => {
    const r = dialRate({ systemLines, maxLines: c.maxLines, maxPerMinute: c.maxPerMinute, slotMin });
    const n = toGo.get(c.id) ?? 0;
    const used = load.get(c.id) ?? { lines: 0, lastMinute: 0 };
    const finish = c.status === "running" ? finishAt(n, r.perMinute, blockers.some((b) => b.key === "outside_window" || b.key === "holiday") ? open : now, w) : null;
    return {
      id: c.id, name: c.name, status: c.status, toGo: n, maxLines: c.maxLines, maxPerMinute: c.maxPerMinute, linesNow: used.lines, dialsLastMinute: used.lastMinute,
      lines: r.lines, perHour: Math.floor(r.perMinute * 60), finishAt: finish?.toISOString() ?? null, minutesNeeded: Math.ceil(n * callMin),
      paceLimited: c.maxPerMinute != null && c.maxPerMinute < r.lines / Math.max(1, slotMin),
    };
  });

  const warnings: string[] = [];
  if (busy.count > 0) warnings.push(`The call provider refused ${busy.count} dial${busy.count === 1 ? "" : "s"} as busy in the last 24 hours. ${systemLines} line${systemLines === 1 ? "" : "s"} may be more than the ElevenLabs/Twilio plan allows at once: lower Max concurrent calls in Settings.`);
  const need = campaigns.reduce((a, c) => a + c.minutesNeeded, 0);
  if (need > minutesLeft && campaigns.length) warnings.push(`Calling every remaining lead once needs about ${need.toLocaleString("en-US")} minutes, but only ${minutesLeft.toLocaleString("en-US")} of this month's ${settings.minutesCapMonth.toLocaleString("en-US")} are left. Dialing stops at the cap.`);
  if (credits.state === "warn") warnings.push(`ElevenLabs credits are ${credits.pct}% used${credits.resetPT ? `; they reset ${credits.resetPT}` : ""}.`);
  const reserved = campaigns.filter((c) => c.status === "running").reduce((a, c) => a + (c.maxLines ?? systemLines), 0);
  if (campaigns.filter((c) => c.status === "running").length > 1 && reserved > systemLines) warnings.push(`Running campaigns share ${systemLines} line${systemLines === 1 ? "" : "s"}; oldest leads and due callbacks go first, so finish times are best case.`);

  return {
    mode: effectiveMode(settings), systemLines, activeLines: active, freeLines: Math.max(0, systemLines - active), slotMin, perHour: Math.floor((systemLines * 60) / slotMin),
    inWindow, opensAt: inWindow ? null : open.toISOString(), closesAt: windowCloseToday(now, w).toISOString(), windowStartHour: w.windowStartHour, windowEndHour: w.windowEndHour,
    minutes: { used: minutesUsed, cap: settings.minutesCapMonth, left: minutesLeft },
    credits: { state: credits.state, pct: credits.pct, resetPT: credits.resetPT, tier: settings.elevenCredits?.tier ?? null },
    providerBusy: busy, blockers, warnings, campaigns,
  };
}
export type CapacityView = Awaited<ReturnType<typeof capacityView>>;
