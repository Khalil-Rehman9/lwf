import { ptToUtc } from "@/lib/time";
import type { CallFilters } from "@/lib/queries";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Query string -> filters. Dates are Pacific calendar days. */
export function parseCallFilters(sp: SP): { filters: CallFilters; raw: Record<string, string> } {
  const raw: Record<string, string> = {};
  for (const k of ["outcome", "variant", "source", "mode", "from", "to", "seeded", "qaFail"]) { const v = one(sp[k]); if (v) raw[k] = v; }
  const f: CallFilters = {};
  if (raw.outcome) f.outcome = raw.outcome;
  if (raw.variant === "A" || raw.variant === "B") f.variant = raw.variant;
  if (raw.source) f.source = raw.source;
  if (raw.mode === "test" || raw.mode === "live") f.mode = raw.mode;
  if (isDate(raw.from)) f.from = ptToUtc(raw.from, "00:00");
  if (isDate(raw.to)) f.to = new Date(ptToUtc(raw.to, "00:00").getTime() + 86400_000 - 1);
  if (raw.seeded === "1") f.seeded = true;
  if (raw.qaFail === "1") f.qaFail = true;
  return { filters: f, raw };
}
export const qs = (raw: Record<string, string>) => new URLSearchParams(raw).toString();
