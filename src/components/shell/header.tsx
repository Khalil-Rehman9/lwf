"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { formatInTimeZone } from "date-fns-tz";
import { ChevronRight, Bell, OctagonX, MessageSquareOff } from "lucide-react";
import { crumbsFor } from "./nav-config";

const ic = { size: 16, strokeWidth: 1.5, "aria-hidden": true } as const;
const clock = (d: Date) => `${formatInTimeZone(d, "America/Los_Angeles", "EEE, MMM d · h:mm a").toUpperCase()} PT`;

export type ShellState = { mode: "test" | "live"; killSwitch: boolean; smsEnabled: boolean; smsHeld: number };

export function Header({ state }: { state: ShellState }) {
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
      {/* No notification feed exists yet; the bell is shown without an unread dot. */}
      <button type="button" aria-label="Notifications (none)" title="No notifications yet"
        className="flex h-8 w-8 items-center justify-center rounded-rc-control border border-rc-border bg-rc-surface text-rc-text">
        <Bell {...ic} />
      </button>
    </header>
  );
}

/** Kill-switch banner (every screen) and SMS-off banner (not on Floor or Calls, where the status row shows it). */
export function Banners({ state }: { state: ShellState }) {
  const path = usePathname();
  const smsHere = !state.smsEnabled && !(path === "/" || path === "/calls" || path.startsWith("/calls/"));
  return (
    <>
      {state.killSwitch && (
        <div role="status" className="rc-banner flex flex-wrap items-center gap-2.5 bg-rc-ink px-5 py-2.5 text-[13px] text-rc-on-ink">
          <OctagonX {...ic} /><strong className="font-semibold">Kill switch is on.</strong><span className="text-[#D6D4CF]">No calls or texts go out.</span>
          <Link href="/settings#set-safety" className="ml-auto font-medium text-rc-on-ink hover:text-rc-on-ink">Open Safety settings</Link>
        </div>
      )}
      {smsHere && (
        <div role="status" className="rc-banner flex flex-wrap items-center gap-2.5 border-b border-[#F0D7B8] bg-rc-warning-tint px-5 py-[9px] text-[13px] text-rc-warning-strong">
          <MessageSquareOff {...ic} /><strong className="font-semibold">SMS sending is off.</strong>
          <span>10DLC registration pending · texts Reconnect promises are queued, not sent.</span>
          <Link href="/settings#set-safety" className="ml-auto font-medium text-rc-warning-strong hover:text-rc-warning-strong">Review queue ({state.smsHeld})</Link>
        </div>
      )}
    </>
  );
}
