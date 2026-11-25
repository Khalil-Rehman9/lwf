"use client";
/** Shared audio state for a call: the waveform player drives it, the transcript follows it. One <audio> per provider. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

type Playback = {
  src: string | null; duration: number; time: number; playing: boolean; rate: number;
  toggle: () => void; seek: (sec: number, play?: boolean) => void; cycleRate: () => void; audio: React.RefObject<HTMLAudioElement | null>;
};
const Ctx = createContext<Playback | null>(null);
export const usePlayback = () => useContext(Ctx);
export const RATES = [1, 1.5, 2] as const;

export function PlaybackProvider({ src, durationSec, children }: { src: string | null; durationSec?: number | null; children: ReactNode }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [time, setTime] = useState(0); const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState<number>(1); const [duration, setDuration] = useState(durationSec ?? 0);

  useEffect(() => {
    const a = audio.current; if (!a) return;
    let raf = 0;
    const tick = () => { setTime(a.currentTime); raf = requestAnimationFrame(tick); }; // smooth progress while playing; timeupdate alone is ~4 Hz
    const onPlay = () => { setPlaying(true); raf = requestAnimationFrame(tick); };
    const onStop = () => { setPlaying(false); cancelAnimationFrame(raf); setTime(a.currentTime); };
    const onMeta = () => { if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration); };
    a.addEventListener("play", onPlay); a.addEventListener("pause", onStop); a.addEventListener("ended", onStop); a.addEventListener("seeked", onStop); a.addEventListener("loadedmetadata", onMeta);
    return () => { cancelAnimationFrame(raf); a.removeEventListener("play", onPlay); a.removeEventListener("pause", onStop); a.removeEventListener("ended", onStop); a.removeEventListener("seeked", onStop); a.removeEventListener("loadedmetadata", onMeta); };
  }, [src]);

  const toggle = useCallback(() => { const a = audio.current; if (!a || !src) return; if (a.paused) void a.play().catch(() => setPlaying(false)); else a.pause(); }, [src]);
  const seek = useCallback((sec: number, play = false) => {
    const a = audio.current; if (!a || !src) return;
    const max = Number.isFinite(a.duration) && a.duration > 0 ? a.duration : duration;
    a.currentTime = Math.max(0, Math.min(max || 0, sec)); setTime(a.currentTime);
    if (play && a.paused) void a.play().catch(() => setPlaying(false));
  }, [src, duration]);
  const cycleRate = useCallback(() => setRate((r) => { const next = RATES[(RATES.indexOf(r as (typeof RATES)[number]) + 1) % RATES.length]; if (audio.current) audio.current.playbackRate = next; return next; }), []);

  const value = useMemo(() => ({ src, duration, time, playing, rate, toggle, seek, cycleRate, audio }), [src, duration, time, playing, rate, toggle, seek, cycleRate]);
  return (
    <Ctx.Provider value={value}>
      {src && <audio ref={audio} src={src} preload="metadata" className="hidden" />}
      {children}
    </Ctx.Provider>
  );
}
