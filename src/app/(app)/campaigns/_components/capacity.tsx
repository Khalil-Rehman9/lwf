/** Bulk call capacity: lines, what blocks dialing now, minutes and credits left, provider busy refusals, and per running campaign its pace and finish estimate. Server-safe. */
import { TriangleAlert } from "lucide-react";
import { Dot } from "@/components/rc";
import { Meter } from "@/components/rc/charts";
import { Section } from "@/components/rc/panel";
import { whenShortPT } from "@/lib/next-step";
import type { CapacityView } from "@/lib/capacity";

const hour12 = (h: number) => (h === 0 || h === 24 ? "12 AM" : h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`);
const n = (v: number) => v.toLocaleString("en-US");

/** "~Today 3:40 PM", "~Wed 11:20 AM", "—" */
export function finishText(iso: string | null, now: Date) { return iso ? `~${whenShortPT(iso, now)}` : "—"; }

export function CapacityPanel({ v, now, showCampaigns = true }: { v: CapacityView; now: Date; showCampaigns?: boolean }) {
  const usedPct = v.minutes.cap ? v.minutes.used / v.minutes.cap : 0;
  return (
    <Section label="Capacity" title={<span id="capacity" className="scroll-mt-20">Capacity</span>}
      aside={<span className="rc-num text-xs text-rc-muted">~{n(v.perHour)} calls/hour at {v.systemLines} line{v.systemLines === 1 ? "" : "s"} · {v.slotMin} min a call</span>}>
      <div className="flex flex-col gap-3">
        <dl className="m-0 grid grid-cols-2 gap-3 text-[13px] min-[700px]:grid-cols-4">
          <div><dt className="text-xs text-rc-muted">Lines in use</dt><dd className="rc-num m-0 mt-0.5 text-[19px]">{v.activeLines}<span className="text-sm text-rc-muted"> / {v.systemLines}</span></dd>
            <Meter value={v.systemLines ? v.activeLines / v.systemLines : 0} className="mt-1 w-full max-w-[120px]" label="Lines in use" /></div>
          <div><dt className="text-xs text-rc-muted">Calling hours</dt><dd className="m-0 mt-0.5 text-[13px]"><span className="inline-flex items-center gap-1.5"><Dot color={v.inWindow ? "var(--rc-success)" : "var(--rc-text-faint)"} />{v.inWindow ? `Open till ${hour12(v.windowEndHour)} PT` : `Closed · opens ${v.opensAt ? whenShortPT(v.opensAt, now) : "later"}`}</span><span className="block text-xs text-rc-muted">{hour12(v.windowStartHour)}–{hour12(v.windowEndHour)} PT</span></dd></div>
          <div><dt className="text-xs text-rc-muted">Minutes this month</dt><dd className="rc-num m-0 mt-0.5 text-[19px]">{n(v.minutes.left)}<span className="text-sm text-rc-muted"> left of {n(v.minutes.cap)}</span></dd>
            <Meter value={usedPct} color={usedPct >= 0.9 ? "var(--rc-danger)" : "var(--rc-ink)"} className="mt-1 w-full max-w-[120px]" label="Minutes used this month" /></div>
          <div><dt className="text-xs text-rc-muted">ElevenLabs{v.credits.tier ? ` · ${v.credits.tier}` : ""}</dt><dd className="m-0 mt-0.5 text-[13px]">{v.credits.state === "critical" ? <span className="text-rc-danger-text">Credits used up</span> : v.credits.pct != null ? <span className="rc-num">{v.credits.pct}% of credits used</span> : <span className="text-rc-muted">Plan not read yet</span>}
            <span className="block text-xs text-rc-muted">{v.providerBusy.count ? `${v.providerBusy.count} busy refusal${v.providerBusy.count === 1 ? "" : "s"} · 24 h` : "No busy refusals · 24 h"}</span></dd></div>
        </dl>
        {v.blockers.length > 0 && (
          <p role="status" className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[8px] bg-rc-subtle px-3 py-2 text-[13px] text-rc-text-2"><span className="font-medium text-rc-text">Not dialing now:</span>{v.blockers.map((b) => b.text).join(" · ")}</p>
        )}
        {v.warnings.map((w) => <p key={w} role="status" className="m-0 flex items-start gap-2 rounded-[8px] bg-rc-warning-tint px-3 py-2 text-[13px] text-rc-warning-strong"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{w}</p>)}
        {showCampaigns && v.campaigns.length > 0 && (
          <table className="w-full border-collapse text-[13px]">
            <caption className="sr-only">Running campaigns: pace and finish estimate</caption>
            <thead><tr>{["Campaign", "To go", "Pace", "Calls/hour", "Done by"].map((h, i) => <th key={h} scope="col" className={`rc-label border-b border-rc-border px-2 py-1.5 font-medium ${i ? "text-right" : "text-left"} ${i === 3 ? "max-[700px]:hidden" : ""}`}>{h}</th>)}</tr></thead>
            <tbody>{v.campaigns.map((c) => (
              <tr key={c.id}>
                <td className="max-w-[220px] truncate border-b border-rc-border-soft px-2 py-1.5"><a href={`/campaigns/${c.id}`} className="text-rc-text">{c.name}</a></td>
                <td className="rc-num border-b border-rc-border-soft px-2 py-1.5 text-right">{n(c.toGo)}</td>
                <td className="rc-num whitespace-nowrap border-b border-rc-border-soft px-2 py-1.5 text-right" title={`${c.linesNow} of ${c.lines} lines in use${c.maxPerMinute != null ? `, at most ${c.maxPerMinute} new calls a minute` : ""}`}>{c.linesNow}/{c.lines}<span className="max-[700px]:hidden"> line{c.lines === 1 ? "" : "s"}</span>{c.maxPerMinute != null ? ` · ${c.maxPerMinute}/min` : ""}</td>
                <td className="rc-num border-b border-rc-border-soft px-2 py-1.5 text-right max-[700px]:hidden">~{n(c.perHour)}</td>
                <td className="rc-num whitespace-nowrap border-b border-rc-border-soft px-2 py-1.5 text-right">{finishText(c.finishAt, now)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <p className="m-0 text-xs text-rc-muted">Estimates count each remaining lead once, at the average call length of the last 7 days. Retries, callbacks and cooldown add time.</p>
      </div>
    </Section>
  );
}
