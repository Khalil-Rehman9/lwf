import { and, gte, lte } from "drizzle-orm";
import { db, schema, type Exec } from "@/db";

/** US federal holidays for a year, as [yyyy-mm-dd, name]. */
function nthWeekday(y: number, m: number, wd: number, n: number) { const d = new Date(Date.UTC(y, m, 1)); const off = (wd - d.getUTCDay() + 7) % 7; return 1 + off + (n - 1) * 7; }
function lastWeekday(y: number, m: number, wd: number) { const last = new Date(Date.UTC(y, m + 1, 0)); return last.getUTCDate() - ((last.getUTCDay() - wd + 7) % 7); }
const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
/** Fixed-date holidays falling on Sat observed Fri, Sun observed Mon. */
function observed(y: number, m: number, d: number) { const wd = new Date(Date.UTC(y, m, d)).getUTCDay(); const dt = new Date(Date.UTC(y, m, d + (wd === 6 ? -1 : wd === 0 ? 1 : 0))); return iso(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()); }
export function usFederalHolidays(y: number): [string, string][] {
  return [
    [observed(y, 0, 1), "New Year's Day"], [iso(y, 0, nthWeekday(y, 0, 1, 3)), "Martin Luther King Jr. Day"], [iso(y, 1, nthWeekday(y, 1, 1, 3)), "Presidents' Day"],
    [iso(y, 4, lastWeekday(y, 4, 1)), "Memorial Day"], [observed(y, 5, 19), "Juneteenth"], [observed(y, 6, 4), "Independence Day"],
    [iso(y, 8, nthWeekday(y, 8, 1, 1)), "Labor Day"], [iso(y, 9, nthWeekday(y, 9, 1, 2)), "Columbus Day"], [observed(y, 10, 11), "Veterans Day"],
    [iso(y, 10, nthWeekday(y, 10, 4, 4)), "Thanksgiving"], [observed(y, 11, 25), "Christmas Day"],
  ];
}

const addDaysIso = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
/**
 * Holidays between two PT dates (inclusive): the holiday table plus the federal rule, so the gate and the calendar never run dry when nobody re-seeds.
 * Table rows win on the same date. `to` null = 400 days ahead. Year + 1 is computed too because New Year's Day on a Saturday is observed on Dec 31.
 */
export async function holidayRows(from: string, to: string | null, exec: Exec = db): Promise<{ date: string; name: string }[]> {
  const end = to ?? addDaysIso(from, 400);
  const rows = await exec.select({ date: schema.holiday.date, name: schema.holiday.name }).from(schema.holiday).where(and(gte(schema.holiday.date, from), lte(schema.holiday.date, end)));
  const byDate = new Map(rows.map((r) => [r.date, r.name]));
  for (let y = Number(from.slice(0, 4)); y <= Number(end.slice(0, 4)) + 1; y++) for (const [date, name] of usFederalHolidays(y)) if (date >= from && date <= end && !byDate.has(date)) byDate.set(date, name);
  return [...byDate].map(([date, name]) => ({ date, name })).sort((a, b) => a.date.localeCompare(b.date));
}
