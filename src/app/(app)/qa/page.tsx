import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, CircleAlert } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { qaDashboard } from "@/lib/queries";
import { qaExtras } from "@/lib/read-monitor";
import { QA_KEYS } from "@/lib/qa";
import { fmtPT, ptParts, ptToUtc } from "@/lib/time";
import { DataTable, EmptyRow, QA_LABELS, ScriptTag, Td, Th, Tr, buttonClass } from "@/components/rc";
import { ErrorNote, PageTitle, Ring } from "@/components/admin/bits";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
type Key = (typeof QA_KEYS)[number];
const RULE: Record<Key, string> = {
  max_two_pushes: "Asks at most twice after a no.", no_rates_quoted: "Never names a rate or payment.",
  identified_as_ai: "Says it is an AI assistant in the opener.", banned_words_absent: "No “guaranteed”, “pre-approved”, “free money”.",
};
const RANGES = { "7d": { label: "Last 7 days", days: 7 }, "30d": { label: "Last 30 days", days: 30 }, all: { label: "All time", days: null } } as const;
type RangeKey = keyof typeof RANGES;
const color = (rate: number | null) => (rate == null ? "var(--rc-track)" : rate >= 98 ? "var(--rc-success-text)" : rate >= 90 ? "var(--rc-warning)" : "var(--rc-danger)");

function RateCell({ rate, fail }: { rate: number | null; fail: number }) {
  return (
    <span className="flex items-center gap-2 whitespace-nowrap">
      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-rc-track" aria-hidden="true"><span className="block h-full origin-left animate-[rc-grow-x_.7s_var(--rc-ease-standard)_.2s_both] rounded-full" style={{ width: `${rate ?? 0}%`, background: color(rate) }} /></span>
      <span className="rc-num text-[13px]">{rate == null ? "—" : `${Math.round(rate)}%`}</span>
      <span className={`text-xs ${fail ? "text-rc-danger-text" : "text-rc-muted"}`}>{fail} fail{fail === 1 ? "" : "s"}</span>
    </span>
  );
}

