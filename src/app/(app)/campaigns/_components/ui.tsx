/** Server-safe pieces shared by the Campaigns cards, the campaign drawer and Campaign detail. */
import { MoreHorizontal, Play, Pause, Copy, Square } from "lucide-react";
import { formatInTimeZone } from "date-fns-tz";
import { PT } from "@/lib/time";
import { Dot, Pill, buttonClass } from "@/components/rc";
import { ActButton } from "@/components/rc/action";
import { campaignStatusAction } from "@/app/actions/campaigns";
import type { CampaignCard } from "@/lib/read-campaigns";

const day = (iso: string) => formatInTimeZone(new Date(iso), PT, "MMM d");
const stamp = (iso: string) => formatInTimeZone(new Date(iso), PT, "MMM d h:mm a");

export function CampaignStatus({ display }: { display: string }) {
  if (display === "draft") return <span className="inline-flex h-6 items-center gap-[5px] rounded-full border border-rc-border-strong px-[9px] text-xs font-medium text-rc-text-2"><Dot color="var(--rc-text-muted)" className="!size-1.5" />Draft</span>;
  if (display === "running") return <Pill tone="success" icon={<Dot color="var(--rc-success)" className="!size-1.5" />}>Running</Pill>;
  if (display === "paused_dialer_off") return <Pill tone="warning" icon={<Dot color="var(--rc-warning)" className="!size-1.5" />} title="Running, but the dialer is off">Paused · dialer off</Pill>;
  if (display === "paused") return <Pill tone="warning" icon={<Dot color="var(--rc-warning)" className="!size-1.5" />}>Paused</Pill>;
  if (display === "completed") return <Pill tone="neutral" icon={<Dot color="var(--rc-text-muted)" className="!size-1.5" />}>Completed</Pill>;
  if (display === "stopped") return <Pill tone="danger" icon={<Dot color="var(--rc-danger-text)" className="!size-1.5" />}>Stopped</Pill>;
  return <Pill>{display}</Pill>;
}
export const variantLabel = (m: string) => (m === "AB_alternate" ? "A/B alternate" : `Variant ${m}`);
/** "2 lines · 1/min", or null when the campaign has no own pace (uses every system line). */
export const paceLabel = (c: { maxLines: number | null; maxPerMinute: number | null }) => (c.maxLines == null && c.maxPerMinute == null ? null : [c.maxLines != null ? `${c.maxLines} line${c.maxLines === 1 ? "" : "s"}` : null, c.maxPerMinute != null ? `${c.maxPerMinute}/min` : null].filter(Boolean).join(" · "));
export const tries = (n: number) => `${n} ${n === 1 ? "try" : "tries"}`;

/** "ZIP 91302 · all cities · 1 try · cell only · created Nov 24 11:08 PM" */
export function campaignMeta(c: CampaignCard): string {
  const area = c.kind === "selection" ? "picked leads" : [c.zips.length ? `ZIP ${c.zips.join(", ")}` : null, c.cities.length ? c.cities.join(", ") : c.zips.length ? "all cities" : "all areas"].filter(Boolean).join(" · ");
  const when = c.status === "draft" ? `created ${stamp(c.createdAt)}` : c.status === "paused" && c.pausedAt ? `paused by ${c.pausedBy} ${day(c.pausedAt)}` : c.status === "stopped" && c.stoppedAt ? `stopped by ${c.stoppedBy} ${day(c.stoppedAt)}` : c.startedAt ? `started ${day(c.startedAt)}` : `created ${day(c.createdAt)}`;
  return [area, tries(c.maxAttempts), paceLabel(c), c.cellOnly ? "cell only" : null, c.includeDoNotMail ? "includes Do Not Mail" : null, when].filter(Boolean).join(" · ");
}

