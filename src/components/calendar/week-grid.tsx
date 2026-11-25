/** Calendar time grid (week or day), Pacific time. Open slots dashed, booked amber, confirmed green, blocked hatched, holiday column shaded. Every block is a link that opens its drawer. */
import Link from "next/link";
import type { CSSProperties } from "react";
import { clock12 } from "@/lib/availability-grid";
import type { CalDay, CalEvent } from "@/lib/read-calendar";

const HOUR = 64; // px per hour (half-hour slot = 32px)
const DOW = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
export const HATCH: CSSProperties = { background: "repeating-linear-gradient(45deg, var(--rc-border) 0 4px, var(--rc-canvas) 4px 8px)" };

const evStyle = (e: CalEvent): { cls: string; style?: CSSProperties } => {
  if (e.kind === "open") return { cls: "border-[1.5px] border-dashed border-rc-faint bg-rc-surface text-rc-text-2" };
  if (e.kind === "block") return { cls: "text-rc-text-2", style: HATCH };
  if (e.status === "confirmed") return { cls: "border-[1.5px] border-rc-success bg-rc-success-tint text-rc-success-text" };
  if (e.status === "booked" || e.status === "moved") return { cls: "border-[1.5px] border-rc-warning bg-rc-warning-tint text-rc-warning-strong" };
  return { cls: "bg-rc-neutral-tint text-rc-muted" };
};
const evText = (e: CalEvent): [string, string] => {
  if (e.kind === "open") return ["Open", clock12(e.startMin)];
  if (e.kind === "block") return [e.label, "blocked"];
  const st = e.status === "booked" || e.status === "moved" ? "to confirm" : e.status === "no_show" ? "no-show" : e.status;
  return [e.name, `${clock12(e.startMin)}${e.city ? ` · ${e.city}` : ""} · ${st}`];
};

export function Legend() {
  const sw = "inline-block size-2.5 rounded-[2px]";
  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-b border-rc-border bg-rc-row-hover px-3.5 py-2.5">
      <span className="rc-label flex-[1_1_120px]">Pacific time</span>
      <span className="rc-label inline-flex items-center gap-1.5"><span className={`${sw} border-[1.5px] border-dashed border-rc-faint`} />Open</span>
      <span className="rc-label inline-flex items-center gap-1.5"><span className={`${sw} border-[1.5px] border-rc-warning bg-rc-warning-tint`} />Booked</span>
      <span className="rc-label inline-flex items-center gap-1.5"><span className={`${sw} border-[1.5px] border-rc-success bg-rc-success-tint`} />Confirmed</span>
      <span className="rc-label inline-flex items-center gap-1.5"><span className={sw} style={HATCH} />Blocked</span>
      <span className="rc-label inline-flex items-center gap-1.5"><span className={`${sw} bg-[var(--rc-border)]`} />Holiday</span>
    </div>
  );
}

export function TimeGrid({ days, startMin, endMin, nowMin, hrefFor, day }: {
  days: CalDay[]; startMin: number; endMin: number; nowMin: number; hrefFor: (e: CalEvent, date: string) => string; day?: boolean;
}) {
  const hours: number[] = []; for (let m = startMin; m < endMin; m += 60) hours.push(m);
  const height = ((endMin - startMin) / 60) * HOUR;
  const y = (m: number) => ((m - startMin) / 60) * HOUR;
  return (
    <div className="overflow-x-auto">
      <div className={day ? "" : "min-w-[680px]"}>
        <div className="flex border-b border-rc-border">
          <div className="w-14 shrink-0" />
          {days.map((d) => (
            <div key={d.date} className={`min-w-0 flex-1 border-l border-rc-border px-2.5 py-2 ${d.holiday ? "bg-rc-neutral-tint" : ""}`}>
              <div className={`rc-label ${d.today ? "!font-semibold !text-rc-text" : ""}`}>{DOW[new Date(`${d.date}T12:00:00Z`).getUTCDay()]}{day ? ` · ${d.date.slice(5).replace("-", "/")}` : ""}</div>
              {d.today
                ? <div className="rc-num mt-0.5 inline-flex size-[30px] items-center justify-center rounded-full bg-rc-ink text-[15px] font-medium text-rc-on-ink" aria-label="Today">{Number(d.date.slice(8))}</div>
                : <div className="rc-num text-xl font-medium">{Number(d.date.slice(8))}</div>}
            </div>
          ))}
        </div>
        <div className="flex">
          <div className="w-14 shrink-0 font-mono text-[11px] text-rc-muted" aria-hidden="true">
            {hours.map((h) => <div key={h} className="pr-2 pt-1 text-right" style={{ height: HOUR }}>{clock12(h)}</div>)}
          </div>
          {days.map((d) => (
            <div key={d.date}
              className={`relative min-w-0 flex-1 border-l border-rc-border ${d.holiday ? "bg-rc-neutral-tint" : ""}`}
              style={{ height, backgroundImage: `repeating-linear-gradient(180deg, transparent 0, transparent ${HOUR - 1}px, var(--rc-border-soft) ${HOUR - 1}px, var(--rc-border-soft) ${HOUR}px)` }}>
              {d.holiday && (
                <div className="absolute inset-x-1.5 top-2 z-[1] rounded-[8px] border border-rc-border bg-rc-surface px-2 py-1.5 text-center">
                  <div className="truncate text-[13px] font-medium">{d.holiday}</div>
                  <div className="text-[11px] leading-snug text-rc-muted">Reconnect won&apos;t offer slots</div>
                </div>
              )}
              {d.events.map((e) => {
                const top = y(e.startMin);
                const h = e.kind === "block" ? Math.max(24, ((e.endMin - e.startMin) / 60) * HOUR - 4) : 30;
                const { cls, style } = evStyle(e); const [t1, t2] = evText(e);
                const key = e.kind === "booking" ? e.id : e.kind === "block" ? `${e.ruleId}` : e.startAt;
                return (
                  <Link key={key} href={hrefFor(e, d.date)} scroll={false} title={`${t1} · ${t2}`} aria-label={`${d.date} ${t1}, ${t2}`}
                    className={`absolute left-1 right-1 overflow-hidden rounded-[6px] px-1.5 py-px text-left leading-[1.2] no-underline transition-shadow duration-hover hover:no-underline hover:shadow-rc-hover focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink ${e.kind === "block" ? "" : "z-[2]"} ${cls}`}
                    style={{ top: top + 1, height: h, ...style }}>
                    <span className="block truncate text-xs font-semibold">{t1}</span>
                    <span className={`block truncate font-mono text-[10.5px] opacity-85 ${h < 28 ? "sr-only" : ""}`}>{t2}</span>
                  </Link>
                );
              })}
              {d.today && nowMin >= startMin && nowMin <= endMin && (
                <div aria-hidden="true" className="absolute inset-x-0 z-[3] h-[1.5px] bg-rc-ink" style={{ top: y(nowMin) }}><span className="absolute -left-1 -top-[3.5px] size-2 rounded-full bg-rc-ink" /></div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
