/**
 * Pure helpers for the Edit availability grid (client and server). The grid is a view of the weekday rules:
 * a half-hour cell is "open" when generateSlots would offer a slot starting there. Painting a weekday rewrites
 * that weekday's open rules as runs of painted cells and trims weekday blocks that cover a painted cell.
 */
export const STEP_MIN = 30; // must match availability.SLOT_STEP_MIN
export const CALL_MIN = 10; // must match availability.BOOKING_MIN

export type RuleType = "open" | "blocked";
export type DraftRule = { key: string; id: string | null; weekday: number | null; date: string | null; start: string; end: string; type: RuleType; note: string | null };
export type RuleInput = { weekday?: number | null; date?: string | null; start: string; end: string; type: RuleType; note?: string };

export const toMin = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
export const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** "9 AM", "12:30 PM" */
export function clock12(m: number): string {
  const h = Math.floor(m / 60) % 24; const mm = m % 60; const ap = h < 12 ? "AM" : "PM"; const h12 = h % 12 === 0 ? 12 : h % 12;
  return mm ? `${h12}:${String(mm).padStart(2, "0")} ${ap}` : `${h12} ${ap}`;
}
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
/** Grid column order: Monday first. */
export const GRID_DAYS = [1, 2, 3, 4, 5, 6, 0] as const;

/** Half-hour rows to show: 8 AM–6 PM, widened to cover every weekday rule. */
export function gridTimes(rules: Pick<DraftRule, "weekday" | "start" | "end">[]): number[] {
  const wk = rules.filter((r) => r.weekday != null);
  const lo = Math.min(8 * 60, ...wk.map((r) => Math.floor(toMin(r.start) / STEP_MIN) * STEP_MIN));
  const hi = Math.max(18 * 60, ...wk.map((r) => Math.ceil(toMin(r.end) / STEP_MIN) * STEP_MIN));
  const out: number[] = []; for (let m = Math.max(0, lo); m < Math.min(24 * 60, hi); m += STEP_MIN) out.push(m);
  return out;
}

/** Would generateSlots offer a slot at minute `t` on weekday `wd` from the weekday rules alone? */
export function cellOpen(rules: DraftRule[], wd: number, t: number): boolean {
  const mine = rules.filter((r) => r.weekday === wd);
  const opened = mine.some((r) => r.type === "open" && toMin(r.start) <= t && (t - toMin(r.start)) % STEP_MIN === 0 && t + CALL_MIN <= toMin(r.end));
  return opened && !mine.some((r) => r.type === "blocked" && t < toMin(r.end) && t + CALL_MIN > toMin(r.start));
}
export const weekdayCells = (rules: DraftRule[], wd: number, times: number[]) => new Set(times.filter((t) => cellOpen(rules, wd, t)));

/** Consecutive half-hour cells as [start, end) minute ranges. */
export function runs(cells: Iterable<number>): [number, number][] {
  const s = [...cells].sort((a, b) => a - b); const out: [number, number][] = [];
  for (const c of s) { const last = out[out.length - 1]; if (last && last[1] === c) last[1] = c + STEP_MIN; else out.push([c, c + STEP_MIN]); }
  return out;
}
/** [a, b) minus every [c, c+30) painted cell. */
function subtract(a: number, b: number, cells: number[]): [number, number][] {
  let parts: [number, number][] = [[a, b]];
  for (const c of cells) parts = parts.flatMap(([x, y]) => (c + STEP_MIN <= x || c >= y ? [[x, y]] : [[x, Math.max(x, c)], [Math.min(y, c + STEP_MIN), y]].filter(([p, q]) => q > p) as [number, number][]));
  return parts;
}

let seq = 0;
const newKey = () => `new-${++seq}`;

/** Rewrite one weekday so its open cells are exactly `cells`. Unchanged rules keep their id (so a save only touches what moved). */
export function setWeekdayCells(rules: DraftRule[], wd: number, cells: Set<number>): DraftRule[] {
  const mine = rules.filter((r) => r.weekday === wd); const others = rules.filter((r) => r.weekday !== wd);
  const reuse = (type: RuleType, start: string, end: string, note: string | null): DraftRule =>
    mine.find((r) => r.type === type && r.start === start && r.end === end) ?? { key: newKey(), id: null, weekday: wd, date: null, start, end, type, note };
  const painted = [...cells];
  const blocks = mine.filter((r) => r.type === "blocked").flatMap((r) => subtract(toMin(r.start), toMin(r.end), painted).map(([a, b]) => reuse("blocked", hhmm(a), hhmm(b), r.note)));
  const oldOpen = mine.filter((r) => r.type === "open");
  const opens = runs(cells).map(([a, b]) => reuse("open", hhmm(a), hhmm(b), oldOpen.find((r) => toMin(r.start) < b && toMin(r.end) > a)?.note ?? null));
  const seen = new Set<string>();
  return [...others, ...opens, ...blocks].filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)));
}

/** What Save sends: ids to delete and rules to insert. */
export function diffRules(server: DraftRule[], draft: DraftRule[]): { remove: string[]; add: RuleInput[] } {
  const keep = new Set(draft.map((r) => r.id).filter(Boolean));
  return {
    remove: server.filter((r) => r.id && !keep.has(r.id)).map((r) => r.id as string),
    add: draft.filter((r) => !r.id).map((r) => ({ ...(r.date ? { date: r.date } : { weekday: r.weekday }), start: r.start, end: r.end, type: r.type, ...(r.note ? { note: r.note } : {}) })),
  };
}

/** Open hours a week from the weekday rules (one half-hour per offered start). */
export function hoursPerWeek(rules: DraftRule[]): number {
  const times: number[] = []; for (let m = 0; m < 24 * 60; m += STEP_MIN) times.push(m);
  return GRID_DAYS.reduce((a: number, wd) => a + weekdayCells(rules, wd, times).size, 0) * STEP_MIN / 60;
}

/** Sort for the Rules list: weekday rules Monday first, then dated rules by date, each by start time. */
export function sortRules<T extends Pick<DraftRule, "weekday" | "date" | "start">>(rules: T[]): T[] {
  const wdRank = (w: number | null) => (w == null ? 99 : (w + 6) % 7);
  return [...rules].sort((a, b) => wdRank(a.weekday) - wdRank(b.weekday) || (a.date ?? "").localeCompare(b.date ?? "") || a.start.localeCompare(b.start));
}

/** Server-side validation shared by the batch save. Throws a message the user can read. */
export function validateRule(r: RuleInput): string | null {
  if ((r.weekday == null) === (r.date == null)) return "Pick a weekday or a date";
  if (r.weekday != null && !(Number.isInteger(r.weekday) && r.weekday >= 0 && r.weekday <= 6)) return "Invalid weekday";
  if (r.date != null && !(/^\d{4}-\d{2}-\d{2}$/.test(r.date) && !Number.isNaN(Date.parse(`${r.date}T00:00:00Z`)) && new Date(`${r.date}T00:00:00Z`).toISOString().slice(0, 10) === r.date)) return "Invalid date";
  const clock = (t: string, max: number) => /^\d{2}:\d{2}$/.test(t) && Number(t.slice(3)) <= 59 && toMin(t) <= max;
  if (!clock(r.start, 23 * 60 + 59)) return "Start time must be 00:00 to 23:59";
  if (!clock(r.end, 24 * 60)) return "End time must be 00:00 to 24:00";
  if (toMin(r.start) >= toMin(r.end)) return "From must be before To";
  if (r.type !== "open" && r.type !== "blocked") return "Invalid type";
  if (r.note != null && r.note.length > 100) return "Note is too long";
  return null;
}