export default async function QaPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  if (!can(s.role, "qa_view")) return <div className="flex flex-col gap-4"><PageTitle title="QA checks" /><ErrorNote>Your role cannot view QA checks.</ErrorNote></div>;
  const sp = await searchParams; const r = Array.isArray(sp.range) ? sp.range[0] : sp.range; const range: RangeKey = r === "30d" || r === "all" ? r : "7d";
  const now = new Date(); const days = RANGES[range].days;
  const from = days ? ptToUtc(ptParts(new Date(now.getTime() - (days - 1) * 86400_000)).date, "00:00") : undefined;
  const d = await qaDashboard(s, { from }).catch(() => null);
  if (!d) return <div className="flex flex-col gap-4"><PageTitle title="QA checks" /><ErrorNote>Could not load QA data. Refresh to try again.</ErrorNote></div>;
  const x = await qaExtras(s, d.failures.map((f) => f.callId), now).catch(() => null);
  const all = Object.fromEntries(QA_KEYS.map((k) => { const pass = d.groups.reduce((a, g) => a + g.guardrails[k].pass, 0); const fail = d.groups.reduce((a, g) => a + g.guardrails[k].fail, 0); return [k, { pass, fail, rate: pass + fail ? Math.round((pass / (pass + fail)) * 1000) / 10 : null }]; })) as Record<Key, { pass: number; fail: number; rate: number | null }>;
  const trend = x?.trend ?? []; const graded7 = trend.reduce((a, t) => a + t.graded, 0);
  const trendAll = graded7 ? Math.round(trend.reduce((a, t) => a + (t.rate ?? 0) * t.graded, 0) / graded7) : null;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="QA checks" sub={`Pass rate per check, by script and agent version · ${d.totalGraded} graded call${d.totalGraded === 1 ? "" : "s"} · calls with no conversation are not graded`}>
        <details className="group relative">
          <summary className={buttonClass("secondary", "md", "list-none [&::-webkit-details-marker]:hidden")}>{RANGES[range].label}</summary>
          <div className="absolute right-0 z-30 mt-1.5 flex w-[180px] flex-col gap-1 rounded-rc-card border border-rc-border bg-rc-surface p-2 shadow-rc-pop">
            {(Object.keys(RANGES) as RangeKey[]).map((k) => <Link key={k} href={k === "7d" ? "/qa" : `/qa?range=${k}`} className={`rounded-[6px] px-2.5 py-1.5 text-[13px] no-underline hover:bg-rc-canvas max-md:flex max-md:min-h-11 max-md:items-center ${k === range ? "font-semibold text-rc-text" : "text-rc-text-2"}`}>{RANGES[k].label}</Link>)}
          </div>
        </details>
        <Link href="/calls?qa=fail" className={buttonClass("secondary", "md")}>Failed calls in Calls<ChevronRight aria-hidden="true" /></Link>
      </PageTitle>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 min-[1200px]:grid-cols-4">
        {QA_KEYS.map((k) => {
          const g = all[k];
          return (
            <section key={k} aria-label={QA_LABELS[k]} className="flex items-center gap-4 rounded-rc-card border border-rc-border bg-rc-surface p-4">
              <Ring value={(g.rate ?? 0) / 100} size={72} stroke={7} color={color(g.rate)} label={`${QA_LABELS[k]}: ${g.rate == null ? "not graded" : `${g.rate}% pass`}`}>{g.rate == null ? "—" : `${Math.round(g.rate)}%`}</Ring>
              <div className="min-w-0">
                <h2 className="m-0 text-sm font-semibold">{QA_LABELS[k]}</h2>
                <div className={`text-xs ${g.fail ? "text-rc-danger-text" : "text-rc-success-text"}`}>{g.fail} fail{g.fail === 1 ? "" : "s"}</div>
                <p className="mb-0 mt-1 text-xs text-rc-muted">{RULE[k]}</p>
              </div>
            </section>
          );
        })}
      </div>

      <div className="grid items-start gap-4 min-[1200px]:grid-cols-[2fr_1fr]">
        <section className="min-w-0 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
          <header className="border-b border-rc-border px-4 py-3"><h2 className="m-0 text-base font-semibold">By script and agent version</h2></header>
          <DataTable label="Pass rate by script and agent version" className="rounded-none border-0">
            <thead><tr><Th>Script</Th><Th>Version</Th><Th>Calls</Th>{QA_KEYS.map((k) => <Th key={k} className="!whitespace-normal">{QA_LABELS[k]}</Th>)}</tr></thead>
            <tbody>
              {d.groups.length === 0 && <EmptyRow cols={7}>No graded calls in this range. Results appear after calls finish.</EmptyRow>}
              {d.groups.map((g) => (
                <Tr key={`${g.variant}${g.agentVersionId}`}>
                  <Td><ScriptTag variant={g.variant} /></Td><Td mono>{g.agentVersion}</Td><Td mono>{g.total}</Td>
                  {QA_KEYS.map((k) => <Td key={k}><RateCell rate={g.guardrails[k].rate} fail={g.guardrails[k].fail} /></Td>)}
                </Tr>
              ))}
              {d.groups.length > 1 && (
                <tr className="bg-rc-subtle font-semibold"><Td>All</Td><Td /><Td mono>{d.totalGraded}</Td>{QA_KEYS.map((k) => <Td key={k}><RateCell rate={all[k].rate} fail={all[k].fail} /></Td>)}</tr>
              )}
            </tbody>
          </DataTable>
        </section>

        <section className="min-w-0 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
          <header className="flex items-baseline justify-between gap-2 border-b border-rc-border px-4 py-3"><h2 className="m-0 text-base font-semibold">All 4 pass · last 7 days</h2><span className="rc-num text-sm font-semibold">{trendAll == null ? "—" : `${trendAll}%`}</span></header>
          <div className="p-4">{trend.length ? <TrendChart points={trend} /> : <p className="m-0 text-sm text-rc-muted">No trend data.</p>}</div>
        </section>
      </div>

      <section className="min-w-0 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
        <header className="flex items-center gap-2 border-b border-rc-border px-4 py-3">
          <h2 className="m-0 text-base font-semibold">Failing calls</h2><span className="rc-num flex-1 text-sm font-semibold text-rc-danger-text">{d.failures.length}</span>
          <Link href="/calls?qa=fail" className="inline-flex text-[13px] text-rc-info-text underline max-md:min-h-11 max-md:items-center">See all in Calls</Link>
        </header>
        {d.failures.length === 0 ? <p className="m-0 px-4 py-8 text-center text-sm text-rc-muted">No failing calls in this range.</p> : (
          <ul className="m-0 list-none divide-y divide-rc-border-soft p-0">
            {d.failures.map((f) => (
              <li key={f.callId} className="flex flex-wrap items-start gap-3 px-4 py-3">
                <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-[8px] bg-rc-danger-tint text-rc-danger-text" aria-hidden="true"><CircleAlert className="size-4" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{x?.names[f.callId] ?? "Homeowner"}</span>
                    {f.failed.map((c) => <span key={c.check} className="rounded-full bg-rc-danger-tint px-2 py-0.5 text-xs font-medium text-rc-danger-strong">{QA_LABELS[c.check as Key] ?? c.check}</span>)}
                  </div>
                  <div className="mt-0.5 text-xs text-rc-muted">{f.whenPT} PT · Script {f.variant} · {f.agentVersion}</div>
                  {f.failed.filter((c) => c.evidence).map((c) => <p key={c.check} className="mb-0 mt-1.5 border-l-2 border-rc-border-strong pl-2.5 text-[13px] text-rc-text-2">{c.evidence}</p>)}
                </div>
                <Link href={f.href} className={buttonClass("secondary", "md")}>Open call<ChevronRight aria-hidden="true" /></Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="m-0 text-xs text-rc-muted">Calls with no conversation are not graded; script-test runs are excluded.</p>
    </div>
  );
}

/** Small line chart, 80–100% band, dips under 98% marked amber. */
function TrendChart({ points }: { points: { day: string; graded: number; rate: number | null }[] }) {
  const W = 320, H = 110, L = 12, R = 28, T = 8, B = 18; const lo = 80;
  const xAt = (i: number) => L + (i * (W - L - R)) / Math.max(1, points.length - 1);
  const yAt = (r: number) => T + ((100 - Math.max(lo, r)) / (100 - lo)) * (H - T - B);
  const pts = points.map((p, i) => ({ ...p, x: xAt(i), y: p.rate == null ? null : yAt(p.rate) }));
  const line = pts.filter((p) => p.y != null).map((p) => `${p.x},${p.y}`).join(" ");
  const label = points.map((p) => `${fmtPT(`${p.day}T12:00:00Z`, "EEE")} ${p.rate == null ? "no calls" : `${p.rate}%`}`).join(", ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`All 4 checks pass, per day: ${label}`}>
      {[100, 95, 90, 85, 80].map((g) => <g key={g}><line x1={L} x2={W - R} y1={yAt(g)} y2={yAt(g)} stroke="var(--rc-border-soft)" /><text x={W - R + 4} y={yAt(g) + 3} fontSize="8" fill="var(--rc-text-muted)" fontFamily="var(--rc-mono)">{g}%</text></g>)}
      {line && <polyline points={line} fill="none" stroke="var(--rc-ink)" strokeWidth="1.5" className="animate-[rc-sweep_.8s_var(--rc-ease-inout)_both]" />}
      {pts.map((p) => p.y != null && <circle key={p.day} cx={p.x} cy={p.y} r="2.6" fill={p.rate! < 98 ? "var(--rc-warning)" : "var(--rc-ink)"} />)}
      {pts.map((p) => <text key={`t${p.day}`} x={p.x} y={H - 4} fontSize="8" textAnchor="middle" fill="var(--rc-text-muted)">{fmtPT(`${p.day}T12:00:00Z`, "EEE")}</text>)}
    </svg>
  );
}
