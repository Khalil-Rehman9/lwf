import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, Phone, TriangleAlert } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { queueView, type QueueFilter, type QueueState } from "@/lib/read-queue";
import { clockPT, dayLabelPT, plural } from "@/lib/format-pt";
import { whenShortPT } from "@/lib/next-step";
import { withParam } from "@/lib/panel-url";
import { ButtonLink, Chip, DataTable, Dot, EmptyRow, KpiRow, KpiStat, OUTCOME_META, Pill, Stack, TablePager, Td, Th, Tr, isOutcome, type ToneName } from "@/components/rc";
import { ActButton } from "@/components/rc/action";
import { callNowAction } from "@/app/actions/leads";
import { skipQueueAction } from "@/app/actions/campaigns";
import { skipLabel } from "@/lib/read-campaigns";
import { FilterSelect } from "../leads/_components/controls";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const PATH = "/queue";
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || "";
const STATE: Record<QueueState | "paused", { label: string; tone: ToneName; dot: string }> = {
  ready: { label: "Ready", tone: "success", dot: "var(--rc-success)" }, callback: { label: "Callback", tone: "warning", dot: "var(--rc-warning)" },
  retry: { label: "Retry", tone: "danger", dot: "var(--rc-danger)" }, cooldown: { label: "Cooldown", tone: "neutral", dot: "var(--rc-text-faint)" },
  blocked: { label: "Will skip", tone: "danger", dot: "var(--rc-danger-text)" }, paused: { label: "Paused", tone: "neutral", dot: "var(--rc-border-strong)" },
};
const TICK: Record<string, string> = { ready: "var(--rc-ink)", callback: "var(--rc-warning)", retry: "var(--rc-danger)", cooldown: "var(--rc-text-faint)" };

