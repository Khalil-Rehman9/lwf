import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarDays, ChevronDown, ChevronRight, Download, Search } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { callsSummary, getCallDetail, listCalls } from "@/lib/queries";
import { dayLabelPT, clockPT, mmss, plural } from "@/lib/format-pt";
import { compareScripts } from "@/components/format";
import { closePanelHref, openPanelHref, readPanel, withParam } from "@/lib/panel-url";
import {
  BarRow, ButtonLink, Chip, DataTable, Donut, EmptyRow, InfoBox, OutcomeBadge, OUTCOME_META, OUTCOME_ORDER, PanelSection, QaDots, QaList, QA_LABELS, RowLink,
  ScriptTag, Segmented, segmentClass, SidePanel, Stack, StackBar, StepList, TablePager, Tag, Td, Th, Tr, WeekBars, WithSidePanel, buttonClass, isOutcome,
} from "@/components/rc";
import { PlaybackProvider } from "@/components/rc/playback";
import { WaveformPlayer } from "@/components/rc/player";
import { CALL_PARAMS, RANGES, parseCallFilters, qs } from "./filters";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const PATH = "/calls";
const PAGE_SIZE = 25;

export default async function CallsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams; const now = new Date();
  const { filters, raw, range, rangeLabel } = parseCallFilters(sp, now);
  const page = Math.max(1, Number(Array.isArray(sp.page) ? sp.page[0] : sp.page) || 1);
  const { panel, id } = readPanel(sp);
  const [data, sum] = await Promise.all([
    listCalls(s, { ...filters, page, pageSize: PAGE_SIZE }, now).catch(() => null),
    callsSummary(s, { ...filters, from: filters.from ?? new Date(0) }, now).catch(() => null),
  ]);
  const selectedId = panel === "call" && id ? id : data?.rows[0]?.id ?? null;
  const cur = selectedId ? await getCallDetail(s, selectedId).catch(() => null) : null;
  const exportHref = `/calls/export${qs(raw) ? `?${qs(raw)}` : ""}`;
  const qaOnly = filters.qaFail === true;
  const sourceKey = raw.source === "campaign" || raw.source === "call_now" ? raw.source : "all";
  const scriptKey = raw.script === "A" || raw.script === "B" ? raw.script : "all";
  const modeKey = raw.mode === "test" || raw.mode === "live" ? raw.mode : "all";
  const maxRate = Math.max(1, ...(sum?.variants.map((v) => v.rate ?? 0) ?? [0]));
  const qaFlagged = cur?.qaChecks ? (Object.entries(cur.qaChecks as Record<string, { pass: boolean }>).filter(([, v]) => v && !v.pass).map(([k]) => QA_LABELS[k as keyof typeof QA_LABELS] ?? k)) : [];
  const summaryText = cur && typeof (cur.analysis as Record<string, unknown> | null)?.summary === "string" ? String((cur.analysis as Record<string, unknown>).summary) : null;

  return (
    <div className="flex flex-col gap-4">
      {/* Title row */}
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[240px] flex-1">
          <h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">Calls</h1>
          <p className="mb-0 mt-1 text-sm text-rc-muted">Every call Reconnect made. Pick one to hear it and check how it went.</p>
        </div>
        <form method="get" action={PATH} role="search" className="flex h-9 w-full items-center gap-2 rounded-rc-control border border-rc-border bg-rc-surface px-2.5 focus-within:ring-2 focus-within:ring-rc-ink sm:w-[260px]">
          {CALL_PARAMS.filter((k) => k !== "q" && raw[k]).map((k) => <input key={k} type="hidden" name={k} value={raw[k]} />)}
          <Search className="size-3.5 shrink-0 text-rc-muted" aria-hidden="true" />
          <input name="q" defaultValue={raw.q ?? ""} placeholder="Name, city or number" aria-label="Search calls" className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-rc-faint" />
        </form>
        <details className="group relative">
          <summary className={buttonClass("secondary", "md", "list-none [&::-webkit-details-marker]:hidden")}><CalendarDays aria-hidden="true" />{rangeLabel}<ChevronDown className="transition-transform group-open:rotate-180" aria-hidden="true" /></summary>
          <div className="absolute right-0 z-30 mt-1.5 flex w-[260px] flex-col gap-1 rounded-rc-card border border-rc-border bg-rc-surface p-2 shadow-rc-pop">
            {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((k) => {
              const q = new URLSearchParams(withParam(PATH, sp, "range", k === "7d" ? null : k).split("?")[1] ?? ""); q.delete("from"); q.delete("to"); q.delete("panel"); q.delete("id");
              return <Link key={k} href={`${PATH}${q.toString() ? `?${q}` : ""}`} className={`rounded-[6px] px-2.5 py-1.5 text-[13px] no-underline hover:bg-rc-canvas max-md:flex max-md:min-h-11 max-md:items-center ${range === k ? "font-semibold text-rc-text" : "text-rc-text-2"}`}>{RANGES[k]}</Link>;
            })}
            <form method="get" action={PATH} className="mt-1 flex flex-col gap-2 border-t border-rc-border pt-2">
              {CALL_PARAMS.filter((k) => !["range", "from", "to"].includes(k) && raw[k]).map((k) => <input key={k} type="hidden" name={k} value={raw[k]} />)}
              <span className="rc-label">Custom (PT)</span>
              <div className="flex gap-2">
                <input type="date" name="from" aria-label="From" defaultValue={raw.from ?? ""} className="h-8 min-w-0 flex-1 rounded-[6px] border border-rc-border px-1.5 text-xs max-md:h-11" />
                <input type="date" name="to" aria-label="To" defaultValue={raw.to ?? ""} className="h-8 min-w-0 flex-1 rounded-[6px] border border-rc-border px-1.5 text-xs max-md:h-11" />
              </div>
              <button type="submit" className={buttonClass("primary", "sm")}>Apply</button>
            </form>
          </div>
        </details>
        <a href={exportHref} className={buttonClass("secondary", "md")}><Download aria-hidden="true" />Export CSV</a>
      </div>

      {/* Summary card */}
      {sum && (
        <section aria-label={`Summary · ${rangeLabel}`} className="flex flex-wrap overflow-hidden rounded-rc-card border border-rc-border">
          <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-2.5 px-4 py-3.5">
            <div className="flex items-end gap-2.5">
              <span className="rc-num text-[30px] font-medium leading-none">{sum.total.toLocaleString("en-US")}</span>
              <span className="flex-1 text-[13px] text-rc-muted">{sum.total === 1 ? "call" : "calls"} · {rangeLabel.toLowerCase()}{sum.inProgress > 0 ? ` · ${sum.inProgress} in progress` : ""}</span>
              {range !== "all" && sum.days.length <= 31 && <WeekBars label="Calls per day, booked in green" days={sum.days.map((d) => ({ key: d.date, initial: sum.days.length > 7 ? "" : d.initial, total: d.calls, part: d.booked, title: `${d.label}: ${plural(d.calls, "call")}, ${d.booked} booked` }))} />}
            </div>
            {sum.total > 0 && <StackBar label="Outcome mix" segments={OUTCOME_ORDER.map((o) => ({ key: o, value: sum.outcomes[o] ?? 0, color: OUTCOME_META[o].fill, label: OUTCOME_META[o].label }))} />}
            <div role="tablist" aria-label="Outcome" className="flex flex-wrap gap-1.5">
              <Chip label="All" count={sum.total} color="var(--rc-ink)" selected={!filters.outcome} href={withParam(PATH, sp, "outcome", null)} />
              {OUTCOME_ORDER.map((o) => <Chip key={o} label={OUTCOME_META[o].short} count={sum.outcomes[o] ?? 0} color={OUTCOME_META[o].fill} selected={filters.outcome === o} href={withParam(PATH, sp, "outcome", o)} />)}
            </div>
          </div>
          <div className="flex flex-[1_1_220px] flex-col gap-2 border-t border-rc-border bg-rc-row-hover px-4 py-3.5 min-[740px]:border-l min-[740px]:border-t-0">
            <div className="rc-label">Booked rate by script · {rangeLabel.toLowerCase()}</div>
            {sum.variants.map((v) => <BarRow key={v.variant} label={v.variant} value={(v.rate ?? 0) / maxRate * 0.9} display={v.rate == null ? "—" : `${v.rate}%`} color={v.variant === "A" ? "var(--rc-ink)" : "var(--rc-text-faint)"} />)}
            <span className="text-xs text-rc-muted">Finished calls only, seeded demo calls left out. {compareScripts(sum.variants)}</span>
          </div>
          <div className="flex flex-[1_1_220px] flex-col gap-2 border-t border-rc-border bg-rc-row-hover px-4 py-3.5 min-[740px]:border-l min-[740px]:border-t-0">
            <div className="rc-label">QA checks</div>
            {sum.qa.checked === 0 ? <span className="text-[13px] text-rc-muted">No conversations to check yet.</span> : (
              <div className="flex items-center gap-3">
                <Donut value={sum.qa.passed} total={sum.qa.checked} label={`${sum.qa.passed} of ${sum.qa.checked} pass`} />
                <span className="flex flex-col"><span><span className={`rc-num text-[22px] font-medium ${sum.qa.failed ? "text-rc-danger-text" : ""}`}>{sum.qa.failed}</span> <span className="text-[13px] text-rc-muted">failed a check</span></span><span className="text-xs text-rc-muted">{sum.qa.passed} of {sum.qa.checked} talks pass all 4</span></span>
              </div>
            )}
            {(sum.qa.failed > 0 || qaOnly) && <ButtonLink href={withParam(PATH, sp, "qa", qaOnly ? null : "fail")} variant={qaOnly ? "primary" : "secondary"} className="self-start" scroll={false}>{qaOnly ? "Show all calls" : "Show only these"}</ButtonLink>}
          </div>
        </section>
      )}

      {/* Filter row */}
      <div className="flex flex-wrap items-center gap-2.5">
        <Segmented label="Source">{(["all", "campaign", "call_now"] as const).map((k) => <Link key={k} scroll={false} href={withParam(PATH, sp, "source", k === "all" ? null : k)} aria-current={sourceKey === k || undefined} className={segmentClass(sourceKey === k)}>{k === "all" ? "All sources" : k === "campaign" ? "Campaign" : "Call now"}</Link>)}</Segmented>
        <Segmented label="Script">{(["all", "A", "B"] as const).map((k) => <Link key={k} scroll={false} href={withParam(PATH, sp, "script", k === "all" ? null : k)} aria-current={scriptKey === k || undefined} className={segmentClass(scriptKey === k)}>{k === "all" ? "Both scripts" : `Script ${k}`}</Link>)}</Segmented>
        <Segmented label="Mode">{(["all", "test", "live"] as const).map((k) => <Link key={k} scroll={false} href={withParam(PATH, sp, "mode", k === "all" ? null : k)} aria-current={modeKey === k || undefined} className={segmentClass(modeKey === k)}>{k === "all" ? "Test and live" : k === "test" ? "Test" : "Live"}</Link>)}</Segmented>
        <Segmented label="Seeded demo calls"><Link scroll={false} href={withParam(PATH, sp, "seeded", filters.seeded ? null : "1")} aria-pressed={filters.seeded === true} className={segmentClass(filters.seeded === true)}>{filters.seeded ? "Seeded shown" : "Include seeded"}</Link></Segmented>
        {data && <span className="text-[13px] text-rc-muted">{plural(data.total, "call")} shown</span>}
        {(filters.outcome || filters.q || filters.source || filters.variant || filters.mode || filters.seeded || qaOnly || range !== "7d") && <Link href={PATH} className="text-[13px] text-rc-text-2 underline-offset-2 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center">Clear filters</Link>}
      </div>

      {!data ? (
        <div role="alert" className="rounded-rc-card border border-rc-danger-tint bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load calls. Refresh the page.</div>
      ) : (
        <WithSidePanel>
          <DataTable label="Calls" className="w-full flex-1" footer={data.total > PAGE_SIZE ? <TablePager page={data.page} pageSize={PAGE_SIZE} total={data.total} hrefFor={(p) => withParam(PATH, sp, "page", String(p))} /> : undefined}>
            <thead><tr><Th>When</Th><Th>Homeowner</Th><Th>Outcome</Th><Th>Length</Th><Th align="center">Script</Th><Th>QA</Th><Th>Next step</Th></tr></thead>
            <tbody>
              {data.rows.length === 0 && <EmptyRow cols={7}>No calls match these filters. <Link href={PATH} className="underline">Clear filters</Link></EmptyRow>}
              {data.rows.map((r) => {
                const href = openPanelHref(PATH, sp, "call", r.id);
                return (
                  <Tr key={r.id} href={href} selected={r.id === selectedId}>
                    <Td mono>
                      {/* Wide screens: the row fills the side panel. Phones: no room for a panel, so the row opens the call. */}
                      <RowLink href={href} className="max-[899px]:hidden"><Stack mono top={clockPT(r.when)} bottom={dayLabelPT(r.when, now)} /></RowLink>
                      <RowLink href={`/calls/${r.id}`} scroll className="min-[900px]:hidden"><Stack mono top={clockPT(r.when)} bottom={dayLabelPT(r.when, now)} /></RowLink>
                    </Td>
                    <Td><Stack top={r.homeowner} bottom={<>{r.source === "call_now" && <><Tag>Call now</Tag><br /></>}{r.seeded && <><Tag>Seeded</Tag><br /></>}{r.city}</>} /></Td>
                    <Td>{isOutcome(r.outcome) ? <OutcomeBadge outcome={r.outcome} variant="dot" /> : <OutcomeBadge status={r.status} variant="dot" />}</Td>
                    <Td mono>{mmss(r.lengthSec ?? 0)}</Td>
                    <Td align="center"><ScriptTag variant={r.variant} /></Td>
                    <Td><QaDots dots={r.qa} /></Td>
                    <Td className="min-w-[120px] text-[13px] text-rc-text-2">{r.next}</Td>
                  </Tr>
                );
              })}
            </tbody>
          </DataTable>
          {cur && (
            <SidePanel label="Selected call" closeHref={panel === "call" ? closePanelHref(PATH, sp) : undefined} className="max-[899px]:hidden">
              <div className="flex items-start gap-2.5 pr-6">
                <div className="min-w-0 flex-1"><div className="text-[17px] font-semibold leading-tight">{cur.homeowner}</div><div className="mt-0.5 text-xs text-rc-muted">{cur.lead.city} · <span className="rc-num">{cur.lead.phone}</span></div></div>
                <span className="rc-num text-right text-xs leading-tight text-rc-muted">{clockPT(cur.when)}<span className="block">{dayLabelPT(cur.when, now)}</span></span>
              </div>
              <span className="self-start">{isOutcome(cur.outcome) ? <OutcomeBadge outcome={cur.outcome} variant="dot" /> : <OutcomeBadge status={cur.status} variant="dot" />}</span>
              {(cur.lengthSec ?? 0) > 0 && (
                <PlaybackProvider key={cur.id} src={cur.hasRecording && can(s.role, "recordings") ? `/api/calls/${cur.id}/recording` : null} durationSec={cur.lengthSec}>
                  <WaveformPlayer seed={cur.id} bars={48} size="sm" />
                  {!cur.hasRecording && <span className="-mt-2 text-xs text-rc-muted">No recording yet.</span>}
                </PlaybackProvider>
              )}
              {(summaryText || qaFlagged.length > 0) && <InfoBox>{summaryText}{qaFlagged.length > 0 && <>{summaryText ? " " : ""}<span className="font-medium text-rc-danger-text">QA flagged: {qaFlagged.join(", ")}.</span></>}</InfoBox>}
              <PanelSection label="How far Reconnect got">{cur.furthestStep < 0 ? <span className="text-[13px] text-rc-muted">Nobody picked up.</span> : <StepList step={cur.furthestStep} />}</PanelSection>
              <PanelSection label="QA checks"><QaList checks={cur.qaChecks as Parameters<typeof QaList>[0]["checks"]} /></PanelSection>
              <div className="flex flex-col gap-1 rounded-[10px] px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--rc-border)]"><span className="rc-label">Next step</span><span className="text-sm font-medium">{cur.next}</span></div>
              <div className="mt-1 grid grid-cols-2 gap-2">
                <ButtonLink href={`/leads/${cur.lead.id}`}>Open lead</ButtonLink>
                <ButtonLink href={`/calls/${cur.id}`} variant="primary" iconRight={<ChevronRight aria-hidden="true" />}>Open full call</ButtonLink>
              </div>
            </SidePanel>
          )}
        </WithSidePanel>
      )}
    </div>
  );
}
