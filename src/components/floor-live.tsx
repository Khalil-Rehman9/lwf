"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import useSWR from "swr";
import type { floorSnapshot } from "@/lib/queries";
import { Badge, Card, Empty, ErrorBox } from "./ui";
import { fmtDuration, human } from "./format";

export type Snapshot = Awaited<ReturnType<typeof floorSnapshot>>;
const fetcher = async (u: string): Promise<Snapshot> => {
  const r = await fetch(u, { cache: "no-store" });
  if (!r.ok) throw new Error(r.status === 401 ? "signed_out" : "failed");
  return r.json();
};
type Tab = "floor" | "make" | "calendar";

export function FloorLive({ initial }: { initial: Snapshot }) {
  const { data, error, isValidating } = useSWR("/api/floor", fetcher, { fallbackData: initial, refreshInterval: 5000, revalidateOnFocus: true });
  const d = data ?? initial;
  const [tab, setTab] = useState<Tab>("floor");
  const [now, setNow] = useState(() => Date.parse(initial.generatedAt));
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const gen = Date.parse(d.generatedAt);
  const drift = Math.max(0, Math.round((Math.max(now, gen) - gen) / 1000));
  const { header: h } = d;
  const pct = d.minutes.cap > 0 ? Math.min(100, Math.round((d.minutes.used / d.minutes.cap) * 100)) : 0;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-border bg-card px-4 py-3 shadow-card">
        <p className="text-base">
          <strong className="tabular-nums">{h.activeLines}</strong> {h.activeLines === 1 ? "line" : "lines"} calling now
          <span className="text-muted"> · </span><strong className="tabular-nums">{h.callsToday}</strong> calls today
          <span className="text-muted"> · </span><strong className="tabular-nums">{h.bookedToday}</strong> booked today
          {h.groups.length > 0 && <span className="text-muted"> · calling: {h.groups.map((g) => `${g.name} (${g.n})`).join(", ")}</span>}
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge tone={d.mode === "live" ? "bad" : "info"}>{d.mode === "live" ? "LIVE" : "TEST"} mode</Badge>
          {d.killSwitch && <Badge tone="warn">Kill switch ON</Badge>}
          {!d.dialerEnabled && <Badge tone="neutral" title="DIALER_ENABLED is off: campaigns are paused">Dialer off</Badge>}
          <span className="inline-flex items-center gap-2" title={`${d.minutes.used} of ${d.minutes.cap} minutes this month`}>
            <span className="tabular-nums text-fg-secondary">{d.minutes.used} / {d.minutes.cap} min</span>
            <span className="h-1.5 w-20 overflow-hidden rounded-full bg-soft2"><span className={`block h-full ${pct >= 90 ? "bg-[#ef4444]" : "bg-brand"}`} style={{ width: `${pct}%` }} /></span>
          </span>
          <span className="text-muted" aria-live="polite">{error ? "Reconnecting…" : isValidating ? "Updating…" : `Updated ${drift}s ago`}</span>
        </div>
      </div>
      {error && <ErrorBox>{error.message === "signed_out" ? <>Your session expired. <Link className="underline" href="/login">Sign in again</Link>.</> : "Could not refresh the floor. Showing the last data."}</ErrorBox>}

      <div role="tablist" aria-label="Floor sections" className="rail-scroll flex gap-1 overflow-x-auto border-b border-border">
        {([["floor", "Floor"], ["make", `Calls to make (${d.callsToMake})`], ["calendar", "Tal's calendar"]] as [Tab, string][]).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`-mb-px min-h-10 whitespace-nowrap border-b-2 px-3.5 py-2 text-sm ${tab === k ? "border-brand font-semibold text-br-fg" : "border-transparent text-fg-secondary hover:text-fg"}`}>{label}</button>
        ))}
      </div>

      {tab === "floor" && (
        <>
          <div>
            <h2 className="mb-2.5 text-[15px] font-semibold tracking-[-0.01em]">Live calls</h2>
            {d.liveCalls.length === 0 ? <Empty>No calls in progress. Calls appear here within a few seconds of dialing.</Empty> : (
              <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {d.liveCalls.map((c) => {
                  const elapsed = c.status === "in_progress" ? c.elapsedSec + drift : 0;
                  return (
                    <li key={c.id} className={`flex flex-col rounded-card border bg-card p-4 shadow-card transition-[transform,box-shadow] duration-200 hover:-translate-y-[3px] hover:shadow-lift ${c.stale ? "border-[#fbbf24] opacity-[.85]" : "border-border"}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div><div className="font-medium">{c.leadName}</div><div className="text-xs text-muted">{c.city} · {c.dialed}{c.testPhone ? " (test phone)" : ""} · script {c.variant}</div></div>
                        <div className="flex flex-col items-end gap-1">
                          {c.stale ? <Badge tone="warn" title="Over the time threshold; not counted in lines calling">Stale</Badge> : <Badge tone={c.status === "in_progress" ? "good" : "info"}><span aria-hidden="true" className={`pulse !mr-1.5 ${c.status === "in_progress" ? "" : "ring"}`} />{human(c.status)}</Badge>}
                          {c.status === "in_progress" && !c.stale && <span className="inline-flex items-center font-mono text-sm tabular-nums" aria-label={`Talking for ${fmtDuration(elapsed)}`}>{fmtDuration(elapsed)}<span aria-hidden="true" className="wave"><i /><i /><i /><i /></span></span>}
                          {c.status === "in_progress" && c.stale && <span className="font-mono text-sm tabular-nums text-muted">{fmtDuration(elapsed)}</span>}
                        </div>
                      </div>
                      <ol className="mt-3 flex flex-wrap gap-1.5" aria-label="Script progress">
                        {c.progressSteps.map((s, i) => (
                          <li key={s} aria-current={i === c.progressStep ? "step" : undefined} className={`rounded-full border px-2.5 py-0.5 text-xs ${i < c.progressStep ? "border-brand bg-brand text-white" : i === c.progressStep ? "border-brand font-semibold text-br-fg" : "border-border text-muted"}`}>{s}</li>
                        ))}
                      </ol>
                      <p className="mt-3 min-h-10 flex-1 text-sm italic text-fg-secondary">{c.lastAgentLine ? `“${c.lastAgentLine}”` : <span className="text-muted not-italic">Reconnect has not spoken yet.</span>}</p>
                      <div className="mt-2 flex items-center justify-between text-xs text-muted"><span>{c.campaign ?? human(c.source)}</span><Link className="font-medium text-link hover:underline" href={c.href}>Open call</Link></div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title={`Booked with Tal today (${d.bookedToday.length})`}>
              {d.bookedToday.length === 0 ? <Empty>No bookings yet today.</Empty> : (
                <ul className="divide-y divide-border text-sm">{d.bookedToday.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><strong>{b.leadName ?? "Manual booking"}</strong>{b.city && <span className="text-muted"> · {b.city}</span>}</span><span className="flex items-center gap-2"><span className="whitespace-nowrap tabular-nums">{b.startAtPT}</span><Badge tone={b.status === "confirmed" ? "good" : "brand"}>{human(b.status)}</Badge></span></li>
                ))}</ul>
              )}
            </Card>
            <Card title={`Asked for a call back (${d.callbacks.length})`}>
              {d.callbacks.length === 0 ? <Empty>Nobody is waiting for a call back.</Empty> : (
                <ul className="divide-y divide-border text-sm">{d.callbacks.map((c) => (
                  <li key={c.leadId} className="flex items-center justify-between gap-2 py-2"><Link className="font-medium hover:underline" href={`/leads/${c.leadId}`}>{c.name}</Link><span className="text-muted">{c.city}{c.nextCallAtPT ? ` · ${c.nextCallAtPT}` : ""}</span></li>
                ))}</ul>
              )}
            </Card>
          </div>
        </>
      )}
      {tab === "make" && (
        <Card title="Calls to make">
          <p className="text-sm"><strong className="text-2xl tabular-nums">{d.callsToMake}</strong> leads still pending in running campaigns.</p>
          <p className="mt-2 text-sm text-muted">{d.dialerEnabled ? "The dialer is on." : "The dialer is off, so running campaigns show as paused."} <Link className="text-link hover:underline" href="/campaigns">Open campaigns</Link></p>
        </Card>
      )}
      {tab === "calendar" && (
        <Card title="Tal's calendar today">
          {d.bookedToday.length === 0 ? <Empty>Nothing booked today.</Empty> : <ul className="text-sm">{d.bookedToday.map((b) => <li key={b.id} className="py-1">{b.startAtPT} · {b.leadName ?? "Manual booking"} · {human(b.status)}</li>)}</ul>}
          <p className="mt-3 text-sm"><Link className="text-link hover:underline" href="/calendar">Open the full calendar</Link></p>
        </Card>
      )}
    </div>
  );
}
