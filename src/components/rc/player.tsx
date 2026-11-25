"use client";
/** Waveform player: play/pause, seek on the waveform (mouse, touch, keyboard), speed, step markers. Peaks come from the real audio once it is decoded; until then a stable placeholder shape. */
import { useEffect, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Pause, Play } from "lucide-react";
import { mmss } from "@/lib/format-pt";
import type { StepTime } from "@/lib/steps";
import { usePlayback } from "./playback";

const peakCache = new Map<string, number[]>();

import { peaksFrom, placeholderPeaks } from "./peaks";

function useAudioPeaks(src: string | null, n: number, enabled: boolean) {
  const key = src ? `${src}#${n}` : "";
  const [peaks, setPeaks] = useState<number[] | null>(() => (key ? peakCache.get(key) ?? null : null));
  useEffect(() => {
    if (!src || !enabled || peakCache.has(key)) { if (key && peakCache.has(key)) setPeaks(peakCache.get(key)!); return; }
    let dead = false;
    (async () => {
      try {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext; if (!AC) return;
        const buf = await (await fetch(src, { credentials: "same-origin" })).arrayBuffer();
        const ctx = new AC(); const audio = await ctx.decodeAudioData(buf); void ctx.close();
        const p = peaksFrom(audio.getChannelData(0), n); peakCache.set(key, p); if (!dead) setPeaks(p);
      } catch { /* keep the placeholder: decoding is a nicety, playback still works */ }
    })();
    return () => { dead = true; };
  }, [src, n, enabled, key]);
  return peaks;
}

export function WaveformPlayer({ seed, bars = 80, markers = [], size = "md" }: {
  /** Stable id (call id) for the placeholder shape. */ seed: string; bars?: number; markers?: StepTime[]; size?: "sm" | "md";
}) {
  const p = usePlayback();
  const [touched, setTouched] = useState(false);
  const real = useAudioPeaks(p?.src ?? null, bars, touched);
  const shape = useMemo(() => real ?? placeholderPeaks(seed, bars), [real, seed, bars]);
  if (!p) return null;
  const { src, duration, time, playing, rate, toggle, seek, cycleRate } = p;
  const at = duration > 0 ? Math.min(1, time / duration) : 0;
  const disabled = !src;
  const seekFrom = (e: PointerEvent<HTMLDivElement>) => { if (disabled || !duration) return; const r = e.currentTarget.getBoundingClientRect(); setTouched(true); seek(((e.clientX - r.left) / r.width) * duration); };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 15 : 5;
    const map: Record<string, number> = { ArrowRight: time + step, ArrowLeft: time - step, Home: 0, End: duration, PageUp: time + 30, PageDown: time - 30 };
    if (e.key in map) { e.preventDefault(); seek(map[e.key]); } else if (e.key === " " || e.key === "k") { e.preventDefault(); setTouched(true); toggle(); }
  };
  const sm = size === "sm";
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => { setTouched(true); toggle(); }} disabled={disabled} aria-label={playing ? "Pause" : "Play"}
          className={`flex shrink-0 items-center justify-center rounded-full bg-rc-ink text-rc-on-ink transition-transform active:scale-[.95] disabled:bg-rc-track disabled:text-rc-faint ${sm ? "size-[38px]" : "size-10"}`}>
          {playing ? <Pause className="size-4" fill="currentColor" aria-hidden="true" /> : <Play className="ml-0.5 size-4" fill="currentColor" aria-hidden="true" />}
        </button>
        <div className="min-w-0 flex-1">
          <div role="slider" tabIndex={disabled ? -1 : 0} aria-label="Seek" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(time)} aria-valuetext={`${mmss(time)} of ${mmss(duration)}`} aria-disabled={disabled}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seekFrom(e); }} onPointerMove={(e) => { if (e.buttons === 1) seekFrom(e); }} onKeyDown={onKey}
            className={`flex cursor-pointer touch-none items-center gap-px rounded sm:gap-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink focus-visible:ring-offset-2 ${sm ? "h-[30px]" : "h-10"} ${disabled ? "cursor-default opacity-60" : ""}`}>
            {shape.map((h, k) => (
              <span key={k} aria-hidden="true" className="min-w-px flex-1 origin-center animate-[rc-grow-y_.5s_var(--rc-ease-enter)_both] rounded-[2px] transition-colors duration-hover"
                style={{ height: `${Math.round(h * 100)}%`, background: (k + 0.5) / shape.length <= at ? "var(--rc-ink)" : "var(--rc-border-strong)" }} />
            ))}
          </div>
          {/* Phone width: the waveform needs the whole row, so time sits under it (always for sm). */}
          <div className={`rc-num mt-1 justify-between text-[11px] text-rc-muted ${sm ? "flex" : "flex sm:hidden"}`}><span>{mmss(time)}</span><span>{mmss(duration)}</span></div>
        </div>
        {!sm && <span className="rc-num hidden whitespace-nowrap text-[13px] sm:inline">{mmss(time)} <span className="text-rc-muted">/ {mmss(duration)}</span></span>}
        {!sm && <button type="button" onClick={cycleRate} disabled={disabled} aria-label={`Playback speed ${rate}×`} className="h-7 rounded-[6px] border border-rc-border bg-rc-surface px-2 font-mono text-xs hover:bg-rc-canvas disabled:text-rc-faint">{rate}×</button>}
      </div>
      {!sm && markers.length > 0 && duration > 0 && (
        <div className="relative ml-[52px] mr-[44px] hidden h-4 font-mono sm:mr-[110px] sm:block text-[10px] uppercase text-rc-muted">
          {markers.map((m) => (
            <button key={m.key} type="button" onClick={() => seek(m.atSec, true)} title={`${m.label} at ${mmss(m.atSec)}${m.estimated ? " (estimated)" : ""}`}
              className={`absolute -translate-x-0 whitespace-nowrap hover:text-rc-text ${m.key === "booked" ? "text-rc-success-text" : ""}`} style={{ left: `${Math.min(92, (m.atSec / duration) * 100)}%` }}>
              {m.label}{m.estimated ? "~" : ""}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