export default async function QueuePage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams; const now = new Date();
  const stRaw = one(sp.state); const state = (["ready", "callback", "retry", "cooldown", "blocked"].includes(stRaw) ? stRaw : "all") as QueueFilter;
  const campaignId = one(sp.campaign) || undefined;
  const q = await queueView(s, { state, campaignId, page: Math.max(1, Number(one(sp.page)) || 1) }, now).catch(() => null);
  const dial = can(s.role, "call_now"); const skip = can(s.role, "campaign_manage");
  const when = (iso: string | null, est: boolean) => (iso ? `${est ? "~" : ""}${whenShortPT(iso, now)}` : "—");
  const lastText = (o: string | null, at: string) => { const d = dayLabelPT(at, now); return `${isOutcome(o) ? OUTCOME_META[o].short : "No result"} · ${d === "Today" ? `today ${clockPT(at)}` : d}`; };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[240px] flex-1">
          <h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">Calls to make</h1>
          {q && <p className="mb-0 mt-1 text-sm text-rc-muted">{plural(q.total, "lead")} still pending in running campaigns{q.total > 0 ? " · in the order the dialer will call them" : ""}</p>}
        </div>
        <ButtonLink href="/campaigns" iconRight={<ChevronRight aria-hidden="true" />}>Open campaigns</ButtonLink>
      </div>

      {q?.paused && (
        <p role="status" className="m-0 flex flex-wrap items-center gap-2 rounded-rc-card border border-dashed border-rc-warning bg-rc-warning-tint px-4 py-2.5 text-[13px] text-rc-warning-strong">
          <TriangleAlert className="size-4" aria-hidden="true" />
          {!q.dialerEnabled ? "The dialer is off, so running campaigns show as paused." : "The kill switch is on, so nothing dials. Every row shows as paused."}
          <Link href={q.dialerEnabled ? "/settings#set-safety" : "/campaigns"} className="font-medium text-rc-warning-strong underline">{q.dialerEnabled ? "Open Safety settings" : "Open campaigns"}</Link>
        </p>
      )}

      {!q ? (
        <div role="alert" className="rounded-rc-card border border-rc-danger-tint bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load the queue. Refresh the page.</div>
      ) : (
        <>
          <div className="overflow-hidden rounded-rc-card border border-rc-border">
            <div className="-m-px"><KpiRow label="Queue">
              <KpiStat label="Ready now" value={q.stats.ready} sub={q.paused ? "paused" : q.stats.nextDial ? `next dial ~${clockPT(q.stats.nextDial)}` : "none ready"} />
              <KpiStat label="Call backs" value={q.stats.callbacks} tone={q.stats.callbacks ? "warning" : "default"} sub={q.stats.nextCallback ? `${whenShortPT(q.stats.nextCallback, now)}${dayLabelPT(q.stats.nextCallback, now) === "Today" ? " today" : ""}` : "none set"} />
              <KpiStat label="Retries" value={q.stats.retries} tone={q.stats.retries ? "danger" : "default"} sub="after a failed dial" />
              <KpiStat label="Cooling down" value={q.stats.cooling} sub="cooldown from Settings" />
            </KpiRow></div>
            <div className="border-t border-rc-border px-4 py-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="rc-label">Today until the window closes</span>
                {q.projection.inWindow && !q.paused && <span className="rc-num flex items-center gap-2 text-xs text-rc-muted">~{q.projection.fits} dials fit at {plural(q.projection.lines, "line")}<span className="inline-flex items-center gap-1"><Dot color="var(--rc-warning)" />call back</span><span className="inline-flex items-center gap-1"><Dot color="var(--rc-danger)" />retry</span></span>}
              </div>
              {q.paused ? <p className="m-0 text-[13px] text-rc-muted">No dials are planned while {q.dialerEnabled ? "the kill switch is on" : "the dialer is off"}.</p>
                : !q.projection.inWindow ? <p className="m-0 text-[13px] text-rc-muted">The calling window is closed.{q.projection.opensAt ? ` It opens ${whenShortPT(q.projection.opensAt, now)} PT.` : ""}</p>
                : (
                  <>
                    <div role="img" aria-label={`${q.projection.ticks.length} dials planned before the window closes at ${clockPT(q.projection.closesAt)} PT`} className="relative h-7 rounded-[6px] bg-rc-subtle">
                      <span aria-hidden="true" className="absolute inset-y-1 left-0 w-0.5 animate-[rc-breathe_1.6s_ease-in-out_infinite] rounded-full bg-rc-success" />
                      {q.projection.ticks.map((t, i) => <span key={i} aria-hidden="true" title={`${STATE[t.state as QueueState]?.label ?? t.state} · ${clockPT(t.at)}`} className="absolute top-[7px] h-3.5 w-[5px] rounded-[2px]" style={{ left: `calc(${(t.x * 100).toFixed(2)}% * 0.985 + 4px)`, background: TICK[t.state] ?? "var(--rc-ink)" }} />)}
                    </div>
                    <div className="rc-num mt-1.5 flex justify-between text-[11px] text-rc-muted"><span>{clockPT(now)}</span><span>{clockPT(q.projection.closesAt)} · window closes</span></div>
                    {q.projection.ticks.length === 0 && <p className="m-0 mt-1 text-xs text-rc-muted">Nothing is due before the window closes.</p>}
                  </>
                )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="State" className="flex flex-1 flex-wrap gap-1.5">
              <Chip label="All" count={q.counts.all} selected={state === "all"} href={withParam(PATH, sp, "state", null)} />
              <Chip label="Ready" count={q.counts.ready} selected={state === "ready"} href={withParam(PATH, sp, "state", "ready")} />
              <Chip label="Call backs" count={q.counts.callback} selected={state === "callback"} href={withParam(PATH, sp, "state", "callback")} />
              <Chip label="Retries" count={q.counts.retry} selected={state === "retry"} href={withParam(PATH, sp, "state", "retry")} />
              <Chip label="Cooling down" count={q.counts.cooldown} selected={state === "cooldown"} href={withParam(PATH, sp, "state", "cooldown")} />
              {q.counts.blocked > 0 && <Chip label="Will skip" count={q.counts.blocked} selected={state === "blocked"} href={withParam(PATH, sp, "state", "blocked")} />}
            </div>
            {q.campaigns.length > 1 && (
              <form method="get" action={PATH}>{state !== "all" && <input type="hidden" name="state" value={state} />}
                <FilterSelect name="campaign" label="Campaign" value={campaignId ?? ""} options={[{ value: "", label: "All" }, ...q.campaigns.map((c) => ({ value: c.id, label: c.name }))]} />
              </form>
            )}
          </div>

          <DataTable label="Calls to make" footer={
            <div className="flex flex-col">
              {q.filteredTotal > q.pageSize && <TablePager page={q.page} pageSize={q.pageSize} total={q.filteredTotal} hrefFor={(p) => withParam(PATH, sp, "page", String(p))} />}
              <p className="m-0 border-t border-rc-border px-3.5 py-2.5 text-[13px] text-rc-muted">Calling hours, Do not call and the kill switch apply to every dial. Times are PT; <span className="rc-num">~</span> is an estimate.</p>
            </div>
          }>
            <thead><tr><Th className="w-10">#</Th><Th>Homeowner</Th><Th>Campaign</Th><Th>Try</Th><Th>Last result</Th><Th>State</Th><Th>Next call</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
            <tbody>
              {q.rows.length === 0 && <EmptyRow cols={8}>{q.total === 0 ? "0 leads still pending in running campaigns." : <>No leads in this view. <Link href={PATH} className="underline">Show all</Link></>}</EmptyRow>}
              {q.rows.map((r) => {
                const sm = STATE[r.paused && r.state !== "blocked" ? "paused" : r.state];
                return (
                  <Tr key={`${r.campaignId}:${r.leadId}`}>
                    <Td><span className="rc-num inline-flex size-6 items-center justify-center rounded-[6px] bg-rc-subtle text-xs font-semibold">{r.pos}</span></Td>
                    <Td><Link href={`/leads/${r.leadId}`} className="text-rc-text no-underline hover:underline"><Stack top={r.name} bottom={`${r.city} · ${r.zip}`} /></Link></Td>
                    <Td><Stack top={<span className="font-normal">{r.campaign}</span>} bottom={`Script ${r.variant}`} /></Td>
                    <Td mono>{r.tryNo}/{r.maxAttempts}</Td>
                    <Td className="whitespace-nowrap text-[13px]">{r.last ? lastText(r.last.outcome, r.last.at) : "New"}</Td>
                    <Td><Pill tone={sm.tone} icon={<Dot color={sm.dot} />} title={r.blockReason ? `The dialer will skip this lead: ${skipLabel(r.blockReason)}` : undefined}>{sm.label}{r.blockReason ? ` · ${skipLabel(r.blockReason)}` : ""}</Pill></Td>
                    <Td mono>{r.state === "blocked" ? "—" : when(r.eta ?? (r.state !== "ready" ? r.eligibleAt : null), r.eta ? r.estimate : false)}</Td>
                    <Td align="right" className="whitespace-nowrap">
                      <span className="inline-flex gap-1.5">
                        <ActButton action={callNowAction} fields={{ leadId: r.leadId, variant: r.variant, testIndex: "auto" }} icon={<Phone aria-hidden="true" />} disabled={!dial || r.state === "blocked"}
                          title={!dial ? "Your role cannot place calls" : r.state === "blocked" ? "The dial gates would stop this call" : `Call now with script ${r.variant}`}
                          confirm={q.mode === "live" ? `Call ${r.name} now? This dials the homeowner.` : `Call ${r.name} now? TEST mode: a team phone rings.`}>Call now</ActButton>
                        <ActButton action={skipQueueAction} fields={{ campaignId: r.campaignId, leadId: r.leadId }} disabled={!skip} title={skip ? "Take this lead out of this campaign" : "Your role cannot change campaigns"}
                          confirm={`Skip ${r.name} in ${r.campaign}? The dialer will not call them for this campaign.`}>Skip</ActButton>
                      </span>
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </DataTable>
        </>
      )}
    </div>
  );
}
