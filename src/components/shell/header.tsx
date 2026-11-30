"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { formatInTimeZone } from "date-fns-tz";
import { ChevronRight, Bell, OctagonX, MessageSquareOff, TriangleAlert, X } from "lucide-react";
import { crumbsFor } from "./nav-config";
import type { Notice } from "@/lib/notifications";

const ic = { size: 16, strokeWidth: 1.5, "aria-hidden": true } as const;
const clock = (d: Date) => `${formatInTimeZone(d, "America/Los_Angeles", "EEE, MMM d · h:mm a").toUpperCase()} PT`;

export type ShellState = { mode: "test" | "live"; killSwitch: boolean; smsEnabled: boolean; smsHeld: number; credits: "ok" | "warn" | "critical" | "unknown" };

export function Header({ state, notices }: { state: ShellState; notices: Notice[] }) {
  const path = usePathname();
  const [group, page] = crumbsFor(path);
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const t = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(t); }, []);
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-rc-border px-5 py-3">
      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-[1_1_200px] items-center gap-2 text-[13px] text-rc-muted">
        <span>{group}</span>{page && <><ChevronRight size={14} strokeWidth={1.5} aria-hidden /><span aria-current="page" className="font-medium text-rc-text">{page}</span></>}
      </nav>
      {state.killSwitch && (
        <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-rc-ink px-2.5 text-xs font-semibold text-rc-on-ink">
          <OctagonX size={14} strokeWidth={1.5} aria-hidden /><span className="font-mono tracking-[.04em]">KILL SWITCH ON</span>
        </span>
      )}
      {state.mode === "test" && (
        <span title="Every call and text goes to a team test number"
          className="inline-flex h-7 items-center gap-1.5 rounded-full border-[1.5px] border-dashed border-rc-warning bg-rc-warning-tint px-2.5 text-xs font-medium text-rc-warning-strong">
          <span className="font-mono font-semibold">TEST</span>Team phones only
        </span>
      )}
      <span className="hidden h-7 items-center gap-1.5 rounded-full border border-rc-border bg-rc-canvas px-2.5 font-mono text-xs tabular-nums text-rc-text-2 lg:inline-flex" suppressHydrationWarning>
        <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-rc-success" />{now ? clock(now) : "— PT"}
      </span>
      <NotificationBell notices={notices} />
    </header>
  );
}

