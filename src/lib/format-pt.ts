/** Pacific-time and number formatting shared by server read models and client components. Pure; no phone numbers here (see mask.ts). */
import { formatInTimeZone } from "date-fns-tz";
import { PT } from "./time";

type When = Date | string | number;
const d = (v: When) => new Date(v);
/** "1:24 PM" */
export const clockPT = (v: When) => formatInTimeZone(d(v), PT, "h:mm a");
/** "2026-11-24", the calendar date in PT. */
export const datePT = (v: When) => formatInTimeZone(d(v), PT, "yyyy-MM-dd");
/** "Today", "Yesterday", "Tomorrow", "Nov 23" (with the year when it differs from now). */
export function dayLabelPT(v: When, now: Date = new Date()): string {
  const day = datePT(v); const today = datePT(now);
  if (day === today) return "Today";
  if (day === datePT(now.getTime() - 86_400_000)) return "Yesterday";
  if (day === datePT(now.getTime() + 86_400_000)) return "Tomorrow";
  return formatInTimeZone(d(v), PT, day.slice(0, 4) === today.slice(0, 4) ? "MMM d" : "MMM d, yyyy");
}
/** "TUE, NOV 24 · 1:38 PM PT" for the header clock. */
export const headerClockPT = (v: When) => `${formatInTimeZone(d(v), PT, "EEE, MMM d · h:mm a").toUpperCase()} PT`;
/** "Nov 24, 9:12 AM PT" */
export const stampPT = (v: When) => `${formatInTimeZone(d(v), PT, "MMM d, h:mm a")} PT`;
/** Weekday initial in PT ("M", "T", …) for micro-charts. */
export const weekdayInitialPT = (v: When) => formatInTimeZone(d(v), PT, "EEEEE");

/** Call length "02:04"; "—" when unknown. */
export function mmss(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return "—";
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
/** Compact money for KPI tiles: $940, $12.4K, $2.43M. */
export function moneyShort(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  const a = Math.abs(n); const sign = n < 0 ? "-" : "";
  const trim = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
  if (a >= 1e6) return `${sign}$${trim((a / 1e6).toFixed(2))}M`;
  if (a >= 1e3) return `${sign}$${trim((a / 1e3).toFixed(a >= 1e5 ? 0 : 1))}K`;
  return `${sign}$${Math.round(a)}`;
}
/** Whole percent of part/total; null when total is 0. */
export const pct = (part: number, total: number): number | null => (total > 0 ? Math.round((part / total) * 100) : null);
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
