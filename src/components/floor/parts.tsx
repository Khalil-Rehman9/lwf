/** Floor building blocks (redesign phase 5): micro-charts, tiles, list rows. Presentational only; data comes from `floorView` via /api/floor. */
import Link from "next/link";
import type { ReactNode } from "react";
import { Check, Clock, Phone } from "lucide-react";
import type { BookedItem, CallbackItem, FloorTile } from "@/lib/read-floor";
import { OUTCOME_META, isOutcome } from "@/components/rc";
import { STEP_KEYS, STEP_SHORT } from "@/lib/steps";
import { clockPT, dayLabelPT, mmss } from "@/lib/format-pt";
import { formatInTimeZone } from "date-fns-tz";
import { PT } from "@/lib/time";

export { ordinal, untilText } from "@/lib/floor-format";
import { ordinal, untilText } from "@/lib/floor-format";
/** "46 min ago", "3 h ago", "Mon". */
export function agoText(at: string, now: number): string {
  const m = Math.floor((now - Date.parse(at)) / 60_000);
  if (m < 1) return "just now"; if (m < 60) return `${m} min ago`; if (m < 6 * 60) return `${Math.floor(m / 60)} h ago`;
  return dayLabelPT(at, new Date(now)) === "Today" ? clockPT(at) : formatInTimeZone(new Date(at), PT, "EEE");
}
const shortClock = (at: string) => clockPT(at).replace(/ [AP]M$/, "");

