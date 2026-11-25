/** Micro-charts: plain HTML/SVG, no chart library. Every chart carries a text alternative; decorative parts are aria-hidden. */
import type { ReactNode } from "react";

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);

/** Thin progress meter, 0–1 (minutes used, campaign progress). */
export function Meter({ value, color = "var(--rc-ink)", className = "", label }: { value: number; color?: string; className?: string; label?: string }) {
  const v = clamp01(value);
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} className={`h-1 overflow-hidden rounded-full bg-rc-track ${className}`}>
      <div className="h-full origin-left animate-[rc-grow-x_.8s_var(--rc-ease-standard)_.25s_both] rounded-full" style={{ width: `${v * 100}%`, minWidth: v > 0 ? 4 : 0, background: color }} />
    </div>
  );
}

export type Segment = { key: string; value: number; color: string; label: string };
/** Horizontal stacked bar of shares (outcome mix). Zero segments are dropped. */
export function StackBar({ segments, height = 10, label }: { segments: Segment[]; height?: number; label: string }) {
  const parts = segments.filter((s) => s.value > 0);
  const total = parts.reduce((a, s) => a + s.value, 0);
  return (
    <div role="img" aria-label={`${label}: ${parts.map((s) => `${s.label} ${s.value}`).join(", ") || "no data"}`} className="flex gap-0.5 overflow-hidden rounded-full bg-rc-track" style={{ height }}>
      {total > 0 && parts.map((s) => <span key={s.key} title={`${s.label}: ${s.value}`} className="origin-left animate-[rc-grow-x_.7s_var(--rc-ease-standard)_.15s_both]" style={{ flex: s.value, background: s.color }} />)}
    </div>
  );
}

export type DayBar = { key: string; initial: string; total: number; part?: number; title?: string };
/** Per-day columns with an optional highlighted part (calls with booked inside). The last bar is today, drawn in ink. */
export function WeekBars({ days, height = 34, label }: { days: DayBar[]; height?: number; label: string }) {
  const max = Math.max(1, ...days.map((d) => d.total));
  return (
    <div role="img" aria-label={`${label}: ${days.map((d) => `${d.title ?? d.initial} ${d.total}`).join(", ")}`} className="flex items-end gap-[5px]">
      {days.map((d, i) => {
        const h = Math.max(6, Math.round((d.total / max) * height));
        const today = i === days.length - 1;
        return (
          <span key={d.key} title={d.title ? `${d.title}: ${d.total}${d.part != null ? ` · ${d.part} booked` : ""}` : undefined} className="flex flex-col items-center gap-[3px] font-mono text-[10px] text-rc-muted" aria-hidden="true">
            <span className="flex w-3.5 origin-bottom animate-[rc-grow-y_.6s_var(--rc-ease-enter)_.2s_both] flex-col justify-end overflow-hidden rounded-[3px]" style={{ height: h, background: d.total === 0 ? "var(--rc-track)" : today ? "var(--rc-ink)" : "var(--rc-border-strong)" }}>
              {d.part ? <i className="block bg-rc-success" style={{ height: `${Math.round((d.part / Math.max(1, d.total)) * 100)}%` }} /> : null}
            </span>
            {d.initial}
          </span>
        );
      })}
    </div>
  );
}

/** Labelled horizontal bar with a value on the right (booked rate by script). `value` 0–1 of the track; `display` is the text. */
export function BarRow({ label, value, display, color = "var(--rc-ink)" }: { label: ReactNode; value: number; display: ReactNode; color?: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-3.5 font-mono font-semibold">{label}</span>
      <span className="h-2 flex-1 overflow-hidden rounded-full bg-rc-track" aria-hidden="true"><span className="block h-full origin-left animate-[rc-grow-x_.7s_var(--rc-ease-standard)_.25s_both] rounded-full" style={{ width: `${clamp01(value) * 100}%`, background: color }} /></span>
      <span className="rc-num text-[13px]">{display}</span>
    </div>
  );
}

/** Two-part donut (QA pass vs fail). */
export function Donut({ value, total, size = 52, color = "var(--rc-success)", rest = "var(--rc-danger)", label }: { value: number; total: number; size?: number; color?: string; rest?: string; label: string }) {
  const r = 20; const c = 2 * Math.PI * r; const share = total > 0 ? clamp01(value / total) : 0;
  return (
    <svg viewBox="0 0 52 52" width={size} height={size} role="img" aria-label={label} className="shrink-0 -rotate-90">
      <circle cx="26" cy="26" r={r} fill="none" stroke={total > 0 ? rest : "var(--rc-track)"} strokeWidth="7" />
      {total > 0 && <circle cx="26" cy="26" r={r} fill="none" stroke={color} strokeWidth="7" strokeDasharray={`${share * c} ${c}`} className="animate-[rc-sweep_.8s_var(--rc-ease-inout)_both]" />}
    </svg>
  );
}

/** Tiny line for trends in a KPI tile. */
export function Sparkline({ values, width = 72, height = 24, color = "var(--rc-ink)", label }: { values: number[]; width?: number; height?: number; color?: string; label: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values); const min = Math.min(...values); const span = max - min || 1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * (width - 2) + 1).toFixed(1)},${(height - 1 - ((v - min) / span) * (height - 2)).toFixed(1)}`).join(" ");
  return <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="animate-[rc-sweep_.5s_var(--rc-ease-standard)_both]"><polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}
