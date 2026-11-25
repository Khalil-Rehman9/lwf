"use client";
/** Chat-style transcript with tool events. With a PlaybackProvider it highlights the turn being played and can follow the audio; `live` adds the typing caret to the newest line. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Wrench } from "lucide-react";
import { mmss } from "@/lib/format-pt";
import { usePlayback } from "./playback";

import { activeTurn, mergeTimeline, type ToolEvent, type TranscriptTurn } from "./timeline";
export type { ToolEvent, TranscriptTurn } from "./timeline";

export function Transcript({ turns, tools = [], live = false, title = "Transcript", emptyText = "No transcript yet. It arrives after the call ends." }: {
  turns: TranscriptTurn[]; tools?: ToolEvent[]; live?: boolean; title?: string; emptyText?: string;
}) {
  const p = usePlayback();
  const [follow, setFollow] = useState(true); const [showTools, setShowTools] = useState(true);
  const items = useMemo(() => mergeTimeline(turns, showTools ? tools : []), [turns, tools, showTools]);
  const active = p?.src && (p.playing || p.time > 0) ? activeTurn(turns, p.time) : -1;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!follow || active < 0 || !box.current) return;
    const el = box.current.querySelector<HTMLElement>(`[data-turn="${active}"]`); if (!el) return;
    const b = box.current.getBoundingClientRect(); const r = el.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) box.current.scrollTo({ top: box.current.scrollTop + r.top - b.top - b.height / 3, behavior: "smooth" });
  }, [active, follow]);
  useEffect(() => { if (live && box.current) box.current.scrollTo({ top: box.current.scrollHeight }); }, [live, turns.length]);
  const lastAgent = live ? turns.map((t) => t.role).lastIndexOf("agent") : -1;

  return (
    <section aria-label={title} className="min-w-0 rounded-rc-card border border-rc-border bg-rc-surface">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-rc-border px-4 py-3">
        <h2 className="m-0 flex-1 text-base font-semibold">{title} <span className="rc-num text-xs font-normal text-rc-muted">· {turns.length} turns{tools.length ? ` · ${tools.length} tool events` : ""}</span></h2>
        {p?.src && <label className="inline-flex items-center gap-1.5 text-[13px] text-rc-text-2"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} className="m-0 accent-[var(--rc-ink)]" />Follow audio</label>}
        {tools.length > 0 && <label className="inline-flex items-center gap-1.5 text-[13px] text-rc-text-2"><input type="checkbox" checked={showTools} onChange={(e) => setShowTools(e.target.checked)} className="m-0 accent-[var(--rc-ink)]" />Show tool events</label>}
      </div>
      <div ref={box} aria-live={live ? "polite" : undefined} className="flex max-h-[640px] flex-col gap-2.5 overflow-y-auto p-4">
        {turns.length === 0 && <p className="m-0 py-6 text-center text-sm text-rc-muted">{emptyText}</p>}
        {items.map((it) => {
          if (it.kind === "tool") {
            const t = it.tool;
            return (
              <div key={`tool-${t.id}`} className="flex items-center gap-2.5 py-0.5 pl-[50px] text-xs text-rc-text-2">
                <span className="h-px max-w-6 flex-1 bg-rc-track" /><Wrench className="size-3.5 shrink-0" aria-hidden="true" />
                {t.atSec != null && <span className="rc-num">{mmss(t.atSec)}</span>}
                <span className="font-medium">{t.name}</span>
                {t.detail && <span className={t.tone === "warning" ? "text-rc-warning-text" : t.tone === "danger" ? "text-rc-danger-text" : "rc-num text-rc-muted"}>{t.detail}</span>}
                <span className="h-px flex-1 bg-rc-track" />
              </div>
            );
          }
          const { turn, i } = it; const agent = turn.role === "agent"; const on = i === active;
          const stamp = turn.timeInCallSecs != null ? mmss(turn.timeInCallSecs) : "";
          return (
            <div key={`turn-${i}`} data-turn={i} className={`flex max-w-[78%] gap-2.5 ${agent ? "" : "flex-row-reverse self-end"} ${live ? "animate-[rc-rise_.3s_var(--rc-ease-enter)_both]" : ""}`}>
              {p?.src && turn.timeInCallSecs != null
                ? <button type="button" onClick={() => p.seek(turn.timeInCallSecs!, true)} title="Play from here" className={`rc-num shrink-0 basis-10 pt-[9px] text-[11px] hover:text-rc-text ${agent ? "text-left" : "text-right"} ${on ? "font-semibold text-rc-text" : "text-rc-muted"}`}>{stamp}</button>
                : <span className={`rc-num shrink-0 basis-10 pt-[9px] text-[11px] text-rc-muted ${agent ? "" : "text-right"}`}>{stamp}</span>}
              <div className={`px-3 py-2 transition-[background-color,color,box-shadow] duration-hover ${on ? "bg-rc-ink text-rc-on-ink shadow-[0_0_0_3px_var(--rc-border)]" : agent ? "bg-rc-canvas" : "border border-rc-border bg-rc-surface"} ${agent ? "rounded-[4px_12px_12px_12px]" : "rounded-[12px_4px_12px_12px]"}`}>
                <div className={`rc-label !text-[10px] ${on ? "!text-[#C9C7C1]" : ""}`}>{agent ? "Reconnect" : "Homeowner"}{on ? " · playing" : ""}</div>
                <div className={i === lastAgent ? "after:ml-[3px] after:inline-block after:h-[1em] after:w-0.5 after:animate-[rc-caret_1s_steps(1)_infinite] after:bg-current after:align-[-2px] after:content-['']" : ""}>{turn.message}</div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
