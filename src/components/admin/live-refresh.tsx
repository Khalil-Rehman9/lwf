"use client";
/** "Updated 4s ago" + "Run checks now" for Health. Re-runs the server component every `seconds` (default 30). */
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { buttonClass } from "@/components/rc/button";

export function LiveRefresh({ at, seconds = 30, onRun }: { at: string; seconds?: number; onRun?: () => Promise<unknown> }) {
  const router = useRouter(); const [pending, start] = useTransition(); const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { const t = setInterval(() => start(() => router.refresh()), seconds * 1000); return () => clearInterval(t); }, [router, seconds]);
  const ago = now == null ? null : Math.max(0, Math.round((now - new Date(at).getTime()) / 1000));
  const agoText = ago == null ? "" : ago < 60 ? `${ago}s ago` : `${Math.floor(ago / 60)} min ago`;
  return (
    <div className="flex items-center gap-3">
      <span className="inline-flex items-center gap-1.5 text-[13px] text-rc-muted" aria-live="polite">
        <RefreshCw className={`size-3.5 ${pending ? "animate-spin" : ""}`} aria-hidden="true" />{pending ? "Checking…" : `Updated ${agoText}`}
      </span>
      <button type="button" disabled={pending} onClick={() => start(async () => { await onRun?.(); router.refresh(); })} className={buttonClass("secondary", "md")}>Run checks now</button>
    </div>
  );
}
