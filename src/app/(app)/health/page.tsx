import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { Check, CircleAlert, Download, TriangleAlert } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { healthView } from "@/lib/queries";
import { auditView, AUDIT_CATEGORIES, healthExtras, isAuditCategory, HEARTBEAT_BUCKETS } from "@/lib/read-monitor";
import { envFlags, getSettings } from "@/lib/settings";
import { fmtPT } from "@/lib/time";
import { Chip, DataTable, EmptyRow, Pill, Td, Th, Tr, buttonClass } from "@/components/rc";
import { Avatar, ErrorNote, PageTitle, Ring } from "@/components/admin/bits";
import { LiveRefresh } from "@/components/admin/live-refresh";
import { runChecksAction } from "@/app/actions/settings";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const age = (m: number | null) => (m == null ? "never" : m < 1 ? "just now" : m < 120 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`);
const hour12 = (h: number) => (h % 24 === 0 ? "12 AM" : h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`);
const every = (m: number) => (m === 60 ? "every 1 hour" : `every ${m} min`);
const countdown = (sec: number | null) => (sec == null ? "—" : sec >= 600 ? `${Math.round(sec / 60)} min` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`);
const ERR = [
  { key: "failed", label: "failed", color: "var(--rc-danger)" }, { key: "timedOut", label: "timed out", color: "var(--rc-warning)" },
  { key: "sms", label: "SMS", color: "var(--rc-info)" }, { key: "cron", label: "cron", color: "var(--rc-ink)" },
] as const;

function Tile({ label, value, sub, children }: { label: string; value: ReactNode; sub: ReactNode; children?: ReactNode }) {
  return (
    <div className="min-w-0 px-4 py-3.5 [box-shadow:-1px_0_0_var(--rc-border),0_-1px_0_var(--rc-border)]">
      <div className="rc-label">{label}</div>
      <div className="mt-1 flex items-center gap-2 text-[22px] font-semibold leading-tight">{value}{children}</div>
      <div className="mt-0.5 text-xs text-rc-muted">{sub}</div>
    </div>
  );
}

export default async function HealthPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  if (!can(s.role, "health_view")) return <div className="flex flex-col gap-4"><PageTitle title="Health" /><ErrorNote>Your role cannot view system health.</ErrorNote></div>;
  const sp = await searchParams; const cat = Array.isArray(sp.audit) ? sp.audit[0] : sp.audit; const category = isAuditCategory(cat) ? cat : undefined;
  const now = new Date();
  const [h, x, st] = await Promise.all([healthView(s, now).catch(() => null), healthExtras(s, now).catch(() => null), getSettings().catch(() => null)]);
  if (!h || !x) return <div className="flex flex-col gap-4"><PageTitle title="Health" /><ErrorNote>Could not load health data. Refresh to try again.</ErrorNote></div>;
  const audit = can(s.role, "audit_view") ? await auditView(s, { category, limit: 50 }).catch(() => null) : null;
  const silent = new Set(h.alerts.some((a) => a.code === "webhook_silent") ? ["elevenlabs", "twilio-voice"] : []);
  const errTotal = h.errors24h.total; const maxHour = Math.max(1, ...Array.from({ length: 24 }, (_, i) => x.hours.failed[i] + x.hours.timedOut[i] + x.hours.sms[i] + x.hours.cron[i]));
  const voiceNever = !h.webhooks.find((w) => w.provider === "twilio-voice")?.lastAt;

  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="Health" sub="Webhooks, cron jobs and errors · refreshes every 30 seconds"><LiveRefresh at={h.generatedAt} onRun={runChecksAction} /></PageTitle>

      {/* Hero */}
      <section aria-label="Status" className="grid overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface min-[1000px]:grid-cols-[minmax(280px,1fr)_2fr]">
        <div className="flex items-center gap-5 p-6">
          <span className="relative inline-flex size-16 shrink-0 items-center justify-center">
            <span aria-hidden="true" className={`absolute inset-0 rounded-full border-2 ${h.ok ? "border-rc-success-tint" : "border-rc-danger-tint"}`} />
            <span aria-hidden="true" className={`inline-flex size-11 items-center justify-center rounded-full text-white ${h.ok ? "bg-rc-success-text" : "bg-rc-danger-text"} animate-[rc-pop_.48s_var(--rc-ease-enter)_both]`}>
              {h.ok ? <Check className="size-6" strokeWidth={2.5} /> : <TriangleAlert className="size-6" />}
            </span>
          </span>
          <div>
            <h2 className="m-0 text-2xl font-semibold">{h.ok ? (errTotal ? "No active alerts" : "All clear") : `${h.alerts.length} alert${h.alerts.length > 1 ? "s" : ""}`}</h2>
            {h.ok ? <p className="mb-0 mt-1 text-sm text-rc-text-2">Nothing needs attention right now. {errTotal} error{errTotal === 1 ? "" : "s"} in the last 24 hours.</p>
              : <ul className="mb-0 mt-1 list-none p-0 text-sm text-rc-danger-strong">{h.alerts.map((a) => <li key={a.code + a.message}>{a.message}</li>)}</ul>}
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3">
          <Tile label="Mode" value={h.mode === "live" ? "Live" : "Test"} sub={`DB ${st?.mode ?? "—"} · env ${envFlags().outboundLive ? "live" : "test"}`} />
          <Tile label="Kill switch" value={<span className={h.killSwitch ? "text-rc-danger-text" : ""}>{h.killSwitch ? "On" : "Off"}</span>} sub={h.killSwitch ? "Nothing dials or texts" : "Calls can dial"} />
          <Tile label="Dialer" value={<span className="inline-flex items-center gap-1.5">{h.dialerEnabled && <span className="size-2 rounded-full bg-rc-success" aria-hidden="true" />}{h.dialerEnabled ? "On" : "Off"}</span>} sub={st ? `${st.maxConcurrent} line${st.maxConcurrent > 1 ? "s" : ""} · ${hour12(st.windowStartHour)}–${hour12(st.windowEndHour)} PT` : "—"} />
          <Tile label="Active calls" value={<span className="rc-num">{h.calls.active}</span>} sub={h.calls.active ? "Live right now" : "No call in progress"}>
            {h.calls.active > 0 && <span aria-hidden="true" className="inline-flex h-4 items-end gap-[2px]">{[0, 1, 2, 3].map((i) => <i key={i} className="block h-full w-[3px] origin-bottom animate-[rc-wave_1s_ease-in-out_infinite] rounded-full bg-rc-success" style={{ animationDelay: `${i * 120}ms` }} />)}</span>}
          </Tile>
          <Tile label="ElevenLabs credits" value={<span className={`rc-num ${h.credits.state === "critical" ? "text-rc-danger-text" : h.credits.state === "warn" ? "text-rc-warning-text" : ""}`}>{h.credits.state === "critical" && h.credits.limit == null ? "Used up" : h.credits.limit == null ? "Unknown" : `${h.credits.used!.toLocaleString("en-US")} of ${h.credits.limit.toLocaleString("en-US")} used`}</span>}
            sub={h.credits.state === "critical" ? "Calls will fail until you top up" : h.credits.limit == null ? "The API key cannot read the plan" : h.credits.resetPT ? `${h.credits.state === "warn" ? "Running low · " : ""}resets ${h.credits.resetPT} PT` : h.credits.state === "warn" ? "Running low" : "OK"} />
          <Tile label="Stale calls" value={<span className={`rc-num ${h.calls.stale ? "text-rc-warning-text" : ""}`}>{h.calls.stale}</span>} sub={st ? `queued >${st.staleQueuedMin} min · live >${st.staleInProgressMin} min` : "—"} />
          <Tile label="Errors · 24h" value={<span className={`rc-num ${errTotal ? "text-rc-danger-text" : ""}`}>{errTotal}</span>} sub={`${h.errors24h.callsFailed} failed · ${h.errors24h.callsTimedOut} timed out · ${h.errors24h.smsFailed} SMS · ${h.errors24h.cronFailed} cron`} />
        </div>
      </section>

      <div className="grid gap-4 min-[1100px]:grid-cols-[1.2fr_1fr]">
        {/* Webhooks */}
        <section className="min-w-0 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
          <header className="flex flex-wrap items-baseline gap-2 border-b border-rc-border px-4 py-3"><h2 className="m-0 flex-1 text-base font-semibold">Last webhook per provider</h2><span className="text-xs text-rc-muted">Alert after {h.silenceThresholdMin} min of silence while calls are active</span></header>
          <div className="hidden justify-end gap-1 px-4 pt-2 font-mono text-[10px] text-rc-muted sm:flex" aria-hidden="true"><span className="mr-auto" /><span className="flex w-[180px] justify-between pr-[86px]"><span>24h ago</span><span>now</span></span></div>
          <ul className="m-0 list-none divide-y divide-rc-border-soft p-0">
            {h.webhooks.map((w) => {
              const beats = x.heartbeat[w.provider] ?? new Array(HEARTBEAT_BUCKETS).fill(0); const state = !w.lastAt ? "never" : silent.has(w.provider) ? "silent" : "ok";
              return (
                <li key={w.provider} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
                  <span className="w-[150px] font-mono text-[13px]">{w.provider}</span>
                  <span className="w-[90px] text-[13px] text-rc-muted">{age(w.ageMin)}</span>
                  <span role="img" aria-label={`${beats.filter((b) => b > 0).length} of 48 half hours had a webhook`} className="flex h-5 flex-1 items-end gap-px sm:max-w-[180px]">
                    {beats.map((b, i) => <i key={i} className={`block flex-1 rounded-[1px] ${b > 0 ? "h-full bg-rc-success-text" : "h-1/3 bg-rc-track"}`} />)}
                  </span>
                  {state === "ok" ? <Pill tone="success" icon={<span className="size-1.5 rounded-full bg-rc-success" />}>OK</Pill> : state === "silent" ? <Pill tone="warning">Silent</Pill> : <Pill>Never</Pill>}
                </li>
              );
            })}
          </ul>
          {voiceNever && (
            <div className="flex flex-wrap items-start gap-2 border-t border-rc-border bg-rc-warning-tint px-4 py-2.5 text-[13px] text-rc-warning-strong">
              <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span className="flex-1">Twilio has never called back. Check APP_BASE_URL is a public https URL and the number’s status callback is set.</span>
              <Link href="/settings#set-integrations" className="underline">Open Integrations</Link>
            </div>
          )}
        </section>

        {/* Cron */}
        <section className="min-w-0 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
          <header className="flex flex-wrap items-baseline gap-2 border-b border-rc-border px-4 py-3"><h2 className="m-0 flex-1 text-base font-semibold">Cron jobs</h2><span className="text-xs text-rc-muted">Last 10 runs · next run</span></header>
          <ul className="m-0 list-none divide-y divide-rc-border-soft p-0">
            {h.cron.map((c) => {
              const ex = x.cron.find((e) => e.name === c.name)!;
              return (
                <li key={c.name} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
                  <span className="min-w-[130px] flex-1"><span className="block font-mono text-[13px]">{c.name}</span><span className="block text-xs text-rc-muted">{every(ex.everyMin)} · {age(c.ageMin)}</span></span>
                  <span role="img" aria-label={`Last ${ex.last10.length} runs: ${ex.last10.filter((o) => o === false).length} failed`} className="flex gap-[3px]">
                    {Array.from({ length: 10 }, (_, i) => { const o = ex.last10[i - (10 - ex.last10.length)]; return <i key={i} className={`block size-2 rounded-[2px] ${o === undefined ? "bg-rc-track" : o === false ? "bg-rc-danger" : o === null ? "bg-rc-border-strong" : "bg-rc-success-text"}`} />; })}
                  </span>
                  <span className="inline-flex w-[70px] items-center gap-1.5">
                    <Ring value={ex.nextInSec == null ? 0 : 1 - ex.nextInSec / (ex.everyMin * 60)} size={16} stroke={2.5} label={`Next run in ${countdown(ex.nextInSec)}`} />
                    <span className="rc-num text-[11px] text-rc-muted">{countdown(ex.nextInSec)}</span>
                  </span>
                  {c.ok == null ? <Pill>Never run</Pill> : c.ok ? <Pill tone="success" icon={<span className="size-1.5 rounded-full bg-rc-success" />}>OK</Pill> : <Pill tone="danger" title={c.error ?? undefined}>Failed</Pill>}
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      {/* Errors */}
      <section className="min-w-0 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
        <header className="flex flex-wrap items-center gap-3 border-b border-rc-border px-4 py-3">
          <h2 className="m-0 min-w-[200px] flex-1 text-base font-semibold">Errors · last 24 hours</h2>
          {ERR.map((e) => <span key={e.key} className="inline-flex items-center gap-1 text-xs text-rc-text-2"><span className="size-2 rounded-full" style={{ background: e.color }} aria-hidden="true" />{e.label}</span>)}
        </header>
        <div className="relative px-4 pb-3 pt-6">
          {errTotal === 0 && <div className="absolute inset-x-0 top-6 flex justify-center"><span className="inline-flex items-center gap-1.5 rounded-full border border-rc-border bg-rc-surface px-3 py-1 text-[13px] text-rc-success-text"><Check className="size-3.5" aria-hidden="true" />No errors in the last 24 hours</span></div>}
          <div role="img" aria-label={`Errors per hour, last 24 hours: ${errTotal} in total`} className="flex h-[72px] items-end gap-[3px]">
            {Array.from({ length: 24 }, (_, i) => {
              const parts = ERR.map((e) => ({ ...e, n: x.hours[e.key][i] })); const tot = parts.reduce((a, p) => a + p.n, 0);
              return (
                <span key={i} className="flex flex-1 flex-col-reverse overflow-hidden rounded-[2px]" style={{ height: tot ? `${Math.max(8, (tot / maxHour) * 100)}%` : 3, background: tot ? undefined : "var(--rc-track)" }}>
                  {parts.filter((p) => p.n).map((p) => <i key={p.key} className="block" style={{ flex: p.n, background: p.color }} />)}
                </span>
              );
            })}
          </div>
          <div className="mt-1.5 flex justify-between font-mono text-[10px] text-rc-muted" aria-hidden="true"><span>{fmtPT(new Date(now.getTime() - 23 * 3600_000), "h a")}</span><span>{fmtPT(new Date(now.getTime() - 12 * 3600_000), "h a")}</span><span>now</span></div>
        </div>
      </section>

      {/* Audit log */}
      {audit !== null && (
        <section id="audit" className="min-w-0 scroll-mt-4 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface">
          <header className="flex flex-wrap items-center gap-2 border-b border-rc-border px-4 py-3">
            <h2 className="m-0 text-base font-semibold">Audit log</h2><span className="flex-1 text-xs text-rc-muted">latest 50 · admins only · times PT</span>
            <div role="tablist" aria-label="Audit category" className="flex flex-wrap gap-1.5">
              <Chip label="All" selected={!category} href="/health#audit" />
              {(Object.keys(AUDIT_CATEGORIES) as (keyof typeof AUDIT_CATEGORIES)[]).map((k) => <Chip key={k} label={AUDIT_CATEGORIES[k].label} selected={category === k} href={`/health?audit=${k}#audit`} />)}
            </div>
            <a href={`/health/audit.csv${category ? `?category=${category}` : ""}`} className={buttonClass("secondary", "md")}><Download aria-hidden="true" />Export CSV</a>
          </header>
          <DataTable label="Audit log" className="rounded-none border-0">
            <thead><tr><Th>When (PT)</Th><Th>Actor</Th><Th>Action</Th><Th>Entity</Th></tr></thead>
            <tbody>
              {audit.length === 0 && <EmptyRow cols={4}>No audit entries{category ? " in this category" : ""}.</EmptyRow>}
              {audit.map((a) => (
                <Tr key={a.id}>
                  <Td mono>{fmtPT(a.at, "MMM d · h:mm a")}</Td>
                  <Td><span className="inline-flex items-center gap-2"><Avatar name={a.actor} system={a.system} dark /><span className="font-mono text-[13px]">{a.actor === "agent" ? "Reconnect" : a.actor}</span></span></Td>
                  <Td><span className="rounded-[5px] bg-rc-subtle px-1.5 py-0.5 font-mono text-xs">{a.action}</span></Td>
                  <Td><span className="block font-mono text-xs text-rc-text-2">{a.entity}</span>{a.note && <span className="block max-w-[360px] truncate text-xs text-rc-muted" title={a.note}>{a.note}</span>}</Td>
                </Tr>
              ))}
            </tbody>
          </DataTable>
        </section>
      )}
    </div>
  );
}
