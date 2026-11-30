import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronRight, Plus, TriangleAlert } from "lucide-react";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getSettings } from "@/lib/settings";
import { campaignCards, campaignCityOptions, skipLabel } from "@/lib/read-campaigns";
import { plural } from "@/lib/format-pt";
import { openPanelHref, readPanel } from "@/lib/panel-url";
import { ButtonLink } from "@/components/rc";
import { UrlDrawer } from "@/components/rc/drawer";
import { CampaignActions, CampaignStatus, Legend, ProgressBar, campaignMeta, variantLabel } from "./_components/ui";
import { NewCampaignModal } from "./_components/new-campaign";
import { CapacityPanel } from "./_components/capacity";
import { capacityView } from "@/lib/capacity";

export const dynamic = "force-dynamic";
type SP = Record<string, string | string[] | undefined>;
const PATH = "/campaigns";

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await getSession(); if (!s) redirect("/login");
  const sp = await searchParams;
  const manage = can(s.role, "campaign_manage");
  const { panel, id } = readPanel(sp);
  const now = new Date();
  const [data, cities, st, cap] = await Promise.all([campaignCards(s).catch(() => null), manage ? campaignCityOptions(s).catch(() => []) : Promise.resolve([]), getSettings().catch(() => null), capacityView(s, now).catch(() => null)]);
  const sel = panel === "campaign" && id ? data?.cards.find((c) => c.id === id) ?? null : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[240px] flex-1">
          <h1 className="m-0 text-[28px] font-semibold leading-tight tracking-[-0.01em]">Campaigns</h1>
          {data && <p className="mb-0 mt-1 text-sm text-rc-muted">{plural(data.cards.length, "campaign")} · {data.running} running · {plural(data.drafts, "draft")}</p>}
        </div>
        {manage ? <ButtonLink href={openPanelHref(PATH, sp, "new")} scroll={false} variant="primary" icon={<Plus aria-hidden="true" />}>New campaign</ButtonLink>
          : <span className="text-[13px] text-rc-muted">Your role can view campaigns but not change them.</span>}
      </div>
      {data && !data.dialerEnabled && (
        <p role="status" className="m-0 flex items-center gap-2 rounded-rc-card border border-dashed border-rc-warning bg-rc-warning-tint px-4 py-2.5 text-[13px] text-rc-warning-strong"><TriangleAlert className="size-4" aria-hidden="true" />Dialer is off. Campaigns are paused until it’s turned on in Settings.</p>
      )}
      {cap && <CapacityPanel v={cap} now={now} />}
      {manage && <p className="m-0 text-[13px] text-rc-muted">To call hand-picked leads one after another, select them on <Link href="/leads" className="underline">Leads</Link> and choose <span className="font-medium text-rc-text-2">Call one by one</span>.</p>}
      {!data ? (
        <div role="alert" className="rounded-rc-card border border-rc-danger-tint bg-rc-danger-tint px-4 py-3 text-sm text-rc-danger-strong">Could not load campaigns. Refresh the page.</div>
      ) : data.cards.length === 0 ? (
        <div className="rounded-rc-card border border-dashed border-rc-border-strong px-4 py-12 text-center text-sm text-rc-muted">No campaigns yet.{manage && <> <Link href={openPanelHref(PATH, sp, "new")} scroll={false} className="underline">Create the first one</Link>.</>}</div>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {data.cards.map((c) => {
            const href = openPanelHref(PATH, sp, "campaign", c.id);
            return (
              <li key={c.id} className={`relative grid items-center gap-x-6 gap-y-3 rounded-rc-card border bg-rc-surface px-4 py-3.5 transition-colors hover:bg-rc-row-hover min-[1100px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto_auto] ${sel?.id === c.id ? "border-rc-ink" : "border-rc-border"}`}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2"><CampaignStatus display={c.display} /><span className="font-mono text-xs text-rc-muted">{variantLabel(c.variantMode)}</span></div>
                  <Link href={href} scroll={false} className="mt-1.5 block truncate text-[15px] font-semibold text-rc-text no-underline after:absolute after:inset-0 after:rounded-rc-card hover:text-rc-text hover:no-underline focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-rc-ink">{c.name}</Link>
                  <p className="m-0 truncate text-xs text-rc-muted" title={campaignMeta(c)}>{campaignMeta(c)}</p>
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2 text-[13px]"><span className="text-rc-text-2">Progress</span><span className="rc-num text-xs">{c.done} / {c.counts.leads} · {c.counts.toGo} to go</span></div>
                  <ProgressBar bar={c.bar} label="Progress" />
                  <Legend />
                </div>
                <dl className="m-0 grid grid-cols-5 gap-x-4">
                  {([["Calls", c.counts.calls, ""], ["Answered", c.counts.answeredCalls, ""], ["Booked", c.counts.bookedCalls, "text-rc-success-text"], ["Skipped", c.counts.skipped, "text-rc-muted"], ["Rate", c.rate, ""]] as [string, number | string, string][]).map(([k, v, cls]) => (
                    <div key={k} className="min-w-[52px]"><dt className="rc-label">{k}</dt><dd className={`rc-num m-0 mt-1 text-[19px] ${cls}`}>{v}</dd></div>
                  ))}
                </dl>
                <div className="justify-self-end"><CampaignActions c={c} canManage={manage} /></div>
              </li>
            );
          })}
        </ul>
      )}

      <UrlDrawer panel="campaign" title={sel?.name ?? "Campaign"}
        footer={sel ? <div className="flex w-full gap-2"><ButtonLink href={`/campaigns/${sel.id}`} variant="primary" className="flex-1" iconRight={<ChevronRight aria-hidden="true" />}>Open campaign</ButtonLink><CampaignActions c={sel} canManage={manage} overflow={false} size="md" /></div> : undefined}>
        {!sel ? <p className="text-sm text-rc-muted">This campaign could not be found.</p> : (
          <div className="flex flex-col gap-3.5">
            <p className="-mt-2 m-0 text-[13px] text-rc-muted">Booking rate {sel.rate}</p>
            <span className="flex items-center gap-2"><CampaignStatus display={sel.display} /><span className="font-mono text-xs text-rc-muted">{variantLabel(sel.variantMode)}</span></span>
            <div className="flex flex-col gap-2 rounded-[10px] bg-rc-subtle px-3.5 py-3">
              <span className="rc-label">Progress</span>
              <span><span className="rc-num text-[26px] font-medium">{sel.done}</span> <span className="rc-num text-[13px] text-rc-muted">/ {sel.counts.leads} leads · {sel.counts.toGo} to go</span></span>
              <ProgressBar bar={sel.bar} label="Progress" /><Legend />
            </div>
            <div className="flex flex-col gap-2 rounded-[10px] bg-rc-subtle px-3.5 py-3">
              <span className="rc-label">From calls to bookings</span>
              {([["Calls", sel.counts.calls], ["Answered", sel.counts.answeredCalls], ["Booked", sel.counts.bookedCalls]] as [string, number][]).map(([k, v], i) => (
                <div key={k} className="grid grid-cols-[80px_1fr_32px] items-center gap-2 text-[13px]"><span>{k}</span><span className="h-2.5 overflow-hidden rounded-full bg-rc-track"><span className="block h-full origin-left animate-[rc-grow-x_.7s_var(--rc-ease-standard)_both] rounded-full" style={{ width: `${sel.counts.calls ? (v / sel.counts.calls) * 100 : 0}%`, background: i === 2 ? "var(--rc-success)" : "var(--rc-ink)" }} /></span><span className="rc-num text-right">{v}</span></div>
              ))}
            </div>
            {sel.counts.skipped > 0 && (
              <div className="flex flex-col gap-1 rounded-[10px] border border-rc-border-soft px-3.5 py-3 text-[13px]">
                <span className="rc-label">Skipped · {sel.counts.skipped}</span>
                {Object.entries(sel.skipped).sort((a, b) => b[1] - a[1]).map(([r, n]) => <span key={r} className="flex justify-between"><span>{skipLabel(r)}</span><span className="rc-num">{n}</span></span>)}
              </div>
            )}
            <p className="m-0 text-[13px] text-rc-muted">{campaignMeta(sel)}</p>
          </div>
        )}
      </UrlDrawer>
      {manage && <NewCampaignModal cities={cities} systemLines={st?.maxConcurrent ?? 3} />}
    </div>
  );
}