const TONE_DOT = { danger: "bg-rc-danger", warning: "bg-rc-warning", info: "bg-rc-ink" } as const;
const SEEN_KEY = "rc-notices-seen";
/** Bell: opens the list of things that need attention (the count is the dot). Esc, a click outside or picking an item closes it. */
function NotificationBell({ notices }: { notices: Notice[] }) {
  const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null); const btn = useRef<HTMLButtonElement>(null); const path = usePathname();
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const n = notices.length;
  // The red count only covers notices nobody has looked at yet. A notice counts again when its text changes (for example 3 failed calls become 4) or after it went away and came back.
  const [seen, setSeen] = useState<string[] | null>(null);
  const sigs = notices.map((x) => `${x.id}|${x.title}`).join("\n");
  useEffect(() => { try { const raw = localStorage.getItem(SEEN_KEY); setSeen(raw ? (JSON.parse(raw) as string[]) : []); } catch { setSeen([]); } }, []);
  // Only picking a notice (to go and look at it) marks it seen; opening the bell does not. Stored notices that went away are dropped so they count again if they return.
  const markSeen = (x: Notice) => {
    const live = sigs.split("\n"); const next = [...new Set([...(seen ?? []), `${x.id}|${x.title}`])].filter((k) => live.includes(k)); setSeen(next);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* private mode: the dot just comes back on the next visit */ }
  };
  const isSeen = (x: Notice) => !!seen?.includes(`${x.id}|${x.title}`);
  const fresh = seen === null ? 0 : notices.filter((x) => !isSeen(x)).length;
  return (
    <div ref={box} className="relative" onBlur={(e) => { if (open && !box.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <button ref={btn} type="button" aria-label={fresh ? `Notifications, ${fresh} new` : n ? "Notifications, nothing new" : "Notifications, nothing needs attention"} aria-haspopup="true" aria-expanded={open} aria-controls="rc-notices" onClick={() => setOpen((o) => !o)}
        className="relative flex h-8 w-8 items-center justify-center max-md:h-11 max-md:w-11 rounded-rc-control border border-rc-border bg-rc-surface text-rc-text hover:bg-rc-canvas">
        <Bell {...ic} />
        {fresh > 0 && <span aria-hidden className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rc-danger px-1 font-mono text-[10px] font-semibold leading-none text-white">{fresh > 9 ? "9+" : fresh}</span>}
      </button>
      {open && (
        <div id="rc-notices" role="region" aria-label="Notifications" className="rc-popover absolute right-0 top-10 z-40 w-[340px] max-w-[calc(100vw-24px)] rounded-rc-card border border-rc-border bg-rc-surface p-1.5 shadow-rc-pop">
          {n === 0 ? <p className="px-2.5 py-3 text-[13px] text-rc-muted">Nothing needs attention.</p> : (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {notices.map((x) => (
                <li key={x.id}>
                  <Link href={x.href} onClick={() => { markSeen(x); setOpen(false); }} className={`flex gap-2.5 rounded-rc-control px-2.5 py-2 text-rc-text no-underline hover:bg-rc-canvas hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rc-ink ${isSeen(x) ? "opacity-60" : ""}`}>
                    <span aria-hidden className={`mt-1.5 h-2 w-2 flex-none rounded-full ${TONE_DOT[x.tone]}`} />
                    <span className="flex min-w-0 flex-col leading-snug"><span className="text-[13px] font-medium">{x.title}</span>{x.detail && <span className="text-xs text-rc-muted">{x.detail}</span>}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** Kill-switch banner (every screen) and SMS-off banner (not on Floor or Calls, where the status row shows it). */
const SMS_HIDE_KEY = "rc-sms-banner-hidden";
export function Banners({ state }: { state: ShellState }) {
  const path = usePathname();
  // The SMS banner can be hidden per browser. It comes back when more texts are held than when it was hidden; the bell keeps the held count either way.
  const [smsHiddenAt, setSmsHiddenAt] = useState<number | null | undefined>(undefined);
  useEffect(() => { try { const v = localStorage.getItem(SMS_HIDE_KEY); setSmsHiddenAt(v === null ? null : Number(v)); } catch { setSmsHiddenAt(null); } }, []);
  const hideSms = () => { setSmsHiddenAt(state.smsHeld); try { localStorage.setItem(SMS_HIDE_KEY, String(state.smsHeld)); } catch { /* private mode: hidden until reload */ } };
  const smsDismissed = smsHiddenAt === undefined || (smsHiddenAt !== null && state.smsHeld <= smsHiddenAt);
  const smsHere = !state.smsEnabled && !smsDismissed && !(path === "/" || path === "/calls" || path.startsWith("/calls/"));
  return (
    <>
      {state.killSwitch && (
        <div role="status" className="rc-banner flex flex-wrap items-center gap-2.5 bg-rc-ink px-5 py-2.5 text-[13px] text-rc-on-ink">
          <OctagonX {...ic} /><strong className="font-semibold">Kill switch is on.</strong><span className="text-[#D6D4CF]">No calls or texts go out.</span>
          <Link href="/settings#set-safety" className="ml-auto inline-flex font-medium text-rc-on-ink hover:text-rc-on-ink max-md:min-h-11 max-md:items-center">Open Safety settings</Link>
        </div>
      )}
      {(state.credits === "critical" || state.credits === "warn") && (
        <div role="status" className={`rc-banner flex flex-wrap items-center gap-2.5 px-5 py-[9px] text-[13px] ${state.credits === "critical" ? "border-b border-[#F1C9C9] bg-rc-danger-tint text-rc-danger-strong" : "border-b border-[#F0D7B8] bg-rc-warning-tint text-rc-warning-strong"}`}>
          <TriangleAlert {...ic} />
          <strong className="font-semibold">{state.credits === "critical" ? "ElevenLabs credits are used up." : "ElevenLabs credits are running low."}</strong>
          <span>{state.credits === "critical" ? "Calls will fail until you top up." : "Top up soon so calls do not stop."}</span>
          <Link href="/health" className="ml-auto inline-flex font-medium underline max-md:min-h-11 max-md:items-center">Open Health</Link>
        </div>
      )}
      {smsHere && (
        <div role="status" className="rc-banner flex flex-wrap items-center gap-2.5 border-b border-[#F0D7B8] bg-rc-warning-tint px-5 py-[9px] text-[13px] text-rc-warning-strong">
          <MessageSquareOff {...ic} /><strong className="font-semibold">SMS sending is off.</strong>
          <span>10DLC registration pending · texts Reconnect promises are queued, not sent.</span>
          <Link href="/settings#set-safety" className="ml-auto inline-flex font-medium text-rc-warning-strong hover:text-rc-warning-strong max-md:min-h-11 max-md:items-center">Review queue ({state.smsHeld})</Link>
          <button type="button" onClick={hideSms} aria-label="Hide SMS notice" title="Hide"
            className="-mr-1.5 flex h-7 w-7 items-center justify-center rounded-rc-control text-rc-warning-strong hover:bg-black/5 max-md:h-11 max-md:w-11"><X size={14} strokeWidth={1.75} aria-hidden /></button>
        </div>
      )}
    </>
  );
}
