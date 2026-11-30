import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { formatInTimeZone } from "date-fns-tz";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { PT } from "@/lib/time";
import { campaignDetailView } from "@/lib/read-campaigns";
import { capacityView } from "@/lib/capacity";
import { PaceForm } from "../_components/pace-form";
import { finishText } from "../_components/capacity";
import { queueView } from "@/lib/read-queue";
import { clockPT } from "@/lib/format-pt";
import { whenShortPT } from "@/lib/next-step";
import { withParam } from "@/lib/panel-url";
import { DataTable, EmptyRow, OUTCOME_META, Pill, Section, TablePager, Td, Th, Tr, isOutcome, type ToneName } from "@/components/rc";
import { CampaignActions, CampaignStatus, tries, variantLabel } from "../_components/ui";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const STATE: Record<string, { label: string; tone: ToneName | "ink" }> = { dialing: { label: "Dialing", tone: "ink" }, queued: { label: "Dialing", tone: "ink" }, pending: { label: "Queued", tone: "neutral" }, done: { label: "Done", tone: "info" }, skipped: { label: "Skipped", tone: "warning" } };
const HATCH = "repeating-linear-gradient(-45deg,#F0D7B8 0 3px,transparent 3px 7px)";

export default async function CampaignDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const [{ id }, sp] = await Promise.all([params, searchParams]); const now = new Date();
  const page = Math.max(1, Number(Array.isArray(sp.page) ? sp.page[0] : sp.page) || 1);
  let c: Awaited<ReturnType<typeof campaignDetailView>>;
  try { c = await campaignDetailView(s, id, page); } catch { return <div role="alert" className="rounded-rc-card bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load this campaign. Refresh the page.</div>; }
  if (!c) notFound();
  const capView = await capacityView(s, now, { campaignId: id }).catch(() => null);
  const cap = capView?.campaigns[0] ?? null;
  const next = c.status === "running" ? (await queueView(s, { campaignId: id }, now).catch(() => null))?.nextByCampaign[id] ?? null : null;
  const top = Math.max(1, c.funnel[0].n);
  const booked = c.funnel[c.funnel.length - 1].n;

  return (
    <div className="mx-auto flex max-w-[1100px] flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Link href="/campaigns" className="inline-flex items-center gap-1 self-start text-[13px] text-rc-muted no-underline hover:text-rc-text"><ChevronLeft className="size-3.5" aria-hidden="true" />Campaigns</Link>
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-[240px] flex-1">
            <div className="flex flex-wrap items-center gap-2.5"><h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">{c.name}</h1><CampaignStatus display={c.display} /></div>
            <p className="rc-num m-0 mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-rc-muted">
              <span>{variantLabel(c.variantMode)}</span><span>{tries(c.maxAttempts)} per lead · cooldown from Settings</span>{c.cellOnly && <span>Cell only</span>}
              {c.kind === "selection" ? <span>Picked leads (Bulk call)</span> : <span>{c.zips.length ? `ZIP ${c.zips.join(", ")}` : ""}{c.zips.length && c.cities.length ? " · " : ""}{c.cities.length ? c.cities.join(", ") : c.zips.length ? "" : "All areas"}</span>}
            </p>
            <p className="rc-num m-0 mt-1 text-[13px] text-rc-muted">{c.startedAt ? `Started ${formatInTimeZone(new Date(c.startedAt), PT, "MMM d")} by ${c.startedBy}` : `Created ${formatInTimeZone(new Date(c.createdAt), PT, "MMM d")}${c.createdBy ? ` by ${c.createdBy}` : ""} · not started`}{c.pausedAt && c.status === "paused" ? ` · paused ${formatInTimeZone(new Date(c.pausedAt), PT, "MMM d")} by ${c.pausedBy}` : ""}{c.stoppedAt && c.status === "stopped" ? ` · stopped ${formatInTimeZone(new Date(c.stoppedAt), PT, "MMM d")} by ${c.stoppedBy}` : ""}</p>
          </div>
          <CampaignActions c={c} canManage={can(s.role, "campaign_manage")} size="md" />
        </div>
      </div>

      <div className="grid gap-4 min-[1000px]:grid-cols-[minmax(0,1fr)_320px]">
        <Section title="Where leads drop off" aside={<span className="rc-num text-[11px] uppercase text-rc-muted">{c.funnel[0].n} leads → {booked} booked · {c.funnel[0].n ? ((booked / c.funnel[0].n) * 100).toFixed(1) : "0"}%</span>}>
          <ol className="m-0 flex list-none flex-col gap-3 p-0">
            {c.funnel.map((f) => (
              <li key={f.key} className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-x-4 gap-y-1 sm:grid-cols-[110px_minmax(120px,170px)_minmax(0,1fr)]">
                <span className="leading-tight"><span className="block text-[13px]">{f.label}</span><span className="rc-num block text-[19px]">{f.n}</span></span>
                <span role="img" aria-label={`${f.n} still in, ${f.dropped} dropped`} className="flex h-7 overflow-hidden rounded-[6px] bg-rc-subtle">
                  <span className="h-full origin-left animate-[rc-grow-x_.7s_var(--rc-ease-standard)_both] bg-rc-ink" style={{ width: `${(Math.max(0, f.n - f.dropped) / top) * 100}%` }} />
                  <span className="h-full" style={{ width: `${(f.dropped / top) * 100}%`, background: HATCH }} />
                </span>
                {f.dropped > 0 ? <span className="col-span-2 text-[13px] text-rc-text-2 sm:col-span-1"><span className="rc-num font-medium text-rc-warning-strong">−{f.dropped}</span> {f.why}</span> : <span className="hidden sm:block" />}
              </li>
            ))}
          </ol>
          <p className="m-0 mt-3 flex gap-4 text-xs text-rc-muted"><span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-[2px] bg-rc-ink" />Still in</span><span className="inline-flex items-center gap-1.5"><i className="size-2.5 rounded-[2px]" style={{ background: HATCH }} />Dropped at this step</span></p>
        </Section>
        <div className="flex flex-col gap-4">
          <Section title="Pace" aside={cap ? <span className="rc-num text-xs text-rc-muted">~{cap.perHour} calls/hour</span> : undefined}>
            <div className="flex flex-col gap-3">
              <PaceForm id={c.id} maxLines={c.maxLines} maxPerMinute={c.maxPerMinute} systemLines={capView?.systemLines ?? 3} canEdit={can(s.role, "campaign_manage") && c.status !== "completed" && c.status !== "stopped"} />
              {cap && <dl className="rc-num m-0 grid grid-cols-2 gap-2 text-[13px]">
                <div><dt className="text-xs text-rc-muted">Lines now</dt><dd className="m-0">{cap.linesNow} of {cap.lines}</dd></div>
                <div><dt className="text-xs text-rc-muted">To go</dt><dd className="m-0">{cap.toGo.toLocaleString("en-US")}</dd></div>
                <div><dt className="text-xs text-rc-muted">Done by</dt><dd className="m-0">{c.status === "running" ? finishText(cap.finishAt, now) : "Not running"}</dd></div>
                <div><dt className="text-xs text-rc-muted">Minutes needed</dt><dd className="m-0">~{cap.minutesNeeded.toLocaleString("en-US")} of {capView!.minutes.left.toLocaleString("en-US")} left</dd></div>
              </dl>}
              {capView && capView.blockers.length > 0 && c.status === "running" && <p className="m-0 rounded-[8px] bg-rc-subtle px-3 py-2 text-xs text-rc-text-2"><span className="font-medium text-rc-text">Not dialing now:</span> {capView.blockers.map((b) => b.text).join(" · ")}</p>}
              <p className="m-0 text-xs text-rc-muted">Leads are dialed one after another, never more than {capView?.systemLines ?? "the system"} line{capView?.systemLines === 1 ? "" : "s"} for all campaigns together. <Link href="/campaigns#capacity" className="underline">Capacity</Link></p>
            </div>
          </Section>
          {c.pattern && (
            <section aria-label="Pattern found" className="flex flex-col gap-2 rounded-rc-card bg-rc-dark px-4 py-3.5 text-rc-dark-text">
              <span className="rc-label !text-rc-dark-muted">Pattern found{c.pattern.early ? " · early" : ""}</span>
              <p className="m-0 text-[17px] font-semibold leading-snug">{c.pattern.title}</p>
              <p className="m-0 text-[13px] text-rc-dark-muted">{c.pattern.sub}</p>
              <Link href="/calls?range=all" className="self-start rounded-rc-control bg-white px-3 py-1.5 text-[13px] font-medium text-rc-ink no-underline hover:no-underline">Review calls</Link>
            </section>
          )}
          <Section title="By variant" padded={false}>
            <table className="w-full border-collapse text-[13px]">
              <thead><tr>{["Variant", "Calls", "Answered", "Booked"].map((h, i) => <th key={h} scope="col" className={`rc-label border-b border-rc-border bg-rc-subtle px-3 py-2 font-medium ${i ? "text-right" : "text-left"}`}>{h}</th>)}</tr></thead>
              <tbody>{c.variants.map((v) => <tr key={v.variant}><td className="border-b border-rc-border-soft px-3 py-2">Script {v.variant}</td><td className="rc-num border-b border-rc-border-soft px-3 py-2 text-right">{v.calls}</td><td className="rc-num border-b border-rc-border-soft px-3 py-2 text-right">{v.answered}</td><td className="rc-num border-b border-rc-border-soft px-3 py-2 text-right">{v.booked}</td></tr>)}</tbody>
            </table>
          </Section>
        </div>
      </div>

      <DataTable label="Leads in this campaign" footer={c.counts.leads > c.leadsPageSize ? <TablePager page={c.leadsPage} pageSize={c.leadsPageSize} total={c.counts.leads} hrefFor={(p) => withParam(`/campaigns/${id}`, sp, "page", String(p))} /> : undefined}>
        <caption className="border-b border-rc-border px-4 py-3 text-left">
          <span className="flex flex-wrap items-center gap-2"><span className="flex-1 text-base font-semibold">Leads <span className="rc-num text-xs font-normal text-rc-muted">· {c.counts.leads}</span></span>
            {next && <span className="rc-num text-xs font-normal text-rc-muted">Next dial {next.estimate ? "~" : ""}{clockPT(next.eta)} · {next.name}</span>}</span>
        </caption>
        <thead><tr><Th>Homeowner</Th><Th>Try</Th><Th>State</Th><Th>Result / reason</Th><Th>Next</Th></tr></thead>
        <tbody>
          {c.leads.length === 0 && <EmptyRow cols={5}>No leads matched this campaign’s filters.</EmptyRow>}
          {c.leads.map((l) => {
            const st = STATE[l.state] ?? { label: l.state, tone: "neutral" };
            const r = l.result;
            const text = typeof r === "string" ? r : r.outcome === "booked" && r.bookedAt ? `Booked ${whenShortPT(r.bookedAt, now)}` : `${isOutcome(r.outcome) ? OUTCOME_META[r.outcome].label : r.outcome}${r.summary ? ` · ${r.summary}` : ""}`;
            return (
              <Tr key={l.id}>
                <Td><Link href={`/leads/${l.id}`} className="inline-block min-w-[150px] font-medium text-rc-text no-underline hover:underline">{l.name}</Link></Td>
                <Td mono>{l.attemptNo ? `${l.attemptNo}/${l.max}` : "—"}</Td>
                <Td>{st.tone === "ink" ? <span className="inline-flex h-6 items-center rounded-full bg-rc-ink px-[9px] text-xs font-medium text-rc-on-ink">{st.label}</span> : <Pill tone={st.tone}>{st.label}</Pill>}</Td>
                <Td className="text-[13px]">{text}</Td>
                <Td mono>{l.next ? whenShortPT(l.next, now) : "—"}</Td>
              </Tr>
            );
          })}
        </tbody>
      </DataTable>
    </div>
  );
}
