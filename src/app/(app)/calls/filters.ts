import { ptToUtc } from "@/lib/time";
import { datePT } from "@/lib/format-pt";
import type { CallFilters } from "@/lib/queries";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

export const RANGES = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days", all: "All time" } as const;
export type RangeKey = keyof typeof RANGES;
/** URL params kept by the Calls table, side panel and CSV export (handoff: outcome, source, script, qa=fail, from, to, q, page, id). `range` picks a preset; from/to win over it. */
export const CALL_PARAMS = ["outcome", "source", "script", "qa", "mode", "seeded", "range", "from", "to", "q"] as const;

/** Query string -> filters. Dates are Pacific calendar days. Default range is the last 7 days. Seeded demo calls stay hidden unless `seeded=1`. */
export function parseCallFilters(sp: SP, now = new Date()): { filters: CallFilters; raw: Record<string, string>; range: RangeKey | "custom"; rangeLabel: string } {
  const raw: Record<string, string> = {};
  for (const k of CALL_PARAMS) { const v = one(sp[k]); if (v) raw[k] = v.slice(0, 100); }
  // Old links (before the redesign) used variant= and qaFail=1.
  if (!raw.script && one(sp.variant)) raw.script = one(sp.variant)!;
  if (!raw.qa && one(sp.qaFail) === "1") raw.qa = "fail";
  const f: CallFilters = {};
  if (raw.outcome) f.outcome = raw.outcome;
  if (raw.script === "A" || raw.script === "B") f.variant = raw.script;
  if (raw.source === "campaign" || raw.source === "call_now") f.source = raw.source;
  if (raw.qa === "fail") f.qaFail = true;
  if (raw.mode === "test" || raw.mode === "live") f.mode = raw.mode;
  if (raw.seeded === "1") f.seeded = true;
  if (raw.q?.trim()) f.q = raw.q.trim();
  const day = (offset: number) => ptToUtc(datePT(now.getTime() - offset * 86_400_000), "00:00");
  let range: RangeKey | "custom" = raw.range && raw.range in RANGES ? (raw.range as RangeKey) : "7d";
  if (isDate(raw.from) || isDate(raw.to)) {
    range = "custom";
    if (isDate(raw.from)) f.from = ptToUtc(raw.from, "00:00");
    if (isDate(raw.to)) f.to = new Date(ptToUtc(raw.to, "00:00").getTime() + 86_400_000 - 1);
  } else if (range === "today") f.from = day(0);
  else if (range === "7d") f.from = day(6);
  else if (range === "30d") f.from = day(29);
  const rangeLabel = range === "custom" ? `${raw.from ?? "…"} to ${raw.to ?? "today"}` : RANGES[range];
  return { filters: f, raw, range, rangeLabel };
}
export const qs = (raw: Record<string, string>) => new URLSearchParams(raw).toString();