const HATCH = "repeating-linear-gradient(-45deg,var(--rc-border-strong) 0 2px,transparent 2px 5px)";
/** Progress by lead: booked (green), answered (ink), no answer (grey), skipped (hatched); the rest is still to go. */
export function ProgressBar({ bar, label }: { bar: CampaignCard["bar"]; label: string }) {
  const parts = [{ k: "booked", v: bar.booked, bg: "var(--rc-success)" }, { k: "answered", v: bar.answered, bg: "var(--rc-ink)" }, { k: "no answer", v: bar.noAnswer, bg: "var(--rc-border-strong)" }, { k: "skipped", v: bar.skipped, bg: HATCH }];
  const total = Math.max(1, bar.total);
  return (
    <div role="img" aria-label={`${label}: ${parts.map((p) => `${p.v} ${p.k}`).join(", ")} of ${bar.total} leads`} className="flex h-1.5 gap-px overflow-hidden rounded-full bg-rc-track">
      {parts.filter((p) => p.v > 0).map((p) => <span key={p.k} className="origin-left animate-[rc-grow-x_.7s_var(--rc-ease-standard)_both]" style={{ width: `${(p.v / total) * 100}%`, background: p.bg }} />)}
    </div>
  );
}
export const Legend = () => (
  <span aria-hidden="true" className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-rc-muted">
    <span className="inline-flex items-center gap-1"><i className="size-2 rounded-[2px] bg-rc-success" />booked</span>
    <span className="inline-flex items-center gap-1"><i className="size-2 rounded-[2px] bg-rc-ink" />answered</span>
    <span className="inline-flex items-center gap-1"><i className="size-2 rounded-[2px] bg-rc-border-strong" />no answer</span>
    <span className="inline-flex items-center gap-1"><i className="size-2 rounded-[2px]" style={{ background: HATCH }} />skipped</span>
  </span>
);

/** Primary action (Start / Pause / Resume / Duplicate) and the overflow menu (Duplicate, Stop…). Stop asks to confirm. */
export function CampaignActions({ c, canManage, overflow = true, size = "sm" }: { c: Pick<CampaignCard, "id" | "name" | "status">; canManage: boolean; overflow?: boolean; size?: "sm" | "md" }) {
  if (!canManage) return null;
  const op = (o: string) => ({ id: c.id, op: o });
  const live = c.status === "running" || c.status === "paused" || c.status === "draft";
  return (
    <span className="relative z-[1] inline-flex items-center gap-1.5">
      {c.status === "draft" && <ActButton action={campaignStatusAction} fields={op("resume")} variant="primary" size={size} icon={<Play aria-hidden="true" />} confirm={`Start “${c.name}”? The dialer starts calling its leads in the calling window.`}>Start</ActButton>}
      {c.status === "running" && <ActButton action={campaignStatusAction} fields={op("pause")} size={size} icon={<Pause aria-hidden="true" />}>Pause</ActButton>}
      {c.status === "paused" && <ActButton action={campaignStatusAction} fields={op("resume")} size={size} icon={<Play aria-hidden="true" />}>Resume</ActButton>}
      {!live && <ActButton action={campaignStatusAction} fields={op("duplicate")} size={size} icon={<Copy aria-hidden="true" />}>Duplicate</ActButton>}
      {overflow && live && (
        <details className="group relative">
          <summary aria-label={`More actions for ${c.name}`} className={buttonClass("secondary", size, `!px-0 ${size === "sm" ? "size-[30px]" : "size-9"} list-none [&::-webkit-details-marker]:hidden`)}><MoreHorizontal aria-hidden="true" /></summary>
          <div className="absolute right-0 z-30 mt-1.5 flex w-48 flex-col items-stretch gap-1 rounded-rc-card border border-rc-border bg-rc-surface p-1.5 shadow-rc-pop [&_button]:w-full [&_button]:justify-start [&>span]:w-full">
            <ActButton action={campaignStatusAction} fields={op("duplicate")} variant="ghost" icon={<Copy aria-hidden="true" />}>Duplicate</ActButton>
            <ActButton action={campaignStatusAction} fields={op("stop")} variant="ghost" className="!text-rc-danger-text" icon={<Square aria-hidden="true" />} confirm={`Stop “${c.name}”? Leads not called yet are skipped and it cannot be started again.`}>Stop…</ActButton>
          </div>
        </details>
      )}
    </span>
  );
}