// ---------- micro-charts ----------
export function LiveWave({ on, bars = 5, className = "" }: { on: boolean; bars?: number; className?: string }) {
  const h = [10, 16, 12, 18, 9, 14, 11];
  return (
    <span aria-hidden="true" className={`inline-flex h-[18px] items-center gap-[3px] ${className}`}>
      {Array.from({ length: bars }, (_, i) => (
        <i key={i} className={`block w-[3px] rounded-full ${on ? "animate-[rc-wave_1.1s_ease-in-out_infinite] bg-rc-success" : "bg-rc-border-strong"}`} style={{ height: on ? h[i % h.length] : 4, animationDelay: `${-i * 0.17}s` }} />
      ))}
    </span>
  );
}
/** Hours of calling so far today (up to the current hour, at most the last 10). */
export function HourBars({ hours: all, nowHour }: { hours: { hour: number; label: string; n: number }[]; nowHour: number }) {
  const upto = all.filter((h) => h.hour <= nowHour || h.n > 0); const hours = (upto.length ? upto : all.slice(0, 1)).slice(-10);
  const max = Math.max(1, ...hours.map((h) => h.n));
  return (
    <span role="img" aria-label={`Calls by hour: ${hours.filter((h) => h.n).map((h) => `${h.label} ${h.n}`).join(", ") || "none yet"}`} className="inline-flex h-[20px] items-end gap-[2px]">
      {hours.map((h) => <i key={h.hour} title={`${h.label}: ${h.n}`} className="block w-[5px] origin-bottom animate-[rc-grow-y_.6s_var(--rc-ease-enter)_both] rounded-[1.5px]" style={{ height: Math.max(3, Math.round((h.n / max) * 20)), background: h.hour === nowHour ? "var(--rc-ink)" : h.n ? "var(--rc-border-strong)" : "var(--rc-track)" }} />)}
    </span>
  );
}
export function DayBars({ days }: { days: { date: string; label: string; n: number }[] }) {
  const max = Math.max(1, ...days.map((d) => d.n));
  return (
    <span role="img" aria-label={`Booked per day: ${days.map((d) => `${d.label} ${d.n}`).join(", ")}`} className="inline-flex h-[20px] items-end gap-[3px]">
      {days.map((d, i) => <i key={d.date} title={`${d.label}: ${d.n}`} className="block w-[5px] origin-bottom animate-[rc-grow-y_.6s_var(--rc-ease-enter)_both] rounded-[1.5px]" style={{ height: Math.max(3, Math.round((d.n / max) * 20)), background: i === days.length - 1 ? (d.n ? "var(--rc-success)" : "var(--rc-track)") : d.n ? "var(--rc-border-strong)" : "var(--rc-track)" }} />)}
    </span>
  );
}
/** Amber ring: share of the wait that has passed between asking and the callback time. */
export function Ring({ progress, size = 20, stroke = 2.5, label }: { progress: number; size?: number; stroke?: number; label?: string }) {
  const r = (size - stroke) / 2; const c = 2 * Math.PI * r; const p = Math.max(0.04, Math.min(1, Number.isFinite(progress) ? progress : 0));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--rc-track)" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--rc-warning)" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${p * c} ${c}`} style={{ transition: "stroke-dasharray .6s var(--rc-ease-standard)" }} />
    </svg>
  );
}
export const DotQueue = ({ n }: { n: number }) => (
  <span aria-hidden="true" className="inline-flex items-center gap-[3px]">
    {Array.from({ length: 10 }, (_, i) => <i key={i} className="block size-[5px] rounded-full bg-rc-ink" style={{ opacity: i < n ? Math.max(0.15, 1 - i * 0.09) : 0.1 }} />)}
  </span>
);
/** Rings + bars next to the headline: animates while a line is calling. */
export function Signal({ on }: { on: boolean }) {
  return (
    <span aria-hidden="true" className="relative hidden h-[84px] w-[132px] shrink-0 items-center min-[700px]:flex">
      <span className="absolute left-0 top-0 flex size-[84px] items-center justify-center rounded-full border border-rc-border">
        <span className={`flex size-[56px] items-center justify-center rounded-full border border-rc-border ${on ? "animate-[rc-breathe_2.4s_ease-in-out_infinite]" : ""}`}>
          <span className="flex size-[26px] items-center justify-center rounded-full border-2 border-rc-ink"><span className="size-3 rounded-full bg-rc-ink" /></span>
        </span>
      </span>
      <span className="absolute left-[96px] flex items-center gap-[3px]">
        {[10, 22, 14, 26, 12, 8].map((h, i) => <i key={i} className={`block w-[3px] rounded-full bg-rc-ink ${on ? "animate-[rc-wave_1.1s_ease-in-out_infinite]" : "opacity-40"}`} style={{ height: h, animationDelay: `${-i * 0.2}s` }} />)}
      </span>
    </span>
  );
}

/** 5-segment reach bar on a tile. `live` paints the current step green; a failed call shows a red first segment. */
export function ReachBar({ step, live, failed }: { step: number; live?: boolean; failed?: boolean }) {
  return (
    <span aria-hidden="true" className="mt-auto grid grid-cols-5 gap-[3px] pt-2">
      {STEP_KEYS.map((k, i) => {
        const bg = failed ? (i === 0 ? "var(--rc-danger)" : "var(--rc-border)") : i <= step ? "var(--rc-ink)" : live && i === step + 1 ? "var(--rc-live)" : "var(--rc-border)";
        return <i key={k} className="block h-[3px] rounded-full transition-colors duration-arrive" style={{ background: bg }} />;
      })}
    </span>
  );
}

/** Vertical stepper for the side panel. Live: the next step gets a ring + breathing dot and a "now" label. */
export function PanelStepper({ step, live }: { step: number; live?: boolean }) {
  const cur = live ? Math.min(step + 1, STEP_KEYS.length - 1) : -1;
  return (
    <ol aria-label="How far Reconnect got" className="m-0 flex list-none flex-col gap-2 p-0 text-[13px]">
      {STEP_KEYS.map((k, i) => {
        const done = i <= step; const now = i === cur;
        return (
          <li key={k} className={`flex items-center gap-2.5 ${done || now ? "text-rc-text" : "text-rc-faint"}`} aria-current={now ? "step" : undefined}>
            {done ? <span className="flex size-[15px] shrink-0 items-center justify-center rounded-full bg-rc-ink text-white"><Check className="size-2.5" strokeWidth={3} aria-hidden="true" /></span>
              : now ? <span className="flex size-[15px] shrink-0 items-center justify-center rounded-full border-[1.5px] border-rc-ink"><span className="size-[5px] animate-[rc-breathe_1.4s_ease-in-out_infinite] rounded-full bg-rc-ink" /></span>
                : <span className="size-[15px] shrink-0 rounded-full border-[1.5px] border-rc-border-strong" />}
            <span className="flex-1">{k === "booked" ? "Book with Tal" : k === "text" ? "Text" : STEP_SHORT[k]}</span>
            {now && <span className="font-mono text-[11px] text-rc-success-text">now</span>}
            <span className="sr-only">{done ? "reached" : now ? "in progress" : "not reached"}</span>
          </li>
        );
      })}
    </ol>
  );
}

// ---------- tiles ----------
export function Tile({ t, selected, onSelect, drift }: { t: FloorTile; selected: boolean; onSelect: () => void; drift: number }) {
  const ring = selected ? "shadow-[0_0_0_1.5px_var(--rc-ink)] border-rc-ink" : "";
  let look = "border-rc-border bg-rc-surface hover:shadow-rc-hover"; let status: ReactNode; let bar: ReactNode = null;
  if (t.kind === "live") {
    const talking = t.status === "in_progress" && !t.stale;
    status = t.ending ? <span className="flex items-center gap-1.5 text-rc-danger-text"><span className="size-2 animate-[rc-breathe_1.4s_ease-in-out_infinite] rounded-full bg-rc-danger" aria-hidden="true" />Ending…</span> : t.stale ? <span className="flex items-center gap-1.5 text-rc-warning-text"><Clock className="size-3.5" aria-hidden="true" />Stale · not counted</span>
      : talking ? <span className="flex items-center gap-1.5 text-rc-success-text"><span className="size-2 animate-[rc-pulse_1.8s_ease-out_infinite] rounded-full bg-rc-live" aria-hidden="true" />Talking · <span className="rc-num">{mmss(t.elapsedSec + drift)}</span></span>
        : <span className="flex items-center gap-1.5 text-rc-text-2"><span className="size-2 animate-[rc-breathe_1.4s_ease-in-out_infinite] rounded-full bg-rc-info" aria-hidden="true" />{t.status === "ringing" ? "Ringing" : "Dialing"}…</span>;
    bar = <ReachBar step={t.step} live={talking} />;
  } else if (t.kind === "done") {
    const m = isOutcome(t.outcome) ? OUTCOME_META[t.outcome] : null; const Icon = m?.icon;
    const booked = t.outcome === "booked";
    look = booked ? "border-rc-border bg-rc-surface hover:shadow-rc-hover" : "border-transparent bg-rc-tile hover:bg-rc-tile-hover";
    const color = booked ? "text-rc-success-text" : t.outcome === "failed" || t.outcome === "removed" ? "text-rc-danger-text" : t.outcome === "callback" ? "text-rc-warning-text" : "text-rc-text-2";
    status = <span className={`flex items-center gap-1.5 ${color}`}>{booked ? <Check className="size-3.5" aria-hidden="true" /> : Icon && <Icon className="size-3.5" strokeWidth={1.5} aria-hidden="true" />}{m?.label ?? "No outcome"}</span>;
    bar = <ReachBar step={t.step} failed={t.outcome === "failed"} />;
  } else {
    look = "border-rc-border bg-rc-surface shadow-[inset_0_0_0_1px_var(--rc-border-soft)] hover:shadow-rc-hover";
    status = <span className="flex items-center gap-1.5 text-rc-text-2"><Clock className="size-3.5 text-rc-muted" aria-hidden="true" /><span className="rc-num">{t.etaAt ? `~${shortClock(t.etaAt)}` : "Paused"}</span><span className="text-rc-muted">· {t.tryNo > 1 && t.callback ? "Call back" : t.tryNo > 1 ? `${ordinal(t.tryNo)} try` : "1st try"}</span></span>;
  }
  const kindText = t.kind === "live" ? "live call" : t.kind === "done" ? "finished call" : "waiting in queue";
  return (
    <li className="min-w-0">
      <button type="button" onClick={onSelect} aria-pressed={selected} aria-label={`${t.name}, ${t.city}, ${kindText}`}
        className={`flex h-[92px] w-full min-w-0 flex-col rounded-rc-tile border px-2.5 pb-2 pt-2 text-left transition-[box-shadow,background-color,border-color] duration-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink focus-visible:ring-offset-2 ${look} ${ring}`}>
        <span className="truncate text-[13px] font-semibold leading-tight text-rc-text">{t.name}</span>
        <span className="truncate text-xs text-rc-muted">{t.city}</span>
        <span className="mt-1.5 truncate text-xs">{status}</span>
        {bar}
      </button>
    </li>
  );
}
export const MoreTile = ({ n }: { n: number }) => (
  <li className="min-w-0">
    <Link href="/queue" className="flex h-[92px] w-full flex-col items-center justify-center rounded-rc-tile border border-rc-border bg-rc-surface text-rc-text no-underline transition-shadow hover:text-rc-text hover:no-underline hover:shadow-rc-hover">
      <span className="rc-num text-xl">+{n}</span><span className="text-xs text-rc-muted">more in queue</span>
    </Link>
  </li>
);

// ---------- lists ----------
export function DateBadge({ at, status }: { at: string; status: string }) {
  const d = new Date(at);
  const cls = status === "done" ? "border-rc-border-soft bg-rc-subtle text-rc-faint" : status === "confirmed" ? "border-rc-ink bg-rc-surface" : "border-dashed border-rc-warning bg-rc-warning-tint";
  return (
    <span aria-hidden="true" className={`flex w-[52px] shrink-0 flex-col items-center rounded-[8px] border px-1 py-1 leading-none ${cls}`}>
      <span className="font-mono text-[10px] uppercase">{formatInTimeZone(d, PT, "EEE")}</span>
      <span className="mt-0.5 text-lg font-medium">{formatInTimeZone(d, PT, "d")}</span>
      <span className="mt-0.5 font-mono text-[10px]">{formatInTimeZone(d, PT, "h:mm a").replace(/ ([AP])M/, "$1")}</span>
    </span>
  );
}
const bookedNote = (status: string) => (status === "done" ? "done" : status === "confirmed" ? "confirmed" : "waiting for Tal to confirm");
export function BookedRow({ b, href, nowMs }: { b: BookedItem; href: string; nowMs: number }) {
  const now = new Date(nowMs);
  const bookedWhen = dayLabelPT(b.createdAt, now) === "Today" ? clockPT(b.createdAt) : formatInTimeZone(new Date(b.createdAt), PT, "EEE");
  const day = dayLabelPT(b.startAt, now);
  return (
    <li>
      <Link href={href} scroll={false} className="flex items-start gap-3 px-4 py-3 text-rc-text no-underline transition-colors hover:bg-rc-row-hover hover:text-rc-text hover:no-underline">
        <DateBadge at={b.startAt} status={b.status} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{b.name}</span>
          <span className="block truncate text-xs text-rc-muted">{b.city ? `${b.city} · ` : ""}booked {bookedWhen}</span>
          <span className="mt-1 block text-[13px] text-rc-text-2">{day === "Today" || day === "Tomorrow" ? day : formatInTimeZone(new Date(b.startAt), PT, "EEE")} {clockPT(b.startAt)} · {bookedNote(b.status)}</span>
        </span>
        <span className="shrink-0 font-mono text-xs text-rc-muted">{day.length <= 9 ? (day === "Today" ? "Today" : formatInTimeZone(new Date(b.startAt), PT, "EEE")) : day}</span>
      </Link>
    </li>
  );
}
export function CallbackRow({ c, href, nowMs }: { c: CallbackItem; href: string; nowMs: number }) {
  const due = c.nextCallAt ? Date.parse(c.nextCallAt) : null; const asked = c.askedAt ? Date.parse(c.askedAt) : null;
  const progress = due && asked && due > asked ? (nowMs - asked) / (due - asked) : 1;
  const left = due ? (due > nowMs ? untilText(due - nowMs) : "due") : "—";
  return (
    <li>
      <Link href={href} scroll={false} className="flex items-start gap-3 px-4 py-3 text-rc-text no-underline transition-colors hover:bg-rc-row-hover hover:text-rc-text hover:no-underline">
        <span className="flex w-[52px] shrink-0 flex-col items-center gap-1"><Ring progress={progress} size={30} stroke={3} /><span className="font-mono text-[10px] text-rc-warning-text">{left}</span></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{c.name}</span>
          <span className="block truncate text-xs text-rc-muted">{c.city}{c.askedAt ? ` · ${dayLabelPT(c.askedAt, new Date(nowMs)) === "Today" ? clockPT(c.askedAt) : formatInTimeZone(new Date(c.askedAt), PT, "EEE")} call` : ""}</span>
          <span className="mt-1 block text-[13px] text-rc-text-2">{c.note ?? (c.nextCallAt ? `Call back ${dayLabelPT(c.nextCallAt, new Date(nowMs))} ${clockPT(c.nextCallAt)}.` : "Asked for a call back.")}</span>
        </span>
        <span className="shrink-0 font-mono text-xs text-rc-muted">{c.askedAt ? agoText(c.askedAt, nowMs) : ""}</span>
      </Link>
    </li>
  );
}

export const Empty = ({ children, icon }: { children: ReactNode; icon?: ReactNode }) => (
  <div className="flex items-center gap-2.5 rounded-rc-card border border-dashed border-rc-border-strong bg-rc-subtle px-4 py-5 text-[13px] text-rc-text-2">{icon ?? <Phone className="size-4 text-rc-muted" aria-hidden="true" />}{children}</div>
);
