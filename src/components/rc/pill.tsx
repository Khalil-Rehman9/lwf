import Link from "next/link";
import type { ReactNode } from "react";
import { ELIGIBILITY_META, OUTCOME_META, TINTS, isOutcome, type EligibilityKey, type ToneName } from "./meta";

const pillBase = "inline-flex h-6 items-center gap-[5px] whitespace-nowrap rounded-full px-[9px] text-xs font-medium [&_svg]:size-[13px] [&_svg]:shrink-0";

/** Rounded status pill on a tint. Pair colour with a word (and an icon where there is one). */
export function Pill({ tone = "neutral", icon, dashed, children, title }: { tone?: ToneName; icon?: ReactNode; dashed?: boolean; children: ReactNode; title?: string }) {
  const t = TINTS[tone];
  return <span title={title} className={`${pillBase} ${dashed ? "border border-dashed border-rc-warning" : ""}`} style={{ background: t.bg, color: t.fg }}>{icon}{children}</span>;
}
export const Dot = ({ color, pulse, className = "" }: { color: string; pulse?: boolean; className?: string }) => (
  <span aria-hidden="true" className={`inline-block size-2 shrink-0 rounded-full ${pulse ? "animate-[rc-pulse_1.8s_ease-out_infinite]" : ""} ${className}`} style={{ background: color }} />
);

export type LiveState = "queued" | "dialing" | "ringing" | "in_progress" | "stale";
/** Outcome badge for a call: the 11 outcomes, or the live state while it has none yet. */
export function OutcomeBadge({ outcome, status, stale, short, variant = "icon" }: { outcome?: string | null; status?: string; stale?: boolean; short?: boolean; variant?: "icon" | "dot" }) {
  if (stale) return <Pill tone="warning" dashed icon={<ClockIcon />}>Stale</Pill>;
  if (isOutcome(outcome)) {
    const m = OUTCOME_META[outcome]; const Icon = m.icon;
    return <Pill tone={m.tone} icon={variant === "dot" ? <Dot color={m.fill} /> : <Icon aria-hidden="true" strokeWidth={1.5} />}>{short ? m.short : m.label}</Pill>;
  }
  if (status === "in_progress") return <span className={`${pillBase} bg-rc-ink text-rc-on-ink`}><Dot color="var(--rc-live)" pulse className="!size-1.5" />In progress</span>;
  if (status === "ringing") return <span className={`${pillBase} bg-rc-ink text-rc-on-ink`}><Dot color="var(--rc-live)" className="!size-1.5 animate-[rc-breathe_1.4s_ease-in-out_infinite]" />Ringing</span>;
  if (status === "queued" || status === "dialing") return <Pill tone="neutral" icon={<Dot color="var(--rc-text-faint)" />}>{status === "queued" ? "Queued" : "Dialing"}</Pill>;
  return <Pill tone="neutral">{status === "ended" ? "No outcome" : "—"}</Pill>;
}
const ClockIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;

/** Squared outline badge for lead eligibility (Leads table, lead drawer). */
export function EligibilityBadge({ kind, title }: { kind: EligibilityKey; title?: string }) {
  const m = ELIGIBILITY_META[kind]; const Icon = m.icon;
  return (
    <span title={title} className="inline-flex h-6 items-center gap-[5px] whitespace-nowrap rounded-[6px] border px-[9px] text-xs font-medium [&_svg]:size-[13px]" style={{ borderColor: m.border, color: m.fg }}>
      {Icon && <Icon aria-hidden="true" strokeWidth={1.5} />}{m.label}
    </span>
  );
}

/** Filter chip with a colour dot and a count. Renders a link when `href` is set (URL-driven filters), else a button. */
export function Chip({ label, count, color, selected, href, onClick }: { label: string; count?: number; color?: string; selected?: boolean; href?: string; onClick?: () => void }) {
  const cls = `inline-flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 max-md:min-h-11 max-md:min-w-11 max-md:justify-center text-[13px] no-underline transition-colors duration-hover hover:no-underline ${selected ? "border-rc-ink bg-rc-ink font-semibold text-rc-on-ink hover:text-rc-on-ink" : "border-rc-border bg-rc-surface font-medium text-rc-text hover:bg-rc-canvas hover:text-rc-text"}`;
  const body = <>{color && <Dot color={color} />}{label}{count != null && <span className={`rc-num ${selected ? "text-rc-dark-muted" : "text-rc-muted"}`}>{count.toLocaleString("en-US")}</span>}</>;
  if (href) return <Link href={href} role="tab" aria-selected={!!selected} className={cls} scroll={false}>{body}</Link>;
  return <button type="button" role="tab" aria-selected={!!selected} onClick={onClick} className={cls}>{body}</button>;
}

/** Small rectangular tag: source ("Call now", "Campaign"), warnings. */
export function Tag({ tone = "neutral", children }: { tone?: "neutral" | "warning" | "danger"; children: ReactNode }) {
  const c = tone === "warning" ? "bg-rc-warning-tint text-rc-warning-strong" : tone === "danger" ? "bg-rc-danger-tint text-rc-danger-text" : "bg-rc-neutral-tint text-rc-text-2";
  return <span className={`inline-block whitespace-nowrap rounded-[5px] px-1.5 text-[11px] font-medium leading-[18px] ${c}`}>{children}</span>;
}
/** Script variant square: A / B. */
export const ScriptTag = ({ variant }: { variant: string }) => (
  <span title={`Script ${variant}`} className="inline-flex size-[22px] items-center justify-center rounded-[6px] bg-rc-canvas font-mono text-xs font-semibold">{variant}</span>
);
/** Red count bubble (sidebar, bell). Hidden at 0. */
export const CountBadge = ({ n, label }: { n: number; label?: string }) => (n > 0 ? <span aria-label={label ?? `${n}`} className="inline-flex min-w-[18px] justify-center rounded-full bg-rc-danger-text px-[7px] font-mono text-[11px] font-semibold leading-[18px] text-white">{n > 99 ? "99+" : n}</span> : null);
