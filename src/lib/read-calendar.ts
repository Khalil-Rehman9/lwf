/** Read models for Calendar, Edit availability and Tal mobile (redesign phase 6). Times are UTC in, Pacific out. No full phone numbers leave this file. */
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import type { Session } from "./auth";
import { guard } from "./actions-core";
import { generateSlots } from "./availability";
import { maskPhone } from "./mask";
import { maskPhonesInText } from "./util";
import { ptParts, ptToUtc, fmtPT } from "./time";
import { clockPT } from "./format-pt";
import { toMin } from "./availability-grid";

export type BookingStatus = "booked" | "confirmed" | "moved" | "cancelled" | "no_show" | "done";
export const ACTIVE: BookingStatus[] = ["booked", "confirmed", "moved"];
export const isActive = (s: string) => (ACTIVE as string[]).includes(s);
export const toConfirm = (s: string) => s === "booked" || s === "moved";

// ---------- pure date helpers (PT calendar dates as yyyy-mm-dd) ----------
export const addDays = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const weekdayOf = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
export const mondayOf = (d: string) => { const wd = weekdayOf(d); return addDays(d, wd === 0 ? -6 : 1 - wd); };
export const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T12:00:00Z`).getTime());
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "Wed Nov 25" */
export const dayShort = (d: string) => `${DOW[weekdayOf(d)]} ${MON[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`;
/** "NOV 23 – 29, 2026" or "NOV 30 – DEC 6, 2026" */
export function rangeLabel(first: string, last: string): string {
  const m1 = MON[Number(first.slice(5, 7)) - 1].toUpperCase(); const m2 = MON[Number(last.slice(5, 7)) - 1].toUpperCase();
  const d1 = Number(first.slice(8)); const d2 = Number(last.slice(8));
  if (first === last) return `${m1} ${d1}, ${first.slice(0, 4)}`;
  return `${m1} ${d1} – ${m1 === m2 ? "" : `${m2} `}${d2}, ${last.slice(0, 4)}`;
}
/** "Today · Tue 24", "Tomorrow · Wed 25", "Fri 27" (second menu group labels). */
export function dayGroupLabel(d: string, today: string): string {
  const short = `${DOW[weekdayOf(d)]} ${Number(d.slice(8))}`;
  if (d === today) return `Today · ${short}`;
  if (d === addDays(today, 1)) return `Tomorrow · ${short}`;
  return short;
}
export const statusWord = (s: string) => ({ booked: "to confirm", moved: "moved · to confirm", confirmed: "confirmed", done: "done", no_show: "no-show", cancelled: "cancelled" }[s] ?? s);
const minOfDay = (d: Date) => { const p = ptParts(d); return p.hour * 60 + p.minute; };

// ---------- week / day grid ----------
export type CalEvent =
  | { kind: "booking"; id: string; startAt: string; startMin: number; endMin: number; status: BookingStatus; name: string; city: string | null }
  | { kind: "open"; startAt: string; startMin: number }
  | { kind: "block"; ruleId: string; startMin: number; endMin: number; label: string; repeats: boolean };
export type CalDay = { date: string; today: boolean; holiday: string | null; events: CalEvent[] };
export type BookingRow = { id: string; startAt: string; date: string; status: BookingStatus; name: string; city: string | null; createdBy: "agent" | "user"; callId: string | null };

const bookingName = (b: { notes: string | null }, l: { ownerNames: string } | null) => l?.ownerNames ?? (b.notes ? maskPhonesInText(b.notes).slice(0, 60) : "Manual booking");

/** Bookings (every status) whose start falls on PT dates [first, first+days). */
export async function bookingsBetween(s: Session, first: string, days: number): Promise<BookingRow[]> {
  guard(s, "view");
  const rows = await db.select({ b: schema.booking, l: schema.lead }).from(schema.booking).leftJoin(schema.lead, eq(schema.lead.id, schema.booking.leadId))
    .where(and(gte(schema.booking.startAt, ptToUtc(first, "00:00")), lt(schema.booking.startAt, ptToUtc(addDays(first, days), "00:00")))).orderBy(asc(schema.booking.startAt));
  return rows.map(({ b, l }) => ({ id: b.id, startAt: b.startAt.toISOString(), date: ptParts(b.startAt).date, status: b.status, name: bookingName(b, l), city: l?.city ?? null, createdBy: b.createdBy, callId: b.callId }));
}

/** Grid model for `days` PT dates from `first`: open future slots, bookings (not cancelled), blocked rule ranges, holidays. Rows span 8 AM–6 PM, widened to fit. */
export async function calendarWeek(s: Session, first: string, days: number, now = new Date()) {
  guard(s, "view");
  const last = addDays(first, days - 1);
  const [slots, bookings, rules, hols] = await Promise.all([
    generateSlots({ from: ptToUtc(first, "00:00"), days }),
    bookingsBetween(s, first, days),
    db.select().from(schema.availability),
    db.select().from(schema.holiday).where(and(gte(schema.holiday.date, first), lt(schema.holiday.date, addDays(last, 1)))),
  ]);
  const holiday = new Map(hols.map((h) => [h.date, h.name]));
  const today = ptParts(now).date;
  const out: CalDay[] = Array.from({ length: days }, (_, i) => { const date = addDays(first, i); return { date, today: date === today, holiday: holiday.get(date) ?? null, events: [] }; });
  const byDate = new Map(out.map((d) => [d.date, d]));
  for (const b of bookings) {
    if (b.status === "cancelled") continue;
    const st = minOfDay(new Date(b.startAt));
    byDate.get(b.date)?.events.push({ kind: "booking", id: b.id, startAt: b.startAt, startMin: st, endMin: st + 10, status: b.status, name: b.name, city: b.city });
  }
  for (const x of slots) {
    if (x.status !== "open" || x.startAt <= now) continue;
    const d = byDate.get(ptParts(x.startAt).date); if (!d || d.holiday) continue;
    d.events.push({ kind: "open", startAt: x.startAt.toISOString(), startMin: minOfDay(x.startAt) });
  }
  for (const d of out) {
    if (d.holiday) continue;
    for (const r of rules) if (r.type === "blocked" && (r.date ? r.date === d.date : r.weekday === weekdayOf(d.date)))
      d.events.push({ kind: "block", ruleId: r.id, startMin: toMin(r.start), endMin: toMin(r.end), label: r.note || "Blocked", repeats: r.date == null });
    d.events.sort((a, b) => a.startMin - b.startMin);
  }
  const all = out.flatMap((d) => d.events);
  const startMin = Math.max(0, Math.min(8 * 60, ...all.map((e) => Math.floor(e.startMin / 60) * 60)));
  const endMin = Math.min(24 * 60, Math.max(18 * 60, ...all.map((e) => Math.ceil((e.kind === "open" ? e.startMin + 30 : e.endMin) / 60) * 60)));
  const upcoming = bookings.filter((b) => isActive(b.status) && new Date(b.startAt) > now).length;
  return { days: out, startMin, endMin, bookings, upcoming, nowMin: minOfDay(now), today };
}

/** Future open slots for Move (next `days` days). */
export async function openSlotsAhead(s: Session, now = new Date(), days = 14) {
  guard(s, "view");
  const slots = await generateSlots({ from: now, days });
  return slots.filter((x) => x.status === "open" && x.startAt > now).map((x) => ({ startAt: x.startAt.toISOString(), label: fmtPT(x.startAt, "EEE MMM d · h:mm a") }));
}

export type BookingDetail = Awaited<ReturnType<typeof bookingDetail>>;
/** One booking for the drawer and the Tal sheet. Phone is masked (mobile captured on the call first, else the lead's number). */
export async function bookingDetail(s: Session, id: string, now = new Date()) {
  guard(s, "view");
  const [r] = await db.select({ b: schema.booking, l: schema.lead, c: schema.call }).from(schema.booking)
    .leftJoin(schema.lead, eq(schema.lead.id, schema.booking.leadId)).leftJoin(schema.call, eq(schema.call.id, schema.booking.callId)).where(eq(schema.booking.id, id));
  if (!r) return null;
  const { b, l, c } = r;
  const date = ptParts(b.startAt).date; const end = new Date(b.startAt.getTime() + b.durationMin * 60_000);
  const a = (c?.analysis ?? null) as Record<string, unknown> | null;
  const summary = typeof a?.summary === "string" && a.summary.trim() ? maskPhonesInText(a.summary.trim()) : null;
  return {
    id: b.id, status: b.status, startAt: b.startAt.toISOString(), date, past: b.startAt <= now,
    when: `${dayShort(date)} · ${clockPT(b.startAt).replace(/ (AM|PM)$/, "")}–${clockPT(end)} PT`,
    whenShort: `${dayShort(date)} · ${clockPT(b.startAt)} PT`,
    name: bookingName(b, l), city: l?.city ?? null, address: l?.address ?? null, leadId: b.leadId,
    bookedBy: b.createdBy === "agent" ? `Reconnect${c ? ` · Script ${c.variant}` : ""} · ${fmtPT(b.createdAt, "MMM d")}` : `Added by hand · ${fmtPT(b.createdAt, "MMM d")}`,
    phone: l ? maskPhone(l.mobileCaptured ?? l.phoneE164) : null,
    summary, notes: b.notes ? maskPhonesInText(b.notes) : null,
    callId: c?.id ?? null, hasRecording: !!c?.recordingUrl,
    avm: l?.avm ?? null, ltv: l?.ltv ?? null, rate: l?.firstRate ?? null,
  };
}

// ---------- second menu (Calendar, Availability) ----------
export type MenuDay = { date: string; label: string; items: { id: string; name: string; sub: string; status: BookingStatus }[] };
export type DayOff = { key: string; name: string; sub: string; date: string };
/** Tal's upcoming bookings grouped by PT day (next 21 days), plus days off (holidays and one-date blocks, next 30 days). */
export async function calendarMenu(s: Session, now = new Date()) {
  guard(s, "view");
  const today = ptParts(now).date;
  const [rows, hols, blocks] = await Promise.all([
    bookingsBetween(s, today, 21),
    db.select().from(schema.holiday).where(and(gte(schema.holiday.date, today), lt(schema.holiday.date, addDays(today, 30)))).orderBy(asc(schema.holiday.date)),
    db.select().from(schema.availability).where(and(eq(schema.availability.type, "blocked"), gte(schema.availability.date, today), lt(schema.availability.date, addDays(today, 30)))).orderBy(asc(schema.availability.date), asc(schema.availability.start)),
  ]);
  const active = rows.filter((b) => isActive(b.status) && new Date(b.startAt) > now);
  const days: MenuDay[] = [];
  for (const b of active) {
    let g = days[days.length - 1];
    if (!g || g.date !== b.date) { g = { date: b.date, label: dayGroupLabel(b.date, today), items: [] }; days.push(g); }
    g.items.push({ id: b.id, name: b.name, sub: [clockPT(b.startAt), b.city, statusWord(b.status)].filter(Boolean).join(" · "), status: b.status });
  }
  const off: DayOff[] = [
    ...hols.map((h) => ({ key: `h-${h.id}`, name: h.name, sub: `${dayShort(h.date)} · no slots`, date: h.date })),
    ...blocks.map((r) => ({ key: `r-${r.id}`, name: r.note || "Blocked", sub: `${dayShort(r.date!)} · ${r.start}–${r.end}`, date: r.date! })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  return { days, off, upcoming: active.length, toConfirm: active.filter((b) => toConfirm(b.status)).length, confirmed: active.filter((b) => b.status === "confirmed").length };
}

/** Availability rules for the editor (sorted on the client). */
export async function availabilityRules(s: Session) {
  guard(s, "view");
  const rows = await db.select().from(schema.availability).orderBy(asc(schema.availability.weekday), asc(schema.availability.date), asc(schema.availability.start));
  return rows.map((r) => ({ key: r.id, id: r.id, weekday: r.weekday, date: r.date, start: r.start, end: r.end, type: r.type, note: r.note }));
}

/** Tal mobile: the 7-day strip from Monday of `day`'s week, bookings per day, and the chosen day's list. */
export async function talWeek(s: Session, day: string, now = new Date()) {
  guard(s, "view");
  const first = mondayOf(day);
  const rows = (await bookingsBetween(s, first, 7)).filter((b) => b.status !== "cancelled");
  const today = ptParts(now).date;
  const strip = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(first, i); const mine = rows.filter((b) => b.date === date && isActive(b.status));
    return { date, dow: DOW[weekdayOf(date)], dom: Number(date.slice(8)), today: date === today, dot: mine.some((b) => toConfirm(b.status)) ? "warning" as const : mine.length ? "ink" as const : null };
  });
  const list = rows.filter((b) => b.date === day);
  return { first, strip, list, today };
}

