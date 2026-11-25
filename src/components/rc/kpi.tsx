import type { ReactNode } from "react";
import { Meter } from "./charts";

/** Row of KPI tiles separated by 1px rules (Floor status row, campaign detail). Wraps to 2 columns under 900px. */
export function KpiRow({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <section aria-label={label} className="grid grid-cols-2 overflow-hidden rounded-rc-card border border-rc-border bg-rc-surface [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))] [&>*]:border-rc-border [&>*]:[box-shadow:-1px_0_0_var(--rc-border),0_-1px_0_var(--rc-border)]">
      {children}
    </section>
  );
}
export type KpiTone = "default" | "success" | "warning" | "danger";
const toneCls: Record<KpiTone, string> = { default: "text-rc-text", success: "text-rc-success-text", warning: "text-rc-warning-text", danger: "text-rc-danger-text" };

/**
 * One KPI: mono label, big mono value, optional sub line, optional meter (0–1) and trailing chart.
 * The value is keyed so a change replays the arrive animation (motion spec "number roll", reduced-motion safe).
 */
export function KpiStat({ label, value, sub, tone = "default", meter, chart, href }: { label: string; value: ReactNode; sub?: ReactNode; tone?: KpiTone; meter?: number | null; chart?: ReactNode; href?: string }) {
  const body = (
    <>
      <div className="rc-label">{label}</div>
      <div className="mt-1.5 flex items-end justify-between gap-2">
        <span key={String(value)} className={`rc-num animate-[rc-drop_400ms_var(--rc-ease-enter)_both] text-[32px] font-medium leading-[1.15] ${toneCls[tone]}`}>{value}</span>
        {chart}
      </div>
      {sub != null && <div className="rc-num mt-0.5 text-xs text-rc-muted">{sub}</div>}
      {meter != null && <Meter value={meter} className="mt-2" />}
    </>
  );
  const cls = "block min-w-0 px-4 py-3.5 no-underline hover:no-underline";
  return href ? <a href={href} className={`${cls} text-rc-text transition-colors hover:bg-rc-row-hover hover:text-rc-text`}>{body}</a> : <div className={cls}>{body}</div>;
}
